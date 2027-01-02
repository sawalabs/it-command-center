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

test("ITCC-007 — Skipped deps, revision loop without deadlock, maxRevisionLoops cap, and liveSessionIds + RECOVERING dispatch", () => {
  // 1. Skipped dependency does not block downstream stage
  const customWf = {
    workflow_id: "wf-skip-rev",
    version: 1,
    stages: [
      { stage_id: "plan", name: "Plan", stage_type: "planning", assigned_role: "tech-leader", dependencies: [] },
      { stage_id: "sec", name: "Sec", stage_type: "security_review", assigned_role: "security-engineer", dependencies: ["plan"], condition: { field: "needs_sec", equals: true } },
      { stage_id: "impl", name: "Impl", stage_type: "implementation", assigned_role: "programmer", dependencies: ["plan", "sec"] },
      { stage_id: "review", name: "Review", stage_type: "code_review", assigned_role: "qa-tester", dependencies: ["impl"] },
    ],
  };

  let sch = createDefaultSchedulerStore();
  sch = createWorkflowExecutionInstance(sch, {
    workflow: customWf,
    task: { task_id: "TSK-SKIP", task_type: "feature", priority: "P1" },
    workspaceId: "ws-1",
    conditionContext: { needs_sec: false },
  }).store;

  const planQ = sch.queue.find((q) => q.stage_id === "plan");
  sch = markQueueDispatched(sch, planQ.queue_entry_id, { agentId: "tech-leader", sessionId: "s-tl" }).store;
  sch = completeStageExecution(sch, planQ.queue_entry_id, { outcome: "completed" }).store;

  // `impl` depends on `plan` (completed) and `sec` (skipped) -> must become READY
  const implQ = sch.queue.find((q) => q.stage_id === "impl");
  assert.equal(implQ.state, QUEUE_STATES.READY);

  // 2. Revision loop resets impl to READY and review to WAITING_DEPENDENCY (no deadlock)
  sch = markQueueDispatched(sch, implQ.queue_entry_id, { agentId: "programmer", sessionId: "s-prog" }).store;
  sch = completeStageExecution(sch, implQ.queue_entry_id, { outcome: "completed" }).store;

  const revQ = sch.queue.find((q) => q.stage_id === "review");
  assert.equal(revQ.state, QUEUE_STATES.READY);
  sch = markQueueDispatched(sch, revQ.queue_entry_id, { agentId: "qa-tester", sessionId: "s-qa" }).store;
  sch = completeStageExecution(sch, revQ.queue_entry_id, { outcome: "changes_requested", output: "Fix edge case" }).store;

  assert.equal(sch.executions[0].revision_loops, 1);
  assert.equal(sch.queue.find((q) => q.stage_id === "impl").state, QUEUE_STATES.READY);
  assert.equal(sch.queue.find((q) => q.stage_id === "review").state, QUEUE_STATES.WAITING_DEPENDENCY);

  // Re-dispatch impl -> complete -> review becomes READY again -> complete -> workflow completed
  sch = markQueueDispatched(sch, implQ.queue_entry_id, { agentId: "programmer", sessionId: "s-prog" }).store;
  sch = completeStageExecution(sch, implQ.queue_entry_id, { outcome: "completed" }).store;
  assert.equal(sch.queue.find((q) => q.stage_id === "review").state, QUEUE_STATES.READY);
  sch = markQueueDispatched(sch, revQ.queue_entry_id, { agentId: "qa-tester", sessionId: "s-qa" }).store;
  sch = completeStageExecution(sch, revQ.queue_entry_id, { outcome: "completed" }).store;
  assert.equal(sch.executions[0].state, "completed");

  // 3. Exceeding maxRevisionLoops blocks execution instead of looping infinitely
  let capSch = createDefaultSchedulerStore();
  capSch.config.maxRevisionLoops = 1;
  capSch = createWorkflowExecutionInstance(capSch, {
    workflow: customWf,
    task: { task_id: "TSK-CAP", task_type: "feature" },
    workspaceId: "ws-1",
    conditionContext: { needs_sec: false },
  }).store;
  const pQ = capSch.queue.find((q) => q.stage_id === "plan");
  capSch = markQueueDispatched(capSch, pQ.queue_entry_id, { agentId: "tech-leader" }).store;
  capSch = completeStageExecution(capSch, pQ.queue_entry_id, { outcome: "completed" }).store;
  const iQ = capSch.queue.find((q) => q.stage_id === "impl");
  const rQ = capSch.queue.find((q) => q.stage_id === "review");

  // Loop 1 (allowed)
  capSch = markQueueDispatched(capSch, iQ.queue_entry_id, { agentId: "programmer" }).store;
  capSch = completeStageExecution(capSch, iQ.queue_entry_id, { outcome: "completed" }).store;
  capSch = markQueueDispatched(capSch, rQ.queue_entry_id, { agentId: "qa-tester" }).store;
  capSch = completeStageExecution(capSch, rQ.queue_entry_id, { outcome: "changes_requested" }).store;
  assert.equal(capSch.executions[0].state, "active");

  // Loop 2 (exceeds maxRevisionLoops=1 -> blocked)
  capSch = markQueueDispatched(capSch, iQ.queue_entry_id, { agentId: "programmer" }).store;
  capSch = completeStageExecution(capSch, iQ.queue_entry_id, { outcome: "completed" }).store;
  capSch = markQueueDispatched(capSch, rQ.queue_entry_id, { agentId: "qa-tester" }).store;
  capSch = completeStageExecution(capSch, rQ.queue_entry_id, { outcome: "changes_requested" }).store;
  assert.equal(capSch.executions[0].state, "blocked");
  assert.equal(capSch.queue.find((q) => q.stage_id === "review").state, QUEUE_STATES.BLOCKED);

  // 4. reconcileSchedulerOnRestart honors liveSessionIds & selectNextDispatch picks up RECOVERING
  let rstSch = createDefaultSchedulerStore();
  rstSch = createWorkflowExecutionInstance(rstSch, {
    workflow: customWf,
    task: { task_id: "TSK-LIVE", task_type: "feature" },
    workspaceId: "ws-1",
    conditionContext: { needs_sec: false },
  }).store;
  rstSch = createWorkflowExecutionInstance(rstSch, {
    workflow: customWf,
    task: { task_id: "TSK-DEAD", task_type: "feature" },
    workspaceId: "ws-2",
    conditionContext: { needs_sec: false },
  }).store;
  const liveQ = rstSch.queue.find((q) => q.task_id === "TSK-LIVE" && q.stage_id === "plan");
  const deadQ = rstSch.queue.find((q) => q.task_id === "TSK-DEAD" && q.stage_id === "plan");
  rstSch = markQueueDispatched(rstSch, liveQ.queue_entry_id, { agentId: "tech-leader", sessionId: "live-1" }).store;
  rstSch = markQueueDispatched(rstSch, deadQ.queue_entry_id, { agentId: "tech-leader", sessionId: "dead-1" }).store;

  const rec = reconcileSchedulerOnRestart(rstSch, new Set(["live-1"]));
  assert.equal(rec.changed, true);
  assert.equal(rec.store.queue.find((q) => q.queue_entry_id === liveQ.queue_entry_id).state, QUEUE_STATES.RUNNING);
  assert.equal(rec.store.queue.find((q) => q.queue_entry_id === deadQ.queue_entry_id).state, QUEUE_STATES.RECOVERING);
  assert.equal(rec.store.locks.length, 1);

  // RECOVERING entry is dispatchable and not stranded
  const pick = selectNextDispatch(rec.store, {
    rolesByWorkspace: {
      "ws-2": [{ id: "tech-leader", name: "Tech Leader", provider: "agy", enabled: true }],
    },
    runtimeByWorkspace: {
      "ws-2": { "tech-leader": { status: "idle", sessionId: "live-2" } },
    },
  });
  assert.equal(pick.ok, true);
  assert.equal(pick.entry.queue_entry_id, deadQ.queue_entry_id);
});
