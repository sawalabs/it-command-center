// MVP 9 — Agent Health Monitor & Automated Recovery Validation Suite (Scenarios A–H).
import test from "node:test";
import assert from "node:assert/strict";

import {
  HEALTH_STATUSES,
  INCIDENT_CATEGORIES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATES,
  createDefaultHealthStore,
  migrateHealthStore,
  classifyProviderOutput,
  updateHeartbeatRecord,
  evaluateStallSignal,
  recordOrUpdateIncident,
  resolveIncidentsForAgent,
  evaluateAgentHealth,
  summarizeWorkspaceHealth,
} from "../mods/itcc/health-service.js";
import {
  RECOVERY_MODES,
  RECOVERY_ACTIONS,
  resolveRecoveryMode,
  planRecoveryAction,
  recordRecoveryAttempt,
  buildRecoveryContextBundle,
} from "../mods/itcc/recovery-service.js";
import { RUNTIME_STATUSES } from "../mods/itcc/runtime.js";

test("Scenario A — Healthy Agent & normal idle state", () => {
  const store = createDefaultHealthStore();
  const role = { id: "programmer", name: "Programmer", provider: "agy", enabled: true };
  const ev = evaluateAgentHealth({
    workspaceId: "ws-herdr-core",
    role,
    runtimeSnapshot: { status: RUNTIME_STATUSES.IDLE, sessionId: "t1" },
    activeTask: null,
    healthStore: store,
    providerProbe: { available: true },
  });
  assert.equal(ev.healthStatus, HEALTH_STATUSES.HEALTHY);
  assert.equal(ev.runtimeStatus, RUNTIME_STATUSES.IDLE);
  assert.equal(ev.signals.providerState, "connected");
});

test("Scenario B — Unexpected process exit & incident creation + deduplication", () => {
  let store = createDefaultHealthStore();
  const t0 = 1_700_000_000_000;
  const first = recordOrUpdateIncident(
    store,
    {
      workspace_id: "ws-herdr-core",
      agent_id: "programmer",
      task_id: "TSK-101",
      category: INCIDENT_CATEGORIES.UNEXPECTED_EXIT,
      severity: INCIDENT_SEVERITIES.HIGH,
      confidence: "confirmed",
      description: "Agent exited unexpectedly",
      supporting_evidence: ["exit code 1"],
    },
    { nowMs: t0, cooldownMs: 60_000 },
  );
  assert.equal(first.isNew, true);
  assert.equal(first.shouldNotify, true);

  // Recurring observation within cooldown groups into existing incident without notification storm
  const second = recordOrUpdateIncident(
    first.store,
    {
      workspace_id: "ws-herdr-core",
      agent_id: "programmer",
      task_id: "TSK-101",
      category: INCIDENT_CATEGORIES.UNEXPECTED_EXIT,
      severity: INCIDENT_SEVERITIES.HIGH,
      confidence: "confirmed",
      description: "Agent exited unexpectedly",
      supporting_evidence: ["still offline"],
    },
    { nowMs: t0 + 10_000, cooldownMs: 60_000 },
  );
  assert.equal(second.isNew, false);
  assert.equal(second.shouldNotify, false);
  assert.equal(second.incident.occurrence_count, 2);
  assert.equal(second.store.incidents.length, 1);
});

test("Scenario C — Evidence-based stall detection & operation-specific timeouts", () => {
  const store = createDefaultHealthStore();
  const start = 1_700_000_000_000;
  const beat = updateHeartbeatRecord(null, {
    runtimeSnapshot: { status: RUNTIME_STATUSES.WORKING, sessionId: "t2" },
    activeTask: { task_id: "TSK-BUILD", operation_type: "android_build", updated_at: new Date(start).toISOString() },
    nowMs: start,
  });

  // At 300s (normal default timeout), android_build (900s) is NOT stalled
  const early = evaluateStallSignal({
    runtimeSnapshot: { status: RUNTIME_STATUSES.WORKING, sessionId: "t2" },
    heartbeat: beat,
    activeTask: { task_id: "TSK-BUILD", operation_type: "android_build" },
    config: store.config,
    nowMs: start + 300_000,
  });
  assert.equal(early.possibleStall, false);

  // At 950s, first observation increments counter but does NOT declare stall yet (minStallObservations = 2)
  const obs1 = evaluateStallSignal({
    runtimeSnapshot: { status: RUNTIME_STATUSES.WORKING, sessionId: "t2" },
    heartbeat: beat,
    activeTask: { task_id: "TSK-BUILD", operation_type: "android_build" },
    config: store.config,
    nowMs: start + 950_000,
  });
  assert.equal(obs1.possibleStall, false);
  assert.equal(obs1.observationIncrement, true);

  // Second observation declares possibleStall (suspected), never auto-confirmed
  const obs2 = evaluateStallSignal({
    runtimeSnapshot: { status: RUNTIME_STATUSES.WORKING, sessionId: "t2" },
    heartbeat: { ...beat, stall_observations: 1 },
    activeTask: { task_id: "TSK-BUILD", operation_type: "android_build" },
    config: store.config,
    nowMs: start + 960_000,
  });
  assert.equal(obs2.possibleStall, true);
  assert.equal(obs2.stalled, false);
});

test("Scenario D — Provider failure classification (auth vs rate_limit vs unavailable)", () => {
  const auth = classifyProviderOutput("HTTP 401 Unauthorized: invalid API key");
  assert.equal(auth.category, INCIDENT_CATEGORIES.AUTH_FAILURE);
  assert.equal(auth.severity, INCIDENT_SEVERITIES.HIGH);

  const rate = classifyProviderOutput("429 Too Many Requests: quota exceeded, retry-after: 30");
  assert.equal(rate.category, INCIDENT_CATEGORIES.RATE_LIMIT);
  assert.equal(rate.retryAfterSec, 30);

  const unavail = classifyProviderOutput("503 Service Unavailable: ETIMEDOUT");
  assert.equal(unavail.category, INCIDENT_CATEGORIES.PROVIDER_UNAVAILABLE);
});

test("Scenario E — Interrupted task recovery context bundle preserves original task & history", () => {
  const bundle = buildRecoveryContextBundle({
    task: {
      task_id: "TSK-42",
      title: "Implement auth",
      description: "Add JWT check",
      acceptance_criteria: ["401 on missing token"],
      assigned_agent: "programmer",
      reviewer_agent: "qa-reviewer",
    },
    incident: {
      category: INCIDENT_CATEGORIES.UNEXPECTED_EXIT,
      severity: INCIDENT_SEVERITIES.HIGH,
      description: "Exited",
      supporting_evidence: ["exit 1"],
    },
    originalAssignee: "programmer",
    recoveryAssignee: "programmer",
    approvedMemory: [{ title: "JWT lib", content: "Use jose", scope: "workspace" }],
    applicableSkills: [{ name: "Targeted Testing", instructions: "Run unit tests" }],
  });
  assert.equal(bundle.original_task_id, "TSK-42");
  assert.equal(bundle.reviewer_assignee, "qa-reviewer");
  assert.equal(bundle.approved_memory.length, 1);
  assert.equal(bundle.applicable_skills.length, 1);
});

test("Scenario F — Recovery limits, cooldown, and escalation", () => {
  let store = createDefaultHealthStore();
  const t0 = 1_700_000_000_000;
  const rec = recordOrUpdateIncident(
    store,
    {
      workspace_id: "ws-1",
      agent_id: "programmer",
      category: INCIDENT_CATEGORIES.SESSION_DISCONNECTED,
      severity: INCIDENT_SEVERITIES.WARNING,
      description: "Session disconnected",
    },
    { nowMs: t0 },
  );
  store = rec.store;
  const incId = rec.incident.incident_id;

  // Attempt 1 allowed automatically
  const p1 = planRecoveryAction(store.incidents[0], store, { nowMs: t0 + 1000 });
  assert.equal(p1.action, RECOVERY_ACTIONS.RECONNECT_SESSION);
  assert.equal(p1.requiresApproval, false);

  store = recordRecoveryAttempt(store, incId, {
    action: RECOVERY_ACTIONS.RECONNECT_SESSION,
    succeeded: false,
    outcome: "Still disconnected",
    nowMs: t0 + 1000,
  }).store;

  // Cooldown enforced immediately after
  const inCool = planRecoveryAction(store.incidents[0], store, { nowMs: t0 + 2000 });
  assert.equal(inCool.action, RECOVERY_ACTIONS.NONE);
  assert.equal(inCool.inCooldown, true);

  // Exhaust remaining attempts (max = 3)
  store = recordRecoveryAttempt(store, incId, {
    action: RECOVERY_ACTIONS.RECONNECT_SESSION,
    succeeded: false,
    outcome: "Failed 2",
    nowMs: t0 + 20_000,
  }).store;
  store = recordRecoveryAttempt(store, incId, {
    action: RECOVERY_ACTIONS.RECONNECT_SESSION,
    succeeded: false,
    outcome: "Failed 3",
    nowMs: t0 + 40_000,
  }).store;

  const exhausted = planRecoveryAction(store.incidents[0], store, { nowMs: t0 + 60_000 });
  assert.equal(exhausted.action, RECOVERY_ACTIONS.ESCALATE);
  assert.equal(exhausted.exhausted, true);
});

test("Scenario G — Workspace isolation & health summary", () => {
  let store = createDefaultHealthStore();
  store = recordOrUpdateIncident(store, {
    workspace_id: "ws-a",
    agent_id: "programmer",
    category: INCIDENT_CATEGORIES.UNEXPECTED_EXIT,
    severity: INCIDENT_SEVERITIES.HIGH,
    description: "Crashed in ws-a",
  }).store;

  const evA = evaluateAgentHealth({
    workspaceId: "ws-a",
    role: { id: "programmer", name: "Programmer", enabled: true },
    runtimeSnapshot: { status: RUNTIME_STATUSES.OFFLINE, sessionId: null },
    healthStore: store,
  });
  const evB = evaluateAgentHealth({
    workspaceId: "ws-b",
    role: { id: "programmer", name: "Programmer", enabled: true },
    runtimeSnapshot: { status: RUNTIME_STATUSES.IDLE, sessionId: "t9" },
    healthStore: store,
  });

  assert.equal(evA.healthStatus, HEALTH_STATUSES.CRITICAL);
  assert.equal(evB.healthStatus, HEALTH_STATUSES.HEALTHY);
  const sumB = summarizeWorkspaceHealth([evB], store.incidents, "ws-b");
  assert.equal(sumB.active_incidents, 0);
});

test("Scenario H — Approval protection & policy hierarchy", () => {
  const store = createDefaultHealthStore();
  // Native permission awaiting input must NOT trigger restart or recovery
  const permPlan = planRecoveryAction(
    {
      incident_id: "inc-perm",
      workspace_id: "ws-1",
      agent_id: "programmer",
      category: INCIDENT_CATEGORIES.PENDING_NATIVE_PERMISSION,
      state: INCIDENT_STATES.DETECTED,
    },
    store,
  );
  assert.equal(permPlan.action, RECOVERY_ACTIONS.NONE);
  assert.equal(permPlan.requiresUser, true);

  // Restart requires authorization even under automatic_safe_recovery
  const restartPlan = planRecoveryAction(
    {
      incident_id: "inc-exit",
      workspace_id: "ws-1",
      agent_id: "programmer",
      category: INCIDENT_CATEGORIES.UNEXPECTED_EXIT,
      state: INCIDENT_STATES.DETECTED,
    },
    store,
    { isAuthorized: false },
  );
  assert.equal(restartPlan.action, RECOVERY_ACTIONS.RESTART_AGENT);
  assert.equal(restartPlan.requiresApproval, true);

  // Once authorized, restart is permitted
  const authPlan = planRecoveryAction(
    {
      incident_id: "inc-exit",
      workspace_id: "ws-1",
      agent_id: "programmer",
      category: INCIDENT_CATEGORIES.UNEXPECTED_EXIT,
      state: INCIDENT_STATES.DETECTED,
    },
    store,
    { isAuthorized: true },
  );
  assert.equal(authPlan.requiresApproval, false);

  // Policy hierarchy: agent overrides role overrides global
  const mode = resolveRecoveryMode(
    {
      globalMode: RECOVERY_MODES.AUTOMATIC_SAFE,
      byRole: { programmer: RECOVERY_MODES.ASSISTED },
      byAgent: { programmer: RECOVERY_MODES.DETECT_ONLY },
    },
    { workspaceId: "ws-1", roleId: "programmer", agentId: "programmer" },
  );
  assert.equal(mode, RECOVERY_MODES.DETECT_ONLY);

  // Persistence migration & resolution
  const migrated = migrateHealthStore(store);
  assert.equal(migrated.policies.providerFallback.enabled, false);
  const resolved = resolveIncidentsForAgent(
    recordOrUpdateIncident(migrated, {
      workspace_id: "ws-1",
      agent_id: "programmer",
      category: INCIDENT_CATEGORIES.POSSIBLE_STALL,
      severity: INCIDENT_SEVERITIES.WARNING,
      description: "Slow",
    }).store,
    "ws-1",
    "programmer",
  );
  assert.equal(resolved.incidents[0].state, INCIDENT_STATES.RESOLVED);
});

test("ITCC-011 — resolveIncidentsForAgent resolves escalated possible_stall when includeEscalatedStall=true, preserving non-stall escalated incidents", () => {
  let store = createDefaultHealthStore();
  const stallRec = recordOrUpdateIncident(store, {
    workspace_id: "ws-1",
    agent_id: "programmer",
    category: INCIDENT_CATEGORIES.POSSIBLE_STALL,
    severity: INCIDENT_SEVERITIES.WARNING,
    description: "Possible stall",
  });
  store = stallRec.store;

  const authRec = recordOrUpdateIncident(store, {
    workspace_id: "ws-1",
    agent_id: "programmer",
    category: INCIDENT_CATEGORIES.AUTH_FAILURE,
    severity: INCIDENT_SEVERITIES.CRITICAL,
    description: "Auth failed",
  });
  store = authRec.store;

  // Escalate both incidents
  store = {
    ...store,
    incidents: store.incidents.map((i) => ({ ...i, state: INCIDENT_STATES.ESCALATED })),
  };

  // Default call preserves escalated incidents
  const unchanged = resolveIncidentsForAgent(store, "ws-1", "programmer", "Live idle");
  assert.equal(unchanged.incidents.every((i) => i.state === INCIDENT_STATES.ESCALATED), true);

  // includeEscalatedStall=true resolves only possible_stall, keeping auth_failure escalated
  const resolved = resolveIncidentsForAgent(store, "ws-1", "programmer", "Agent live and idle", {
    includeEscalatedStall: true,
  });
  const stallAfter = resolved.incidents.find((i) => i.category === INCIDENT_CATEGORIES.POSSIBLE_STALL);
  const authAfter = resolved.incidents.find((i) => i.category === INCIDENT_CATEGORIES.AUTH_FAILURE);
  assert.equal(stallAfter.state, INCIDENT_STATES.RESOLVED);
  assert.equal(authAfter.state, INCIDENT_STATES.ESCALATED);
});
