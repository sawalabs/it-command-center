// MVP 3 — Adapter-Based Task Repository (local persistence adapter; future Trello/GitHub adapters
// can implement the same list/get/save/saveAll contract).

import { SCHEMA_VERSION } from "./storage.js";

const CANONICAL_REVIEW_STATUSES = new Set([
  "none",
  "pending",
  "passed",
  "changes_requested",
  "blocked",
]);

export function normalizeReviewStatus(rawStatus, taskStatus = null, reviewer = null) {
  const norm = String(rawStatus ?? "")
    .trim()
    .toLowerCase();
  if (!norm || norm === "none" || norm === "not_reviewed" || norm === "unreviewed" || norm === "null" || norm === "undefined") {
    return taskStatus === "in_review" && reviewer ? "pending" : "none";
  }
  if (norm === "passed" || norm === "pass" || norm === "approved") {
    return "passed";
  }
  if (norm === "pending" || norm === "pending_review" || norm === "reviewing" || norm === "in_review") {
    return "pending";
  }
  if (norm === "changes_requested" || norm === "revision_requested" || norm === "needs_changes" || norm === "rejected") {
    return "changes_requested";
  }
  if (norm === "blocked" || norm === "failed" || norm === "fail") {
    return "blocked";
  }
  return CANONICAL_REVIEW_STATUSES.has(norm) ? norm : "none";
}

export function createDefaultTasksStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    tasks: [],
  };
}

const CANONICAL_TASK_STATUSES = new Set([
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "awaiting_approval",
  "done",
  "blocked",
  "cancelled",
]);

const TASK_STATUS_ALIASES = {
  pending: "todo",
  queued: "todo",
  open: "todo",
  ready: "todo",
  working: "in_progress",
  active: "in_progress",
  implementing: "in_progress",
  "in-progress": "in_progress",
  review: "in_review",
  reviewing: "in_review",
  "in-review": "in_review",
  approval: "awaiting_approval",
  pending_approval: "awaiting_approval",
  "awaiting-approval": "awaiting_approval",
  completed: "done",
  complete: "done",
  finished: "done",
  closed: "done",
  canceled: "cancelled",
};

export function normalizeTaskStatus(rawStatus) {
  const norm = String(rawStatus ?? "")
    .trim()
    .toLowerCase();
  if (!norm) return "backlog";
  if (CANONICAL_TASK_STATUSES.has(norm)) return norm;
  return TASK_STATUS_ALIASES[norm] ?? "backlog";
}

export function migrateTasksStore(raw) {
  const defaults = createDefaultTasksStore();
  if (!raw || typeof raw !== "object") return defaults;
  const tasks = Array.isArray(raw.tasks)
    ? raw.tasks.map((t) => {
        const status = normalizeTaskStatus(t.status);
        return {
          task_id: String(t.task_id ?? ""),
          project_id: String(t.project_id ?? "default"),
          workspace_id: t.workspace_id ?? null,
          parent_task_id: t.parent_task_id ?? null,
          title: String(t.title ?? "Untitled"),
          description: String(t.description ?? ""),
          acceptance_criteria: Array.isArray(t.acceptance_criteria) ? t.acceptance_criteria : [],
          task_type: String(t.task_type ?? "feature"),
          priority: String(t.priority ?? "P2"),
          status,
          created_by: String(t.created_by ?? "product-owner"),
          assigned_agent: t.assigned_agent ?? null,
          reviewer: t.reviewer ?? null,
          current_executing_agent:
            t.current_executing_agent ??
            (status === "in_review" ? t.reviewer ?? t.assigned_agent ?? null : t.assigned_agent ?? null),
          current_stage:
            t.current_stage ??
            (status === "done"
              ? "completed"
              : status === "in_review"
                ? "review"
                : status === "awaiting_approval"
                  ? "approval"
                  : status === "in_progress"
                    ? "implementation"
                    : status === "blocked"
                      ? "blocked"
                      : status === "cancelled"
                        ? "cancelled"
                        : "planning"),
          dependencies: Array.isArray(t.dependencies) ? t.dependencies : [],
          labels: Array.isArray(t.labels) ? t.labels : [],
          created_at: t.created_at ?? defaults.updatedAt,
          updated_at: t.updated_at ?? defaults.updatedAt,
          assigned_at: t.assigned_at ?? null,
          started_at: t.started_at ?? null,
          completed_at: t.completed_at ?? null,
          due_date: t.due_date ?? null,
          session_id: t.session_id ?? null,
          work_history_ids: Array.isArray(t.work_history_ids) ? t.work_history_ids : [],
          execution_result: t.execution_result ?? null,
          review_result: t.review_result ?? null,
          execution_records: Array.isArray(t.execution_records) ? t.execution_records : [],
          revision_history: Array.isArray(t.revision_history) ? t.revision_history : [],
          review_dispatch_round: Number.isFinite(t.review_dispatch_round) ? t.review_dispatch_round : 0,
          is_standalone_review: Boolean(t.is_standalone_review),
          blocker: t.blocker ?? null,
          review_status: normalizeReviewStatus(t.review_status, status, t.reviewer),
          approval_status: String(t.approval_status ?? "not_required"),
          approval_feedback: t.approval_feedback ?? null,
          archived: Boolean(t.archived),
        };
      })
    : [];

  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    tasks,
  };
}

/**
 * Local persistence adapter implementing the TaskRepository contract.
 */
export class LocalTaskRepository {
  constructor(localStore) {
    this.store = localStore;
  }

  async loadAll() {
    const data = await this.store.load("tasks", migrateTasksStore);
    return data.tasks;
  }

  async listByProject(projectId) {
    const all = await this.loadAll();
    return all.filter((t) => t.project_id === projectId);
  }

  async saveAll(tasks) {
    return this.store.save("tasks", {
      schemaVersion: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      tasks,
    });
  }
}
