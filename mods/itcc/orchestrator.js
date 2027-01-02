// Agent Orchestration Engine: structured tasks, dependency enforcement,
// file-overlap protection, anti-recursion, timeout/cancellation, and approval gates.

import { requiresHumanApproval, redactSensitive } from "./security.js";
import { EVIDENCE_TYPES } from "./activity.js";
import {
  APPROVAL_STATES,
  createApprovalRequest as createCentralApprovalRequest,
  decideApprovalRequest as decideCentralApprovalRequest,
  normalizeApprovalRecord,
} from "./approval-service.js";

export const MAX_DELEGATION_DEPTH = 3;
export const DEFAULT_TASK_TIMEOUT_MS = 15 * 60 * 1000;

let taskCounter = 0;
let approvalCounter = 0;

export function createTaskId(ts = Date.now()) {
  taskCounter = (taskCounter + 1) % 10000;
  return `task-${ts.toString(36)}-${String(taskCounter).padStart(4, "0")}`;
}

export function createApprovalId(ts = Date.now()) {
  approvalCounter = (approvalCounter + 1) % 10000;
  return `apr-${ts.toString(36)}-${String(approvalCounter).padStart(4, "0")}`;
}

function normalizePath(p) {
  return String(p ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .toLowerCase();
}

/**
 * Prevents concurrent edits to the same files unless tasks run in distinct worktrees.
 */
export function detectFileOverlap(tasks, candidateFiles = [], candidateWorktree = "") {
  const wanted = new Set(candidateFiles.map(normalizePath).filter(Boolean));
  if (wanted.size === 0) return { overlap: false, conflicts: [] };

  const candWt = normalizePath(candidateWorktree);
  const conflicts = [];

  for (const t of tasks ?? []) {
    if (t.status !== "in_progress" && t.status !== "assigned") continue;
    const taskWt = normalizePath(t.worktree_path);
    // Separate worktrees (or main repo vs. dedicated worktree) isolate file modifications safely.
    if ((candWt || taskWt) && candWt !== taskWt) continue;

    for (const f of t.owned_files ?? []) {
      const nf = normalizePath(f);
      if (wanted.has(nf)) {
        conflicts.push({ file: f, task_id: t.task_id, agent_id: t.assigned_to });
      }
    }
  }

  return { overlap: conflicts.length > 0, conflicts };
}

/**
 * Checks whether all task dependencies have reached `completed`.
 */
export function checkDependenciesMet(tasks, dependsOn = []) {
  if (!Array.isArray(dependsOn) || dependsOn.length === 0) {
    return { met: true, unmet: [] };
  }
  const byId = new Map((tasks ?? []).map((t) => [t.task_id, t]));
  const unmet = dependsOn.filter((depId) => byId.get(depId)?.status !== "completed");
  return { met: unmet.length === 0, unmet };
}

/**
 * Creates a structured orchestration task record with safety guards.
 */
export function createOrchestrationTask(tasks, input) {
  const assignedBy = String(input.assigned_by ?? "tech-leader");
  const assignedTo = String(input.assigned_to ?? "programmer");
  const depth = Number.isFinite(input.delegation_depth) ? input.delegation_depth : 1;

  if (assignedBy === assignedTo) {
    return {
      ok: false,
      error: "Self-delegation is disallowed to prevent uncontrolled delegation loops.",
    };
  }
  if (depth > MAX_DELEGATION_DEPTH) {
    return {
      ok: false,
      error: `Delegation depth ${depth} exceeds limit (${MAX_DELEGATION_DEPTH}).`,
    };
  }

  const overlap = detectFileOverlap(tasks, input.owned_files ?? [], input.worktree_path ?? "");
  if (overlap.overlap) {
    const names = overlap.conflicts.map((c) => `${c.file} (${c.task_id})`).join(", ");
    return {
      ok: false,
      error: `Overlapping file ownership blocked: ${names}. Use a separate Git worktree or wait for completion.`,
    };
  }

  const depCheck = checkDependenciesMet(tasks, input.depends_on ?? []);
  const nowIso = new Date().toISOString();
  const task = {
    task_id: input.task_id ?? createTaskId(),
    project_id: String(input.project_id ?? "default"),
    title: redactSensitive(input.title ?? "Untitled task"),
    objective: redactSensitive(input.objective ?? input.title ?? ""),
    acceptance_criteria: Array.isArray(input.acceptance_criteria)
      ? input.acceptance_criteria.map(redactSensitive)
      : [],
    assigned_by: assignedBy,
    assigned_to: assignedTo,
    depends_on: Array.isArray(input.depends_on) ? [...input.depends_on] : [],
    owned_files: Array.isArray(input.owned_files) ? [...input.owned_files] : [],
    worktree_path: input.worktree_path ? String(input.worktree_path) : "",
    status: depCheck.met ? "assigned" : "blocked_dependency",
    started_at: nowIso,
    completed_at: null,
    timeout_ms: Number.isFinite(input.timeout_ms) ? input.timeout_ms : DEFAULT_TASK_TIMEOUT_MS,
    current_activity: depCheck.met
      ? `Delegated to ${assignedTo}`
      : `Waiting on dependencies: ${depCheck.unmet.join(", ")}`,
    reported_progress: "0%",
    blocker: depCheck.met ? null : `Unmet dependencies: ${depCheck.unmet.join(", ")}`,
    result_summary: null,
    delegation_depth: depth,
  };

  return { ok: true, task, tasks: [task, ...(tasks ?? [])] };
}

export function updateTaskState(tasks, taskId, patch) {
  return (tasks ?? []).map((t) => {
    if (t.task_id !== taskId) return t;
    const next = { ...t, ...patch };
    if (patch.status === "completed" || patch.status === "failed" || patch.status === "cancelled") {
      next.completed_at = next.completed_at ?? new Date().toISOString();
    }
    return next;
  });
}

export function cancelTask(tasks, taskId, reason = "Cancelled by user") {
  return updateTaskState(tasks, taskId, {
    status: "cancelled",
    blocker: redactSensitive(reason),
    current_activity: "Cancelled",
  });
}

/**
 * Checks active tasks for timeouts and marks timed-out tasks cleanly.
 */
export function evaluateTaskTimeouts(tasks, nowMs = Date.now()) {
  const timedOut = [];
  const nextTasks = (tasks ?? []).map((t) => {
    if (t.status !== "assigned" && t.status !== "in_progress") return t;
    const startMs = Date.parse(t.started_at);
    if (!Number.isFinite(startMs)) return t;
    if (nowMs - startMs > (t.timeout_ms ?? DEFAULT_TASK_TIMEOUT_MS)) {
      timedOut.push(t.task_id);
      return {
        ...t,
        status: "failed",
        blocker: "Task timed out before completion.",
        current_activity: "Timed out",
        completed_at: new Date(nowMs).toISOString(),
      };
    }
    return t;
  });
  return { timedOut, tasks: nextTasks };
}

function attachLegacyApprovalFields(record, source = {}) {
  return {
    ...record,
    agent_id: source.agent_id ?? record.requesting_agent_id,
    action_type: source.action_type ?? record.category,
    summary: source.summary ?? record.requested_action,
    requested_at: source.requested_at ?? record.created_at,
    decided_at: record.decision_at ?? source.decided_at ?? null,
    decided_by: record.decision_maker ?? source.decided_by ?? null,
  };
}

/**
 * Enforces human approval for consequential actions — cannot be silently bypassed.
 * Delegates to central approval-service for unified deduplication, fingerprinting, and validation.
 */
export function requestHumanApproval(approvals, input) {
  const actionType = String(input.action_type ?? "permission_escalation");
  if (!requiresHumanApproval(actionType)) {
    return { required: false, approval: null, approvals: approvals ?? [] };
  }
  const summary = redactSensitive(input.summary ?? `Approval required for ${actionType}`);
  const agentId = String(input.agent_id ?? input.requesting_agent_id ?? "tech-leader");
  const normalizedList = (approvals ?? []).map((a) => attachLegacyApprovalFields(normalizeApprovalRecord(a), a));
  const res = createCentralApprovalRequest(
    { approvals: normalizedList },
    {
      ...input,
      approval_id: input.approval_id ?? createApprovalId(),
      project_id: String(input.project_id ?? "default"),
      requesting_agent_id: agentId,
      agent_id: agentId,
      task_id: input.task_id ? String(input.task_id) : null,
      action_type: actionType,
      summary,
      requested_action: input.requested_action ?? summary,
      description: input.description ?? summary,
    },
  );
  const enriched = attachLegacyApprovalFields(res.approval, {
    agent_id: agentId,
    action_type: actionType,
    summary,
  });
  const nextApprovals = res.store.approvals.map((a) =>
    a.approval_id === enriched.approval_id ? enriched : a,
  );
  return {
    required: true,
    duplicate: Boolean(res.duplicate),
    approval: enriched,
    approvals: nextApprovals,
  };
}

export function resolveHumanApproval(approvals, approvalId, decision, decidedBy = "product-owner", options = {}) {
  const normalizedDecision = decision === "denied" ? APPROVAL_STATES.REJECTED : decision;
  const sourceById = new Map((approvals ?? []).map((a) => [a.approval_id, a]));
  const normalizedList = (approvals ?? []).map((a) => attachLegacyApprovalFields(normalizeApprovalRecord(a), a));
  const res = decideCentralApprovalRequest(
    { approvals: normalizedList },
    approvalId,
    {
      decision: normalizedDecision,
      decisionMaker: decidedBy,
      ...options,
    },
  );
  if (!res.ok) {
    return { ok: false, error: res.error, approvals: res.store.approvals };
  }
  const orig = sourceById.get(approvalId) ?? {};
  const enriched = attachLegacyApprovalFields(res.approval, orig);
  const nextApprovals = res.store.approvals.map((a) =>
    a.approval_id === approvalId ? enriched : a,
  );
  return { ok: true, approval: enriched, approvals: nextApprovals };
}

export function getActiveTaskForAgent(tasks, agentId) {
  return (
    (tasks ?? []).find(
      (t) =>
        t.assigned_to === agentId &&
        (t.status === "in_progress" || t.status === "assigned" || t.status === "blocked_dependency"),
    ) ??
    (tasks ?? []).find((t) => t.assigned_to === agentId) ??
    null
  );
}

export function buildTaskActivityEvent(task, eventType, description, executionStatus) {
  return {
    project_id: task.project_id,
    agent_id: task.assigned_to,
    task_id: task.task_id,
    event_type: eventType,
    description,
    execution_status: executionStatus,
    source_reference: `task:${task.task_id}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  };
}
