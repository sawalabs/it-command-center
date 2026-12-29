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

export function computeAgentPerformance({
  roles = [],
  tasks = [],
  incidents = [],
  approvals = [],
  workspaceId = null,
} = {}) {
  const scopedTasks = (tasks ?? []).filter((t) => !t.archived && (!workspaceId || t.project_id === workspaceId || t.workspace_id === workspaceId));
  const scopedIncidents = (incidents ?? []).filter((i) => !workspaceId || i.workspace_id === workspaceId);
  const scopedApprovals = (approvals ?? []).filter((a) => !workspaceId || a.project_id === workspaceId || a.workspace_id === workspaceId);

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

export function computeTaskAnalytics({ tasks = [], rejections = [], workspaceId = null, filters = {} } = {}) {
  const list = (tasks ?? []).filter((t) => {
    if (t.archived) return false;
    if (workspaceId && t.project_id !== workspaceId && t.workspace_id !== workspaceId) return false;
    if (filters.componentId && t.component_id !== filters.componentId) return false;
    if (filters.agentId && t.assigned_agent !== filters.agentId) return false;
    if (filters.taskType && t.task_type !== filters.taskType) return false;
    if (filters.status && t.status !== filters.status) return false;
    return true;
  });

  const done = list.filter((t) => t.status === "done");
  const firstPassQa = done.filter((t) => (t.revision_history?.length ?? 0) === 0 && t.review_status === "passed");
  const wsRejections = (rejections ?? []).filter((r) => !workspaceId || r.workspace_id === workspaceId);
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

export function computeKnowledgeEffectiveness({ skills = [], manifests = [], workspaceId = null } = {}) {
  const scopedSkills = (skills ?? []).filter(
    (s) => s.ownership_scope === "global" || !workspaceId || s.workspace_id === workspaceId,
  );
  const deliveries = (manifests ?? []).reduce((acc, m) => acc + (m.skills?.length ?? 0), 0);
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

export function exportAnalyticsCsv(agentPerf = []) {
  const header = "agent_id,name,assigned,completed,failed,blocked,revisions,recovery_incidents,active_working_ms,approval_waiting_ms";
  const rows = agentPerf.map((a) =>
    [a.agent_id, `"${String(a.name).replace(/"/g, '""')}"`, a.assigned, a.completed, a.failed, a.blocked, a.revisions, a.recovery_incidents, a.active_working_ms, a.approval_waiting_ms].join(","),
  );
  return redactSensitive([header, ...rows].join("\n"));
}
