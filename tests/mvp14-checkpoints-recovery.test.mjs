// MVP 14 — Checkpoint & Task Recovery Enhancement Acceptance Tests (REC-01..REC-14).
import test from "node:test";
import assert from "node:assert/strict";

import {
  createDefaultCheckpointStore,
  migrateCheckpointStore,
  createTaskCheckpoint,
  previewCheckpointRestoration,
  prepareAgentHandoff,
  reconcileAppRestart,
} from "../mods/itcc/checkpoint-service.js";
import {
  QUEUE_STATES,
  createDefaultSchedulerStore,
  createWorkflowExecutionInstance,
  markQueueDispatched,
} from "../mods/itcc/scheduler-service.js";
import { createDefaultWorkflowStore } from "../mods/itcc/workflow-service.js";

test("REC-01..REC-09: Meaningful checkpoints, restoration preview preserving user edits, handoff & restart reconciliation", () => {
  let ckStore = createDefaultCheckpointStore();
  const ck1 = createTaskCheckpoint(ckStore, {
    event_type: "implementation_start",
    workspace_id: "ws-1",
    task_id: "TSK-50",
    agent_id: "programmer",
    objective: "Implement feature X",
    changed_files: ["src/a.js"],
    runtime_state: "working",
  });
  ckStore = ck1.store;

  // Restoration preview detects post-checkpoint user changes and preserves them
  const prev = previewCheckpointRestoration(ck1.checkpoint, {
    currentChangedFiles: ["src/a.js", "src/user-notes.md"],
  });
  assert.equal(prev.ok, true);
  assert.equal(prev.preserves_uncommitted_user_changes, true);
  assert.deepEqual(prev.post_checkpoint_files, ["src/user-notes.md"]);
  assert.equal(prev.requires_authorization_for_destructive_restore, true);

  // Agent handoff from programmer -> programmer-2 preserves task ID & context
  const hnd = prepareAgentHandoff(ckStore, {
    task: {
      task_id: "TSK-50",
      project_id: "WS1",
      workspace_id: "ws-1",
      title: "Implement feature X",
      description: "Build X safely",
      acceptance_criteria: ["Passes unit tests"],
      reviewer_agent: "qa-reviewer",
    },
    fromAgentId: "programmer",
    toAgentId: "programmer-2",
    changedFiles: ["src/a.js"],
    approvedMemory: [{ memory_id: "mem-1", title: "Convention", content: "Pure ESM", scope: "workspace" }],
    applicableSkills: [{ skill_id: "sk-1", name: "Targeted Testing", instructions: "Run tests" }],
  });
  assert.equal(hnd.ok, true);
  assert.equal(hnd.bundle.original_task_id, "TSK-50");
  assert.equal(hnd.bundle.original_assignee, "programmer");
  assert.equal(hnd.bundle.recovery_assignee, "programmer-2");
  assert.equal(hnd.bundle.reviewer_assignee, "qa-reviewer");

  // Restart reconciliation
  const wf = createDefaultWorkflowStore().workflows[0];
  let sch = createWorkflowExecutionInstance(createDefaultSchedulerStore(), {
    workflow: wf,
    task: { task_id: "TSK-50", task_type: "feature" },
    workspaceId: "ws-1",
  }).store;
  const ready = sch.queue.find((q) => q.state === QUEUE_STATES.READY);
  sch = markQueueDispatched(sch, ready.queue_entry_id, { agentId: "programmer", workingDir: "C:/repo" }).store;

  const rec = reconcileAppRestart({
    tasks: [{ task_id: "TSK-50", status: "in_progress", session_id: "dead-ses" }],
    liveSessionIds: new Set(),
    schedulerStore: sch,
  });
  assert.equal(rec.interruptedCount, 1);
  assert.equal(rec.schedulerReconciled, true);
  assert.equal(rec.schedulerStore.locks.length, 0);

  const migrated = migrateCheckpointStore(JSON.parse(JSON.stringify(hnd.store)));
  assert.equal(migrated.checkpoints.length, 2);
  assert.equal(migrated.handoffs.length, 1);
});

test("ITCC-011 — previewCheckpointRestoration normalizes {status, path} objects without [object Object]", () => {
  let ckStore = createDefaultCheckpointStore();
  const ck = createTaskCheckpoint(ckStore, {
    event_type: "significant_work",
    workspace_id: "ws-1",
    task_id: "ITCC-011",
    agent_id: "programmer",
    objective: "Normalize git status objects",
    changed_files: [{ status: "M", path: "mods/itcc/a.js" }],
    runtime_state: "working",
  });
  assert.deepEqual(ck.checkpoint.changed_files, ["mods/itcc/a.js"]);

  const prev = previewCheckpointRestoration(ck.checkpoint, {
    currentChangedFiles: [
      { status: "M", path: "mods/itcc/a.js" },
      { status: "??", path: "mods/itcc/new-file.js" },
      { status: "M", file: "mods/itcc/other.js" },
      "",
      null,
    ],
  });
  assert.equal(prev.ok, true);
  assert.deepEqual(prev.overlapping_files, ["mods/itcc/a.js"]);
  assert.deepEqual(prev.post_checkpoint_files, ["mods/itcc/new-file.js", "mods/itcc/other.js"]);
  assert.equal(prev.post_checkpoint_files.some((f) => f.includes("[object Object]")), false);
});
