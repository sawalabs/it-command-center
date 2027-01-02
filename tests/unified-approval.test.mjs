import test from "node:test";
import assert from "node:assert/strict";

import {
  PROVIDER_CAPABILITY_MATRIX,
  getProviderCapabilities,
} from "../mods/itcc/providers.js";
import {
  APPROVAL_STATES,
  GOVERNANCE_TYPES,
  REQUEST_TYPES,
  createDefaultApprovalsStore,
  createApprovalRequest,
  decideApprovalRequest,
  detectPendingTerminalRequest,
  classifyApprovalRisk,
  verifyNativeTerminalResolution,
  skipApprovalRequest,
  sortApprovalsForQueue,
  filterApprovals,
  getPendingApprovalCount,
  supportsDirectApproval,
  reconcileInterruptedApprovals,
} from "../mods/itcc/approval-service.js";
import {
  createDefaultNotificationsStore,
  appendNotification,
  resolveApprovalNotifications,
  getUnreadNotificationCount,
} from "../mods/itcc/notification-service.js";
import { evaluateStallSignal } from "../mods/itcc/health-service.js";
import { RUNTIME_STATUSES } from "../mods/itcc/runtime.js";
import { scopeRecordsToWorkspace } from "../mods/itcc/workspace-service.js";
import { requestHumanApproval, resolveHumanApproval } from "../mods/itcc/orchestrator.js";

test("Provider capability matrix accurately reports terminal-only vs programmatic capabilities", () => {
  const agy = getProviderCapabilities("agy");
  assert.equal(agy.programmaticApproval, false);
  assert.equal(agy.programmaticRejection, false);
  assert.equal(agy.terminalFocusing, true);
  assert.equal(agy.permissionDetection, "osc_7501_and_terminal");

  const claude = getProviderCapabilities("claude");
  assert.equal(claude.programmaticApproval, false);
  assert.equal(claude.terminalFocusing, true);

  const internal = getProviderCapabilities("itcc_internal");
  assert.equal(internal.programmaticApproval, true);
  assert.equal(internal.programmaticRejection, true);
  assert.ok(PROVIDER_CAPABILITY_MATRIX.codex);
  assert.ok(PROVIDER_CAPABILITY_MATRIX.gemini);
  assert.ok(PROVIDER_CAPABILITY_MATRIX.opencode);
});

test("Pending request detection classifies command, file, trust, clarification, and unknown without fabrication", () => {
  const cmd = detectPendingTerminalRequest(
    "Allow command: npm run build --workspace web\n[y/N]",
    { working_directory: "D:\\herdr\\scholar" },
  );
  assert.equal(cmd.request_type, REQUEST_TYPES.COMMAND_EXECUTION);
  assert.equal(cmd.requested_operation, "npm run build --workspace web");
  assert.equal(cmd.command_arguments, "run build --workspace web");
  assert.equal(cmd.working_directory, "D:\\herdr\\scholar");
  assert.equal(cmd.detection_confidence, "high");
  assert.equal(cmd.is_clarification, false);

  const agyCmd = detectPendingTerminalRequest(
    "Requesting permission for:\n  foreach ($sub in @('icons')) {\n    New-Item -ItemType Directory\n  }\nRun this command?\n> 1. Yes, run command",
    { working_directory: "D:\\herdr\\scholar" },
  );
  assert.equal(agyCmd.request_type, REQUEST_TYPES.COMMAND_EXECUTION);
  assert.match(agyCmd.requested_operation, /foreach \(\$sub in @\('icons'\)\)/);
  assert.equal(agyCmd.detection_confidence, "high");
  assert.equal(agyCmd.is_clarification, false);

  const fileMod = detectPendingTerminalRequest("Permission to write file src/app.ts? [y/N]");
  assert.equal(fileMod.request_type, REQUEST_TYPES.FILE_MODIFICATION);
  assert.equal(fileMod.is_clarification, false);

  const trust = detectPendingTerminalRequest("Do you trust the authors of the files in this folder?");
  assert.equal(trust.request_type, REQUEST_TYPES.WORKSPACE_TRUST);

  const clarif = detectPendingTerminalRequest("Which option would you like for the database schema?");
  assert.equal(clarif.request_type, REQUEST_TYPES.CLARIFICATION_REQUEST);
  assert.equal(clarif.is_clarification, true);

  const unk = detectPendingTerminalRequest("");
  assert.equal(unk.request_type, REQUEST_TYPES.UNKNOWN_INPUT);
  assert.equal(unk.requested_operation, "Unknown");
  assert.equal(unk.command_arguments, "Unavailable");
  assert.equal(unk.working_directory, "Unavailable");
});

test("Risk classification inspects arguments and outside-workspace paths and redacts secrets", () => {
  const low = classifyApprovalRisk({
    request_type: REQUEST_TYPES.COMMAND_EXECUTION,
    requested_operation: "npm run build",
    command_arguments: "run build",
    working_directory: "D:\\herdr\\scholar",
    workspace_root: "D:\\herdr\\scholar",
  });
  assert.equal(low.risk_level, "low");

  const outside = classifyApprovalRisk({
    request_type: REQUEST_TYPES.COMMAND_EXECUTION,
    requested_operation: "node C:\\Windows\\System32\\evil.js",
    working_directory: "D:\\herdr\\scholar",
    workspace_root: "D:\\herdr\\scholar",
  });
  assert.equal(outside.risk_level, "high");
  assert.match(outside.risk_reason, /outside workspace boundary/i);

  const crit = classifyApprovalRisk({
    request_type: REQUEST_TYPES.COMMAND_EXECUTION,
    requested_operation: "rm -rf /",
  });
  assert.equal(crit.risk_level, "critical");

  let store = createDefaultApprovalsStore();
  const created = createApprovalRequest(store, {
    project_id: "scholar",
    requesting_agent_id: "programmer",
    requested_operation: "curl -H 'Authorization: Bearer sk-1234567890abcdef1234567890'",
    command_arguments: "sk-1234567890abcdef1234567890",
  });
  assert.equal(created.created, true);
  assert.ok(!created.approval.requested_operation.includes("sk-1234567890"));
});

test("Scenarios A-G: Unified registry, sequential sorting, skip, crash, mutation, and native verification", () => {
  let store = createDefaultApprovalsStore();
  const r1 = createApprovalRequest(store, {
    project_id: "scholar",
    workspace_id: "ws-scholar",
    requesting_agent_id: "programmer",
    provider: "agy",
    session_id: "t10",
    task_id: "SCH-001",
    governance_type: GOVERNANCE_TYPES.PROVIDER_PERMISSION,
    request_type: REQUEST_TYPES.COMMAND_EXECUTION,
    requested_operation: "npm run build",
    native_handoff_required: true,
    created_at: "2026-12-31T10:00:00.000Z",
  });
  store = r1.store;

  const r2 = createApprovalRequest(store, {
    project_id: "scholar",
    workspace_id: "ws-scholar",
    requesting_agent_id: "qa-reviewer",
    provider: "agy",
    session_id: "t11",
    task_id: "SCH-002",
    governance_type: GOVERNANCE_TYPES.PROVIDER_PERMISSION,
    request_type: REQUEST_TYPES.COMMAND_EXECUTION,
    requested_operation: "npm test",
    native_handoff_required: true,
    created_at: "2026-12-31T10:00:05.000Z",
  });
  store = r2.store;

  const r3 = createApprovalRequest(store, {
    project_id: "it-command-center",
    workspace_id: "ws-it-command-center",
    requesting_agent_id: "security-engineer",
    category: "task_result",
    governance_type: GOVERNANCE_TYPES.TASK_RESULT,
    request_type: REQUEST_TYPES.PRODUCT_ACCEPTANCE,
    requested_operation: "Accept ITCC-001",
    created_at: "2026-12-31T10:00:10.000Z",
  });
  store = r3.store;

  // Provider permissions do NOT support direct programmatic buttons; Product Acceptance DOES
  assert.equal(supportsDirectApproval(r1.approval), false);
  assert.equal(supportsDirectApproval(r3.approval), true);

  // Skip moves r1 behind r2
  const skipped = skipApprovalRequest(store, r1.approval.approval_id);
  assert.equal(skipped.ok, true);
  store = skipped.store;
  const sorted = sortApprovalsForQueue(
    store.approvals.filter((a) => a.status === APPROVAL_STATES.PENDING),
    "oldest_first",
  );
  assert.equal(sorted[0].approval_id, r2.approval.approval_id);

  // Scenario A: Verified native approval
  const verOk = verifyNativeTerminalResolution({
    approval: r2.approval,
    term: { state: "live", status: "working" },
    terminalText: "Building project...",
  });
  assert.equal(verOk.resolved, true);
  assert.equal(verOk.nextStatus, APPROVAL_STATES.APPROVED);

  // Scenario D: Native rejection
  const verRej = verifyNativeTerminalResolution({
    approval: r2.approval,
    term: { state: "live", status: "idle" },
    terminalText: "Permission denied by user.",
  });
  assert.equal(verRej.resolved, true);
  assert.equal(verRej.nextStatus, APPROVAL_STATES.REJECTED);

  // Scenario E: Agent crashes before approval -> expired
  const verCrash = verifyNativeTerminalResolution({
    approval: r1.approval,
    term: { state: "finished", reason: "killed" },
  });
  assert.equal(verCrash.resolved, true);
  assert.equal(verCrash.crashed, true);
  assert.equal(verCrash.nextStatus, APPROVAL_STATES.EXPIRED);

  // Scenario F: Operation mutates before confirmation -> expired
  const verMut = verifyNativeTerminalResolution({
    approval: r1.approval,
    term: { state: "live", status: "blocked" },
    terminalText: "Allow command: rm -rf ./dist\n[y/N]",
  });
  assert.equal(verMut.resolved, true);
  assert.equal(verMut.mutated, true);
  assert.equal(verMut.nextStatus, APPROVAL_STATES.EXPIRED);

  // Ambiguous status change -> Resolution Unknown (never assume approved)
  const verUnk = verifyNativeTerminalResolution({
    approval: r1.approval,
    term: { state: "live", status: "idle" },
    terminalText: "Ready.",
  });
  assert.equal(verUnk.resolved, true);
  assert.equal(verUnk.nextStatus, APPROVAL_STATES.RESOLUTION_UNKNOWN);
});

test("Stale protection, notification dedup, health stall protection, and workspace isolation", () => {
  let store = createDefaultApprovalsStore();
  const req = createApprovalRequest(store, {
    project_id: "scholar",
    workspace_id: "ws-scholar",
    requesting_agent_id: "programmer",
    session_id: "t50",
    category: "task_result",
    requested_operation: "Complete SCH-005",
  });
  store = req.store;

  // Duplicate request is prevented
  const dup = createApprovalRequest(store, {
    project_id: "scholar",
    workspace_id: "ws-scholar",
    requesting_agent_id: "programmer",
    session_id: "t50",
    category: "task_result",
    requested_operation: "Complete SCH-005",
  });
  assert.equal(dup.created, false);
  assert.equal(dup.duplicate, true);

  // Stale session/workspace/fingerprint checks reject mismatched decisions
  const badWs = decideApprovalRequest(store, req.approval.approval_id, {
    decision: APPROVAL_STATES.APPROVED,
    expectedProjectId: "other-ws",
  });
  assert.equal(badWs.ok, false);

  const badFp = decideApprovalRequest(store, req.approval.approval_id, {
    decision: APPROVAL_STATES.APPROVED,
    expectedFingerprint: "fp-00000000",
  });
  assert.equal(badFp.ok, false);

  // Restart reconciliation expires dead provider sessions
  const provReq = createApprovalRequest(store, {
    project_id: "scholar",
    requesting_agent_id: "qa-reviewer",
    session_id: "t99",
    governance_type: GOVERNANCE_TYPES.PROVIDER_PERMISSION,
    requested_operation: "npm test",
    native_handoff_required: true,
  });
  store = provReq.store;
  const rec = reconcileInterruptedApprovals(store, new Set(["t50"]));
  assert.equal(rec.changed, true);
  assert.equal(
    rec.store.approvals.find((a) => a.approval_id === provReq.approval.approval_id).status,
    APPROVAL_STATES.EXPIRED,
  );

  // Notification dedup & resolution
  let nStore = createDefaultNotificationsStore();
  const n1 = appendNotification(nStore, {
    project_id: "scholar",
    source_agent_id: "programmer",
    approval_id: req.approval.approval_id,
    event_type: "approval_requested",
    title: "Approval needed",
  });
  nStore = n1.store;
  const n2 = appendNotification(nStore, {
    project_id: "scholar",
    source_agent_id: "programmer",
    approval_id: req.approval.approval_id,
    event_type: "approval_requested",
    title: "Approval needed",
  });
  assert.equal(n2.duplicate, true);
  assert.equal(getUnreadNotificationCount(nStore, "scholar"), 1);

  const resNotif = resolveApprovalNotifications(nStore, req.approval.approval_id, "approved");
  assert.equal(resNotif.changed, true);
  assert.equal(getUnreadNotificationCount(resNotif.store, "scholar"), 0);

  // Health Monitor never classifies agent waiting for approval as stalled
  const stall = evaluateStallSignal({
    runtimeSnapshot: { status: RUNTIME_STATUSES.AWAITING_INPUT },
    heartbeat: { execution_start_time: new Date(Date.now() - 999999).toISOString() },
    hasPendingApproval: true,
  });
  assert.equal(stall.possibleStall, false);
  assert.equal(stall.awaitingApproval, true);

  // Workspace scoping & filtering
  assert.equal(getPendingApprovalCount(store, "scholar"), 2);
  assert.equal(getPendingApprovalCount(store, "it-command-center"), 0);
  const scoped = scopeRecordsToWorkspace(store.approvals, "scholar", { workspace_id: "ws-scholar", name: "scholar" });
  assert.equal(scoped.length, 2);
  const filtered = filterApprovals(store.approvals, { tab: "product_acceptance" });
  assert.equal(filtered.length, 1);
});

test("ITCC-007 — orchestrator.js approval helpers align with approval-service.js", () => {
  let approvals = [];
  const req1 = requestHumanApproval(approvals, {
    project_id: "it-command-center",
    agent_id: "programmer",
    task_id: "ITCC-007",
    action_type: "git_push",
    summary: "Push branch to origin",
  });
  assert.equal(req1.required, true);
  assert.equal(req1.duplicate, false);
  assert.equal(req1.approval.category, "git_operation");
  assert.ok(req1.approval.action_fingerprint);
  approvals = req1.approvals;

  // Duplicate pending request is deduplicated
  const dup = requestHumanApproval(approvals, {
    project_id: "it-command-center",
    agent_id: "programmer",
    task_id: "ITCC-007",
    action_type: "git_push",
    summary: "Push branch to origin",
  });
  assert.equal(dup.duplicate, true);
  assert.equal(dup.approvals.length, 1);

  // "denied" normalizes to "rejected" and populates both canonical and legacy fields
  const res = resolveHumanApproval(approvals, req1.approval.approval_id, "denied", "product-owner");
  assert.equal(res.ok, true);
  assert.equal(res.approval.status, APPROVAL_STATES.REJECTED);
  assert.equal(res.approval.decision, APPROVAL_STATES.REJECTED);
  assert.equal(res.approval.execution_outcome, "not_executed");
  assert.equal(res.approval.decided_by, "product-owner");

  // Replay is blocked
  const replay = resolveHumanApproval(res.approvals, req1.approval.approval_id, "approved", "product-owner");
  assert.equal(replay.ok, false);
});
