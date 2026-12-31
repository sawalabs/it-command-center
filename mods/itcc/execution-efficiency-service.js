// QoL-2 Execution Efficiency & Fast Orchestration Service.
// Provides Execution Modes (FAST/STANDARD/STRICT), adaptive polling, concise comms,
// smart task-scoped context delivery, healthy session reuse, immediate stage handoff,
// parallel lock-safe partitioning, and risk-based proportional validation.

import { redactSensitive } from "./security.js";
import { scoreTerminalForWorkspace } from "./workspace-service.js";
import { canAcquireExecutionLocks } from "./scheduler-service.js";

export const EXECUTION_MODES = ["FAST", "STANDARD", "STRICT"];

export const DEFAULT_EFFICIENCY_SETTINGS = {
  defaultExecutionMode: "STANDARD",
  conciseCommunication: true,
  reuseHealthySessions: true,
  automaticStageHandoff: true,
  parallelIndependentTasks: true,
  adaptiveRuntimePolling: true,
  proportionalValidation: true,
  lightweightReporting: true,
};

const SECURITY_PATTERN = /\b(auth|security|secret|token|permission|password|oauth|crypto|credential|rbac|approval|sandbox|traversal)\b/i;

export function isSecuritySensitiveTask(task) {
  if (!task || typeof task !== "object") return false;
  const text = `${task.title ?? ""} ${task.description ?? ""} ${(task.labels ?? []).join(" ")}`;
  return SECURITY_PATTERN.test(text);
}

/**
 * Recommends an execution mode based on task scope and risk.
 */
export function recommendExecutionMode(task) {
  if (!task || typeof task !== "object") return "STANDARD";
  if (isSecuritySensitiveTask(task)) return "STRICT";
  const criteriaCount = Array.isArray(task.acceptance_criteria) ? task.acceptance_criteria.length : 0;
  const labels = (task.labels ?? []).map((l) => String(l).toLowerCase());
  if (
    task.priority === "P0" ||
    labels.includes("architecture") ||
    labels.includes("migration") ||
    criteriaCount >= 5
  ) {
    return "STRICT";
  }
  if (
    (task.task_type === "bug" || labels.includes("ui") || labels.includes("small")) &&
    criteriaCount <= 2 &&
    task.priority !== "P0"
  ) {
    return "FAST";
  }
  return "STANDARD";
}

/**
 * Resolves effective execution policy while preserving mandatory security gates.
 * Security-sensitive tasks can NEVER bypass security review by selecting FAST mode.
 */
export function resolveEffectiveExecutionPolicy(task, settings = DEFAULT_EFFICIENCY_SETTINGS, requestedMode = null) {
  const securitySensitive = isSecuritySensitiveTask(task);
  const rawMode = requestedMode || settings?.defaultExecutionMode || recommendExecutionMode(task);
  const mode = EXECUTION_MODES.includes(rawMode) ? rawMode : "STANDARD";

  return {
    mode,
    securityGateRequired: securitySensitive || mode === "STRICT",
    requireDetailedPlan: mode === "STRICT",
    validationLevel: securitySensitive || mode === "STRICT" ? "comprehensive" : mode === "FAST" ? "targeted" : "standard",
    allowAutoHandoff: Boolean(settings?.automaticStageHandoff ?? true),
    allowSessionReuse: Boolean(settings?.reuseHealthySessions ?? true),
    conciseComms: Boolean(settings?.conciseCommunication ?? true),
    lightweightReport: Boolean(settings?.lightweightReporting ?? true) && !securitySensitive && mode !== "STRICT",
  };
}

/**
 * Adaptive polling interval: fast (2s) when agents are active, backs off up to 15s when idle.
 */
export function computeAdaptivePollIntervalMs({
  hasActiveAgents = false,
  consecutiveIdleTicks = 0,
  adaptiveEnabled = true,
} = {}) {
  if (!adaptiveEnabled) return 4000;
  if (hasActiveAgents) return 2000;
  if (consecutiveIdleTicks <= 1) return 4000;
  if (consecutiveIdleTicks <= 3) return 8000;
  return 15000;
}

/**
 * Deduplicates repeated transition events within a cooldown window.
 */
export function shouldEmitTransitionOnce(seenMap, key, nowMs = Date.now(), cooldownMs = 15000) {
  if (!(seenMap instanceof Map)) return true;
  const prev = seenMap.get(key);
  if (prev && nowMs - prev < cooldownMs) return false;
  seenMap.set(key, nowMs);
  return true;
}

/**
 * Concise structured communication builders (avoids greetings & full history dumps).
 */
export function formatConciseTaskAssignment({
  task,
  relevantFiles = [],
  constraints = [],
  executionResult = null,
  contextText = null,
}) {
  const criteria =
    Array.isArray(task?.acceptance_criteria) && task.acceptance_criteria.length > 0
      ? task.acceptance_criteria.join("; ")
      : "See task card";
  const desc = redactSensitive(String(task?.description ?? "")).trim();
  const filesList =
    Array.isArray(relevantFiles) && relevantFiles.length > 0
      ? relevantFiles
      : Array.isArray(task?.changed_files) && task.changed_files.length > 0
        ? task.changed_files
        : [];
  const resultText = redactSensitive(String(executionResult ?? task?.execution_result ?? "")).trim();
  const extraContext = String(contextText ?? "").trim();
  return [
    `[TASK_ASSIGNMENT | id:${task?.task_id ?? "none"}]`,
    `Objective: ${task?.title ?? ""}`,
    desc ? `Description: ${desc.slice(0, 1500)}` : "",
    filesList.length > 0 ? `Files: ${filesList.slice(0, 20).join(", ")}` : "",
    constraints.length > 0 ? `Constraints: ${constraints.join("; ")}` : "",
    `Criteria: ${criteria}`,
    resultText ? `Implementation Result: ${resultText.slice(0, 800)}` : "",
    extraContext ? `\n${extraContext}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function formatConciseResultReport({ taskId, status = "completed", changedFiles = [], tests = "none", issues = "none", evidence = [] }) {
  return [
    `[RESULT_REPORT | task:${taskId} | status:${status}]`,
    `Files: ${changedFiles.length > 0 ? changedFiles.join(", ") : "none"}`,
    `Tests: ${tests}`,
    `Issues: ${issues}`,
    evidence.length > 0 ? `Evidence: ${evidence.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
}

export function formatConciseReviewReport({ taskId, verdict = "PASS", findings = [], remediation = "none", evidence = [] }) {
  return [
    `[REVIEW_REPORT | task:${taskId} | verdict:${verdict}]`,
    `Findings: ${findings.length > 0 ? findings.join("; ") : "none"}`,
    `Remediation: ${remediation}`,
    evidence.length > 0 ? `Evidence: ${evidence.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
}

export function formatLightweightSummary({ status = "Completed", filesChanged = 0, testsPassed = 0, knownIssues = "None", readyForQa = true }) {
  return [
    `Status: ${status}`,
    `Files changed: ${filesChanged}`,
    `Tests: ${testsPassed} passed`,
    `Known issues: ${knownIssues}`,
    `Ready for QA: ${readyForQa ? "Yes" : "No"}`,
  ].join("\n");
}

/**
 * Smart context delivery: filters ONLY relevant workspace instructions, approved memory/skills,
 * task-specific failures, and acceptance criteria within a strict character budget.
 */
export function buildSmartTaskContext({
  task,
  workspaceInstructions = "",
  relevantFiles = [],
  approvedMemories = [],
  approvedSkills = [],
  recentFailures = [],
  maxChars = 6000,
} = {}) {
  const keywords = new Set(
    `${task?.title ?? ""} ${task?.description ?? ""} ${(task?.labels ?? []).join(" ")}`
      .toLowerCase()
      .split(/[^a-z0-9_-]+/)
      .filter((w) => w.length >= 3),
  );

  const isRelevant = (text) => {
    const lower = String(text ?? "").toLowerCase();
    for (const kw of keywords) {
      if (lower.includes(kw)) return true;
    }
    return false;
  };

  const memSnippets = (approvedMemories ?? [])
    .filter((m) => m.status === "approved" && !m.archived)
    .filter((m) => (task?.component_id && m.component_id === task.component_id) || isRelevant(`${m.title} ${m.content}`))
    .slice(0, 5)
    .map((m) => `- ${m.title}: ${redactSensitive(String(m.content ?? "")).slice(0, 500)}`);

  const skillSnippets = (approvedSkills ?? [])
    .filter((s) => s.status === "active" || s.status === "approved")
    .filter((s) => isRelevant(`${s.name} ${s.description}`))
    .slice(0, 5)
    .map((s) => `- ${s.name}: ${redactSensitive(String(s.description ?? "")).slice(0, 400)}`);

  const failSnippets = (recentFailures ?? [])
    .filter((f) => f.task_id === task?.task_id)
    .slice(-2)
    .map((f) => `- Prev failure: ${redactSensitive(String(f.error || f.summary || "")).slice(0, 300)}`);

  const sections = [
    `Task: ${task?.task_id ?? ""} — ${task?.title ?? ""}`,
    task?.description ? `Description: ${redactSensitive(String(task.description)).slice(0, 1500)}` : "",
    task?.acceptance_criteria?.length ? `Criteria: ${task.acceptance_criteria.join("; ")}` : "",
    workspaceInstructions ? `Workspace Rules: ${redactSensitive(workspaceInstructions).slice(0, 1200)}` : "",
    relevantFiles.length ? `Relevant Files: ${relevantFiles.slice(0, 10).join(", ")}` : "",
    memSnippets.length ? `Approved Memory:\n${memSnippets.join("\n")}` : "",
    skillSnippets.length ? `Applicable Skills:\n${skillSnippets.join("\n")}` : "",
    failSnippets.length ? `Recent Failures:\n${failSnippets.join("\n")}` : "",
  ].filter(Boolean);

  return sections.join("\n").slice(0, maxChars);
}

/**
 * Validates whether a live agent session can be safely reused without cross-workspace leakage.
 */
export function canReuseAgentSession({ session, roleId, workspace }) {
  if (!session || session.state !== "live") return { reusable: false, reason: "Session not live." };
  const st = typeof session.status === "string" ? session.status : session.status?.state;
  if (st === "blocked" || st === "error") {
    return { reusable: false, reason: `Session is ${st}.` };
  }
  const termRole = session.labels?.["itcc.role"];
  if (termRole && roleId && termRole !== roleId) {
    return { reusable: false, reason: "Session belongs to a different role." };
  }
  if (workspace) {
    const termWs = session.labels?.["itcc.workspace"];
    if (termWs && workspace.workspace_id && termWs !== workspace.workspace_id) {
      return { reusable: false, reason: "Cross-workspace session reuse forbidden." };
    }
    if (scoreTerminalForWorkspace(session, workspace) < 2) {
      return { reusable: false, reason: "Session does not match active workspace." };
    }
  }
  return { reusable: true, reason: "Healthy same-workspace session." };
}

/**
 * Evaluates immediate workflow handoff when implementation completes.
 */
export function evaluateImmediateStageHandoff({
  task,
  roles = [],
  activeLocks = [],
  alreadyDispatchedTasks = new Set(),
  settings = DEFAULT_EFFICIENCY_SETTINGS,
} = {}) {
  if (!settings?.automaticStageHandoff) {
    return { eligible: false, reason: "Automatic stage handoff disabled." };
  }
  if (!task || task.archived) {
    return { eligible: false, reason: "Task missing or archived." };
  }
  if (alreadyDispatchedTasks.has(`${task.task_id}:qa_review`)) {
    return { eligible: false, reason: "Duplicate handoff prevented." };
  }
  const reviewerId = task.reviewer;
  if (!reviewerId) {
    return { eligible: false, reason: "No reviewer assigned." };
  }
  const reviewerRole = (roles ?? []).find((r) => r.id === reviewerId && r.enabled && !r.archived);
  if (!reviewerRole) {
    return { eligible: false, reason: `Reviewer role "${reviewerId}" unavailable.` };
  }
  const lockCheck = canAcquireExecutionLocks(activeLocks, {
    workspaceId: task.workspace_id ?? task.project_id,
    componentId: task.component_id,
    agentId: reviewerId,
    workingDir: reviewerRole.cwd || null,
    stageType: "review",
  });
  if (!lockCheck.ok) {
    return { eligible: false, reason: lockCheck.reason };
  }
  return {
    eligible: true,
    nextStage: "qa_review",
    targetAgentId: reviewerId,
    reason: "Implementation verified; eligible for immediate QA handoff.",
  };
}

/**
 * Partitions tasks into non-conflicting parallelizable batches respecting dependencies & file locks.
 */
export function partitionParallelEligibleTasks(tasks = []) {
  const doneIds = new Set(tasks.filter((t) => t.status === "done").map((t) => t.task_id));
  const ready = tasks.filter(
    (t) =>
      !t.archived &&
      t.status === "todo" &&
      (t.dependencies ?? []).every((dep) => doneIds.has(dep)),
  );
  const selected = [];
  const usedComponents = new Set();
  const usedAgents = new Set();
  for (const t of ready) {
    if (t.component_id && usedComponents.has(t.component_id)) continue;
    if (t.assigned_agent && usedAgents.has(t.assigned_agent)) continue;
    selected.push(t);
    if (t.component_id) usedComponents.add(t.component_id);
    if (t.assigned_agent) usedAgents.add(t.assigned_agent);
  }
  return selected;
}

/**
 * Risk-based proportional test selection.
 */
export function selectProportionalTests({ task, changedFiles = [], mode = "STANDARD", availableTests = [] } = {}) {
  const policy = resolveEffectiveExecutionPolicy(task, DEFAULT_EFFICIENCY_SETTINGS, mode);
  if (!policy.securityGateRequired && policy.validationLevel !== "comprehensive") {
    const lowerFiles = changedFiles.map((f) => String(f).toLowerCase());
    const matched = (availableTests ?? []).filter((tPath) => {
      const base = String(tPath).toLowerCase().split(/[\\/]/).pop().replace(/\.test\.mjs$/, "");
      return lowerFiles.some((cf) => cf.includes(base) || base.split("-").some((seg) => seg.length > 3 && cf.includes(seg)));
    });
    if (matched.length > 0) {
      return { strategy: "targeted", tests: matched };
    }
  }
  return { strategy: "comprehensive", tests: [...(availableTests ?? [])] };
}
