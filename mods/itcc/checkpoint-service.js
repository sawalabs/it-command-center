// MVP 14 — Task Checkpoints, Change Protection, Agent Handoff & Restart Reconciliation.
// Pure domain logic (unit-tested independently of GPUI/Herdr runtime).

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";
import { buildRecoveryContextBundle } from "./recovery-service.js";
import { reconcileSchedulerOnRestart } from "./scheduler-service.js";

export const CHECKPOINT_EVENTS = [
  "task_assignment",
  "implementation_start",
  "significant_work",
  "before_risky_op",
  "before_qa_review",
  "before_security_review",
  "before_agent_restart",
  "before_handoff",
  "task_interruption",
];

let ckSeq = 0;
function nextCkId(ts = Date.now()) {
  ckSeq = (ckSeq + 1) % 100000;
  return `chk-${ts.toString(36)}-${String(ckSeq).padStart(5, "0")}`;
}

export function createDefaultCheckpointStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    checkpoints: [],
    handoffs: [],
  };
}

export function migrateCheckpointStore(raw) {
  const defaults = createDefaultCheckpointStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    checkpoints: Array.isArray(raw.checkpoints) ? raw.checkpoints.slice(0, 300) : [],
    handoffs: Array.isArray(raw.handoffs) ? raw.handoffs.slice(0, 100) : [],
  };
}

export function createTaskCheckpoint(store, input) {
  const now = new Date().toISOString();
  const evt = CHECKPOINT_EVENTS.includes(input?.event_type) ? input.event_type : "significant_work";
  const record = {
    checkpoint_id: nextCkId(),
    event_type: evt,
    workspace_id: String(input?.workspace_id || "default"),
    component_id: input?.component_id ?? null,
    task_id: String(input?.task_id || ""),
    agent_id: input?.agent_id ?? null,
    workflow_version: input?.workflow_version ?? null,
    workflow_stage: input?.workflow_stage ?? null,
    objective: redactSensitive(String(input?.objective ?? "")),
    completed_work: redactSensitive(String(input?.completed_work ?? "")),
    pending_work: redactSensitive(String(input?.pending_work ?? "")),
    changed_files: normalizeChangedFilePaths(input?.changed_files),
    decisions: Array.isArray(input?.decisions) ? input.decisions.map((d) => redactSensitive(String(d))) : [],
    blockers: Array.isArray(input?.blockers) ? input.blockers.map((b) => redactSensitive(String(b))) : [],
    test_results: input?.test_results ? redactSensitive(String(input.test_results)) : null,
    repo_revision: input?.repo_revision ?? null,
    memory_refs: Array.isArray(input?.memory_refs) ? input.memory_refs.map(String) : [],
    skill_refs: Array.isArray(input?.skill_refs) ? input.skill_refs.map(String) : [],
    runtime_state: input?.runtime_state ?? "unknown",
    created_at: now,
  };

  return {
    ok: true,
    checkpoint: record,
    store: {
      ...store,
      updatedAt: now,
      checkpoints: [record, ...(store?.checkpoints ?? [])].slice(0, 300),
    },
  };
}

function normalizeChangedFilePaths(files = []) {
  return (files ?? [])
    .map((f) => (typeof f === "string" ? f : f?.path ?? f?.file ?? ""))
    .map((s) => String(s).trim())
    .filter(Boolean);
}

/**
 * Non-destructive preview before any restoration, identifying post-checkpoint changes
 * so uncommitted user work is never silently overwritten or discarded.
 */
export function previewCheckpointRestoration(checkpoint, { currentChangedFiles = [] } = {}) {
  if (!checkpoint) return { ok: false, error: "Checkpoint not found." };
  const ckSet = new Set(normalizeChangedFilePaths(checkpoint.changed_files));
  const normalizedCurrent = normalizeChangedFilePaths(currentChangedFiles);
  const postCheckpointFiles = normalizedCurrent.filter((f) => !ckSet.has(f));
  const overlappingFiles = normalizedCurrent.filter((f) => ckSet.has(f));

  return {
    ok: true,
    checkpoint_id: checkpoint.checkpoint_id,
    task_id: checkpoint.task_id,
    checkpoint_files: [...ckSet],
    post_checkpoint_files: postCheckpointFiles,
    overlapping_files: overlappingFiles,
    preserves_uncommitted_user_changes: true,
    requires_authorization_for_destructive_restore: overlappingFiles.length > 0 || postCheckpointFiles.length > 0,
  };
}

/**
 * Prepares a safe Agent Handoff preserving task identity, partial changes, and attribution.
 */
export function prepareAgentHandoff(
  checkpointStore,
  {
    task,
    fromAgentId,
    toAgentId,
    incident = null,
    changedFiles = [],
    approvedMemory = [],
    applicableSkills = [],
  },
) {
  if (!task || !toAgentId) {
    return { ok: false, error: "Task and target agent are required for handoff.", store: checkpointStore };
  }
  const ckRes = createTaskCheckpoint(checkpointStore, {
    event_type: "before_handoff",
    workspace_id: task.workspace_id ?? task.project_id ?? "default",
    component_id: task.component_id ?? null,
    task_id: task.task_id,
    agent_id: fromAgentId,
    objective: task.title,
    completed_work: task.execution_result ?? "",
    pending_work: task.description ?? "",
    changed_files: changedFiles,
    memory_refs: approvedMemory.map((m) => m.memory_id).filter(Boolean),
    skill_refs: applicableSkills.map((s) => s.skill_id).filter(Boolean),
    runtime_state: "handoff_prepared",
  });

  const bundle = buildRecoveryContextBundle({
    task,
    incident,
    originalAssignee: fromAgentId,
    recoveryAssignee: toAgentId,
    approvedMemory,
    applicableSkills,
    partialChanges: changedFiles,
  });

  const handoff = {
    handoff_id: `hnd-${Date.now().toString(36)}`,
    task_id: task.task_id,
    workspace_id: task.workspace_id ?? task.project_id ?? "default",
    from_agent_id: fromAgentId,
    to_agent_id: toAgentId,
    checkpoint_id: ckRes.checkpoint.checkpoint_id,
    timestamp: new Date().toISOString(),
  };

  return {
    ok: true,
    checkpoint: ckRes.checkpoint,
    bundle,
    handoff,
    store: {
      ...ckRes.store,
      handoffs: [handoff, ...(ckRes.store.handoffs ?? [])].slice(0, 100),
    },
  };
}

/**
 * Application restart reconciliation: detects interrupted tasks, missing sessions,
 * and reconciles scheduler queue + stale locks without duplicate dispatches.
 */
export function reconcileAppRestart({
  tasks = [],
  liveSessionIds = new Set(),
  schedulerStore,
} = {}) {
  const interruptedTasks = (tasks ?? []).filter(
    (t) => !t.archived && t.status === "in_progress" && t.session_id && !liveSessionIds.has(t.session_id),
  );
  const schRec = reconcileSchedulerOnRestart(schedulerStore, liveSessionIds);

  return {
    interruptedTasks,
    interruptedCount: interruptedTasks.length,
    schedulerReconciled: schRec.changed,
    schedulerStore: schRec.store,
  };
}
