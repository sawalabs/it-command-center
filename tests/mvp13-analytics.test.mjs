// MVP 13 — Agent Performance & Usage Analytics Acceptance Tests (ANA-01 through ANA-12).
import test from "node:test";
import assert from "node:assert/strict";

import {
  createDefaultAnalyticsStore,
  migrateAnalyticsStore,
  recordProviderUsageEvent,
  computeAgentPerformance,
  computeTaskAnalytics,
  computeKnowledgeEffectiveness,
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
