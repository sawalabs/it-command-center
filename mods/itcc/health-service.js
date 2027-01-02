// MVP 9 — Agent Health Monitoring, Heartbeat Tracking, Stall & Incident Detection.
// Pure domain logic (unit-tested independently of GPUI/Herdr runtime).

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";
import { RUNTIME_STATUSES } from "./runtime.js";

export const HEALTH_STATUSES = {
  HEALTHY: "healthy",
  WARNING: "warning",
  CRITICAL: "critical",
  RECOVERING: "recovering",
  UNKNOWN: "unknown",
  MONITORING_DISABLED: "monitoring_disabled",
};

export const INCIDENT_CATEGORIES = {
  UNEXPECTED_EXIT: "unexpected_exit",
  FAILED_TO_START: "failed_to_start",
  SESSION_DISCONNECTED: "session_disconnected",
  PROVIDER_UNAVAILABLE: "provider_unavailable",
  AUTH_FAILURE: "auth_failure",
  RATE_LIMIT: "rate_limit",
  EXECUTION_TIMEOUT: "execution_timeout",
  POSSIBLE_STALL: "possible_stall",
  EXPLICIT_COMMAND_FAILURE: "explicit_command_failure",
  REPEATED_TASK_FAILURE: "repeated_task_failure",
  MESSAGE_DELIVERY_FAILURE: "message_delivery_failure",
  MISSING_DEPENDENCY: "missing_dependency",
  WORKSPACE_UNAVAILABLE: "workspace_unavailable",
  PENDING_CLARIFICATION: "pending_clarification",
  PENDING_NATIVE_PERMISSION: "pending_native_permission",
  ORCHESTRATION_BLOCKED: "orchestration_blocked",
  EXCESSIVE_RECOVERY: "excessive_recovery",
};

export const INCIDENT_SEVERITIES = {
  INFO: "info",
  WARNING: "warning",
  HIGH: "high",
  CRITICAL: "critical",
};

export const INCIDENT_STATES = {
  DETECTED: "detected",
  INVESTIGATING: "investigating",
  RECOVERY_PENDING: "recovery_pending",
  RECOVERING: "recovering",
  MONITORING: "monitoring",
  RESOLVED: "resolved",
  ESCALATED: "escalated",
  BLOCKED: "blocked",
  CLOSED: "closed",
};

export const ACTIVE_INCIDENT_STATES = new Set([
  INCIDENT_STATES.DETECTED,
  INCIDENT_STATES.INVESTIGATING,
  INCIDENT_STATES.RECOVERY_PENDING,
  INCIDENT_STATES.RECOVERING,
  INCIDENT_STATES.MONITORING,
  INCIDENT_STATES.ESCALATED,
  INCIDENT_STATES.BLOCKED,
]);

export const DEFAULT_TIMEOUT_BY_OPERATION = {
  file_edit: 120_000,
  code_review: 180_000,
  unit_test: 240_000,
  build: 600_000,
  android_build: 900_000,
  default: 300_000,
};

export function createDefaultMonitoringConfig() {
  return {
    pollIntervalMs: 5000,
    notificationCooldownMs: 60_000,
    minStallObservations: 2,
    defaultTimeoutMs: DEFAULT_TIMEOUT_BY_OPERATION.default,
    timeoutByOperation: { ...DEFAULT_TIMEOUT_BY_OPERATION },
    disabledAgents: {}, // key: `${workspaceId}::${agentId}` -> true
    maxIncidentsRetained: 200,
    maxRecoveryLogRetained: 200,
  };
}

export function createDefaultHealthStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    config: createDefaultMonitoringConfig(),
    heartbeats: {}, // key: `${workspaceId}::${agentId}`
    incidents: [],
    recoveryLog: [],
    policies: {
      globalMode: "automatic_safe_recovery",
      byWorkspace: {},
      byRole: {},
      byAgent: {},
      byCategory: {},
      limits: {
        maxRecoveryAttemptsPerIncident: 3,
        maxRetriesPerOperation: 2,
        retryBackoffMs: 5000,
        recoveryCooldownMs: 15_000,
        maxAgentRestarts: 2,
        maxInvestigationDurationMs: 600_000,
        maxConcurrentRecoveries: 2,
      },
      providerFallback: {
        enabled: false,
        alternativesByProvider: {},
      },
    },
  };
}

export function migrateHealthStore(raw) {
  const defaults = createDefaultHealthStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    config: {
      ...defaults.config,
      ...(raw.config && typeof raw.config === "object" ? raw.config : {}),
      timeoutByOperation: {
        ...defaults.config.timeoutByOperation,
        ...(raw.config?.timeoutByOperation ?? {}),
      },
      disabledAgents:
        raw.config?.disabledAgents && typeof raw.config.disabledAgents === "object"
          ? { ...raw.config.disabledAgents }
          : {},
    },
    heartbeats:
      raw.heartbeats && typeof raw.heartbeats === "object" ? { ...raw.heartbeats } : {},
    incidents: Array.isArray(raw.incidents) ? raw.incidents.map(normalizeIncident) : [],
    recoveryLog: Array.isArray(raw.recoveryLog) ? raw.recoveryLog.slice(-200) : [],
    policies: {
      ...defaults.policies,
      ...(raw.policies && typeof raw.policies === "object" ? raw.policies : {}),
      limits: {
        ...defaults.policies.limits,
        ...(raw.policies?.limits ?? {}),
      },
      providerFallback: {
        ...defaults.policies.providerFallback,
        ...(raw.policies?.providerFallback ?? {}),
      },
    },
  };
}

let incSeq = 0;
export function createIncidentId(ts = Date.now()) {
  incSeq = (incSeq + 1) % 10000;
  return `inc-${ts.toString(36)}-${String(incSeq).padStart(4, "0")}`;
}

export function heartbeatKey(workspaceId, agentId) {
  return `${workspaceId || "default"}::${agentId}`;
}

export function normalizeIncident(input) {
  const now = new Date().toISOString();
  return {
    incident_id: String(input?.incident_id || createIncidentId()),
    workspace_id: String(input?.workspace_id || "default"),
    component_id: input?.component_id ?? null,
    agent_id: String(input?.agent_id || "unknown"),
    session_id: input?.session_id ?? null,
    task_id: input?.task_id ?? null,
    execution_id: input?.execution_id ?? null,
    category: String(input?.category || INCIDENT_CATEGORIES.POSSIBLE_STALL),
    severity: String(input?.severity || INCIDENT_SEVERITIES.WARNING),
    detected_at: input?.detected_at || now,
    last_observed_at: input?.last_observed_at || input?.detected_at || now,
    last_notified_at: input?.last_notified_at ?? null,
    occurrence_count: Number.isFinite(input?.occurrence_count) ? input.occurrence_count : 1,
    description: redactSensitive(String(input?.description ?? "")),
    supporting_evidence: Array.isArray(input?.supporting_evidence)
      ? input.supporting_evidence.map((e) => redactSensitive(String(e))).slice(-10)
      : [],
    probable_cause: redactSensitive(String(input?.probable_cause ?? "")),
    confidence: input?.confidence === "confirmed" ? "confirmed" : "suspected",
    state: String(input?.state || INCIDENT_STATES.DETECTED),
    recovery_attempts: Number.isFinite(input?.recovery_attempts) ? input.recovery_attempts : 0,
    restart_attempts: Number.isFinite(input?.restart_attempts) ? input.restart_attempts : 0,
    last_recovery_at: input?.last_recovery_at ?? null,
    recovery_outcome: input?.recovery_outcome ? redactSensitive(String(input.recovery_outcome)) : null,
    recommended_action: input?.recommended_action ?? null,
    assigned_coordinator: input?.assigned_coordinator ?? null,
    resolved_at: input?.resolved_at ?? null,
  };
}

/**
 * Classifies real provider/command output errors without misclassifying normal approvals.
 */
export function classifyProviderOutput(text) {
  const s = redactSensitive(String(text ?? ""));
  if (!s.trim()) return null;

  if (/\b(401|unauthorized|invalid api key|authentication failed|login required|token expired|auth error)\b/i.test(s)) {
    return {
      category: INCIDENT_CATEGORIES.AUTH_FAILURE,
      severity: INCIDENT_SEVERITIES.HIGH,
      confidence: "confirmed",
      probableCause: "Provider authentication or API credential failure.",
    };
  }
  if (/\b(429|rate limit|quota exceeded|too many requests|resource exhausted|retry[- ]after)\b/i.test(s)) {
    const retryMatch = s.match(/retry[- ]after[:\s]+(\d+)/i);
    return {
      category: INCIDENT_CATEGORIES.RATE_LIMIT,
      severity: INCIDENT_SEVERITIES.WARNING,
      confidence: "confirmed",
      retryAfterSec: retryMatch ? Number(retryMatch[1]) : null,
      probableCause: "Provider rate limit or quota restriction reached.",
    };
  }
  if (/\b(503|service unavailable|econnrefused|enotfound|etimedout|network error|connection reset)\b/i.test(s)) {
    return {
      category: INCIDENT_CATEGORIES.PROVIDER_UNAVAILABLE,
      severity: INCIDENT_SEVERITIES.WARNING,
      confidence: "confirmed",
      probableCause: "Provider endpoint or network temporarily unavailable.",
    };
  }
  if (/\b(command not found|not recognized as an internal or external command|enoent|missing dependency|cannot find module)\b/i.test(s)) {
    return {
      category: INCIDENT_CATEGORIES.MISSING_DEPENDENCY,
      severity: INCIDENT_SEVERITIES.HIGH,
      confidence: "confirmed",
      probableCause: "Required CLI executable or runtime dependency is missing.",
    };
  }
  if (/\b(exited with code [1-9]\d*|fatal:|panic:|unhandled exception)\b/i.test(s)) {
    return {
      category: INCIDENT_CATEGORIES.EXPLICIT_COMMAND_FAILURE,
      severity: INCIDENT_SEVERITIES.HIGH,
      confidence: "confirmed",
      probableCause: "Command or agent process exited with a non-zero failure code.",
    };
  }
  return null;
}

/**
 * Updates heartbeat record from verified runtime/task observations.
 * Never fabricates progress or activity timestamps.
 */
export function updateHeartbeatRecord(
  prevBeat,
  {
    runtimeSnapshot,
    activeTask = null,
    nowMs = Date.now(),
    monitoringSource = "runtime_poll",
    pollSucceeded = true,
  },
) {
  const nowIso = new Date(nowMs).toISOString();
  const prev = prevBeat ?? {
    last_observed_activity: null,
    last_runtime_update: null,
    last_progress_report: null,
    last_successful_sync: null,
    execution_start_time: null,
    last_status: null,
    last_session_id: null,
    monitoring_source: monitoringSource,
    stall_observations: 0,
    poll_failures: 0,
  };

  if (!pollSucceeded) {
    return {
      ...prev,
      monitoring_source: monitoringSource,
      poll_failures: (prev.poll_failures ?? 0) + 1,
    };
  }

  const status = runtimeSnapshot?.status ?? RUNTIME_STATUSES.OFFLINE;
  const sessionId = runtimeSnapshot?.sessionId ?? null;
  const statusChanged = status !== prev.last_status || sessionId !== prev.last_session_id;
  const isWorking = status === RUNTIME_STATUSES.WORKING || status === RUNTIME_STATUSES.STARTING;

  let execStart = prev.execution_start_time;
  if (isWorking && !execStart) {
    execStart = nowIso;
  } else if (!isWorking && status !== RUNTIME_STATUSES.AWAITING_INPUT) {
    execStart = null;
  }

  const observedActivity =
    statusChanged || runtimeSnapshot?.lastActivityAt
      ? runtimeSnapshot?.lastActivityAt || nowIso
      : prev.last_observed_activity;

  return {
    ...prev,
    last_observed_activity: observedActivity,
    last_runtime_update: statusChanged ? nowIso : prev.last_runtime_update,
    last_progress_report: activeTask?.updated_at ?? prev.last_progress_report,
    last_successful_sync: nowIso,
    execution_start_time: execStart,
    last_status: status,
    last_session_id: sessionId,
    monitoring_source: monitoringSource,
    stall_observations: isWorking ? prev.stall_observations ?? 0 : 0,
    poll_failures: 0,
  };
}

/**
 * Evidence-based stall evaluation.
 * Requires multiple observations & operation-specific timeout thresholds.
 * Absence of terminal output alone never declares a stall.
 */
export function evaluateStallSignal({
  runtimeSnapshot,
  heartbeat,
  activeTask = null,
  hasPendingApproval = false,
  config = createDefaultMonitoringConfig(),
  nowMs = Date.now(),
}) {
  const status = runtimeSnapshot?.status ?? RUNTIME_STATUSES.OFFLINE;
  if (hasPendingApproval || status === RUNTIME_STATUSES.AWAITING_INPUT || status !== RUNTIME_STATUSES.WORKING) {
    return {
      stalled: false,
      possibleStall: false,
      awaitingApproval: Boolean(hasPendingApproval || status === RUNTIME_STATUSES.AWAITING_INPUT),
      elapsedMs: 0,
      thresholdMs: config.defaultTimeoutMs,
    };
  }

  const opType = activeTask?.operation_type || activeTask?.task_type || "default";
  const thresholdMs =
    activeTask?.timeout_ms ??
    config.timeoutByOperation?.[opType] ??
    config.defaultTimeoutMs ??
    300_000;

  const startMs = heartbeat?.execution_start_time
    ? Date.parse(heartbeat.execution_start_time)
    : nowMs;
  const lastProgressMs = heartbeat?.last_progress_report
    ? Date.parse(heartbeat.last_progress_report)
    : startMs;
  const elapsedMs = Math.max(0, nowMs - startMs);
  const sinceProgressMs = Math.max(0, nowMs - Math.max(startMs, lastProgressMs));

  if (sinceProgressMs < thresholdMs) {
    return { stalled: false, possibleStall: false, elapsedMs, thresholdMs };
  }

  const obs = (heartbeat?.stall_observations ?? 0) + 1;
  const minObs = config.minStallObservations ?? 2;
  if (obs < minObs) {
    return {
      stalled: false,
      possibleStall: false,
      observationIncrement: true,
      elapsedMs,
      thresholdMs,
    };
  }

  return {
    stalled: false, // Never auto-confirm stall from duration alone without provider/exit failure
    possibleStall: true,
    observationIncrement: true,
    elapsedMs,
    sinceProgressMs,
    thresholdMs,
    observations: obs,
  };
}

/**
 * Records a new incident or groups into an existing active incident (deduplication).
 */
export function recordOrUpdateIncident(
  store,
  input,
  { nowMs = Date.now(), cooldownMs = 60_000 } = {},
) {
  const nowIso = new Date(nowMs).toISOString();
  const incidents = [...(store?.incidents ?? [])];
  const existingIdx = incidents.findIndex(
    (inc) =>
      ACTIVE_INCIDENT_STATES.has(inc.state) &&
      inc.workspace_id === (input.workspace_id || "default") &&
      inc.agent_id === input.agent_id &&
      inc.category === input.category &&
      (inc.task_id ?? null) === (input.task_id ?? null),
  );

  if (existingIdx >= 0) {
    const cur = incidents[existingIdx];
    const evidenceSet = new Set([
      ...(cur.supporting_evidence ?? []),
      ...(input.supporting_evidence ?? []),
    ]);
    const lastNotifiedMs = cur.last_notified_at ? Date.parse(cur.last_notified_at) : 0;
    const severityEscalated =
      input.severity === INCIDENT_SEVERITIES.CRITICAL && cur.severity !== INCIDENT_SEVERITIES.CRITICAL;
    const shouldNotify =
      severityEscalated || nowMs - lastNotifiedMs >= cooldownMs;

    const updated = normalizeIncident({
      ...cur,
      last_observed_at: nowIso,
      occurrence_count: (cur.occurrence_count ?? 1) + 1,
      supporting_evidence: [...evidenceSet].slice(-10),
      severity: severityEscalated ? input.severity : cur.severity,
      confidence: input.confidence === "confirmed" ? "confirmed" : cur.confidence,
      description: input.description || cur.description,
      last_notified_at: shouldNotify ? nowIso : cur.last_notified_at,
    });
    incidents[existingIdx] = updated;
    return {
      store: { ...store, updatedAt: nowIso, incidents },
      incident: updated,
      isNew: false,
      shouldNotify,
    };
  }

  const created = normalizeIncident({
    ...input,
    detected_at: nowIso,
    last_observed_at: nowIso,
    last_notified_at: nowIso,
  });
  const maxRetained = store?.config?.maxIncidentsRetained ?? 200;
  const nextIncidents = [created, ...incidents].slice(0, maxRetained);

  return {
    store: { ...store, updatedAt: nowIso, incidents: nextIncidents },
    incident: created,
    isNew: true,
    shouldNotify: true,
  };
}

export function resolveIncidentsForAgent(
  store,
  workspaceId,
  agentId,
  outcome = "Resolved by healthy runtime",
  { includeEscalatedStall = false } = {},
) {
  const nowIso = new Date().toISOString();
  let changed = false;
  const incidents = (store?.incidents ?? []).map((inc) => {
    if (
      ACTIVE_INCIDENT_STATES.has(inc.state) &&
      inc.workspace_id === workspaceId &&
      inc.agent_id === agentId &&
      (inc.state !== INCIDENT_STATES.ESCALATED ||
        (includeEscalatedStall && inc.category === INCIDENT_CATEGORIES.POSSIBLE_STALL))
    ) {
      changed = true;
      return {
        ...inc,
        state: INCIDENT_STATES.RESOLVED,
        recovery_outcome: outcome,
        resolved_at: nowIso,
      };
    }
    return inc;
  });
  return changed ? { ...store, updatedAt: nowIso, incidents } : store;
}

/**
 * Evaluates an agent's distinct Health Status from runtime signals, active task, and incidents.
 */
export function evaluateAgentHealth({
  workspaceId,
  role,
  runtimeSnapshot,
  activeTask = null,
  healthStore,
  providerProbe = null,
  nowMs = Date.now(),
}) {
  const key = heartbeatKey(workspaceId, role.id);
  const disabled = Boolean(healthStore?.config?.disabledAgents?.[key]);
  if (disabled) {
    return {
      healthStatus: HEALTH_STATUSES.MONITORING_DISABLED,
      runtimeStatus: runtimeSnapshot?.status ?? RUNTIME_STATUSES.OFFLINE,
      activeIncident: null,
      signals: {
        sessionExists: Boolean(runtimeSnapshot?.sessionId),
        monitoringSource: "disabled",
        executionDurationMs: 0,
        lastObservedActivity: null,
        providerState: "unknown",
      },
    };
  }

  const activeIncidents = (healthStore?.incidents ?? []).filter(
    (inc) =>
      ACTIVE_INCIDENT_STATES.has(inc.state) &&
      inc.workspace_id === workspaceId &&
      inc.agent_id === role.id,
  );
  const topIncident = activeIncidents[0] ?? null;
  const rtStatus = runtimeSnapshot?.status ?? RUNTIME_STATUSES.OFFLINE;
  const beat = healthStore?.heartbeats?.[key] ?? null;
  const execDurationMs = beat?.execution_start_time
    ? Math.max(0, nowMs - Date.parse(beat.execution_start_time))
    : 0;

  let healthStatus = HEALTH_STATUSES.HEALTHY;
  if (topIncident) {
    if (topIncident.state === INCIDENT_STATES.RECOVERING) {
      healthStatus = HEALTH_STATUSES.RECOVERING;
    } else if (
      topIncident.severity === INCIDENT_SEVERITIES.CRITICAL ||
      topIncident.severity === INCIDENT_SEVERITIES.HIGH ||
      topIncident.state === INCIDENT_STATES.BLOCKED ||
      topIncident.state === INCIDENT_STATES.ESCALATED
    ) {
      healthStatus = HEALTH_STATUSES.CRITICAL;
    } else if (topIncident.severity === INCIDENT_SEVERITIES.WARNING) {
      healthStatus = HEALTH_STATUSES.WARNING;
    }
  } else if (rtStatus === RUNTIME_STATUSES.ERROR) {
    healthStatus = HEALTH_STATUSES.CRITICAL;
  } else if (rtStatus === RUNTIME_STATUSES.UNKNOWN && activeTask?.status === "in_progress") {
    healthStatus = HEALTH_STATUSES.UNKNOWN;
  }

  const providerState =
    providerProbe === null
      ? "unknown"
      : providerProbe.available
        ? "connected"
        : "unavailable";

  return {
    healthStatus,
    runtimeStatus: rtStatus,
    activeIncident: topIncident,
    activeIncidentCount: activeIncidents.length,
    signals: {
      sessionExists: Boolean(runtimeSnapshot?.sessionId),
      monitoringSource: beat?.monitoring_source ?? "not_supported",
      executionDurationMs: execDurationMs,
      lastObservedActivity: beat?.last_observed_activity ?? null,
      lastSuccessfulSync: beat?.last_successful_sync ?? null,
      providerState,
      pollFailures: beat?.poll_failures ?? 0,
    },
  };
}

export function summarizeWorkspaceHealth(healthEvaluations = [], incidents = [], workspaceId = null) {
  const counts = {
    healthy: 0,
    warning: 0,
    critical: 0,
    recovering: 0,
    unknown: 0,
    monitoring_disabled: 0,
    blocked_executions: 0,
    active_incidents: 0,
  };

  for (const ev of healthEvaluations) {
    if (ev.healthStatus === HEALTH_STATUSES.HEALTHY) counts.healthy += 1;
    else if (ev.healthStatus === HEALTH_STATUSES.WARNING) counts.warning += 1;
    else if (ev.healthStatus === HEALTH_STATUSES.CRITICAL) counts.critical += 1;
    else if (ev.healthStatus === HEALTH_STATUSES.RECOVERING) counts.recovering += 1;
    else if (ev.healthStatus === HEALTH_STATUSES.MONITORING_DISABLED) counts.monitoring_disabled += 1;
    else counts.unknown += 1;

    if (ev.activeIncident?.state === INCIDENT_STATES.BLOCKED) {
      counts.blocked_executions += 1;
    }
  }

  const wsActiveIncidents = (incidents ?? []).filter(
    (inc) =>
      ACTIVE_INCIDENT_STATES.has(inc.state) &&
      (!workspaceId || inc.workspace_id === workspaceId),
  );
  counts.active_incidents = wsActiveIncidents.length;
  return counts;
}
