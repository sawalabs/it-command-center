// Task Watchdog Service (QoL-1 Feature 3).
// Advisory-only scope deviation and repeated-failure detection using real observable evidence.
// Never flags native permission waiting or legitimate QA activity as stalls/deviations.

import { redactSensitive } from "./security.js";

export const WATCHDOG_CONFIDENCE = {
  VERIFIED: "verified_deviation",
  SUSPECTED: "suspected_deviation",
  INSUFFICIENT: "insufficient_evidence",
};

export const DEFAULT_WATCHDOG_CONFIG = {
  enabled: true,
  cooldownMs: 300000,
  maxRetriesThreshold: 3,
  identicalErrorThreshold: 2,
  longDurationThresholdMs: 3600000,
};

export function createDefaultWatchdogStore() {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    configByWorkspace: {},
    findings: [],
  };
}

export function migrateWatchdogStore(raw) {
  const defaults = createDefaultWatchdogStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: 1,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    configByWorkspace:
      raw.configByWorkspace && typeof raw.configByWorkspace === "object"
        ? raw.configByWorkspace
        : {},
    findings: Array.isArray(raw.findings) ? raw.findings : [],
  };
}

export function getWorkspaceWatchdogConfig(store, workspaceId) {
  const wsCfg = store?.configByWorkspace?.[workspaceId ?? "default"] ?? {};
  return { ...DEFAULT_WATCHDOG_CONFIG, ...wsCfg };
}

export function updateWorkspaceWatchdogConfig(store, workspaceId, patch = {}) {
  const base = store ?? createDefaultWatchdogStore();
  const key = workspaceId ?? "default";
  const prev = getWorkspaceWatchdogConfig(base, key);
  const next = {
    ...prev,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled,
    cooldownMs: Number.isFinite(Number(patch.cooldownMs)) ? Math.max(10000, Number(patch.cooldownMs)) : prev.cooldownMs,
    maxRetriesThreshold: Number.isFinite(Number(patch.maxRetriesThreshold)) ? Math.max(2, Number(patch.maxRetriesThreshold)) : prev.maxRetriesThreshold,
    identicalErrorThreshold: Number.isFinite(Number(patch.identicalErrorThreshold)) ? Math.max(2, Number(patch.identicalErrorThreshold)) : prev.identicalErrorThreshold,
    longDurationThresholdMs: Number.isFinite(Number(patch.longDurationThresholdMs)) ? Math.max(60000, Number(patch.longDurationThresholdMs)) : prev.longDurationThresholdMs,
  };
  return {
    ok: true,
    config: next,
    store: {
      ...base,
      updatedAt: new Date().toISOString(),
      configByWorkspace: { ...(base.configByWorkspace ?? {}), [key]: next },
    },
  };
}

function normPath(p) {
  return String(p ?? "").trim().replace(/\\/g, "/").toLowerCase();
}

function extractObservedFilePath(entry) {
  if (typeof entry === "string") return entry.trim();
  if (entry && typeof entry === "object") {
    const candidate = entry.path ?? entry.file ?? entry.filePath ?? entry.filename ?? null;
    if (typeof candidate === "string") return candidate.trim();
  }
  return "";
}

function isQaRole(role) {
  if (!role) return false;
  const caps = (role.capabilities ?? []).map((c) => String(c).toLowerCase());
  const title = `${role.name ?? ""} ${role.role ?? ""}`.toLowerCase();
  return caps.includes("qa") || caps.includes("review") || title.includes("qa") || title.includes("reviewer");
}

const DEPENDENCY_FILES = ["package.json", "package-lock.json", "cargo.toml", "requirements.txt", "pyproject.toml", "build.gradle", "pom.xml"];

/**
 * Analyzes active tasks in a workspace against real observable evidence.
 */
export function analyzeTaskWatchdog({
  workspace = null,
  tasks = [],
  workItems = [],
  executions = [],
  pendingApprovals = [],
  roles = [],
  observedFilesByTask = {},
  nowMs = Date.now(),
  config = DEFAULT_WATCHDOG_CONFIG,
} = {}) {
  if (!config?.enabled) return [];
  const findings = [];
  const roleMap = new Map((roles ?? []).map((r) => [r.id, r]));
  const compMap = new Map((workspace?.components ?? []).map((c) => [c.component_id, c]));

  const pendingByAgent = new Set(
    (pendingApprovals ?? [])
      .filter((a) => a.status === "pending")
      .map((a) => a.requesting_agent_id)
      .filter(Boolean),
  );

  for (const task of tasks ?? []) {
    if (task.archived || task.status !== "in_progress") continue;
    const agentId = task.current_executing_agent || task.assigned_agent;
    if (!agentId) continue;

    // Never flag agents waiting for native user/provider approval
    if (pendingByAgent.has(agentId)) continue;

    // Never classify legitimate QA/review activity as deviation
    const role = roleMap.get(agentId);
    if (task.task_type === "testing" || task.task_type === "review" || isQaRole(role)) continue;

    const observedFiles = Array.isArray(observedFilesByTask?.[task.task_id])
      ? observedFilesByTask[task.task_id].map(extractObservedFilePath).filter(Boolean)
      : [];

    // 1. Scope / Component boundary check
    const comp = task.component_id ? compMap.get(task.component_id) : null;
    if (comp?.working_dir && observedFiles.length > 0) {
      const wsRoot = workspace?.root_dir ? normPath(workspace.root_dir).replace(/\/+$/, "") : "";
      const compNormAbs = normPath(comp.working_dir).replace(/\/+$/, "");
      const compRel =
        wsRoot && compNormAbs.startsWith(`${wsRoot}/`)
          ? compNormAbs.slice(wsRoot.length + 1)
          : compNormAbs;
      const outside = observedFiles.filter((f) => {
        const nf = normPath(f);
        const isAbs = nf.startsWith("/") || /^[a-z]:\//.test(nf);
        const target = isAbs ? compNormAbs : compRel;
        return nf !== target && !nf.startsWith(`${target}/`);
      });
      if (outside.length > 0) {
        findings.push({
          workspace_id: workspace?.workspace_id ?? task.workspace_id ?? null,
          project_id: workspace?.name ?? task.project_id ?? null,
          task_id: task.task_id,
          agent_id: agentId,
          signal_type: "outside_component",
          confidence: WATCHDOG_CONFIDENCE.VERIFIED,
          summary: `Agent is modifying ${outside.length} file(s) outside assigned component "${comp.name}".`,
          evidence: outside.slice(0, 10),
        });
      }
    }

    // 2. Unexpected dependency installation check
    if (observedFiles.length > 0) {
      const titleLower = `${task.title ?? ""} ${task.description ?? ""}`.toLowerCase();
      const depMentioned = /\b(dependenc|package|install|upgrade|npm|cargo|pip|gradle)\b/.test(titleLower);
      if (!depMentioned) {
        const depEdits = observedFiles.filter((f) =>
          DEPENDENCY_FILES.some((df) => normPath(f).endsWith(`/${df}`) || normPath(f) === df),
        );
        if (depEdits.length > 0) {
          findings.push({
            workspace_id: workspace?.workspace_id ?? task.workspace_id ?? null,
            project_id: workspace?.name ?? task.project_id ?? null,
            task_id: task.task_id,
            agent_id: agentId,
            signal_type: "unexpected_dependency",
            confidence: WATCHDOG_CONFIDENCE.SUSPECTED,
            summary: `Dependency manifest modified without dependency-related task scope.`,
            evidence: depEdits,
          });
        }
      }
    }

    // 3. Repeated identical errors & excessive retries from Work History / Executions
    const taskExecs = (executions ?? []).filter((e) => e.task_id === task.task_id);
    const failedExecs = taskExecs.filter((e) => e.status === "failed" || e.status === "error");
    if (failedExecs.length >= config.maxRetriesThreshold) {
      findings.push({
        workspace_id: workspace?.workspace_id ?? task.workspace_id ?? null,
        project_id: workspace?.name ?? task.project_id ?? null,
        task_id: task.task_id,
        agent_id: agentId,
        signal_type: "excessive_retries",
        confidence: WATCHDOG_CONFIDENCE.VERIFIED,
        summary: `${failedExecs.length} failed execution attempts recorded for ${task.task_id}.`,
        evidence: failedExecs.slice(-5).map((e) => redactSensitive(String(e.summary || e.error || e.exec_record_id))),
      });
    }

    const errCounts = new Map();
    for (const wi of (workItems ?? []).filter((w) => w.task_id === task.task_id && w.status === "failed")) {
      const msg = redactSensitive(String(wi.error || wi.summary || "").trim());
      if (!msg) continue;
      errCounts.set(msg, (errCounts.get(msg) ?? 0) + 1);
    }
    for (const [errMsg, count] of errCounts.entries()) {
      if (count >= config.identicalErrorThreshold) {
        findings.push({
          workspace_id: workspace?.workspace_id ?? task.workspace_id ?? null,
          project_id: workspace?.name ?? task.project_id ?? null,
          task_id: task.task_id,
          agent_id: agentId,
          signal_type: "repeated_identical_errors",
          confidence: WATCHDOG_CONFIDENCE.VERIFIED,
          summary: `Repeated identical error (${count}x) on ${task.task_id}.`,
          evidence: [errMsg],
        });
      }
    }

    // 4. Excessive execution duration (never assumes long task is wasteful -> insufficient_evidence unless paired)
    const startedMs = Date.parse(task.started_at || "");
    if (Number.isFinite(startedMs) && nowMs - startedMs > config.longDurationThresholdMs) {
      findings.push({
        workspace_id: workspace?.workspace_id ?? task.workspace_id ?? null,
        project_id: workspace?.name ?? task.project_id ?? null,
        task_id: task.task_id,
        agent_id: agentId,
        signal_type: "excessive_duration",
        confidence: WATCHDOG_CONFIDENCE.INSUFFICIENT,
        summary: `Task ${task.task_id} has been in_progress for over ${Math.round((nowMs - startedMs) / 60000)}m (verify if still making progress).`,
        evidence: [`started_at: ${task.started_at}`],
      });
    }
  }

  return findings;
}

export function mergeWatchdogFindings(store, newFindings = [], { cooldownMs = DEFAULT_WATCHDOG_CONFIG.cooldownMs, nowMs = Date.now() } = {}) {
  const base = store ?? createDefaultWatchdogStore();
  const existing = [...(base.findings ?? [])];
  const newlyAdded = [];

  for (const f of newFindings) {
    const dup = existing.find(
      (e) =>
        e.workspace_id === f.workspace_id &&
        e.task_id === f.task_id &&
        e.signal_type === f.signal_type &&
        (e.status === "dismissed" ||
          nowMs - Date.parse(e.last_notified_at || e.timestamp || 0) < cooldownMs),
    );
    if (dup) continue;

    const nowIso = new Date(nowMs).toISOString();
    const rec = {
      finding_id: `wdg-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ...f,
      status: "open",
      timestamp: nowIso,
      last_notified_at: nowIso,
      actions_taken: [],
    };
    existing.unshift(rec);
    newlyAdded.push(rec);
  }

  return {
    newlyAdded,
    store: {
      ...base,
      updatedAt: new Date(nowMs).toISOString(),
      findings: existing.slice(0, 200),
    },
  };
}

export function dismissWatchdogFinding(store, findingId) {
  const base = store ?? createDefaultWatchdogStore();
  const now = new Date().toISOString();
  return {
    ok: true,
    store: {
      ...base,
      updatedAt: now,
      findings: (base.findings ?? []).map((f) =>
        f.finding_id === findingId ? { ...f, status: "dismissed", updated_at: now } : f,
      ),
    },
  };
}
