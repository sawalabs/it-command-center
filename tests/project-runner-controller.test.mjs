import test from "node:test";
import assert from "node:assert/strict";
import { buildCommandRegistry, searchCommands } from "../mods/itcc/command-palette-service.js";
import { createDefaultRunnersStore, migrateRunnersStore } from "../mods/itcc/storage.js";
import {
  RUNNER_STATUSES,
  createDefaultRunnerRuntime,
  appendRunnerLog,
  detectWorkspaceRunners,
  mergeDetectedRunners,
  resolveStartupOrder,
  validateRunnerConfig,
  parseListeningPortsOutput,
  detectPortConflict,
  isExecutableDeliverable,
  buildDeliverableRunnerSpec,
} from "../mods/itcc/project-runner-service.js";
import {
  createDefaultSecurityStore,
  resolveEffectiveSecurityPolicy,
  recordCommandAudit,
} from "../mods/itcc/security-center-service.js";
import {
  APPROVAL_STATES,
  createDefaultApprovalsStore,
  createApprovalRequest,
  decideApprovalRequest,
  computeActionFingerprint,
} from "../mods/itcc/approval-service.js";
import { isPathWithinWorkspace } from "../mods/itcc/deliverable-service.js";

test("ITCC-018 — Command Palette includes project-runner page, global actions, and per-runner commands", () => {
  const registry = buildCommandRegistry({
    currentProject: "it-command-center",
    activeWorkspace: {
      workspace_id: "ws-it-command-center",
      name: "it-command-center",
      root_dir: "D:\\herdr\\it-command-center",
      components: [],
    },
    runners: [
      {
        runner_id: "run-web",
        name: "Web Dev Server",
        workspace_id: "ws-it-command-center",
        project_id: "it-command-center",
        project_type: "frontend",
        executable: "npm",
        args: ["run", "dev"],
      },
      {
        runner_id: "run-other",
        name: "Other WS API",
        workspace_id: "ws-other",
        project_id: "other",
        project_type: "backend",
        executable: "node",
        args: ["server.js"],
      },
    ],
  });

  const page = registry.find((c) => c.id === "page:project-runner");
  assert.ok(page);
  assert.equal(page.actionType, "navigate");
  assert.equal(page.payload.nav, "project-runner");

  assert.ok(registry.some((c) => c.id === "action:scan-workspace-runners" && c.actionType === "scan-workspace-runners"));
  assert.ok(registry.some((c) => c.id === "action:add-manual-runner" && c.actionType === "open-add-runner"));

  const runCmd = registry.find((c) => c.id === "runner-run:run-web");
  const stopCmd = registry.find((c) => c.id === "runner-stop:run-web");
  const restartCmd = registry.find((c) => c.id === "runner-restart:run-web");
  const logsCmd = registry.find((c) => c.id === "runner-logs:run-web");
  assert.equal(runCmd?.actionType, "run-project-runner");
  assert.equal(stopCmd?.actionType, "stop-project-runner");
  assert.equal(restartCmd?.actionType, "restart-project-runner");
  assert.equal(logsCmd?.actionType, "view-runner-logs");
  assert.equal(runCmd?.isCrossWorkspace, false);

  const otherCmd = registry.find((c) => c.id === "runner-run:run-other");
  assert.equal(otherCmd?.isCrossWorkspace, true);

  const hits = searchCommands(registry, "Web Dev Server");
  assert.ok(hits.some((h) => h.id === "runner-run:run-web"));
});

test("ITCC-018 — Runners store migration, log redaction, port conflict, and deliverable gating helpers", () => {
  const migrated = migrateRunnersStore({ runners: [{ runner_id: "r1", name: "API", executable: "node" }] });
  assert.equal(migrated.runners.length, 1);
  assert.equal(createDefaultRunnersStore().runners.length, 0);

  let rt = createDefaultRunnerRuntime({ status: RUNNER_STATUSES.RUNNING, pid: 100 });
  rt = appendRunnerLog(rt, { stream: "stdout", text: "Listening on http://localhost:3000 token=sk-secret123456789012345" });
  assert.ok(!rt.logs[0].text.includes("sk-secret123456789012345"));

  const ports = parseListeningPortsOutput("TCP    0.0.0.0:3000    0.0.0.0:0    LISTENING    9999");
  const conflict = detectPortConflict(3000, ports, 100);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.occupiedByPid, 9999);

  const ws = { workspace_id: "ws-1", name: "app", root_dir: "D:\\app" };
  const detected = detectWorkspaceRunners({
    workspace: ws,
    files: {
      "package.json": JSON.stringify({ name: "app", scripts: { dev: "vite --port 5173" } }),
      "node_modules/pkg/package.json": JSON.stringify({ name: "ignored", scripts: { dev: "evil" } }),
    },
  });
  assert.equal(detected.length, 1);
  const merged = mergeDetectedRunners([], detected);
  assert.equal(merged.length, 1);

  const order = resolveStartupOrder(merged, [merged[0].runner_id]);
  assert.equal(order.ok, true);

  const badVal = validateRunnerConfig({ executable: "rm", args: ["-rf", "/"], working_dir: "C:\\Windows" }, ws);
  assert.equal(badVal.ok, false);

  const deliv = {
    deliverable_id: "del-1",
    workspace_id: "ws-1",
    project_id: "app",
    file_name: "run.ps1",
    file_path: "D:\\app\\scripts\\run.ps1",
  };
  assert.equal(isExecutableDeliverable(deliv), true);
  const spec = buildDeliverableRunnerSpec(deliv, ws);
  assert.equal(spec.ok, true);
  assert.equal(spec.runnerSpec.executable, "pwsh");
});

test("ITCC-020 — Effective security policy resolution, approval gate verification, and deliverable open vs run separation", () => {
  // 1. Effective security policy resolves global -> workspace -> component
  const secStore = createDefaultSecurityStore();
  secStore.policies.byWorkspace["ws-1"] = { blockHighRisk: false };
  secStore.policies.byComponent["cmp-sec"] = { blockHighRisk: true };

  const wsPolicy = resolveEffectiveSecurityPolicy(secStore, { workspaceId: "ws-1" });
  assert.equal(wsPolicy.blockHighRisk, false);

  const cmpPolicy = resolveEffectiveSecurityPolicy(secStore, { workspaceId: "ws-1", componentId: "cmp-sec" });
  assert.equal(cmpPolicy.blockHighRisk, true);

  const ws = { workspace_id: "ws-1", name: "app", root_dir: "D:\\app" };
  const highRiskRunner = {
    runner_id: "r-hi",
    name: "Publish Package",
    executable: "npm",
    args: ["publish"],
    working_dir: "D:\\app",
  };
  assert.equal(validateRunnerConfig(highRiskRunner, ws, wsPolicy).ok, true);
  assert.equal(validateRunnerConfig(highRiskRunner, ws, cmpPolicy).ok, false);

  // 2. Approval gate verification & command audit
  const cmdStr = "npm publish";
  const fp = computeActionFingerprint({
    category: "sensitive_command",
    requested_action: `Execute ${cmdStr}`,
    command_details: null,
    requested_scope: "app",
    session_id: null,
    task_id: null,
  });
  let aprStore = createDefaultApprovalsStore();
  const req = createApprovalRequest(aprStore, {
    project_id: "app",
    workspace_id: "ws-1",
    requesting_agent_id: "project-runner",
    category: "sensitive_command",
    requested_action: `Execute ${cmdStr}`,
    requested_operation: cmdStr,
    working_directory: "D:\\app",
  });
  aprStore = req.store;
  assert.equal(req.approval.status, APPROVAL_STATES.PENDING);
  assert.equal(req.approval.action_fingerprint, fp);

  // Only APPROVED record satisfies gate
  assert.equal(
    aprStore.approvals.some((a) => a.status === APPROVAL_STATES.APPROVED && a.action_fingerprint === fp),
    false,
  );
  const decided = decideApprovalRequest(aprStore, req.approval.approval_id, {
    decision: APPROVAL_STATES.APPROVED,
  });
  assert.equal(decided.ok, true);
  assert.equal(
    decided.store.approvals.some((a) => a.status === APPROVAL_STATES.APPROVED && a.action_fingerprint === fp),
    true,
  );

  const aud = recordCommandAudit(secStore, {
    workspaceId: "ws-1",
    agentId: "project-runner",
    classification: validateRunnerConfig(highRiskRunner, ws, wsPolicy).riskClassification,
    approved: true,
  });
  assert.equal(aud.store.commandAudit.length, 1);
  assert.equal(aud.store.commandAudit[0].approved, true);

  // 3. Deliverable open vs run separation + boundary check
  assert.equal(isPathWithinWorkspace("D:\\app\\scripts\\run.ps1", ws), true);
  assert.equal(isPathWithinWorkspace("C:\\Windows\\System32\\cmd.exe", ws), false);
  assert.equal(isExecutableDeliverable({ file_name: "run.ps1", file_path: "D:\\app\\scripts\\run.ps1" }), true);
  assert.equal(isExecutableDeliverable({ file_name: "report.md", file_path: "D:\\app\\docs\\report.md" }), false);
});
