import test from "node:test";
import assert from "node:assert/strict";
import {
  WATCHDOG_CONFIDENCE,
  createDefaultWatchdogStore,
  analyzeTaskWatchdog,
  mergeWatchdogFindings,
  dismissWatchdogFinding,
} from "../mods/itcc/watchdog-service.js";

test("Task Watchdog detects scope deviation & repeated errors, exempts QA & pending approvals, and deduplicates", () => {
  const workspace = {
    workspace_id: "ws-app",
    name: "app",
    components: [{ component_id: "cmp-ui", name: "Frontend", working_dir: "D:\\app\\src\\ui" }],
  };
  const roles = [
    { id: "app-programmer", name: "Programmer", capabilities: ["coding"] },
    { id: "app-qa", name: "QA Reviewer", capabilities: ["qa", "review"] },
  ];
  const tasks = [
    {
      task_id: "T-1",
      workspace_id: "ws-app",
      component_id: "cmp-ui",
      title: "Implement login form",
      task_type: "feature",
      status: "in_progress",
      assigned_agent: "app-programmer",
      started_at: new Date().toISOString(),
    },
    {
      task_id: "T-QA",
      workspace_id: "ws-app",
      component_id: "cmp-ui",
      title: "Verify login form",
      task_type: "testing",
      status: "in_progress",
      assigned_agent: "app-qa",
      started_at: new Date().toISOString(),
    },
  ];

  const findings = analyzeTaskWatchdog({
    workspace,
    tasks,
    roles,
    observedFilesByTask: {
      "T-1": ["D:\\app\\src\\db\\migrations.sql"],
      "T-QA": ["D:\\app\\tests\\login.test.js"],
    },
    workItems: [
      { task_id: "T-1", status: "failed", error: "TypeError: undefined" },
      { task_id: "T-1", status: "failed", error: "TypeError: undefined" },
    ],
  });

  // T-1 flagged with verified_deviation for outside_component and repeated_identical_errors
  assert.ok(findings.some((f) => f.task_id === "T-1" && f.signal_type === "outside_component" && f.confidence === WATCHDOG_CONFIDENCE.VERIFIED));
  assert.ok(findings.some((f) => f.task_id === "T-1" && f.signal_type === "repeated_identical_errors"));
  // T-QA must NOT be flagged
  assert.equal(findings.some((f) => f.task_id === "T-QA"), false);

  // Pending native approval exempts T-1
  const exemptFindings = analyzeTaskWatchdog({
    workspace,
    tasks,
    roles,
    pendingApprovals: [{ status: "pending", requesting_agent_id: "app-programmer" }],
    observedFilesByTask: { "T-1": ["D:\\app\\src\\db\\migrations.sql"] },
  });
  assert.equal(exemptFindings.length, 0);

  // Deduplication + dismiss
  let store = createDefaultWatchdogStore();
  const m1 = mergeWatchdogFindings(store, findings, { cooldownMs: 60000, nowMs: 1000000 });
  assert.equal(m1.newlyAdded.length, 2);
  const m2 = mergeWatchdogFindings(m1.store, findings, { cooldownMs: 60000, nowMs: 1010000 });
  assert.equal(m2.newlyAdded.length, 0);

  const dis = dismissWatchdogFinding(m1.store, m1.newlyAdded[0].finding_id);
  const m3 = mergeWatchdogFindings(dis.store, findings, { cooldownMs: 60000, nowMs: 9999999 });
  assert.equal(m3.newlyAdded.some((f) => f.signal_type === m1.newlyAdded[0].signal_type), false);
});

test("Task Watchdog handles {status, path} objects in observedFilesByTask without [object Object] coercion", () => {
  const workspace = {
    workspace_id: "ws-app",
    name: "app",
    components: [{ component_id: "cmp-ui", name: "Frontend", working_dir: "D:\\app\\src\\ui" }],
  };
  const roles = [{ id: "app-programmer", name: "Programmer", capabilities: ["coding"] }];
  const tasks = [
    {
      task_id: "T-OBJ",
      workspace_id: "ws-app",
      component_id: "cmp-ui",
      title: "Update UI button",
      task_type: "feature",
      status: "in_progress",
      assigned_agent: "app-programmer",
      started_at: new Date().toISOString(),
    },
  ];

  const findings = analyzeTaskWatchdog({
    workspace,
    tasks,
    roles,
    observedFilesByTask: {
      "T-OBJ": [
        { status: "modified", path: "D:\\app\\src\\ui\\Button.jsx" },
        { status: "modified", path: "D:\\app\\src\\db\\migrations.sql" },
        { status: "untracked" },
      ],
    },
  });

  const outside = findings.find((f) => f.task_id === "T-OBJ" && f.signal_type === "outside_component");
  assert.ok(outside);
  assert.deepEqual(outside.evidence, ["D:\\app\\src\\db\\migrations.sql"]);
  assert.equal(outside.evidence.some((e) => e.includes("[object Object]")), false);
});
