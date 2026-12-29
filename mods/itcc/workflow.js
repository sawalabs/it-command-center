// MVP 3 — Kanban Workflow State Machine & Dependency Validation.

export const TASK_STATUSES = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "awaiting_approval",
  "done",
  "blocked",
  "cancelled",
];

export const BOARD_COLUMNS = [
  { id: "backlog", label: "BACKLOG" },
  { id: "todo", label: "TO DO" },
  { id: "in_progress", label: "IN PROGRESS" },
  { id: "in_review", label: "IN REVIEW" },
  { id: "awaiting_approval", label: "APPROVAL" },
  { id: "done", label: "DONE" },
];

export const TASK_TYPES = ["feature", "bug", "refactor", "review", "infra", "docs"];
export const TASK_PRIORITIES = ["P1", "P2", "P3"];

export const VALID_TRANSITIONS = {
  backlog: ["todo", "blocked", "cancelled"],
  todo: ["in_progress", "backlog", "blocked", "cancelled"],
  in_progress: ["in_review", "awaiting_approval", "blocked", "todo", "cancelled"],
  in_review: ["awaiting_approval", "done", "in_progress", "todo", "blocked", "cancelled"],
  awaiting_approval: ["done", "in_progress", "todo", "blocked", "cancelled"],
  blocked: ["todo", "in_progress", "in_review", "backlog", "cancelled"],
  done: ["todo", "in_progress"], // explicit reopen
  cancelled: ["backlog", "todo"], // explicit reopen
};

export function isValidTransition(fromStatus, toStatus) {
  if (fromStatus === toStatus) return true;
  const allowed = VALID_TRANSITIONS[fromStatus] ?? [];
  return allowed.includes(toStatus);
}

/**
 * Checks whether adding `dependencies` to `taskId` would introduce a cycle (A -> ... -> A).
 */
export function hasCircularDependency(tasks, taskId, candidateDeps = []) {
  const byId = new Map((tasks ?? []).map((t) => [t.task_id, t]));
  const visited = new Set();

  function dfs(currentId) {
    if (currentId === taskId) return true;
    if (visited.has(currentId)) return false;
    visited.add(currentId);
    const node = byId.get(currentId);
    for (const dep of node?.dependencies ?? []) {
      if (dfs(dep)) return true;
    }
    return false;
  }

  for (const depId of candidateDeps) {
    if (depId === taskId) return true;
    if (dfs(depId)) return true;
  }
  return false;
}

/**
 * Returns dependency task IDs that have not yet reached `done`.
 */
export function getUnmetDependencies(tasks, task) {
  const deps = task?.dependencies ?? [];
  if (deps.length === 0) return [];
  const byId = new Map((tasks ?? []).map((t) => [t.task_id, t]));
  return deps.filter((id) => byId.get(id)?.status !== "done");
}

/**
 * Enforces that a task cannot start before all dependencies are `done`.
 */
export function canStartTask(tasks, task) {
  if (!task) return { ok: false, reason: "Task not found." };
  if (task.archived) return { ok: false, reason: "Archived tasks cannot be started." };
  const unmet = getUnmetDependencies(tasks, task);
  if (unmet.length > 0) {
    return {
      ok: false,
      reason: `Blocked by unmet dependencies: ${unmet.join(", ")}.`,
      unmet,
    };
  }
  return { ok: true, reason: null, unmet: [] };
}

/**
 * Enforces Section 5 completion gate:
 * A task is NEVER completed merely because its agent became idle.
 * Requires a recorded execution_result, passing review (if reviewer assigned or in_review),
 * and explicit Product Owner approval (if approval is pending/required).
 */
export function canCompleteTask(task) {
  if (!task) return { ok: false, reason: "Task not found." };
  if (!task.execution_result || !String(task.execution_result).trim()) {
    return {
      ok: false,
      reason: "Cannot mark Done without a recorded execution result (idle agent is not completion).",
    };
  }
  if (task.review_status === "changes_requested" || task.review_status === "blocked") {
    return {
      ok: false,
      reason: `Cannot mark Done while review status is "${task.review_status}".`,
    };
  }
  if (task.reviewer && task.review_status !== "passed") {
    return {
      ok: false,
      reason: `Review by ${task.reviewer} must pass before marking Done.`,
    };
  }
  if (task.approval_status === "pending" || task.approval_status === "rejected") {
    return {
      ok: false,
      reason: `Product Owner approval is "${task.approval_status}"; explicit approval is required before Done.`,
    };
  }
  if (task.status === "awaiting_approval" && task.approval_status !== "approved") {
    return {
      ok: false,
      reason: "Task is Awaiting Approval and requires explicit Product Owner approval before Done.",
    };
  }
  return { ok: true, reason: null };
}
