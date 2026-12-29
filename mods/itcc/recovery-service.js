// MVP 9 — Bounded, Policy-Driven Automated Recovery Engine & Context Preservation.
// Pure domain logic (unit-tested independently of GPUI/Herdr runtime).

import {
  INCIDENT_CATEGORIES,
  INCIDENT_STATES,
  ACTIVE_INCIDENT_STATES,
} from "./health-service.js";
import { redactSensitive } from "./security.js";

export const RECOVERY_MODES = {
  DETECT_ONLY: "detect_only",
  ASSISTED: "assisted_recovery",
  AUTOMATIC_SAFE: "automatic_safe_recovery",
};

export const RECOVERY_ACTIONS = {
  REFRESH_STATUS: "refresh_status",
  RECONCILE_SESSION: "reconcile_session",
  RECONNECT_SESSION: "reconnect_session",
  RETRY_MESSAGE: "retry_message",
  RESTORE_CONTEXT: "restore_context",
  REQUEST_CLARIFICATION: "request_clarification",
  RESTART_AGENT: "restart_agent",
  REASSIGN_TASK: "reassign_task",
  PROVIDER_FALLBACK: "provider_fallback",
  ESCALATE: "escalate",
  NONE: "none",
};

export const LOW_RISK_AUTO_ACTIONS = new Set([
  RECOVERY_ACTIONS.REFRESH_STATUS,
  RECOVERY_ACTIONS.RECONCILE_SESSION,
  RECOVERY_ACTIONS.RECONNECT_SESSION,
  RECOVERY_ACTIONS.RETRY_MESSAGE,
  RECOVERY_ACTIONS.RESTORE_CONTEXT,
]);

export const AUTHORIZATION_REQUIRED_ACTIONS = new Set([
  RECOVERY_ACTIONS.RESTART_AGENT,
  RECOVERY_ACTIONS.REASSIGN_TASK,
  RECOVERY_ACTIONS.PROVIDER_FALLBACK,
]);

/**
 * Resolves effective recovery mode across hierarchy:
 * agent -> role -> category -> workspace -> global.
 */
export function resolveRecoveryMode(policies, { workspaceId, roleId, agentId, category } = {}) {
  if (!policies) return RECOVERY_MODES.AUTOMATIC_SAFE;
  return (
    policies.byAgent?.[agentId] ??
    policies.byRole?.[roleId] ??
    policies.byCategory?.[category] ??
    policies.byWorkspace?.[workspaceId] ??
    policies.globalMode ??
    RECOVERY_MODES.AUTOMATIC_SAFE
  );
}

/**
 * Selects the safest appropriate recovery action for an incident, respecting limits,
 * cooldowns, native approvals, rate limits, and auth restrictions.
 */
export function planRecoveryAction(incident, healthStore, { nowMs = Date.now(), isAuthorized = false } = {}) {
  if (!incident || !ACTIVE_INCIDENT_STATES.has(incident.state)) {
    return { action: RECOVERY_ACTIONS.NONE, reason: "Incident is not active." };
  }

  // Never automatically bypass native permissions or approvals
  if (
    incident.category === INCIDENT_CATEGORIES.PENDING_NATIVE_PERMISSION ||
    incident.category === INCIDENT_CATEGORIES.PENDING_CLARIFICATION
  ) {
    return {
      action: RECOVERY_ACTIONS.NONE,
      requiresUser: true,
      reason: "Awaiting Product Owner / native permission input; preserving waiting state.",
    };
  }

  // Never auto-retry against auth failure or active rate limit
  if (incident.category === INCIDENT_CATEGORIES.AUTH_FAILURE) {
    return {
      action: RECOVERY_ACTIONS.ESCALATE,
      requiresUser: true,
      reason: "Authentication failure requires Product Owner credential attention.",
    };
  }
  if (incident.category === INCIDENT_CATEGORIES.RATE_LIMIT) {
    return {
      action: RECOVERY_ACTIONS.ESCALATE,
      requiresUser: false,
      reason: "Rate limit / quota restriction active; pausing automatic retries.",
    };
  }

  const limits = healthStore?.policies?.limits ?? {};
  const maxAttempts = limits.maxRecoveryAttemptsPerIncident ?? 3;
  const maxRestarts = limits.maxAgentRestarts ?? 2;
  const cooldownMs = limits.recoveryCooldownMs ?? 15_000;
  const maxConcurrent = limits.maxConcurrentRecoveries ?? 2;

  if ((incident.recovery_attempts ?? 0) >= maxAttempts) {
    return {
      action: RECOVERY_ACTIONS.ESCALATE,
      exhausted: true,
      reason: `Recovery limit reached (${incident.recovery_attempts}/${maxAttempts} attempts).`,
    };
  }

  const lastRecMs = incident.last_recovery_at ? Date.parse(incident.last_recovery_at) : 0;
  if (lastRecMs && nowMs - lastRecMs < cooldownMs) {
    return {
      action: RECOVERY_ACTIONS.NONE,
      inCooldown: true,
      reason: `Recovery in cooldown (${Math.ceil((cooldownMs - (nowMs - lastRecMs)) / 1000)}s remaining).`,
    };
  }

  const activeRecovering = (healthStore?.incidents ?? []).filter(
    (i) => i.state === INCIDENT_STATES.RECOVERING && i.incident_id !== incident.incident_id,
  ).length;
  if (activeRecovering >= maxConcurrent) {
    return {
      action: RECOVERY_ACTIONS.NONE,
      reason: `Max concurrent recovery operations (${maxConcurrent}) reached.`,
    };
  }

  const mode = resolveRecoveryMode(healthStore?.policies, {
    workspaceId: incident.workspace_id,
    roleId: incident.agent_id,
    agentId: incident.agent_id,
    category: incident.category,
  });

  if (mode === RECOVERY_MODES.DETECT_ONLY) {
    return { action: RECOVERY_ACTIONS.NONE, mode, reason: "Policy is Detect Only." };
  }

  let proposed = RECOVERY_ACTIONS.REFRESH_STATUS;
  if (incident.category === INCIDENT_CATEGORIES.SESSION_DISCONNECTED) {
    proposed = RECOVERY_ACTIONS.RECONNECT_SESSION;
  } else if (incident.category === INCIDENT_CATEGORIES.MESSAGE_DELIVERY_FAILURE) {
    proposed = RECOVERY_ACTIONS.RETRY_MESSAGE;
  } else if (
    incident.category === INCIDENT_CATEGORIES.UNEXPECTED_EXIT ||
    incident.category === INCIDENT_CATEGORIES.FAILED_TO_START
  ) {
    if ((incident.restart_attempts ?? 0) >= maxRestarts) {
      return {
        action: RECOVERY_ACTIONS.ESCALATE,
        exhausted: true,
        reason: `Max agent restarts (${maxRestarts}) reached.`,
      };
    }
    proposed = RECOVERY_ACTIONS.RESTART_AGENT;
  } else if (incident.category === INCIDENT_CATEGORIES.POSSIBLE_STALL) {
    proposed = RECOVERY_ACTIONS.REQUEST_CLARIFICATION;
  } else if (incident.category === INCIDENT_CATEGORIES.PROVIDER_UNAVAILABLE) {
    proposed = RECOVERY_ACTIONS.RECONCILE_SESSION;
  } else if (incident.category === INCIDENT_CATEGORIES.ORCHESTRATION_BLOCKED) {
    proposed = RECOVERY_ACTIONS.ESCALATE;
  }

  const needsApproval =
    AUTHORIZATION_REQUIRED_ACTIONS.has(proposed) ||
    (mode === RECOVERY_MODES.ASSISTED && proposed !== RECOVERY_ACTIONS.ESCALATE);

  if (needsApproval && !isAuthorized) {
    return {
      action: proposed,
      mode,
      requiresApproval: true,
      reason: `Action "${proposed}" requires Product Owner authorization under ${mode}.`,
    };
  }

  return {
    action: proposed,
    mode,
    requiresApproval: false,
    reason: `Authorized under ${mode}.`,
  };
}

/**
 * Records a recovery attempt on the incident and appends to bounded recoveryLog.
 */
export function recordRecoveryAttempt(
  healthStore,
  incidentId,
  { action, succeeded, outcome, isRestart = false, nowMs = Date.now() },
) {
  const nowIso = new Date(nowMs).toISOString();
  const maxLog = healthStore?.config?.maxRecoveryLogRetained ?? 200;
  let updatedIncident = null;

  const incidents = (healthStore?.incidents ?? []).map((inc) => {
    if (inc.incident_id !== incidentId) return inc;
    const nextAttempts = (inc.recovery_attempts ?? 0) + 1;
    const nextRestarts = isRestart ? (inc.restart_attempts ?? 0) + 1 : inc.restart_attempts ?? 0;
    const nextState = succeeded
      ? INCIDENT_STATES.RESOLVED
      : action === RECOVERY_ACTIONS.ESCALATE
        ? INCIDENT_STATES.ESCALATED
        : INCIDENT_STATES.MONITORING;

    updatedIncident = {
      ...inc,
      recovery_attempts: nextAttempts,
      restart_attempts: nextRestarts,
      last_recovery_at: nowIso,
      recovery_outcome: redactSensitive(String(outcome ?? "")),
      state: nextState,
      resolved_at: succeeded ? nowIso : inc.resolved_at,
    };
    return updatedIncident;
  });

  const logEntry = {
    recovery_id: `rec-${nowMs.toString(36)}-${Math.floor(Math.random() * 1000)}`,
    incident_id: incidentId,
    action,
    succeeded: Boolean(succeeded),
    outcome: redactSensitive(String(outcome ?? "")),
    timestamp: nowIso,
  };

  return {
    store: {
      ...healthStore,
      updatedAt: nowIso,
      incidents,
      recoveryLog: [logEntry, ...(healthStore?.recoveryLog ?? [])].slice(0, maxLog),
    },
    incident: updatedIncident,
    logEntry,
  };
}

/**
 * Builds a Safe Restart / Reassignment context bundle preserving original task,
 * partial changes, previous errors, approved memory, and applicable skills.
 */
export function buildRecoveryContextBundle({
  task,
  incident,
  originalAssignee,
  recoveryAssignee,
  approvedMemory = [],
  applicableSkills = [],
  partialChanges = [],
}) {
  return {
    original_task_id: task?.task_id ?? incident?.task_id ?? null,
    title: task?.title ?? "Recovered Task",
    requirements: task?.description ?? "",
    acceptance_criteria: task?.acceptance_criteria ?? [],
    original_assignee: originalAssignee ?? task?.assigned_agent ?? null,
    recovery_assignee: recoveryAssignee ?? originalAssignee ?? task?.assigned_agent ?? null,
    reviewer_assignee: task?.reviewer_agent ?? "qa-reviewer",
    incident_summary: incident
      ? `${incident.category} (${incident.severity}): ${incident.description}`
      : null,
    known_errors: incident?.supporting_evidence ?? [],
    partial_changes: partialChanges,
    approved_memory: approvedMemory.slice(0, 8).map((m) => ({
      title: m.title,
      content: m.content,
      scope: m.scope,
    })),
    applicable_skills: applicableSkills.slice(0, 6).map((s) => ({
      name: s.name,
      instructions: s.instructions,
    })),
  };
}
