// MVP 4 — Central Approval System & Security Guardrails.
// Supports platform-managed workflow approvals, provider-managed execution permissions
// (with explicit Focus Terminal handoff), and task result approvals.
// Prevents replay, duplicate execution, stale/expired approval, session mismatch,
// and action/scope mutation after request creation.

import { redactSensitive } from "./security.js";
import { classifyCommandRisk } from "./security-center-service.js";
import { getProviderCapabilities } from "./providers.js";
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
  SKIPPED: "skipped",
  CHANGES_REQUESTED: "changes_requested",
  CANCELLED: "cancelled",
  EXPIRED: "expired",
  RESOLUTION_UNKNOWN: "resolution_unknown",
  EXECUTED: "executed",
  FAILED: "failed",
};

export const REQUEST_TYPES = {
  COMMAND_EXECUTION: "command_execution",
  FILE_MODIFICATION: "file_modification",
  WORKSPACE_TRUST: "workspace_trust",
  SECURITY_APPROVAL: "security_approval",
  AGENT_RECOVERY: "agent_recovery",
  PRODUCT_ACCEPTANCE: "product_acceptance",
  CLARIFICATION_REQUEST: "clarification_request",
  UNKNOWN_INPUT: "unknown_input",
};

export const REQUEST_TYPE_LABELS = {
  command_execution: "Command Execution Permission",
  file_modification: "File Modification Permission",
  workspace_trust: "Workspace Trust Permission",
  security_approval: "Security Approval",
  agent_recovery: "Agent Recovery Approval",
  product_acceptance: "Product Owner Task Acceptance",
  clarification_request: "Clarification Request",
  unknown_input: "Unknown Input Request",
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

export const RISK_LEVELS = ["low", "medium", "high", "critical", "unknown"];

const VALID_CATEGORIES = new Set(APPROVAL_CATEGORIES);
const VALID_STATES = new Set(Object.values(APPROVAL_STATES));
const VALID_RISKS = new Set(RISK_LEVELS);
const VALID_GOV = new Set(Object.values(GOVERNANCE_TYPES));
const VALID_REQUEST_TYPES = new Set(Object.values(REQUEST_TYPES));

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

/**
 * Extracts structured pending request details from terminal text + runtime metadata.
 * Uses "Unknown" or "Unavailable" when details cannot be reliably obtained.
 * Never fabricates command arguments or treats every input as a command permission.
 */
export function detectPendingTerminalRequest(contextText = "", meta = {}) {
  const raw = redactSensitive(String(contextText ?? "").trim());
  const lower = raw.toLowerCase();
  const workingDir = meta.working_directory
    ? redactSensitive(String(meta.working_directory))
    : "Unavailable";

  if (!raw) {
    return {
      request_type: REQUEST_TYPES.UNKNOWN_INPUT,
      input_kind: AWAITING_INPUT_KINDS.OTHER_INTERACTIVE_INPUT,
      requested_operation: "Unknown",
      command_arguments: "Unavailable",
      working_directory: workingDir,
      detection_confidence: "low",
      is_clarification: false,
    };
  }

  if (/(trust this folder|trust workspace|workspace trust|do you trust the authors)/i.test(lower)) {
    return {
      request_type: REQUEST_TYPES.WORKSPACE_TRUST,
      input_kind: AWAITING_INPUT_KINDS.WORKSPACE_TRUST,
      requested_operation: "Workspace Trust confirmation",
      command_arguments: "Unavailable",
      working_directory: workingDir,
      detection_confidence: "high",
      is_clarification: false,
    };
  }

  if (/(write file|edit file|modify file|delete file|create file|apply patch|overwrite)/i.test(lower)) {
    const fileMatch = raw.match(/(?:write|edit|modify|delete|create|overwrite)\s+(?:file\s+)?([^\s\n]+)/i);
    return {
      request_type: REQUEST_TYPES.FILE_MODIFICATION,
      input_kind: AWAITING_INPUT_KINDS.PERMISSION_APPROVAL,
      requested_operation: fileMatch ? `Modify ${fileMatch[1]}` : "File modification prompt",
      command_arguments: fileMatch?.[1] ?? "Unavailable",
      working_directory: workingDir,
      detection_confidence: fileMatch ? "high" : "medium",
      is_clarification: false,
    };
  }

  const hasPermVerb =
    /(requesting permission for:|run this command\?|yes, run command|yes, and always allow|allow|approve|permission|confirm running|run command|execute|\[y\/n\]|\(y\/n\)|allow once|always allow|deny)/i.test(
      lower,
    );
  const reqPermBlock = raw.match(/Requesting permission for:\s*\r?\n([\s\S]*?)(?:\r?\n\s*Run this command\?|$)/i);
  const reqPermFirstLine = reqPermBlock
    ? reqPermBlock[1]
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !/^\.\.\.\s*\(\d+\s+lines?\s+hidden\)/i.test(l))
        .join(" ")
        .slice(0, 300)
    : null;
  const cmdMatch =
    (reqPermFirstLine ? [null, reqPermFirstLine] : null) ??
    raw.match(/(?:run|execute|command|cmd)\s*:\s*(.+)/i) ??
    raw.match(/^\s*\$\s+(.+)$/m) ??
    raw.match(/\b((?:npm|pnpm|yarn|node|git|cargo|pytest|python|pwsh|powershell|rm|mkdir|cp|mv)\s+[^\n]+)/i);

  if (hasPermVerb || cmdMatch) {
    const fullCmd = cmdMatch ? cmdMatch[1].trim() : "Unknown";
    const parts = fullCmd !== "Unknown" ? fullCmd.split(/\s+/) : [];
    const argsStr = parts.length > 1 ? parts.slice(1).join(" ") : "Unavailable";
    return {
      request_type: REQUEST_TYPES.COMMAND_EXECUTION,
      input_kind: AWAITING_INPUT_KINDS.PERMISSION_APPROVAL,
      requested_operation: fullCmd,
      command_arguments: argsStr,
      working_directory: workingDir,
      detection_confidence: cmdMatch && hasPermVerb ? "high" : "medium",
      is_clarification: false,
    };
  }

  if (/(clarif|which option|would you like|please specify|ambiguous|\?)/i.test(lower)) {
    return {
      request_type: REQUEST_TYPES.CLARIFICATION_REQUEST,
      input_kind: AWAITING_INPUT_KINDS.CLARIFICATION_QUESTION,
      requested_operation: raw.split(/\r?\n/).slice(-1)[0]?.slice(0, 140) || "Clarification needed",
      command_arguments: "Unavailable",
      working_directory: workingDir,
      detection_confidence: "medium",
      is_clarification: true,
    };
  }

  return {
    request_type: REQUEST_TYPES.UNKNOWN_INPUT,
    input_kind: classifyAwaitingInput(raw),
    requested_operation: raw.split(/\r?\n/).slice(-1)[0]?.slice(0, 140) || "Unknown",
    command_arguments: "Unavailable",
    working_directory: workingDir,
    detection_confidence: "low",
    is_clarification: false,
  };
}

/**
 * Classifies approval risk by inspecting operation, arguments, working directory,
 * and workspace boundary. Advisory only; never bypasses native permissions.
 */
export function classifyApprovalRisk({
  request_type,
  category,
  requested_operation,
  command_arguments,
  working_directory,
  workspace_root = null,
} = {}) {
  const op = String(requested_operation ?? "").trim();
  if (!op || op === "Unknown" || op === "Unavailable") {
    if (request_type === REQUEST_TYPES.SECURITY_APPROVAL) {
      return { risk_level: "high", risk_reason: "Security approval requires explicit review." };
    }
    if (request_type === REQUEST_TYPES.PRODUCT_ACCEPTANCE || category === "task_result") {
      return { risk_level: "low", risk_reason: "Product Owner task acceptance gate." };
    }
    return { risk_level: "unknown", risk_reason: "Exact operation could not be extracted." };
  }

  if (request_type === REQUEST_TYPES.PRODUCT_ACCEPTANCE || category === "task_result") {
    return { risk_level: "low", risk_reason: "Product Owner task acceptance gate." };
  }
  if (request_type === REQUEST_TYPES.AGENT_RECOVERY) {
    return { risk_level: "medium", risk_reason: "Agent recovery action affects live session state." };
  }

  const fullCmd =
    command_arguments && command_arguments !== "Unavailable" && !op.includes(command_arguments)
      ? `${op} ${command_arguments}`
      : op;
  const cmdRisk = classifyCommandRisk(fullCmd, {
    workspaceRoot: workspace_root || (working_directory && working_directory !== "Unavailable" ? working_directory : null),
    executionPath: "itcc_controlled",
  });

  return {
    risk_level: VALID_RISKS.has(cmdRisk.risk_level) ? cmdRisk.risk_level : "unknown",
    risk_reason: (cmdRisk.reasons ?? []).join(" ") || "Inspected operation and arguments.",
  };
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

  const requestType = VALID_REQUEST_TYPES.has(input?.request_type)
    ? input.request_type
    : inferRequestType({ category, governance, input_kind: input?.input_kind, source_evidence: input?.source_evidence });
  const requestedOperation = redactSensitive(
    input?.requested_operation ?? input?.command_details ?? input?.requested_action ?? input?.summary ?? "Unknown",
  ) || "Unknown";
  const commandArguments = input?.command_arguments
    ? redactSensitive(String(input.command_arguments))
    : "Unavailable";
  const workingDirectory = input?.working_directory
    ? redactSensitive(String(input.working_directory))
    : "Unavailable";
  const riskEval = input?.risk_reason
    ? { risk_level: VALID_RISKS.has(input?.risk_level) ? input.risk_level : "unknown", risk_reason: redactSensitive(String(input.risk_reason)) }
    : classifyApprovalRisk({
        request_type: requestType,
        category,
        requested_operation: requestedOperation,
        command_arguments: commandArguments,
        working_directory: workingDirectory,
      });
  const risk = VALID_RISKS.has(input?.risk_level) ? input.risk_level : riskEval.risk_level;
  const riskReason = redactSensitive(String(input?.risk_reason ?? riskEval.risk_reason ?? "Unavailable"));

  return {
    approval_id: input?.approval_id ?? createCentralApprovalId(Date.parse(ts) || Date.now()),
    project_id: String(input?.project_id ?? "default"),
    workspace_id: input?.workspace_id ? String(input.workspace_id) : String(input?.project_id ?? "default"),
    component_id: input?.component_id ? String(input.component_id) : null,
    task_id: taskId,
    implementation_revision:
      Number.isFinite(Number(input?.implementation_revision))
        ? Number(input.implementation_revision)
        : null,
    requesting_agent_id: String(input?.requesting_agent_id ?? input?.agent_id ?? "tech-leader"),
    agent_role: String(input?.agent_role ?? input?.requesting_agent_id ?? input?.agent_id ?? "Unknown"),
    provider: String(input?.provider ?? (governance === GOVERNANCE_TYPES.PROVIDER_PERMISSION ? "Unknown" : "itcc_internal")),
    session_id: sessionId,
    category,
    governance_type: governance,
    request_type: requestType,
    input_kind: input?.input_kind ?? null,
    title: redactSensitive(input?.title ?? `Approval: ${category.replace(/_/g, " ")}`),
    description: redactSensitive(input?.description ?? input?.summary ?? ""),
    requested_action: requestedAction,
    requested_operation: requestedOperation,
    command_arguments: commandArguments,
    working_directory: workingDirectory,
    command_details: commandDetails,
    requested_scope: requestedScope,
    affected_resources: Array.isArray(input?.affected_resources)
      ? input.affected_resources.map((r) => redactSensitive(r))
      : [],
    risk_level: risk,
    risk_reason: riskReason,
    detection_confidence: ["high", "medium", "low", "unknown"].includes(input?.detection_confidence)
      ? input.detection_confidence
      : governance === GOVERNANCE_TYPES.PROVIDER_PERMISSION
        ? "medium"
        : "high",
    source_evidence: input?.source_evidence ? redactSensitive(input.source_evidence) : null,
    resolution_evidence: input?.resolution_evidence ? redactSensitive(input.resolution_evidence) : null,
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
    skip_count: Number.isFinite(Number(input?.skip_count)) ? Number(input.skip_count) : 0,
    skipped_at: input?.skipped_at ?? null,
  };
}

function inferRequestType({ category, governance, input_kind, source_evidence }) {
  if (category === "task_result" || governance === GOVERNANCE_TYPES.TASK_RESULT) {
    return REQUEST_TYPES.PRODUCT_ACCEPTANCE;
  }
  if (typeof source_evidence === "string" && source_evidence.startsWith("incident:")) {
    return REQUEST_TYPES.AGENT_RECOVERY;
  }
  if (category === "deployment_request" || category === "git_operation" || category === "sensitive_command") {
    return REQUEST_TYPES.SECURITY_APPROVAL;
  }
  if (input_kind === AWAITING_INPUT_KINDS.WORKSPACE_TRUST) {
    return REQUEST_TYPES.WORKSPACE_TRUST;
  }
  if (input_kind === AWAITING_INPUT_KINDS.CLARIFICATION_QUESTION) {
    return REQUEST_TYPES.CLARIFICATION_REQUEST;
  }
  if (category === "file_workspace_access") {
    return REQUEST_TYPES.FILE_MODIFICATION;
  }
  if (input_kind === AWAITING_INPUT_KINDS.PERMISSION_APPROVAL || category === "dependency_installation") {
    return REQUEST_TYPES.COMMAND_EXECUTION;
  }
  return REQUEST_TYPES.UNKNOWN_INPUT;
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
    decision: rawDecision,
    feedback = "",
    decisionMaker = "product-owner",
    expectedSessionId = null,
    expectedFingerprint = null,
    expectedRevision = null,
    expectedProjectId = null,
    nowMs = Date.now(),
  } = {},
) {
  const decision = rawDecision === "denied" ? APPROVAL_STATES.REJECTED : rawDecision;
  const allowedDecisions = new Set([
    APPROVAL_STATES.APPROVED,
    APPROVAL_STATES.REJECTED,
    APPROVAL_STATES.CHANGES_REQUESTED,
    APPROVAL_STATES.CANCELLED,
  ]);
  if (!allowedDecisions.has(decision)) {
    return {
      ok: false,
      error: `Invalid decision "${rawDecision}". Allowed: approved, rejected, changes_requested, cancelled.`,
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

export function filterApprovals(approvals, filters = {}, nowMs = Date.now()) {
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  return (approvals ?? []).filter((a) => {
    if (filters.tab && filters.tab !== "all") {
      if (filters.tab === "permissions") {
        if (
          a.request_type !== REQUEST_TYPES.COMMAND_EXECUTION &&
          a.request_type !== REQUEST_TYPES.FILE_MODIFICATION &&
          a.request_type !== REQUEST_TYPES.WORKSPACE_TRUST &&
          a.governance_type !== GOVERNANCE_TYPES.PROVIDER_PERMISSION
        ) {
          return false;
        }
      } else if (filters.tab === "product_acceptance") {
        if (a.request_type !== REQUEST_TYPES.PRODUCT_ACCEPTANCE && a.category !== "task_result") {
          return false;
        }
      } else if (filters.tab === "security") {
        if (a.request_type !== REQUEST_TYPES.SECURITY_APPROVAL && a.risk_level !== "high" && a.risk_level !== "critical") {
          return false;
        }
      } else if (filters.tab === "recovery") {
        if (a.request_type !== REQUEST_TYPES.AGENT_RECOVERY) {
          return false;
        }
      } else if (filters.tab === "history") {
        if (a.status === APPROVAL_STATES.PENDING) {
          return false;
        }
      }
    }
    if (filters.project_id && filters.project_id !== "all" && a.project_id !== filters.project_id && a.workspace_id !== filters.project_id) {
      return false;
    }
    if (filters.agent_id && filters.agent_id !== "all" && a.requesting_agent_id !== filters.agent_id) {
      return false;
    }
    if (filters.provider && filters.provider !== "all" && a.provider !== filters.provider) {
      return false;
    }
    if (filters.request_type && filters.request_type !== "all" && a.request_type !== filters.request_type) {
      return false;
    }
    if (filters.category && filters.category !== "all" && a.category !== filters.category) {
      return false;
    }
    if (filters.risk_level && filters.risk_level !== "all" && a.risk_level !== filters.risk_level) {
      return false;
    }
    if (filters.status && filters.status !== "all" && a.status !== filters.status) {
      return false;
    }
    if (filters.waiting_duration && filters.waiting_duration !== "all") {
      const waitMs = getWaitingDurationMs(a, nowMs);
      if (filters.waiting_duration === "gt_15s" && waitMs < 15_000) return false;
      if (filters.waiting_duration === "gt_60s" && waitMs < 60_000) return false;
      if (filters.waiting_duration === "gt_5m" && waitMs < 300_000) return false;
    }
    if (filters.date === "today" && !String(a.created_at ?? "").startsWith(todayStr)) {
      return false;
    }
    return true;
  });
}

export function getWaitingDurationMs(approval, nowMs = Date.now()) {
  const startMs = Date.parse(approval?.created_at ?? "");
  if (!Number.isFinite(startMs)) return 0;
  const endMs = approval?.decision_at ? Date.parse(approval.decision_at) : nowMs;
  if (!Number.isFinite(endMs)) return Math.max(0, nowMs - startMs);
  return Math.max(0, endMs - startMs);
}

export function formatWaitingDuration(ms) {
  const secs = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const remS = secs % 60;
  if (mins < 60) return `${mins}m ${remS}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

export function supportsDirectApproval(approval) {
  if (!approval) return false;
  if (approval.governance_type === GOVERNANCE_TYPES.PROVIDER_PERMISSION || approval.native_handoff_required) {
    const caps = getProviderCapabilities(approval.provider);
    return Boolean(caps.programmaticApproval);
  }
  return true;
}

export function sortApprovalsForQueue(approvals, mode = "oldest_first") {
  const list = [...(approvals ?? [])];
  const riskOrder = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 };
  list.sort((a, b) => {
    // Skipped items go to the end of the pending queue so user isn't stuck on them.
    const skipDiff = (a.skip_count ?? 0) - (b.skip_count ?? 0);
    if (skipDiff !== 0) return skipDiff;
    if (mode === "highest_risk") {
      const rDiff = (riskOrder[a.risk_level] ?? 4) - (riskOrder[b.risk_level] ?? 4);
      if (rDiff !== 0) return rDiff;
    } else if (mode === "agent") {
      const aDiff = String(a.requesting_agent_id).localeCompare(String(b.requesting_agent_id));
      if (aDiff !== 0) return aDiff;
    }
    return Date.parse(a.created_at ?? "") - Date.parse(b.created_at ?? "");
  });
  return list;
}

export function skipApprovalRequest(store, approvalId, nowMs = Date.now()) {
  const list = store?.approvals ?? [];
  const target = list.find((a) => a.approval_id === approvalId);
  if (!target || target.status !== APPROVAL_STATES.PENDING) {
    return { ok: false, error: "Only pending requests can be skipped.", store };
  }
  const updated = {
    ...target,
    skip_count: (target.skip_count ?? 0) + 1,
    skipped_at: new Date(nowMs).toISOString(),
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
 * Verifies native terminal permission resolution using actual runtime evidence.
 * Never assumes approval solely because terminal status changed.
 */
export function verifyNativeTerminalResolution({
  approval,
  term = null,
  terminalText = "",
  nowMs = Date.now(),
} = {}) {
  if (!approval || approval.status !== APPROVAL_STATES.PENDING) {
    return { resolved: false, nextStatus: approval?.status ?? APPROVAL_STATES.PENDING, evidence: "Not pending." };
  }

  if (!term || term.state !== "live") {
    return {
      resolved: true,
      crashed: true,
      nextStatus: APPROVAL_STATES.EXPIRED,
      evidence: `Session ${approval.session_id ?? "unknown"} is no longer live (${term?.reason ?? "ended"}).`,
    };
  }

  const rawStatus = typeof term.status === "string" ? term.status : term.status?.state ?? null;
  if (rawStatus === "blocked") {
    // Still blocked; check if the operation mutated materially
    if (terminalText && approval.requested_operation && approval.requested_operation !== "Unknown") {
      const detected = detectPendingTerminalRequest(terminalText, { working_directory: approval.working_directory });
      if (
        detected.requested_operation !== "Unknown" &&
        detected.requested_operation !== approval.requested_operation &&
        detected.detection_confidence === "high"
      ) {
        return {
          resolved: true,
          mutated: true,
          nextStatus: APPROVAL_STATES.EXPIRED,
          evidence: `Pending operation changed from "${approval.requested_operation}" to "${detected.requested_operation}".`,
        };
      }
    }
    return { resolved: false, nextStatus: APPROVAL_STATES.PENDING, evidence: "Terminal remains blocked awaiting native input." };
  }

  const lower = String(terminalText ?? "").toLowerCase();
  const promptStillVisible = /(allow once|always allow|\[y\/n\]|\(y\/n\)|confirm running|trust this folder)/i.test(lower);
  const denialObserved = /(permission denied|rejected by user|cancelled by user|user declined|aborted)/i.test(lower);

  if (denialObserved || rawStatus === "error") {
    return {
      resolved: true,
      nextStatus: APPROVAL_STATES.REJECTED,
      evidence: `Native denial or error observed (status=${rawStatus ?? "unknown"}).`,
      decidedAt: new Date(nowMs).toISOString(),
    };
  }

  if ((rawStatus === "working" || rawStatus === "done") && !promptStillVisible) {
    return {
      resolved: true,
      nextStatus: APPROVAL_STATES.APPROVED,
      evidence: `Verified runtime transition to "${rawStatus}" with permission prompt cleared.`,
      decidedAt: new Date(nowMs).toISOString(),
    };
  }

  return {
    resolved: true,
    uncertain: true,
    nextStatus: APPROVAL_STATES.RESOLUTION_UNKNOWN,
    evidence: `Terminal status changed to "${rawStatus ?? "unknown"}" without verifiable approval/rejection confirmation.`,
    decidedAt: new Date(nowMs).toISOString(),
  };
}

export function getPendingApprovalCount(store, projectId = null) {
  return (store?.approvals ?? []).filter((a) => {
    if (a.status !== APPROVAL_STATES.PENDING) return false;
    if (projectId && projectId !== "all" && a.project_id !== projectId && a.workspace_id !== projectId) return false;
    return true;
  }).length;
}
