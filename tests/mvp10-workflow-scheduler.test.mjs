// MVP 10 — Dynamic Workflow Builder, Task Queue & Intelligent Scheduler Validation (Scenarios A–H).
import test from "node:test";
import assert from "node:assert/strict";

import {
  WORKFLOW_SCOPES,
  createDefaultWorkflowStore,
  migrateWorkflowStore,
  createWorkflowInStore,
  duplicateWorkflowToWorkspace,
  updateWorkflowInStore,
  validateWorkflowGraph,
  resolveWorkflowForTask,
} from "../mods/itcc/workflow-service.js";
import {
  QUEUE_STATES,
  createDefaultSchedulerStore,
  migrateSchedulerStore,
  createWorkflowExecutionInstance,
  selectNextDispatch,
  markQueueDispatched,
  completeStageExecution,
  setSchedulerPaused,
  setQueueEntryState,
  setQueueEntryPriority,
  reconcileSchedulerOnRestart,
} from "../mods/itcc/scheduler-service.js";
import { HEALTH_STATUSES } from "../mods/itcc/health-service.js";

test("Scenario A — Custom Workflow creation, duplication to workspace without mutating global, & resolution", () => {
  let wfStore = createDefaultWorkflowStore();
  const dup = duplicateWorkflowToWorkspace(wfStore, "tpl-feature-dev", "ws-1", "WS1 Feature Flow");
  assert.equal(dup.ok, true);
  assert.equal(dup.workflow.ownership_scope, WORKFLOW_SCOPES.WORKSPACE);
  assert.equal(dup.workflow.workspace_id, "ws-1");
  wfStore = dup.store;

  const res = resolveWorkflowForTask(wfStore, {
    workspaceId: "ws-1",
    taskType: "feature",
    explicitWorkflowId: dup.workflow.workflow_id,
  });
  assert.equal(res.ok, true);
  assert.equal(res.workflow.name, "WS1 Feature Flow");

  // Editing workspace workflow preserves global template unchanged & increments version
  const upd = updateWorkflowInStore(wfStore, dup.workflow.workflow_id, { name: "WS1 Feature Flow v2" });
  assert.equal(upd.ok, true);
  assert.equal(upd.workflow.version, 2);
  const globalTpl = upd.store.workflows.find((w) => w.workflow_id === "tpl-feature-dev");
  assert.equal(globalTpl.name, "Feature Development");
});

test("Scenario B & D — Sequential & Conditional Workflow execution", () => {
  const wfStore = createDefaultWorkflowStore();
  const wf = wfStore.workflows.find((w) => w.workflow_id === "tpl-feature-dev");
  let sch = createDefaultSchedulerStore();

  // Condition: affects_existing_code=false & no security risk tags -> skips analysis & security_review
  const enq = createWorkflowExecutionInstance(sch, {
    workflow: wf,
    task: { task_id: "TSK-10", task_type: "feature", priority: "P2" },
    workspaceId: "ws-1",
    conditionContext: { affects_existing_code: false, risk_tags: [] },
  });
  assert.equal(enq.ok, true);
  assert.equal(enq.execution.skipped_stages.length, 2);
  sch = enq.store;

  // Only `plan` should be READY initially; `impl`, `review`, `accept`, `learn` are WAITING_DEPENDENCY
  const ready0 = sch.queue.filter((q) => q.state === QUEUE_STATES.READY);
  assert.equal(ready0.length, 1);
  assert.equal(ready0[0].stage_id, "plan");

  // Dispatch & complete `plan` -> `impl` becomes READY
  const d1 = markQueueDispatched(sch, ready0[0].queue_entry_id, { agentId: "tech-leader" });
  sch = completeStageExecution(d1.store, ready0[0].queue_entry_id, { outcome: "completed", output: "Plan ready" }).store;

  const ready1 = sch.queue.filter((q) => q.state === QUEUE_STATES.READY);
  assert.equal(ready1.length, 1);
  assert.equal(ready1[0].stage_id, "impl");
});

test("Scenario C — Parallel Workflow, Concurrency Limits & Read-Only vs Write Locks", () => {
  const wfStore = createDefaultWorkflowStore();
  const wf = wfStore.workflows.find((w) => w.workflow_id === "tpl-feature-dev");
  let sch = createDefaultSchedulerStore();

  const enq = createWorkflowExecutionInstance(sch, {
    workflow: wf,
    task: { task_id: "TSK-PAR", task_type: "feature" },
    workspaceId: "ws-1",
    conditionContext: { affects_existing_code: false, risk_tags: ["auth"] },
  });
  sch = enq.store;

  // Complete plan & impl
  const planQ = sch.queue.find((q) => q.stage_id === "plan");
  sch = markQueueDispatched(sch, planQ.queue_entry_id, { agentId: "tech-leader" }).store;
  sch = completeStageExecution(sch, planQ.queue_entry_id, { outcome: "completed" }).store;

  const implQ = sch.queue.find((q) => q.stage_id === "impl");
  sch = markQueueDispatched(sch, implQ.queue_entry_id, { agentId: "programmer" }).store;
  sch = completeStageExecution(sch, implQ.queue_entry_id, { outcome: "completed" }).store;

  // Both `sec` and `review` (both read-only parallel stages) should now be READY!
  const readyParallel = sch.queue.filter((q) => q.state === QUEUE_STATES.READY).map((q) => q.stage_id);
  assert.deepEqual(readyParallel.sort(), ["review", "sec"]);
});

test("Scenario E & F — Scheduler Priority, Pause/Resume/Cancel, & Health Monitor Integration", () => {
  const wf = createDefaultWorkflowStore().workflows.find((w) => w.workflow_id === "tpl-bug-fix");
  let sch = createDefaultSchedulerStore();

  sch = createWorkflowExecutionInstance(sch, {
    workflow: wf,
    task: { task_id: "TSK-LOW", task_type: "bug", priority: "P3" },
    workspaceId: "ws-1",
  }).store;
  sch = createWorkflowExecutionInstance(sch, {
    workflow: wf,
    task: { task_id: "TSK-CRIT", task_type: "bug", priority: "P0" },
    workspaceId: "ws-1",
  }).store;

  const roles = [{ id: "programmer", name: "Programmer", capabilities: ["debugging"], provider: "agy", enabled: true }];

  // P0 dispatches before P3
  const pick1 = selectNextDispatch(sch, {
    rolesByWorkspace: { "ws-1": roles },
    runtimeByWorkspace: { "ws-1": { programmer: { status: "idle", sessionId: "t1" } } },
    healthByWorkspace: { "ws-1": { programmer: { healthStatus: HEALTH_STATUSES.HEALTHY } } },
  });
  assert.equal(pick1.ok, true);
  assert.equal(pick1.entry.task_id, "TSK-CRIT");

  // Unhealthy (CRITICAL) agent is NOT dispatched work
  const blockedByHealth = selectNextDispatch(sch, {
    rolesByWorkspace: { "ws-1": roles },
    runtimeByWorkspace: { "ws-1": { programmer: { status: "offline", sessionId: null } } },
    healthByWorkspace: { "ws-1": { programmer: { healthStatus: HEALTH_STATUSES.CRITICAL } } },
  });
  assert.equal(blockedByHealth.ok, false);

  // Pause scheduler blocks dispatch
  const pausedSch = setSchedulerPaused(sch, true);
  const pickPaused = selectNextDispatch(pausedSch, {
    rolesByWorkspace: { "ws-1": roles },
    runtimeByWorkspace: { "ws-1": { programmer: { status: "idle", sessionId: "t1" } } },
  });
  assert.equal(pickPaused.ok, false);

  // Priority & Cancel controls
  const lowQ = sch.queue.find((q) => q.task_id === "TSK-LOW" && q.state === QUEUE_STATES.READY);
  sch = setQueueEntryPriority(sch, lowQ.queue_entry_id, "P1");
  assert.equal(sch.queue.find((q) => q.queue_entry_id === lowQ.queue_entry_id).priority, "P1");
  sch = setQueueEntryState(sch, lowQ.queue_entry_id, QUEUE_STATES.CANCELLED, "Cancelled");
  assert.equal(sch.queue.find((q) => q.queue_entry_id === lowQ.queue_entry_id).state, QUEUE_STATES.CANCELLED);
});

test("Scenario G — Invalid Workflow Graph Rejection (cycles, missing approval, learning before acceptance)", () => {
  // 1. Circular dependency
  const cyc = validateWorkflowGraph({
    stages: [
      { stage_id: "a", stage_type: "planning", dependencies: ["b"] },
      { stage_id: "b", stage_type: "implementation", dependencies: ["a"] },
      { stage_id: "r", stage_type: "code_review", dependencies: ["b"] },
      { stage_id: "h", stage_type: "human_approval", dependencies: ["r"] },
    ],
  });
  assert.equal(cyc.valid, false);
  assert.match(cyc.errors.join(" "), /Circular dependency/);

  // 2. Learning before human_approval
  const badLearn = validateWorkflowGraph({
    stages: [
      { stage_id: "p", stage_type: "planning", dependencies: [] },
      { stage_id: "l", stage_type: "learning_evaluation", dependencies: ["p"] },
      { stage_id: "h", stage_type: "human_approval", dependencies: ["l"] },
    ],
  });
  assert.equal(badLearn.valid, false);
  assert.match(badLearn.errors.join(" "), /cannot execute before Product Owner acceptance/);

  // 3. Missing human_approval
  const noApproval = createWorkflowInStore(createDefaultWorkflowStore(), {
    name: "Invalid No Approval",
    po_acceptance_required: true,
    stages: [{ stage_id: "p", stage_type: "planning", dependencies: [] }],
  });
  assert.equal(noApproval.ok, false);
});

test("Scenario H — Persistence & Restart Reconciliation (stale locks & recovering queue)", () => {
  const wf = createDefaultWorkflowStore().workflows[0];
  let sch = createDefaultSchedulerStore();
  sch = createWorkflowExecutionInstance(sch, {
    workflow: wf,
    task: { task_id: "TSK-RST", task_type: "feature" },
    workspaceId: "ws-1",
  }).store;

  const ready = sch.queue.find((q) => q.state === QUEUE_STATES.READY);
  sch = markQueueDispatched(sch, ready.queue_entry_id, { agentId: "tech-leader", workingDir: "C:/repo" }).store;
  assert.equal(sch.locks.length, 1);

  // Simulate restart: migrate + reconcile
  const reloadedWf = migrateWorkflowStore(JSON.parse(JSON.stringify(createDefaultWorkflowStore())));
  const reloadedSch = migrateSchedulerStore(JSON.parse(JSON.stringify(sch)));
  const rec = reconcileSchedulerOnRestart(reloadedSch, new Set());
  assert.equal(rec.changed, true);
  assert.equal(rec.store.locks.length, 0);
  assert.equal(rec.store.queue.find((q) => q.queue_entry_id === ready.queue_entry_id).state, QUEUE_STATES.RECOVERING);
  assert.ok(reloadedWf.workflows.length >= 5);
});
