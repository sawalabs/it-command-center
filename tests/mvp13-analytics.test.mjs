// MVP 13 — Agent Performance & Usage Analytics Acceptance Tests (ANA-01 through ANA-12).
import test from "node:test";
import assert from "node:assert/strict";

import {
  createDefaultAnalyticsStore,
  migrateAnalyticsStore,
  recordProviderUsageEvent,
  matchesWorkspaceScope,
  computeAgentPerformance,
  computeTaskAnalytics,
  computeKnowledgeEffectiveness,
  computeDetailedOrchestrationMetrics,
  generateAdvisoryRecommendations,
  exportAnalyticsJson,
  exportAnalyticsCsv,
} from "../mods/itcc/analytics-service.js";

test("ANA-01..ANA-11: Real metrics, duration separation, missing usage handling, export & deduplication", () => {
  const roles = [{ id: "programmer", name: "Programmer" }];
  const tasks = [
    {
      task_id: "TSK-1",
      project_id: "Herdr Core",
      assigned_agent: "programmer",
      status: "done",
      review_status: "passed",
      revision_history: [],
      started_at: "2026-12-29T10:00:00.000Z",
      completed_at: "2026-12-29T10:10:00.000Z", // 600s total
    },
    {
      task_id: "TSK-2",
      project_id: "Other Project",
      assigned_agent: "programmer",
      status: "blocked",
    },
  ];
  const approvals = [
    {
      requesting_agent_id: "programmer",
      project_id: "Herdr Core",
      created_at: "2026-12-29T10:06:00.000Z",
      decided_at: "2026-12-29T10:09:00.000Z", // 180s PO wait
    },
  ];

  const perf = computeAgentPerformance({ roles, tasks, approvals, workspaceId: "Herdr Core" });
  assert.equal(perf[0].assigned, 1);
  assert.equal(perf[0].completed, 1);
  assert.equal(perf[0].approval_waiting_ms, 180_000);
  assert.equal(perf[0].active_working_ms, 420_000);

  const tStats = computeTaskAnalytics({ tasks, workspaceId: "Herdr Core" });
  assert.equal(tStats.completion_rate, 100);
  assert.equal(tStats.first_pass_qa_rate, 100);

  const kn = computeKnowledgeEffectiveness({
    skills: [{ skill_id: "s1", status: "active", ownership_scope: "global", version: 2 }],
    manifests: [{ skills: ["s1"] }],
  });
  assert.equal(kn.skill_deliveries, 1);
  assert.equal(kn.skill_revisions, 1);

  // Provider usage deduplication & unavailable handling
  let store = createDefaultAnalyticsStore();
  const u1 = recordProviderUsageEvent(store, { event_id: "ev-1", provider: "agy", usage_status: "unavailable" });
  assert.equal(u1.duplicate, false);
  const u2 = recordProviderUsageEvent(u1.store, { event_id: "ev-1", provider: "agy", usage_status: "unavailable" });
  assert.equal(u2.duplicate, true);
  store = migrateAnalyticsStore(JSON.parse(JSON.stringify(u2.store)));
  assert.equal(store.providerUsageEvents.length, 1);

  // Export & recommendations
  const csv = exportAnalyticsCsv(perf);
  assert.match(csv, /programmer,.*1,1/);
  const json = exportAnalyticsJson({ perf, tStats });
  assert.match(json, /Herdr Core|programmer/);
  const recs = generateAdvisoryRecommendations({ agentPerf: perf, taskStats: tStats, securitySummary: { critical: 1 } });
  assert.equal(recs.length, 1);
  assert.equal(recs[0].advisory, true);
});

test("ITCC-012 — Analytics enforces strict workspace scoping across incidents, rejections, manifests, queueEntries, and providerUsageEvents", () => {
  const roles = [{ id: "programmer", name: "Programmer" }];
  const tasks = [
    {
      task_id: "T-A",
      workspace_id: "ws-alpha",
      project_id: "alpha",
      assigned_agent: "programmer",
      status: "done",
      review_status: "passed",
      created_at: "2027-01-01T10:00:00.000Z",
      started_at: "2027-01-01T10:01:00.000Z",
      completed_at: "2027-01-01T10:05:00.000Z",
    },
    {
      task_id: "T-B",
      workspace_id: "ws-beta",
      project_id: "beta",
      assigned_agent: "programmer",
      status: "done",
      review_status: "passed",
      created_at: "2027-01-01T10:00:00.000Z",
      started_at: "2027-01-01T10:02:00.000Z",
      completed_at: "2027-01-01T10:10:00.000Z",
    },
  ];
  const incidents = [
    { incident_id: "inc-a", workspace_id: "ws-alpha", agent_id: "programmer", recovery_attempts: 1 },
    { incident_id: "inc-b", workspace_id: "ws-beta", agent_id: "programmer", recovery_attempts: 4 },
  ];
  const rejections = [
    { rejection_id: "rej-a", workspace_id: "ws-alpha" },
    { rejection_id: "rej-b", workspace_id: "ws-beta" },
    { rejection_id: "rej-b2", project_id: "beta" },
  ];
  const skills = [
    { skill_id: "s-global", status: "active", ownership_scope: "global", version: 1 },
    { skill_id: "s-alpha", status: "active", ownership_scope: "workspace", workspace_id: "ws-alpha", version: 1 },
    { skill_id: "s-beta", status: "active", ownership_scope: "workspace", workspace_id: "ws-beta", version: 2 },
  ];
  const manifests = [
    { manifest_id: "m-a", workspace_id: "ws-alpha", skills: ["s-global", "s-alpha"] },
    { manifest_id: "m-b", workspace_id: "ws-beta", skills: ["s-global", "s-beta", "s-extra"] },
  ];
  const queueEntries = [
    {
      queue_entry_id: "q-a",
      workspace_id: "ws-alpha",
      enqueued_at: "2027-01-01T10:00:00.000Z",
      dispatched_at: "2027-01-01T10:00:10.000Z",
    },
    {
      queue_entry_id: "q-b",
      workspace_id: "ws-beta",
      enqueued_at: "2027-01-01T10:00:00.000Z",
      dispatched_at: "2027-01-01T10:05:00.000Z",
    },
  ];

  const perf = computeAgentPerformance({ roles, tasks, incidents, workspaceId: "ws-alpha", projectId: "alpha" });
  assert.equal(perf[0].assigned, 1);
  assert.equal(perf[0].recovery_incidents, 1);
  assert.equal(perf[0].retry_count, 1);

  const taskStats = computeTaskAnalytics({ tasks, rejections, workspaceId: "ws-alpha", projectId: "alpha" });
  assert.equal(taskStats.total_tasks, 1);
  assert.equal(taskStats.po_rejection_count, 1);

  const kn = computeKnowledgeEffectiveness({ skills, manifests, workspaceId: "ws-alpha", projectId: "alpha" });
  assert.equal(kn.total_skills, 2);
  assert.equal(kn.skill_deliveries, 2);
  assert.equal(kn.skill_revisions, 0);

  const orch = computeDetailedOrchestrationMetrics({
    tasks,
    queueEntries,
    workspaceId: "ws-alpha",
    projectId: "alpha",
  });
  assert.equal(orch.queue_waiting.value_ms, 10_000);

  let anaStore = createDefaultAnalyticsStore();
  anaStore = recordProviderUsageEvent(anaStore, { event_id: "ev-a", workspace_id: "ws-alpha" }).store;
  anaStore = recordProviderUsageEvent(anaStore, { event_id: "ev-b", workspace_id: "ws-beta" }).store;
  const scopedEvents = anaStore.providerUsageEvents.filter((ev) => matchesWorkspaceScope(ev, "ws-alpha", "alpha"));
  assert.equal(scopedEvents.length, 1);
  assert.equal(scopedEvents[0].event_id, "ev-a");
});
