import test from "node:test";
import assert from "node:assert/strict";
import {
  recommendExecutionMode,
  resolveEffectiveExecutionPolicy,
  computeAdaptivePollIntervalMs,
  shouldEmitTransitionOnce,
  formatConciseTaskAssignment,
  buildSmartTaskContext,
  canReuseAgentSession,
  evaluateImmediateStageHandoff,
  partitionParallelEligibleTasks,
  selectProportionalTests,
} from "../mods/itcc/execution-efficiency-service.js";

test("Execution modes enforce security gates even when FAST is requested", () => {
  const smallBug = { task_id: "B-1", task_type: "bug", title: "Fix button padding", priority: "P2", acceptance_criteria: ["Button aligned"] };
  assert.equal(recommendExecutionMode(smallBug), "FAST");

  const secTask = { task_id: "S-1", task_type: "feature", title: "Fix OAuth token validation", priority: "P1", labels: ["auth"] };
  assert.equal(recommendExecutionMode(secTask), "STRICT");
  const policy = resolveEffectiveExecutionPolicy(secTask, { defaultExecutionMode: "FAST" }, "FAST");
  assert.equal(policy.securityGateRequired, true);
  assert.equal(policy.validationLevel, "comprehensive");
});

test("Adaptive polling, transition dedup, concise comms, and smart context delivery", () => {
  assert.equal(computeAdaptivePollIntervalMs({ hasActiveAgents: true, consecutiveIdleTicks: 5 }), 2000);
  assert.equal(computeAdaptivePollIntervalMs({ hasActiveAgents: false, consecutiveIdleTicks: 4 }), 15000);

  const seen = new Map();
  assert.equal(shouldEmitTransitionOnce(seen, "T-1:done", 1000, 5000), true);
  assert.equal(shouldEmitTransitionOnce(seen, "T-1:done", 2000, 5000), false);

  const msg = formatConciseTaskAssignment({
    task: {
      task_id: "OPT-01",
      title: "Optimize polling",
      description: "Ensure polling slows down when idle and speeds up when active.",
      acceptance_criteria: ["Adaptive backoff", "Active 2s", "Idle 15s", "Zero regression", "Clean logs"],
      execution_result: "Updated computeAdaptivePollIntervalMs in execution-efficiency-service.js",
    },
    relevantFiles: ["mods/itcc/main.js"],
    contextText: "--- PROJECT KNOWLEDGE ---\n- Polling rule: Use adaptive polling backoff",
  });
  assert.ok(msg.includes("[TASK_ASSIGNMENT | id:OPT-01]"));
  assert.ok(msg.includes("Description: Ensure polling slows down"));
  assert.ok(msg.includes("Clean logs"));
  assert.ok(msg.includes("Implementation Result: Updated computeAdaptivePollIntervalMs"));
  assert.ok(msg.includes("Polling rule: Use adaptive polling backoff"));
  assert.equal(msg.includes("Hello"), false);

  const ctx = buildSmartTaskContext({
    task: { task_id: "OPT-01", title: "Optimize polling", labels: ["polling"] },
    approvedMemories: [
      { status: "approved", title: "Polling rule", content: "Use adaptive polling backoff" },
      { status: "approved", title: "Unrelated CSS", content: "Use 0px border radius" },
    ],
  });
  assert.ok(ctx.includes("Polling rule"));
  assert.equal(ctx.includes("Unrelated CSS"), false);
});

test("Session reuse, immediate handoff, parallel partitioning, and proportional validation", () => {
  const ws = { workspace_id: "ws-itcc", name: "it-command-center", root_dir: "D:\\herdr\\it-command-center", components: [], repositories: [] };
  const goodSession = { state: "live", status: "done", cwd: "D:\\herdr\\it-command-center", labels: { "itcc.workspace": "ws-itcc", "itcc.role": "itcc-prog" } };
  const otherWsSession = { state: "live", status: "done", cwd: "D:\\herdr\\scholar", labels: { "itcc.workspace": "ws-scholar", "itcc.role": "itcc-prog" } };
  assert.equal(canReuseAgentSession({ session: goodSession, roleId: "itcc-prog", workspace: ws }).reusable, true);
  assert.equal(canReuseAgentSession({ session: otherWsSession, roleId: "itcc-prog", workspace: ws }).reusable, false);

  const handoff = evaluateImmediateStageHandoff({
    task: { task_id: "T-1", workspace_id: "ws-itcc", reviewer: "itcc-qa" },
    roles: [{ id: "itcc-qa", enabled: true, archived: false }],
  });
  assert.equal(handoff.eligible, true);
  assert.equal(handoff.nextStage, "qa_review");

  const dupHandoff = evaluateImmediateStageHandoff({
    task: { task_id: "T-1", workspace_id: "ws-itcc", reviewer: "itcc-qa" },
    roles: [{ id: "itcc-qa", enabled: true, archived: false }],
    alreadyDispatchedTasks: new Set(["T-1:qa_review"]),
  });
  assert.equal(dupHandoff.eligible, false);

  const batch = partitionParallelEligibleTasks([
    { task_id: "A", status: "todo", component_id: "cmp-fe", assigned_agent: "fe-dev", dependencies: [] },
    { task_id: "B", status: "todo", component_id: "cmp-be", assigned_agent: "be-dev", dependencies: [] },
    { task_id: "C", status: "todo", component_id: "cmp-fe", assigned_agent: "fe-dev2", dependencies: [] },
  ]);
  assert.deepEqual(batch.map((t) => t.task_id), ["A", "B"]);

  const prop = selectProportionalTests({
    task: { task_id: "U-1", task_type: "bug", title: "Fix scratchpad tag", acceptance_criteria: ["Tag works"] },
    changedFiles: ["mods/itcc/scratchpad-service.js"],
    mode: "FAST",
    availableTests: ["tests/scratchpad.test.mjs", "tests/mvp11-security-center.test.mjs"],
  });
  assert.equal(prop.strategy, "targeted");
  assert.deepEqual(prop.tests, ["tests/scratchpad.test.mjs"]);
});
