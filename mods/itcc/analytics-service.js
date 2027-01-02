// MVP 13 — Agent Performance, Task Analytics, Provider Usage & Knowledge Effectiveness.
// Pure domain logic (unit-tested independently of GPUI/Herdr runtime).

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";

export function createDefaultAnalyticsStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    recordedEventIds: [],
    providerUsageEvents: [],
    snapshots: [],
  };
}

export function migrateAnalyticsStore(raw) {
  const defaults = createDefaultAnalyticsStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    recordedEventIds: Array.isArray(raw.recordedEventIds) ? raw.recordedEventIds.slice(-500) : [],
    providerUsageEvents: Array.isArray(raw.providerUsageEvents) ? raw.providerUsageEvents.slice(-500) : [],
    snapshots: Array.isArray(raw.snapshots) ? raw.snapshots.slice(0, 100) : [],
  };
}

export function recordProviderUsageEvent(store, evt) {
  const eventId = String(evt?.event_id || `${evt?.provider}:${evt?.session_id}:${evt?.timestamp}`);
  if ((store?.recordedEventIds ?? []).includes(eventId)) {
    return { ok: true, duplicate: true, store };
  }
  const clean = {
    event_id: eventId,
    workspace_id: evt?.workspace_id ?? "default",
    agent_id: evt?.agent_id ?? "unknown",
    provider: evt?.provider ?? "unknown",
    model: evt?.model ?? "default",
    usage_status: evt?.usage_status === "verified" ? "verified" : evt?.usage_status === "estimated" ? "estimated" : "unavailable",
    input_tokens: Number.isFinite(evt?.input_tokens) ? evt.input_tokens : null,
    output_tokens: Number.isFinite(evt?.output_tokens) ? evt.output_tokens : null,
    cached_tokens: Number.isFinite(evt?.cached_tokens) ? evt.cached_tokens : null,
    requests: Number.isFinite(evt?.requests) ? evt.requests : 1,
    timestamp: evt?.timestamp ?? new Date().toISOString(),
  };
  return {
    ok: true,
    duplicate: false,
    store: {
      ...store,
      updatedAt: new Date().toISOString(),
      recordedEventIds: [...(store?.recordedEventIds ?? []), eventId].slice(-500),
      providerUsageEvents: [clean, ...(store?.providerUsageEvents ?? [])].slice(0, 500),
    },
  };
}

export function matchesWorkspaceScope(item, workspaceId = null, projectId = null) {
  if (!workspaceId && !projectId) return true;
  if (!item || typeof item !== "object") return false;
  const itemWs = item.workspace_id ?? null;
  const itemProj = item.project_id ?? null;
  if (workspaceId && (itemWs === workspaceId || itemProj === workspaceId)) return true;
  if (projectId && (itemWs === projectId || itemProj === projectId)) return true;
  return false;
}

export function computeAgentPerformance({
  roles = [],
  tasks = [],
  incidents = [],
  approvals = [],
  workspaceId = null,
  projectId = null,
} = {}) {
  const scopedTasks = (tasks ?? []).filter((t) => !t.archived && matchesWorkspaceScope(t, workspaceId, projectId));
  const scopedIncidents = (incidents ?? []).filter((i) => matchesWorkspaceScope(i, workspaceId, projectId));
  const scopedApprovals = (approvals ?? []).filter((a) => matchesWorkspaceScope(a, workspaceId, projectId));

  return roles.map((role) => {
    const mine = scopedTasks.filter((t) => t.assigned_agent === role.id || t.current_executing_agent === role.id);
    const completed = mine.filter((t) => t.status === "done");
    const failed = mine.filter((t) => t.status === "cancelled");
    const blocked = mine.filter((t) => t.status === "blocked");
    const revisions = mine.reduce((acc, t) => acc + (t.revision_history?.length ?? 0), 0);

    let activeMs = 0;
    let approvalWaitMs = 0;
    for (const t of completed) {
      const start = t.started_at ? Date.parse(t.started_at) : Date.parse(t.created_at);
      const end = t.completed_at ? Date.parse(t.completed_at) : Date.parse(t.updated_at);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
        activeMs += end - start;
      }
    }
    for (const a of scopedApprovals.filter((x) => x.requesting_agent_id === role.id && x.decided_at && x.created_at)) {
      const w = Date.parse(a.decided_at) - Date.parse(a.created_at);
      if (Number.isFinite(w) && w > 0) approvalWaitMs += w;
    }

    const myIncs = scopedIncidents.filter((i) => i.agent_id === role.id);
    const retryCount = myIncs.reduce((acc, i) => acc + (i.recovery_attempts ?? 0), 0);

    return {
      agent_id: role.id,
      name: role.name,
      assigned: mine.length,
      completed: completed.length,
      failed: failed.length,
      blocked: blocked.length,
      revisions,
      recovery_incidents: myIncs.length,
      retry_count: retryCount,
      active_working_ms: Math.max(0, activeMs - approvalWaitMs),
      approval_waiting_ms: approvalWaitMs,
      avg_completion_ms: completed.length > 0 ? Math.round(activeMs / completed.length) : 0,
    };
  });
}

export function computeTaskAnalytics({ tasks = [], rejections = [], workspaceId = null, projectId = null, filters = {} } = {}) {
  const list = (tasks ?? []).filter((t) => {
    if (t.archived) return false;
    if (!matchesWorkspaceScope(t, workspaceId, projectId)) return false;
    if (filters.componentId && t.component_id !== filters.componentId) return false;
    if (filters.agentId && t.assigned_agent !== filters.agentId) return false;
    if (filters.taskType && t.task_type !== filters.taskType) return false;
    if (filters.status && t.status !== filters.status) return false;
    return true;
  });

  const done = list.filter((t) => t.status === "done");
  const firstPassQa = done.filter((t) => (t.revision_history?.length ?? 0) === 0 && t.review_status === "passed");
  const wsRejections = (rejections ?? []).filter((r) => matchesWorkspaceScope(r, workspaceId, projectId));
  const totalRevs = list.reduce((acc, t) => acc + (t.revision_history?.length ?? 0), 0);

  return {
    total_tasks: list.length,
    completed_tasks: done.length,
    completion_rate: list.length > 0 ? Math.round((done.length / list.length) * 100) : 0,
    first_pass_qa_rate: done.length > 0 ? Math.round((firstPassQa.length / done.length) * 100) : 0,
    po_rejection_count: wsRejections.length,
    avg_revisions: list.length > 0 ? Number((totalRevs / list.length).toFixed(2)) : 0,
  };
}

export function computeKnowledgeEffectiveness({ skills = [], manifests = [], workspaceId = null, projectId = null } = {}) {
  const scopedSkills = (skills ?? []).filter(
    (s) => s.ownership_scope === "global" || matchesWorkspaceScope(s, workspaceId, projectId),
  );
  const scopedManifests = (manifests ?? []).filter((m) => matchesWorkspaceScope(m, workspaceId, projectId));
  const deliveries = scopedManifests.reduce((acc, m) => acc + (m.skills?.length ?? 0), 0);
  const revalidationCount = scopedSkills.filter((s) => s.revalidation_required).length;
  const revisionsCount = scopedSkills.reduce((acc, s) => acc + Math.max(0, (s.version ?? 1) - 1), 0);

  return {
    total_skills: scopedSkills.length,
    active_skills: scopedSkills.filter((s) => s.status === "active").length,
    skill_deliveries: deliveries,
    skills_requiring_revalidation: revalidationCount,
    skill_revisions: revisionsCount,
  };
}

export function generateAdvisoryRecommendations({ agentPerf = [], taskStats = {}, securitySummary = {} } = {}) {
  const recs = [];
  for (const a of agentPerf) {
    if (a.recovery_incidents >= 3) {
      recs.push({
        kind: "frequent_recovery",
        advisory: true,
        message: `${a.name} experienced ${a.recovery_incidents} recovery incidents; inspect provider stability or timeout settings.`,
      });
    }
  }
  if (taskStats.avg_revisions > 1.5) {
    recs.push({
      kind: "high_revisions",
      advisory: true,
      message: `Average task revisions (${taskStats.avg_revisions}) is elevated; consider adding a Planning or Code Analysis stage.`,
    });
  }
  if ((securitySummary.critical ?? 0) > 0) {
    recs.push({
      kind: "security_findings",
      advisory: true,
      message: `${securitySummary.critical} critical security finding(s) remain open; prioritize remediation.`,
    });
  }
  return recs;
}

export function exportAnalyticsJson(report) {
  return redactSensitive(JSON.stringify(report, null, 2));
}

/**
 * Computes QoL-2 detailed orchestration latency & overhead breakdown.
 * Distinguishes measured values from estimates and marks missing metrics as "Unavailable".
 */
export function computeDetailedOrchestrationMetrics({
  tasks = [],
  approvals = [],
  messages = [],
  queueEntries = [],
  workspaceId = null,
  projectId = null,
} = {}) {
  const scopedTasks = (tasks ?? []).filter(
    (t) => !t.archived && matchesWorkspaceScope(t, workspaceId, projectId),
  );
  const doneTasks = scopedTasks.filter((t) => t.status === "done");
  const scopedAprs = (approvals ?? []).filter(
    (a) => matchesWorkspaceScope(a, workspaceId, projectId),
  );
  const scopedMsgs = (messages ?? []).filter(
    (m) => matchesWorkspaceScope(m, workspaceId, projectId),
  );

  let totalDurationMs = 0;
  let totalDurationCount = 0;
  let coordOverheadMs = 0;
  let coordCount = 0;
  let qaDurationMs = 0;
  let qaCount = 0;
  let implDurationMs = 0;
  let implCount = 0;

  for (const t of doneTasks) {
    const created = Date.parse(t.created_at);
    const started = Date.parse(t.started_at);
    const completed = Date.parse(t.completed_at);
    if (Number.isFinite(created) && Number.isFinite(completed) && completed >= created) {
      totalDurationMs += completed - created;
      totalDurationCount++;
    }
    if (Number.isFinite(created) && Number.isFinite(started) && started >= created) {
      coordOverheadMs += started - created;
      coordCount++;
    }
    for (const rec of t.execution_records ?? []) {
      const rs = Date.parse(rec.started_at);
      const re = Date.parse(rec.completed_at);
      if (!Number.isFinite(rs) || !Number.isFinite(re) || re < rs) continue;
      if (rec.stage === "review") {
        qaDurationMs += re - rs;
        qaCount++;
      } else if (rec.stage === "implementation") {
        implDurationMs += re - rs;
        implCount++;
      }
    }
  }

  let providerWaitMs = 0;
  let providerWaitCount = 0;
  let poWaitMs = 0;
  let poWaitCount = 0;
  for (const a of scopedAprs) {
    const c = Date.parse(a.created_at);
    const d = Date.parse(a.decided_at);
    if (!Number.isFinite(c) || !Number.isFinite(d) || d < c) continue;
    if (a.governance_type === "provider_permission") {
      providerWaitMs += d - c;
      providerWaitCount++;
    } else {
      poWaitMs += d - c;
      poWaitCount++;
    }
  }

  let queueWaitMs = 0;
  let queueCount = 0;
  for (const q of queueEntries ?? []) {
    if (!matchesWorkspaceScope(q, workspaceId, projectId)) continue;
    const enq = Date.parse(q.enqueued_at);
    const disp = Date.parse(q.dispatched_at);
    if (Number.isFinite(enq) && Number.isFinite(disp) && disp >= enq) {
      queueWaitMs += disp - enq;
      queueCount++;
    }
  }

  const fmt = (val, count, source = "measured") =>
    count > 0 ? { value_ms: val, source } : { value_ms: null, label: "Unavailable", source: "Unavailable" };

  return {
    total_task_duration: fmt(totalDurationMs, totalDurationCount, "measured"),
    implementation_duration:
      implCount > 0
        ? { value_ms: implDurationMs, source: "measured" }
        : totalDurationCount > 0
          ? { value_ms: Math.max(0, totalDurationMs - coordOverheadMs - qaDurationMs - providerWaitMs - poWaitMs), source: "estimated" }
          : { value_ms: null, label: "Unavailable", source: "Unavailable" },
    coordination_overhead: fmt(coordOverheadMs, coordCount, "measured"),
    queue_waiting: fmt(queueWaitMs, queueCount, "measured"),
    qa_duration: fmt(qaDurationMs, qaCount, "measured"),
    provider_permission_waiting: fmt(providerWaitMs, providerWaitCount, "measured"),
    po_approval_waiting: fmt(poWaitMs, poWaitCount, "measured"),
    inter_agent_message_count: { value: scopedMsgs.length, source: "measured" },
  };
}

export function exportAnalyticsCsv(agentPerf = []) {
  const header = "agent_id,name,assigned,completed,failed,blocked,revisions,recovery_incidents,active_working_ms,approval_waiting_ms";
  const rows = agentPerf.map((a) =>
    [a.agent_id, `"${String(a.name).replace(/"/g, '""')}"`, a.assigned, a.completed, a.failed, a.blocked, a.revisions, a.recovery_incidents, a.active_working_ms, a.approval_waiting_ms].join(","),
  );
  return redactSensitive([header, ...rows].join("\n"));
}
