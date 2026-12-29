// MVP 4 — Central Approval System & Security Guardrails.
// Supports platform-managed workflow approvals, provider-managed execution permissions
// (with explicit Focus Terminal handoff), and task result approvals.
// Prevents replay, duplicate execution, stale/expired approval, session mismatch,
// and action/scope mutation after request creation.

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";

export const APPROVAL_CATEGORIES = [
  "task_requirement",
  "implementation_plan",
  "dependency_installation",
  "sensitive_command",
  "file_workspace_access",
  "task_result",
  "review_decision",
  "git_operation",
  "deployment_request",
  "other_permission",
];

export const APPROVAL_STATES = {
  PENDING: "pending",
  APPROVED: "approved",
  REJECTED: "rejected",
  CHANGES_REQUESTED: "changes_requested",
  CANCELLED: "cancelled",
  EXPIRED: "expired",
  EXECUTED: "executed",
  FAILED: "failed",
};

export const GOVERNANCE_TYPES = {
  PLATFORM_WORKFLOW: "platform_workflow",
  PROVIDER_PERMISSION: "provider_permission",
  TASK_RESULT: "task_result",
};

export const AWAITING_INPUT_KINDS = {
  PERMISSION_APPROVAL: "permission_approval",
  CLARIFICATION_QUESTION: "clarification_question",
  WORKSPACE_TRUST: "workspace_trust",
  AUTHENTICATION_REQUIREMENT: "authentication_requirement",
  OTHER_INTERACTIVE_INPUT: "other_interactive_input",
};

export const RISK_LEVELS = ["low", "medium", "high", "critical"];

const VALID_CATEGORIES = new Set(APPROVAL_CATEGORIES);
const VALID_STATES = new Set(Object.values(APPROVAL_STATES));
const VALID_RISKS = new Set(RISK_LEVELS);
const VALID_GOV = new Set(Object.values(GOVERNANCE_TYPES));

let aprSeq = 0;

export function createCentralApprovalId(ts = Date.now()) {
  aprSeq = (aprSeq + 1) % 100000;
  return `capr-${ts.toString(36)}-${String(aprSeq).padStart(5, "0")}`;
}

/**
 * Deterministic lightweight fingerprint of the exact requested action, command, scope, and session.
 * Used to prevent replay or applying an approval to a materially changed command or different session.
 */
export function computeActionFingerprint({
  category,
  requested_action,
  command_details,
  requested_scope,
  session_id,
  task_id,
}) {
  const raw = [
    String(category ?? ""),
    String(requested_action ?? "").trim(),
    String(command_details ?? "").trim(),
    String(requested_scope ?? "").trim(),
    String(session_id ?? ""),
    String(task_id ?? ""),
  ].join("||");

  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fp-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * Classifies an agent's awaiting-input / blocked state using available terminal/context text.
 * Never assumes every awaiting-input state is a command approval.
 */
export function classifyAwaitingInput(contextText = "") {
  const text = String(contextText ?? "").toLowerCase();
  if (!text.trim()) return AWAITING_INPUT_KINDS.OTHER_INTERACTIVE_INPUT;

  if (/(sign in|login|authenticate|oauth|api key|token expired|credentials|terms of service)/i.test(text)) {
    return AWAITING_INPUT_KINDS.AUTHENTICATION_REQUIREMENT;
  }
  if (/(trust this folder|trust workspace|workspace trust|do you trust the authors)/i.test(text)) {
    return AWAITING_INPUT_KINDS.WORKSPACE_TRUST;
  }
  if (/(allow|approve|permission|confirm running|run command|execute|write file|delete file|y\/n|\[y\/n\]|accept|deny)/i.test(text)) {
    return AWAITING_INPUT_KINDS.PERMISSION_APPROVAL;
  }
  if (/(clarif|which option|please confirm|would you like|question|ambiguous|\?)/i.test(text)) {
    return AWAITING_INPUT_KINDS.CLARIFICATION_QUESTION;
  }
  return AWAITING_INPUT_KINDS.OTHER_INTERACTIVE_INPUT;
}

export function createDefaultApprovalsStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    approvals: [],
  };
}

export function migrateApprovalsStore(raw) {
  const defaults = createDefaultApprovalsStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    approvals: Array.isArray(raw.approvals) ? raw.approvals.map(normalizeApprovalRecord) : [],
  };
}

export function normalizeApprovalRecord(input) {
  const ts = input?.created_at ?? input?.requested_at ?? new Date().toISOString();
  const category = VALID_CATEGORIES.has(input?.category)
    ? input.category
    : mapLegacyActionTypeToCategory(input?.action_type);
  const governance = VALID_GOV.has(input?.governance_type)
    ? input.governance_type
    : category === "task_result"
      ? GOVERNANCE_TYPES.TASK_RESULT
      : input?.native_handoff_required
        ? GOVERNANCE_TYPES.PROVIDER_PERMISSION
        : GOVERNANCE_TYPES.PLATFORM_WORKFLOW;
  const risk = VALID_RISKS.has(input?.risk_level)
    ? input.risk_level
    : defaultRiskForCategory(category);
  const requestedAction = redactSensitive(input?.requested_action ?? input?.summary ?? "");
  const commandDetails = input?.command_details ? redactSensitive(input.command_details) : null;
  const requestedScope = redactSensitive(input?.requested_scope ?? input?.project_id ?? "workspace");
  const sessionId = input?.session_id ? String(input.session_id) : null;
  const taskId = input?.task_id ? String(input.task_id) : null;
  const rawStatus = input?.status === "denied" ? APPROVAL_STATES.REJECTED : input?.status;
  const status = VALID_STATES.has(rawStatus) ? rawStatus : APPROVAL_STATES.PENDING;

  const fingerprint =
    input?.action_fingerprint ??
    computeActionFingerprint({
      category,
      requested_action: requestedAction,
      command_details: commandDetails,
      requested_scope: requestedScope,
      session_id: sessionId,
      task_id: taskId,
    });

  return {
    approval_id: input?.approval_id ?? createCentralApprovalId(Date.parse(ts) || Date.now()),
    project_id: String(input?.project_id ?? "default"),
    workspace_id: input?.workspace_id ? String(input.workspace_id) : String(input?.project_id ?? "default"),
    task_id: taskId,
    implementation_revision:
      Number.isFinite(Number(input?.implementation_revision))
        ? Number(input.implementation_revision)
        : null,
    requesting_agent_id: String(input?.requesting_agent_id ?? input?.agent_id ?? "tech-leader"),
    session_id: sessionId,
    category,
    governance_type: governance,
    input_kind: input?.input_kind ?? null,
    title: redactSensitive(input?.title ?? `Approval: ${category.replace(/_/g, " ")}`),
    description: redactSensitive(input?.description ?? input?.summary ?? ""),
    requested_action: requestedAction,
    command_details: commandDetails,
    requested_scope: requestedScope,
    affected_resources: Array.isArray(input?.affected_resources)
      ? input.affected_resources.map((r) => redactSensitive(r))
      : [],
    risk_level: risk,
    source_evidence: input?.source_evidence ? redactSensitive(input.source_evidence) : null,
    action_fingerprint: fingerprint,
    status,
    created_at: ts,
    expires_at: input?.expires_at ?? null,
    decision_at: input?.decision_at ?? input?.decided_at ?? null,
    decision_maker: input?.decision_maker ?? input?.decided_by ?? null,
    decision: input?.decision ?? (status === "approved" || status === "rejected" || status === "changes_requested" ? status : null),
    decision_feedback: input?.decision_feedback ? redactSensitive(input.decision_feedback) : null,
    execution_outcome: input?.execution_outcome ?? (status === "executed" ? "executed" : status === "failed" ? "failed" : "pending"),
    execution_notes: input?.execution_notes ? redactSensitive(input.execution_notes) : null,
    native_handoff_required: Boolean(input?.native_handoff_required),
  };
}

function mapLegacyActionTypeToCategory(actionType) {
  const map = {
    dependency_install: "dependency_installation",
    destructive_file_op: "file_workspace_access",
    git_push: "git_operation",
    git_merge: "git_operation",
    pr_publish: "git_operation",
    production_deploy: "deployment_request",
    infrastructure_change: "deployment_request",
    permission_escalation: "other_permission",
  };
  return map[actionType] ?? "other_permission";
}

function defaultRiskForCategory(category) {
  if (category === "deployment_request" || category === "git_operation" || category === "sensitive_command") {
    return "high";
  }
  if (category === "dependency_installation" || category === "file_workspace_access" || category === "other_permission") {
    return "medium";
  }
  return "low";
}

export function createApprovalRequest(store, input) {
  const record = normalizeApprovalRecord({ ...input, status: APPROVAL_STATES.PENDING });
  const existing = store?.approvals ?? [];

  // Prevent duplicate identical pending approval requests.
  const dup = existing.find(
    (a) =>
      a.status === APPROVAL_STATES.PENDING &&
      a.project_id === record.project_id &&
      a.requesting_agent_id === record.requesting_agent_id &&
      a.action_fingerprint === record.action_fingerprint,
  );
  if (dup) {
    return { created: false, duplicate: true, approval: dup, store };
  }

  return {
    created: true,
    duplicate: false,
    approval: record,
    store: {
      ...store,
      approvals: [record, ...existing],
    },
  };
}

/**
 * Records a human decision on a pending approval request.
 * Enforces:
 * - No duplicate approval / replay (only pending requests can be decided).
 * - Expiry check (expired requests are transitioned to `expired` and refused).
 * - Session match check when `expectedSessionId` is provided.
 * - Fingerprint match check when `expectedFingerprint` is provided (material change requires a new request).
 * - Clearly separates `decision` from `execution_outcome`.
 */
export function decideApprovalRequest(
  store,
  approvalId,
  {
    decision,
    feedback = "",
    decisionMaker = "product-owner",
    expectedSessionId = null,
    expectedFingerprint = null,
    expectedRevision = null,
    expectedProjectId = null,
    nowMs = Date.now(),
  } = {},
) {
  const allowedDecisions = new Set([
    APPROVAL_STATES.APPROVED,
    APPROVAL_STATES.REJECTED,
    APPROVAL_STATES.CHANGES_REQUESTED,
    APPROVAL_STATES.CANCELLED,
  ]);
  if (!allowedDecisions.has(decision)) {
    return {
      ok: false,
      error: `Invalid decision "${decision}". Allowed: approved, rejected, changes_requested, cancelled.`,
      store,
    };
  }

  const list = store?.approvals ?? [];
  const target = list.find((a) => a.approval_id === approvalId);
  if (!target) {
    return { ok: false, error: `Approval ${approvalId} not found.`, store };
  }
  if (target.status !== APPROVAL_STATES.PENDING) {
    return {
      ok: false,
      error: `Approval ${approvalId} is already "${target.status}" and cannot be replayed.`,
      store,
    };
  }

  if (target.expires_at) {
    const expMs = Date.parse(target.expires_at);
    if (Number.isFinite(expMs) && nowMs > expMs) {
      const expiredStore = {
        ...store,
        approvals: list.map((a) =>
          a.approval_id === approvalId
            ? {
                ...a,
                status: APPROVAL_STATES.EXPIRED,
                execution_outcome: "not_executed",
                execution_notes: "Approval request expired before decision.",
              }
            : a,
        ),
      };
      return {
        ok: false,
        expired: true,
        error: `Approval ${approvalId} expired at ${target.expires_at}. A new request is required.`,
        store: expiredStore,
      };
    }
  }

  if (expectedSessionId && target.session_id && expectedSessionId !== target.session_id) {
    return {
      ok: false,
      error: `Session mismatch: approval ${approvalId} belongs to ${target.session_id}, not ${expectedSessionId}.`,
      store,
    };
  }

  if (expectedFingerprint && expectedFingerprint !== target.action_fingerprint) {
    return {
      ok: false,
      error: `Action/scope changed materially since approval ${approvalId} was requested. A new approval request is required.`,
      store,
    };
  }

  if (expectedProjectId && target.project_id && expectedProjectId !== target.project_id) {
    return {
      ok: false,
      error: `Workspace mismatch: approval ${approvalId} belongs to "${target.project_id}", not "${expectedProjectId}".`,
      store,
    };
  }

  if (
    expectedRevision !== null &&
    target.implementation_revision !== null &&
    Number(expectedRevision) !== Number(target.implementation_revision)
  ) {
    const staleStore = {
      ...store,
      approvals: list.map((a) =>
        a.approval_id === approvalId
          ? {
              ...a,
              status: APPROVAL_STATES.EXPIRED,
              execution_outcome: "not_executed",
              execution_notes: `Stale approval: requested for revision #${target.implementation_revision}, current revision is #${expectedRevision}.`,
            }
          : a,
      ),
    };
    return {
      ok: false,
      stale: true,
      error: `Implementation revision changed (#${target.implementation_revision} -> #${expectedRevision}). Renewed QA review and a new approval request are required.`,
      store: staleStore,
    };
  }

  const nowIso = new Date(nowMs).toISOString();
  const nextOutcome =
    decision === APPROVAL_STATES.APPROVED
      ? target.native_handoff_required
        ? "handoff_required"
        : "pending"
      : "not_executed";

  const updated = {
    ...target,
    status: decision,
    decision,
    decision_at: nowIso,
    decision_maker: decisionMaker,
    decision_feedback: feedback ? redactSensitive(feedback) : null,
    execution_outcome: nextOutcome,
  };

  return {
    ok: true,
    approval: updated,
    store: {
      ...store,
      approvals: list.map((a) => (a.approval_id === approvalId ? updated : a)),
    },
  };
}

/**
 * Records the actual execution outcome after an approved action runs (or fails).
 * Prevents marking rejected/cancelled/expired approvals as executed.
 */
export function recordApprovalExecutionOutcome(store, approvalId, outcome, notes = "") {
  if (outcome !== "executed" && outcome !== "failed") {
    return { ok: false, error: "Execution outcome must be 'executed' or 'failed'.", store };
  }
  const list = store?.approvals ?? [];
  const target = list.find((a) => a.approval_id === approvalId);
  if (!target) {
    return { ok: false, error: `Approval ${approvalId} not found.`, store };
  }
  if (target.status !== APPROVAL_STATES.APPROVED) {
    return {
      ok: false,
      error: `Cannot record execution outcome for approval in state "${target.status}" (must be "approved").`,
      store,
    };
  }
  const updated = {
    ...target,
    status: outcome === "executed" ? APPROVAL_STATES.EXECUTED : APPROVAL_STATES.FAILED,
    execution_outcome: outcome,
    execution_notes: notes ? redactSensitive(notes) : null,
  };
  return {
    ok: true,
    approval: updated,
    store: {
      ...store,
      approvals: list.map((a) => (a.approval_id === approvalId ? updated : a)),
    },
  };
}

/**
 * Reconciles pending approvals after application restart:
 * - Expires requests whose `expires_at` has passed.
 * - Expires provider-managed permission prompts whose live terminal session no longer exists.
 * - Keeps platform workflow and task result approvals intact across restarts.
 */
export function reconcileInterruptedApprovals(store, liveSessionIds = new Set(), nowMs = Date.now()) {
  let changed = false;
  const next = (store?.approvals ?? []).map((a) => {
    if (a.status !== APPROVAL_STATES.PENDING) return a;
    if (a.expires_at && Number.isFinite(Date.parse(a.expires_at)) && nowMs > Date.parse(a.expires_at)) {
      changed = true;
      return {
        ...a,
        status: APPROVAL_STATES.EXPIRED,
        execution_outcome: "not_executed",
        execution_notes: "Expired during restart reconciliation.",
      };
    }
    if (
      a.governance_type === GOVERNANCE_TYPES.PROVIDER_PERMISSION &&
      a.session_id &&
      liveSessionIds &&
      !liveSessionIds.has(a.session_id)
    ) {
      changed = true;
      return {
        ...a,
        status: APPROVAL_STATES.EXPIRED,
        execution_outcome: "not_executed",
        execution_notes: `Original terminal session ${a.session_id} ended before permission was resolved.`,
      };
    }
    return a;
  });
  return { changed, store: changed ? { ...store, approvals: next } : store };
}

export function filterApprovals(approvals, filters = {}) {
  const todayStr = new Date().toISOString().slice(0, 10);
  return (approvals ?? []).filter((a) => {
    if (filters.project_id && filters.project_id !== "all" && a.project_id !== filters.project_id) {
      return false;
    }
    if (filters.agent_id && filters.agent_id !== "all" && a.requesting_agent_id !== filters.agent_id) {
      return false;
    }
    if (filters.category && filters.category !== "all" && a.category !== filters.category) {
      return false;
    }
    if (filters.status && filters.status !== "all" && a.status !== filters.status) {
      return false;
    }
    if (filters.date === "today" && !String(a.created_at ?? "").startsWith(todayStr)) {
      return false;
    }
    return true;
  });
}

export function getPendingApprovalCount(store, projectId = null) {
  return (store?.approvals ?? []).filter((a) => {
    if (a.status !== APPROVAL_STATES.PENDING) return false;
    if (projectId && projectId !== "all" && a.project_id !== projectId) return false;
    return true;
  }).length;
}
