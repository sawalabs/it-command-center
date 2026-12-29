// Shared Herdr Controller: bridges LocalStore, runtime sync, orchestration, comms,
// runtime log (activity.v1.json), and meaningful work history (worklog.v1.json).

import {
  appHome,
  readTextFile,
  writeTextFile,
  exec,
  hc,
  shared,
  setShared,
  terminals,
  terminalRows,
  agents,
  panes,
  spaces,
  checking,
  run,
  notify,
  playSound,
  settings as herdrSettings,
  window as win,
} from "herdr";
import {
  LocalStore,
  createDefaultConfigStore,
  createDefaultActivityStore,
  createDefaultOrchestrationStore,
  createDefaultWorklogStore,
  migrateConfigStore,
  migrateActivityStore,
  migrateOrchestrationStore,
  migrateWorklogStore,
} from "./storage.js";
import { probeInstalledProviders } from "./providers.js";
import {
  buildRuntimeSnapshot,
  detectRuntimeTransitions,
  startAgentSession,
  stopAgentSession,
  focusAgentSession,
} from "./runtime.js";
import { appendActivityEvent, EVIDENCE_TYPES } from "./activity.js";
import { deliverInterAgentMessage } from "./comms.js";
import {
  createOrchestrationTask,
  updateTaskState,
  cancelTask,
  requestHumanApproval,
  resolveHumanApproval,
  buildTaskActivityEvent,
} from "./orchestrator.js";
import {
  createWorkRecord,
  upsertWorkRecord,
  mergeWorkEvidence,
  appendConversationRecord,
  appendExecutionRecord,
} from "./work-history.js";
import {
  createDefaultTasksStore,
  migrateTasksStore,
} from "./task-repository.js";
import {
  createKanbanTask,
  createTaskBreakdown,
  editKanbanTask,
  assignKanbanTask,
  transitionKanbanTask,
  recordTaskReviewOutcome,
  recordTaskApprovalDecision,
  archiveKanbanTask,
  unarchiveKanbanTask,
  consolidateDuplicateReviewTask,
  linkWorkHistoryToTask,
} from "./task-service.js";
import {
  ensureProjectTeam,
  getSortedRoles,
  getPrimaryCoordinator,
  addCustomRole,
  editRoleInTeam,
  duplicateRoleInTeam,
  reorderRoleInTeam,
  archiveRoleInTeam,
  setPrimaryCoordinator,
  validateDynamicDelegationTarget,
} from "./team-service.js";
import {
  parseStructuredReport,
  collectSessionEvidence,
} from "./collector.js";
import { validateAgentConfig, sanitizeEnvForPersistence } from "./security.js";
import { resolveProject } from "./state.js";
import {
  createDefaultMessagesStore,
  migrateMessagesStore,
  appendInboxMessage,
  deliverMessageToAgent,
  markMessageRead,
  markThreadRead,
  archiveThread,
  restoreThread,
  cancelPendingMessage,
  DELIVERY_STATES,
} from "./message-service.js";
import {
  createDefaultNotificationsStore,
  migrateNotificationsStore,
  appendNotification,
  markNotificationRead,
  markAllNotificationsRead,
  updateNotificationPreferences,
  shouldDeliverAlert,
} from "./notification-service.js";
import {
  createDefaultApprovalsStore,
  migrateApprovalsStore,
  createApprovalRequest,
  decideApprovalRequest,
  recordApprovalExecutionOutcome,
  reconcileInterruptedApprovals,
  classifyAwaitingInput,
  GOVERNANCE_TYPES,
  APPROVAL_STATES,
} from "./approval-service.js";
import {
  createDefaultGitStore,
  migrateGitStore,
  inspectGitRepository,
  createLocalBranch,
  switchLocalBranch,
  readRepoDiff,
  createLocalPrDraft,
  fetchGitHubPullRequests,
} from "./git-service.js";
import {
  fetchGitHubWorkflowRuns,
  inspectLocalInfraReadiness,
} from "./cicd-service.js";
import {
  createDefaultWorkspacesStore,
  migrateWorkspacesStore,
  resolveWorkspace,
  createWorkspace,
  updateWorkspace,
  switchActiveWorkspace,
  archiveWorkspace,
  restoreWorkspace,
  addComponentToWorkspace,
  archiveComponentInWorkspace,
  migrateLegacyToWorkspaces,
  normalizeFsPath,
} from "./workspace-service.js";
import {
  createDefaultMemoryStore,
  migrateMemoryStore,
  createMemoryRecord,
  editMemoryRecord,
  archiveMemoryRecord,
  deleteMemoryRecord,
  promoteMemoryRecord,
  extractMemoryFromWorkRecord,
  buildAgentExecutionContext,
} from "./memory-service.js";
import {
  createDefaultChangesStore,
  migrateChangesStore,
  createReviewFinding,
  resolveReviewFinding,
  createLocalCheckpoint,
} from "./changes-service.js";
import {
  createDefaultBuildTestStore,
  migrateBuildTestStore,
  addBuildCommand,
  editBuildCommand,
  setWorkspaceValidationPolicy,
  runConfiguredCommand,
} from "./build-test-service.js";
import {
  createDefaultSkillsStore,
  migrateSkillsStore,
  createSkillRecord,
  transitionSkillStatus,
  updateSkillWithNewVersion,
  rollbackSkillVersion,
  promoteSkillRecord,
  flagSkillsForRevalidation,
} from "./skill-service.js";
import {
  createDefaultLearningStore,
  migrateLearningStore,
  recordProductOwnerRejection,
  evaluateAcceptedTaskForLearning,
  resolveExecutionContextWithSkills,
} from "./learning-service.js";

function makeStore() {
  return new LocalStore({
    baseDir: appHome(),
    readFile: (p) => readTextFile(p),
    writeFile: (p, text, expected) => writeTextFile(p, text, expected),
    cache: typeof localStorage !== "undefined" ? localStorage : null,
  });
}

export function getConfigStore() {
  return shared("itcc.config") ?? createDefaultConfigStore();
}

export function getActivityStore() {
  return shared("itcc.activity") ?? createDefaultActivityStore();
}

export function getOrchestrationStore() {
  return shared("itcc.orchestration") ?? createDefaultOrchestrationStore();
}

export function getWorklogStore() {
  return shared("itcc.worklog") ?? createDefaultWorklogStore();
}

function mapTaskStatusToWorkStatus(status) {
  if (status === "done") return "completed";
  if (status === "in_progress" || status === "in_review" || status === "awaiting_approval") return "working";
  if (status === "blocked") return "blocked";
  if (status === "cancelled") return "cancelled";
  return "assigned";
}

/**
 * Returns a merged view of persisted worklog records plus live Kanban task history
 * so Overview and per-agent History tabs always reflect real task work, reviews,
 * handoffs, and executions even when orchestrated via tasks.v1.json or hc send.
 */
export function getEffectiveWorklogStore() {
  const raw = getWorklogStore();
  const tasks = (getTasksStore().tasks ?? []).filter((t) => !t.archived);
  const workItems = [...(raw.workItems ?? [])];
  const conversations = [...(raw.conversations ?? [])];
  const executions = [...(raw.executions ?? [])];

  const existingWorkKeys = new Set(
    workItems.map((w) => `${w.task_id || ""}|${w.agent_id || ""}`),
  );
  const existingExecIds = new Set(executions.map((e) => e.exec_id));
  const existingConvIds = new Set(conversations.map((c) => c.conv_id));

  for (const task of tasks) {
    const recs = Array.isArray(task.execution_records) ? task.execution_records : [];
    const primaryAgent = task.assigned_agent || task.created_by || "tech-leader";
    const primaryKey = `${task.task_id}|${primaryAgent}`;

    if (!existingWorkKeys.has(primaryKey)) {
      existingWorkKeys.add(primaryKey);
      const actions = recs.map((r) => ({
        timestamp: r.completed_at || r.started_at || task.updated_at || task.created_at,
        kind: r.stage || "action",
        description: `[${r.agent_id || primaryAgent}] ${r.summary || r.stage || "updated"}`,
        evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
        source_reference: `task:${task.task_id}`,
      }));
      const tests = task.review_result
        ? [
            {
              kind: "review",
              status: task.review_status || "recorded",
              summary: task.review_result,
              evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
            },
          ]
        : [];

      workItems.push({
        work_id: `task-work-${task.task_id}`,
        task_id: task.task_id,
        project_id: task.project_id || "default",
        title: `${task.task_id}: ${task.title}`,
        objective: task.description || task.title,
        instruction: task.description || task.title,
        agent_id: primaryAgent,
        assigned_by: task.created_by || "product-owner",
        session_id: task.session_id || null,
        cwd: null,
        started_at: task.started_at || task.created_at,
        completed_at: task.completed_at || null,
        status: mapTaskStatusToWorkStatus(task.status),
        summary: task.execution_result || task.review_result || task.description || null,
        actions,
        files_changed: [],
        test_review_results: tests,
        decisions: [],
        blockers: task.blocker
          ? [{ timestamp: task.updated_at || task.created_at, description: task.blocker, resolved: false }]
          : [],
        final_result: task.review_result || task.execution_result || null,
        evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
      });
    }

    // Also reflect QA Reviewer participation in that reviewer's division History.
    if (task.reviewer && task.reviewer !== primaryAgent) {
      const reviewerRecs = recs.filter((r) => r.agent_id === task.reviewer);
      if (reviewerRecs.length > 0 || task.review_result || task.status === "in_review") {
        const revKey = `${task.task_id}|${task.reviewer}`;
        if (!existingWorkKeys.has(revKey)) {
          existingWorkKeys.add(revKey);
          const firstRev = reviewerRecs[0];
          const lastRev = reviewerRecs[reviewerRecs.length - 1];
          workItems.push({
            work_id: `task-review-${task.task_id}-${task.reviewer}`,
            task_id: task.task_id,
            project_id: task.project_id || "default",
            title: `[Review] ${task.task_id}: ${task.title}`,
            objective: task.description || task.title,
            instruction: `Review ${task.task_id} against acceptance criteria.`,
            agent_id: task.reviewer,
            assigned_by: task.created_by || "tech-leader",
            session_id: lastRev?.session_id || null,
            cwd: null,
            started_at: firstRev?.started_at || task.updated_at || task.created_at,
            completed_at:
              task.review_status === "passed" || task.status === "done"
                ? lastRev?.completed_at || task.completed_at || task.updated_at
                : null,
            status:
              task.review_status === "passed"
                ? "completed"
                : task.review_status === "changes_requested"
                  ? "blocked"
                  : "working",
            summary: task.review_result || lastRev?.summary || "QA review in progress.",
            actions: reviewerRecs.map((r) => ({
              timestamp: r.completed_at || r.started_at || task.updated_at,
              kind: r.stage || "review",
              description: r.summary || "QA review record",
              evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
              source_reference: `task:${task.task_id}`,
            })),
            files_changed: [],
            test_review_results: task.review_result
              ? [
                  {
                    kind: "review",
                    status: task.review_status || "recorded",
                    summary: task.review_result,
                    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
                  },
                ]
              : [],
            decisions: [],
            blockers: [],
            final_result: task.review_result || null,
            evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
          });
        }
      }
    }

    for (const rec of recs) {
      const recId = rec.exec_record_id || `${task.task_id}-${rec.stage}-${rec.started_at}`;
      const execId = `task-${recId}`;
      const ts = rec.completed_at || rec.started_at || task.updated_at || task.created_at;
      const agentId = rec.agent_id || primaryAgent;

      if (!existingExecIds.has(execId)) {
        existingExecIds.add(execId);
        executions.push({
          exec_id: execId,
          project_id: task.project_id || "default",
          agent_id: agentId,
          session_id: rec.session_id || null,
          task_id: task.task_id,
          kind:
            rec.stage === "review" || rec.stage === "re_review"
              ? "test_result"
              : rec.stage === "approval"
                ? "approval_decision"
                : "command",
          timestamp: ts,
          summary: `[${task.task_id} • ${rec.stage || "step"}] ${rec.summary || ""}`.trim(),
          status: rec.status || "completed",
          source_reference: `task:${task.task_id}`,
          evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
          metadata: {},
        });
      }

      const convId = `task-conv-${recId}`;
      if (rec.summary && !existingConvIds.has(convId)) {
        existingConvIds.add(convId);
        const isPlanning = rec.stage === "planning" || rec.stage === "approval";
        const isReview = rec.stage === "review" || rec.stage === "re_review";
        conversations.push({
          conv_id: convId,
          project_id: task.project_id || "default",
          agent_id: agentId,
          session_id: rec.session_id || null,
          task_id: task.task_id,
          kind: isPlanning ? "task_delegation" : isReview ? "final_report" : "progress_report",
          sender: agentId,
          recipient: isPlanning ? task.assigned_agent || "team" : task.created_by || "tech-leader",
          timestamp: ts,
          content: `[${task.task_id}] ${rec.summary}`,
          delivery_status: "recorded",
          evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
          source_reference: `task:${task.task_id}`,
        });
      }
    }
  }

  workItems.sort((a, b) => String(b.started_at ?? "").localeCompare(String(a.started_at ?? "")));
  conversations.sort((a, b) => String(b.timestamp ?? "").localeCompare(String(a.timestamp ?? "")));
  executions.sort((a, b) => String(b.timestamp ?? "").localeCompare(String(a.timestamp ?? "")));

  return {
    ...raw,
    workItems,
    conversations,
    executions,
  };
}

export function getTasksStore() {
  return shared("itcc.tasks") ?? createDefaultTasksStore();
}

export function getMessagesStore() {
  return shared("itcc.messages") ?? createDefaultMessagesStore();
}

export function getNotificationsStore() {
  return shared("itcc.notifications") ?? createDefaultNotificationsStore();
}

export function getApprovalsStore() {
  return shared("itcc.approvals") ?? createDefaultApprovalsStore();
}

export function getGitStore() {
  return shared("itcc.git") ?? createDefaultGitStore();
}

export function getWorkspacesStore() {
  return shared("itcc.workspaces") ?? createDefaultWorkspacesStore();
}

export function getActiveWorkspace() {
  const wsStore = getWorkspacesStore();
  const active = resolveWorkspace(wsStore, wsStore.activeWorkspaceId);
  return active ?? wsStore.workspaces[0] ?? null;
}

export function getWorkspaceWorkingDir(ws) {
  if (!ws) return "";
  const root = String(ws.root_dir ?? "").trim();
  if (root) return root;
  const cmpDir = (ws.components ?? []).find((c) => !c.archived && String(c.working_dir ?? "").trim())?.working_dir;
  return String(cmpDir ?? "").trim();
}

/**
 * Ensures Herdr Desktop's active Space (and default terminal) is rooted in the active
 * workspace's folder rather than an inherited/temp directory.
 */
export function syncWorkspaceSpace(ws) {
  if (checking() || !ws) return false;
  const dir = getWorkspaceWorkingDir(ws);
  if (!dir) return false;
  const normDir = normalizeFsPath(dir);
  const allSpaces = spaces() ?? [];
  const existing = allSpaces.find((s) => normalizeFsPath(s.folder) === normDir);
  if (existing) {
    if (!existing.active) {
      run("space.select", { id: existing.id });
    }
    return true;
  }
  run("space.new", { name: ws.name, folder: dir });
  return true;
}

export function getMemoryStore() {
  return shared("itcc.memory") ?? createDefaultMemoryStore();
}

export function getChangesStore() {
  return shared("itcc.changes") ?? createDefaultChangesStore();
}

export function getBuildTestStore() {
  return shared("itcc.buildTest") ?? createDefaultBuildTestStore();
}

export function getSkillsStore() {
  return shared("itcc.skills") ?? createDefaultSkillsStore();
}

export const APP_VERSION = "0.1.0";

export function getInstallMeta() {
  return (
    shared("itcc.installMeta") ?? {
      schemaVersion: 1,
      version: APP_VERSION,
      installedAt: null,
      updatedAt: null,
      herdrVersion: null,
      installMode: "direct",
    }
  );
}

export function getLearningStore() {
  return shared("itcc.learning") ?? createDefaultLearningStore();
}

export function getLiveGitSnapshot(projectId = null) {
  const project = projectId ?? resolveProject(shared("itcc.project"));
  return (shared("itcc.gitLive") ?? {})[project] ?? null;
}

export function getLivePrList(projectId = null) {
  const project = projectId ?? resolveProject(shared("itcc.project"));
  return (shared("itcc.prLive") ?? {})[project] ?? null;
}

export function getLiveCicdSnapshot(projectId = null) {
  const project = projectId ?? resolveProject(shared("itcc.project"));
  return (shared("itcc.cicdLive") ?? {})[project] ?? null;
}

export function getLiveInfraReadiness(projectId = null) {
  const project = projectId ?? resolveProject(shared("itcc.project"));
  return (shared("itcc.infraLive") ?? {})[project] ?? null;
}

export function getProviderProbes() {
  return shared("itcc.providers") ?? {};
}

export function getActiveProjectTeam(projectId = null) {
  const cfg = getConfigStore();
  const project = projectId ?? resolveProject(shared("itcc.project"));
  return ensureProjectTeam(cfg, project);
}

export function getActiveProjectRoles(opts = {}) {
  const team = getActiveProjectTeam(opts.projectId ?? null);
  return getSortedRoles(team, opts);
}

export function getLiveRuntime(startingRoles = new Set()) {
  const team = getActiveProjectTeam();
  const liveTerms = terminals() ?? [];
  const liveTermMap = new Map(liveTerms.filter((t) => t.state === "live").map((t) => [t.address, t]));
  const centralApprovals = getApprovalsStore().approvals ?? [];
  // Only active provider_permission prompts whose live terminal is actually blocked should affect runtime status.
  const activeProviderPrompts = centralApprovals
    .filter((a) => {
      if (a.status !== APPROVAL_STATES.PENDING) return false;
      if (a.governance_type !== GOVERNANCE_TYPES.PROVIDER_PERMISSION) return false;
      if (!a.session_id) return false;
      const t = liveTermMap.get(a.session_id);
      if (!t) return false;
      const st = typeof t.status === "string" ? t.status : t.status?.state;
      return st === "blocked";
    })
    .map((a) => ({ ...a, agent_id: a.requesting_agent_id }));
  return buildRuntimeSnapshot({
    roles: team.roles,
    terminalsList: liveTerms,
    agentsList: agents(),
    panesList: panes(),
    startingRoles,
    pendingApprovals: activeProviderPrompts,
  });
}

export async function hydrateStores() {
  const store = makeStore();
  const [cfg, act, orch, worklog, tasks, messages, notifications, rawApprovals, gitStore, rawWs, memStore, chgStore, btStore, skillsStore, learningStore, installMeta] = await Promise.all([
    store.load("config", migrateConfigStore),
    store.load("activity", migrateActivityStore),
    store.load("orchestration", migrateOrchestrationStore),
    store.load("worklog", migrateWorklogStore),
    store.load("tasks", migrateTasksStore),
    store.load("messages", migrateMessagesStore),
    store.load("notifications", migrateNotificationsStore),
    store.load("approvals", migrateApprovalsStore),
    store.load("git-state", migrateGitStore),
    store.load("workspaces", migrateWorkspacesStore),
    store.load("memory", migrateMemoryStore),
    store.load("changes", migrateChangesStore),
    store.load("build-test", migrateBuildTestStore),
    store.load("skills", migrateSkillsStore),
    store.load("learning", migrateLearningStore),
    store.load("install-meta", (raw) =>
      raw && typeof raw === "object"
        ? { schemaVersion: 1, version: APP_VERSION, ...raw }
        : { schemaVersion: 1, version: APP_VERSION, installedAt: null, updatedAt: null, herdrVersion: null, installMode: "direct" },
    ),
  ]);

  let wsStore = rawWs;
  if (!wsStore.migratedFromLegacy) {
    const mig = migrateLegacyToWorkspaces({
      workspacesStore: wsStore,
      configStore: cfg,
      gitStore,
    });
    if (mig.ok) {
      await store.save("migration-backup", mig.backup);
      wsStore = mig.store;
      await store.save("workspaces", wsStore);
    }
  }

  // Reconcile any interrupted provider-managed approval requests against live sessions.
  const liveIds = new Set(
    (terminals() ?? []).filter((t) => t.state === "live").map((t) => t.address),
  );
  const reconciled = reconcileInterruptedApprovals(rawApprovals, liveIds);
  const approvals = reconciled.store;
  if (reconciled.changed) {
    await store.save("approvals", approvals);
  }

  setShared("itcc.config", cfg);
  setShared("itcc.activity", act);
  setShared("itcc.orchestration", orch);
  setShared("itcc.worklog", worklog);
  setShared("itcc.tasks", tasks);
  setShared("itcc.messages", messages);
  setShared("itcc.notifications", notifications);
  setShared("itcc.approvals", approvals);
  setShared("itcc.git", gitStore);
  setShared("itcc.workspaces", wsStore);
  setShared("itcc.memory", memStore);
  setShared("itcc.changes", chgStore);
  setShared("itcc.buildTest", btStore);
  setShared("itcc.skills", skillsStore);
  setShared("itcc.learning", learningStore);
  setShared("itcc.installMeta", installMeta);

  const platform = win()?.platform ?? "windows";
  const probes = await probeInstalledProviders(exec, platform);
  setShared("itcc.providers", probes);

  // Sync active workspace project alias & ensure Herdr's terminal space starts in workspace root_dir.
  const activeWs = resolveWorkspace(wsStore, wsStore.activeWorkspaceId);
  if (activeWs) {
    const alias = activeWs.legacy_project_aliases?.[0] ?? activeWs.name;
    if (alias) setShared("itcc.project", alias);
    syncWorkspaceSpace(activeWs);
  }

  // Auto-refresh live Git & CI/CD state for the active project on startup.
  const activeProject = resolveProject(shared("itcc.project"));
  await refreshGitAndCicdAction(activeProject);
  return { store, cfg, act, orch, worklog, tasks, messages, notifications, approvals, gitStore, probes };
}

export async function refreshExternalStores() {
  const store = makeStore();
  const [tasks, messages, notifications, approvals, worklog] = await Promise.all([
    store.load("tasks", migrateTasksStore),
    store.load("messages", migrateMessagesStore),
    store.load("notifications", migrateNotificationsStore),
    store.load("approvals", migrateApprovalsStore),
    store.load("worklog", migrateWorklogStore),
  ]);

  const curTasks = getTasksStore();
  if (tasks.updatedAt !== curTasks.updatedAt || tasks.tasks.length !== curTasks.tasks.length) {
    setShared("itcc.tasks", tasks);
  }
  const curMsgs = getMessagesStore();
  if (messages.updatedAt !== curMsgs.updatedAt || messages.messages.length !== curMsgs.messages.length) {
    setShared("itcc.messages", messages);
  }
  const curNotifs = getNotificationsStore();
  if (
    notifications.updatedAt !== curNotifs.updatedAt ||
    notifications.notifications.length !== curNotifs.notifications.length
  ) {
    setShared("itcc.notifications", notifications);
  }
  const curAprs = getApprovalsStore();
  if (
    approvals.updatedAt !== curAprs.updatedAt ||
    approvals.approvals.length !== curAprs.approvals.length
  ) {
    setShared("itcc.approvals", approvals);
  }
  const curWl = getWorklogStore();
  if (
    worklog.updatedAt !== curWl.updatedAt ||
    worklog.workItems.length !== curWl.workItems.length ||
    worklog.conversations.length !== curWl.conversations.length ||
    worklog.executions.length !== curWl.executions.length
  ) {
    setShared("itcc.worklog", worklog);
  }
  return { tasks, messages, notifications, approvals, worklog };
}

export async function refreshExternalTasks() {
  const res = await refreshExternalStores();
  return res.tasks;
}

async function saveTasks(nextTasksList) {
  const store = makeStore();
  const cur = getTasksStore();
  const next = { ...cur, tasks: nextTasksList };
  setShared("itcc.tasks", next);
  await store.save("tasks", next);
  return next;
}

export async function recordActivity(eventInput) {
  const store = makeStore();
  const cfg = getConfigStore();
  const act = getActivityStore();
  const res = appendActivityEvent(act.events, eventInput, cfg.retention);
  if (!res.added) return res;
  const nextAct = { ...act, events: res.events };
  setShared("itcc.activity", nextAct);
  await store.save("activity", nextAct);
  return res;
}

async function saveWorklog(nextWorklog) {
  const store = makeStore();
  setShared("itcc.worklog", nextWorklog);
  await store.save("worklog", nextWorklog);
  return nextWorklog;
}

async function saveMessages(nextMessagesStore) {
  const store = makeStore();
  setShared("itcc.messages", nextMessagesStore);
  await store.save("messages", nextMessagesStore);
  return nextMessagesStore;
}

async function saveNotifications(nextNotifStore) {
  const store = makeStore();
  setShared("itcc.notifications", nextNotifStore);
  await store.save("notifications", nextNotifStore);
  return nextNotifStore;
}

async function saveApprovals(nextAprStore) {
  const store = makeStore();
  setShared("itcc.approvals", nextAprStore);
  await store.save("approvals", nextAprStore);
  return nextAprStore;
}

function readTerminalSnippet(sessionId) {
  if (!sessionId) return "";
  try {
    const view = terminalRows(sessionId, 0, 24);
    if (!view || !Array.isArray(view.rows)) return "";
    return view.rows
      .slice(-12)
      .map((r) => (r.cells ?? []).map((c) => c.text ?? "").join("").trimEnd())
      .filter(Boolean)
      .join("\n")
      .slice(0, 600);
  } catch {
    return "";
  }
}

function resolveBackgroundEventProject(evt, fallbackProject) {
  const tasks = getTasksStore().tasks ?? [];
  // 1. Prefer an active task explicitly linked to this runtime session.
  if (evt.session_id) {
    const bySession = tasks.find(
      (t) => !t.archived && t.session_id === evt.session_id && t.status !== "done" && t.status !== "cancelled",
    );
    if (bySession?.project_id) return bySession.project_id;
  }
  // 2. Match session/agent working directory against registered workspace/component roots.
  const cwd = String(evt.cwd ?? "").trim().replace(/\\/g, "/").toLowerCase();
  if (cwd) {
    const wsList = getWorkspacesStore().workspaces ?? [];
    for (const ws of wsList) {
      if (ws.archived) continue;
      const root = String(ws.root_dir ?? "").trim().replace(/\\/g, "/").toLowerCase();
      if (root && cwd.startsWith(root)) return ws.name;
      for (const cmp of ws.components ?? []) {
        const cmpDir = String(cmp.working_dir ?? "").trim().replace(/\\/g, "/").toLowerCase();
        if (cmpDir && cwd.startsWith(cmpDir)) return ws.name;
      }
    }
  }
  // 3. Fallback to an in-progress task owned by this agent, then active project.
  const byAgent = tasks.find(
    (t) =>
      !t.archived &&
      t.status === "in_progress" &&
      (t.assigned_agent === evt.agent_id || t.current_executing_agent === evt.agent_id),
  );
  return byAgent?.project_id ?? fallbackProject;
}

export async function switchWorkspaceByProjectNameAction(projectName) {
  const targetName = String(projectName ?? "").trim();
  if (!targetName || targetName === "all") return { ok: false, error: "Invalid workspace name." };
  const wsStore = getWorkspacesStore();
  const match = (wsStore.workspaces ?? []).find(
    (w) =>
      w.name === targetName ||
      w.workspace_id === targetName ||
      (w.legacy_project_aliases ?? []).includes(targetName),
  );
  if (match && !match.archived) {
    return switchWorkspaceAction(match.workspace_id);
  }
  setShared("itcc.project", targetName);
  return { ok: true, workspace: null };
}

export async function syncRuntimeTransitions(prevSnapshot, nextSnapshot) {
  const fallbackProject = resolveProject(shared("itcc.project"));
  const emitted = detectRuntimeTransitions(prevSnapshot, nextSnapshot, fallbackProject);
  for (const evt of emitted) {
    const eventProject = resolveBackgroundEventProject(evt, fallbackProject);
    const scopedEvt = { ...evt, project_id: eventProject };
    await recordActivity(scopedEvt);

    // Emit meaningful notifications ONLY for non-routine runtime events (never idle <-> working).
    if (scopedEvt.event_type === "agent_started") {
      await emitNotificationAction({
        project_id: eventProject,
        source_agent_id: scopedEvt.agent_id,
        event_type: "agent_started",
        severity: "info",
        title: `Agent started: ${scopedEvt.agent_id}`,
        description: scopedEvt.description,
        source_reference: scopedEvt.source_reference,
      });
    } else if (scopedEvt.event_type === "error_occurred") {
      await emitNotificationAction({
        project_id: eventProject,
        source_agent_id: scopedEvt.agent_id,
        event_type: "agent_failed",
        severity: "critical",
        title: `Agent error: ${scopedEvt.agent_id}`,
        description: scopedEvt.description,
        source_reference: scopedEvt.source_reference,
      });
    } else if (scopedEvt.event_type === "approval_requested" && scopedEvt.session_id) {
      // Inspect available terminal context to distinguish Clarification Request vs Native Provider Permission.
      const snippet = readTerminalSnippet(scopedEvt.session_id);
      const inputKind = classifyAwaitingInput(snippet);
      const activeTasks = getTasksStore().tasks.filter(
        (t) =>
          t.project_id === eventProject &&
          !t.archived &&
          t.status === "in_progress" &&
          (t.assigned_agent === scopedEvt.agent_id || t.current_executing_agent === scopedEvt.agent_id),
      );
      const relatedTaskId = activeTasks[0]?.task_id ?? null;

      if (inputKind === "clarification_question" || inputKind === "clarification") {
        // Clarification requests belong in Inbox + Notification Center, NOT as command permission approvals.
        await sendInboxMessageAction({
          projectId: eventProject,
          senderId: scopedEvt.agent_id,
          recipientId: "product-owner",
          taskId: relatedTaskId,
          messageType: "clarification_request",
          content:
            snippet ||
            `Agent ${scopedEvt.agent_id} (session ${scopedEvt.session_id}) is requesting clarification before continuing.`,
          deliverNow: false,
        });
      } else {
        await createApprovalRequestAction({
          project_id: eventProject,
          task_id: relatedTaskId,
          requesting_agent_id: scopedEvt.agent_id,
          session_id: scopedEvt.session_id,
          category: "other_permission",
          governance_type: GOVERNANCE_TYPES.PROVIDER_PERMISSION,
          input_kind: inputKind,
          title: `${scopedEvt.agent_id} awaiting input (${inputKind.replace(/_/g, " ")})`,
          description:
            snippet ||
            `Live session ${scopedEvt.session_id} reported OSC 7501 blocked/awaiting_input. Focus terminal to respond natively.`,
          requested_action: `Native provider input (${inputKind.replace(/_/g, " ")}) in session ${scopedEvt.session_id}`,
          requested_scope: eventProject,
          risk_level: inputKind === "permission_approval" ? "high" : "medium",
          source_evidence: `hc:${scopedEvt.session_id}`,
          native_handoff_required: true,
        });
      }
    }
  }
}

async function saveProjectTeam(nextTeam, projectId = null) {
  const store = makeStore();
  const cfg = getConfigStore();
  const project = projectId ?? resolveProject(shared("itcc.project"));
  const nextCfg = {
    ...cfg,
    teamsByProject: {
      ...(cfg.teamsByProject ?? {}),
      [project]: nextTeam,
    },
  };
  setShared("itcc.config", nextCfg);
  const saved = await store.save("config", nextCfg);
  return { ok: saved.ok, error: saved.error ?? null, team: nextTeam };
}

export async function saveRoleConfiguration(updatedRole) {
  const team = getActiveProjectTeam();
  const res = editRoleInTeam(team, updatedRole.id, updatedRole);
  if (!res.ok) return { ok: false, error: res.error };
  const saved = await saveProjectTeam(res.team);
  return { ok: saved.ok, error: saved.error, role: res.role };
}

export async function toggleRoleEnabled(roleId) {
  const team = getActiveProjectTeam();
  const role = team.roles.find((r) => r.id === roleId);
  if (!role) return { ok: false, error: "Role not found." };
  return saveRoleConfiguration({ ...role, enabled: !role.enabled });
}

export async function addCustomRoleAction(input) {
  const team = getActiveProjectTeam();
  const res = addCustomRole(team, input);
  if (!res.ok) return res;
  const saved = await saveProjectTeam(res.team);
  return { ok: saved.ok, error: saved.error, role: res.role };
}

export async function duplicateRoleAction(roleId) {
  const team = getActiveProjectTeam();
  const res = duplicateRoleInTeam(team, roleId);
  if (!res.ok) return res;
  const saved = await saveProjectTeam(res.team);
  return { ok: saved.ok, error: saved.error, role: res.role };
}

export async function reorderRoleAction(roleId, direction) {
  const team = getActiveProjectTeam();
  const res = reorderRoleInTeam(team, roleId, direction);
  if (!res.ok) return res;
  return saveProjectTeam(res.team);
}

export async function setPrimaryCoordinatorAction(roleId) {
  const team = getActiveProjectTeam();
  const res = setPrimaryCoordinator(team, roleId);
  if (!res.ok) return res;
  return saveProjectTeam(res.team);
}

export async function archiveRoleAction(roleId, { confirmed = false, reassignTo = null } = {}) {
  const project = resolveProject(shared("itcc.project"));
  const team = getActiveProjectTeam(project);
  const allTasks = getTasksStore().tasks;
  const projectTasks = allTasks.filter((t) => t.project_id === project);

  const res = archiveRoleInTeam(team, roleId, {
    activeTasks: projectTasks,
    confirmed,
    reassignTo,
  });
  if (!res.ok) return res;

  // Reassign any active tasks before saving archived role; Work History is untouched.
  if (res.reassignedTaskIds.length > 0) {
    let nextTasks = allTasks;
    for (const tid of res.reassignedTaskIds) {
      nextTasks = assignKanbanTask(nextTasks, tid, res.reassignTo).tasks;
    }
    await saveTasks(nextTasks);
  }
  const saved = await saveProjectTeam(res.team, project);
  return { ...res, ok: saved.ok, error: saved.error };
}

export async function launchRole(roleId, opts = {}) {
  const team = getActiveProjectTeam();
  const role = team.roles.find((r) => r.id === roleId);
  if (!role) return { ok: false, error: `Role "${roleId}" not found in active project team.` };

  const project = resolveProject(shared("itcc.project"));
  const runtime = getLiveRuntime()[roleId];
  const liveCount = runtime?.sessions?.length ?? (runtime?.sessionId ? 1 : 0);
  const guard = validateDynamicDelegationTarget(team, roleId, liveCount);
  if (!guard.ok) return { ok: false, error: guard.error };

  const allowDup = Boolean(opts.allowDuplicate) || (liveCount > 0 && liveCount < (role.max_concurrent_instances ?? 1));
  const platform = win()?.platform ?? "windows";
  const activeWs = getActiveWorkspace();
  const workspaceCwd = getWorkspaceWorkingDir(activeWs) || null;
  const effectiveCwdOverride = opts.cwdOverride || role.cwd || workspaceCwd;

  const res = await startAgentSession({
    roleCfg: role,
    currentRuntime: runtime,
    projectId: project,
    workspaceId: activeWs?.workspace_id ?? null,
    cwdOverride: effectiveCwdOverride,
    initialTask: opts.initialTask ?? null,
    allowDuplicate: allowDup,
    execFn: exec,
    hcFn: hc,
    platform,
  });

  if (res.ok) {
    if (!checking() && opts.attach !== false) {
      run("terminal.keep", { terminal: res.sessionId, place: "tab" });
    }
    await recordActivity({
      project_id: project,
      agent_id: roleId,
      session_id: res.sessionId,
      task_id: opts.taskId ?? null,
      event_type: "agent_started",
      description: `Started ${role.name} (${role.provider}) as session ${res.sessionId}.`,
      execution_status: "starting",
      source_reference: `hc:${res.sessionId}`,
      evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
    });
  } else {
    await recordActivity({
      project_id: project,
      agent_id: roleId,
      session_id: runtime?.sessionId ?? null,
      task_id: opts.taskId ?? null,
      event_type: "error_occurred",
      description: `Failed to start ${role.name}: ${res.error}`,
      execution_status: "error",
      source_reference: `role:${roleId}`,
      evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
    });
  }
  return res;
}

export async function stopRole(roleId, confirmed = false) {
  const project = resolveProject(shared("itcc.project"));
  const runtime = getLiveRuntime()[roleId];
  const res = await stopAgentSession({ runtime, confirmed, hcFn: hc });
  if (res.ok) {
    await recordActivity({
      project_id: project,
      agent_id: roleId,
      session_id: res.sessionId,
      event_type: "agent_stopped",
      description: `Stopped ${roleId} session ${res.sessionId}.`,
      execution_status: "stopped",
      source_reference: `hc:${res.sessionId}`,
      evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
    });
  }
  return res;
}

export async function restartRole(roleId, confirmed = false) {
  const runtime = getLiveRuntime()[roleId];
  if (runtime?.sessionId) {
    const stopped = await stopRole(roleId, confirmed);
    if (!stopped.ok) return stopped;
  }
  return launchRole(roleId);
}

export function focusRole(roleId) {
  const runtime = getLiveRuntime()[roleId];
  if (!runtime?.sessionId) return false;
  setShared("itcc.agent", roleId);
  return focusAgentSession(runtime, run);
}

/**
 * Delegates a structured task from `assignedBy` to `assignedTo`.
 * Records a grouped Work History item, Conversation entry, and Runtime Log entry.
 */
export async function delegateTaskToRole({
  title,
  objective,
  assignedBy = null,
  assignedTo,
  ownedFiles = [],
  worktreePath = "",
  dependsOn = [],
  acceptanceCriteria = [],
}) {
  const store = makeStore();
  const project = resolveProject(shared("itcc.project"));
  const team = getActiveProjectTeam(project);
  const coord = getPrimaryCoordinator(team);
  const effectiveSender = assignedBy ?? coord?.id ?? "product-owner";

  // Validate target role dynamically (reject nonexistent, archived, or disabled roles).
  const liveSnap = getLiveRuntime();
  const liveCount = liveSnap[assignedTo]?.sessions?.length ?? 0;
  const targetCheck = validateDynamicDelegationTarget(team, assignedTo, 0);
  if (!targetCheck.ok) {
    await recordActivity({
      project_id: project,
      agent_id: assignedTo,
      event_type: "blocker_reported",
      description: `Delegation rejected: ${targetCheck.error}`,
      execution_status: "blocked",
      source_reference: `team:${assignedTo}`,
      evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
    });
    return { ok: false, needsClarification: Boolean(targetCheck.needsClarification), error: targetCheck.error };
  }

  const orch = getOrchestrationStore();

  const created = createOrchestrationTask(orch.tasks, {
    project_id: project,
    title,
    objective,
    assigned_by: effectiveSender,
    assigned_to: assignedTo,
    owned_files: ownedFiles,
    worktree_path: worktreePath,
    depends_on: dependsOn,
    acceptance_criteria: acceptanceCriteria,
  });

  if (!created.ok) {
    await recordActivity({
      project_id: project,
      agent_id: assignedTo,
      event_type: "blocker_reported",
      description: `Delegation blocked: ${created.error}`,
      execution_status: "blocked",
      source_reference: `orchestrator:${assignedTo}`,
      evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
    });
    return created;
  }

  let nextTasks = created.tasks;
  let nextMessages = orch.messages;
  const task = created.task;

  await recordActivity(
    buildTaskActivityEvent(
      task,
      "task_assigned",
      `${assignedBy} assigned "${task.title}" to ${assignedTo}.`,
      task.status,
    ),
  );

  let snapshot = getLiveRuntime();
  let targetSession = snapshot[assignedTo]?.sessionId ?? null;
  const leadSession = snapshot["tech-leader"]?.sessionId ?? null;
  const effectiveCwd = worktreePath || snapshot[assignedTo]?.cwd || null;

  // Create grouped Work History record immediately.
  let wl = getWorklogStore();
  const workRec = createWorkRecord({
    task_id: task.task_id,
    project_id: project,
    title: task.title,
    objective: task.objective,
    instruction: objective,
    agent_id: assignedTo,
    assigned_by: assignedBy,
    session_id: targetSession,
    cwd: effectiveCwd,
    started_at: task.started_at,
    status: task.status,
    actions: [
      {
        timestamp: task.started_at,
        kind: "delegation",
        description: `Assigned by ${assignedBy} to ${assignedTo}.`,
        evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
        source_reference: `task:${task.task_id}`,
      },
    ],
  });
  let nextWorkItems = upsertWorkRecord(wl.workItems, workRec);
  let nextConvs = appendConversationRecord(wl.conversations, {
    project_id: project,
    agent_id: assignedTo,
    session_id: targetSession,
    task_id: task.task_id,
    kind: assignedBy === "product-owner" ? "user_prompt" : "task_delegation",
    sender: assignedBy,
    recipient: assignedTo,
    content: objective,
    delivery_status: "pending",
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
    source_reference: `task:${task.task_id}`,
  }).conversations;

  if (task.status === "blocked_dependency") {
    const nextOrch = { ...orch, tasks: nextTasks };
    setShared("itcc.orchestration", nextOrch);
    await store.save("orchestration", nextOrch);
    await saveWorklog({ ...wl, workItems: nextWorkItems, conversations: nextConvs });
    return { ok: true, task, queued: true };
  }

  if (!targetSession) {
    const launched = await launchRole(assignedTo, {
      cwdOverride: worktreePath || null,
      taskId: task.task_id,
    });
    if (!launched.ok) {
      nextTasks = updateTaskState(nextTasks, task.task_id, {
        status: "failed",
        blocker: launched.error,
        current_activity: "Unavailable",
      });
      nextWorkItems = mergeWorkEvidence(nextWorkItems, task.task_id, {
        status: "failed",
        blockers: [{ description: launched.error, resolved: false }],
      });
      const nextOrch = { ...orch, tasks: nextTasks };
      setShared("itcc.orchestration", nextOrch);
      await store.save("orchestration", nextOrch);
      await saveWorklog({ ...wl, workItems: nextWorkItems, conversations: nextConvs });
      return { ok: false, error: launched.error, task };
    }
    targetSession = launched.sessionId;
  }

  const structuredHint = leadSession
    ? ` Report back via: hc send ${leadSession} "[ITCC RESULT_REPORT | task:${task.task_id} | status:completed | files:<paths or none> | tests:<summary or none> | blockers:<none or text>] <final summary>"`
    : "";

  const delivered = await deliverInterAgentMessage({
    messages: nextMessages,
    input: {
      sender_agent: assignedBy,
      recipient_agent: assignedTo,
      project_id: project,
      task_id: task.task_id,
      message_type: "task_assignment",
      content: `${task.title} — ${task.objective}${structuredHint}`,
    },
    targetAddress: targetSession,
    replyAddress: null,
    hcFn: hc,
  });

  nextMessages = delivered.messages;
  nextTasks = updateTaskState(nextTasks, task.task_id, {
    status: delivered.ok ? "in_progress" : "failed",
    current_activity: delivered.ok
      ? `Delivered to session ${targetSession}`
      : `Delivery failed: ${delivered.reason}`,
    blocker: delivered.ok ? null : delivered.reason,
  });

  nextWorkItems = mergeWorkEvidence(nextWorkItems, task.task_id, {
    session_id: targetSession,
    status: delivered.ok ? "in_progress" : "failed",
    actions: [
      {
        kind: delivered.ok ? "message_delivered" : "delivery_failed",
        description: delivered.ok
          ? `Delegated instruction delivered to session ${targetSession}.`
          : `Delivery failed: ${delivered.reason}`,
        evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
        source_reference: `hc:${targetSession}`,
      },
    ],
    blockers: delivered.ok ? [] : [{ description: delivered.reason, resolved: false }],
  });

  const nextOrch = { ...orch, tasks: nextTasks, messages: nextMessages };
  setShared("itcc.orchestration", nextOrch);
  await store.save("orchestration", nextOrch);
  await saveWorklog({ ...wl, workItems: nextWorkItems, conversations: nextConvs });

  await recordActivity({
    project_id: project,
    agent_id: assignedTo,
    session_id: targetSession,
    task_id: task.task_id,
    event_type: delivered.ok ? "message_sent" : "task_failed",
    description: delivered.ok
      ? `Delivered task ${task.task_id} to ${assignedTo} (${targetSession}).`
      : `Failed to deliver task ${task.task_id}: ${delivered.reason}`,
    execution_status: delivered.ok ? "ok" : "error",
    source_reference: `hc:${targetSession}`,
    evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
  });

  return { ok: delivered.ok, error: delivered.reason, task, sessionId: targetSession };
}

/**
 * Collects real observed execution & conversation evidence from a live Herdr session
 * (`hc read`) and Git working tree (`git status --porcelain`), persisting it into `worklog.v1.json`.
 */
export async function collectLiveEvidenceForRole(roleId, taskId = null) {
  const project = resolveProject(shared("itcc.project"));
  const rt = getLiveRuntime()[roleId];
  if (!rt?.sessionId) {
    return { ok: false, error: `${roleId} has no live session to inspect.` };
  }

  const evidence = await collectSessionEvidence({
    agentId: roleId,
    sessionId: rt.sessionId,
    cwd: rt.cwd,
    taskId,
    projectId: project,
    hcFn: hc,
    execFn: exec,
  });

  const wl = getWorklogStore();
  let nextWorkItems = wl.workItems;
  let nextConvs = wl.conversations;
  let nextExecs = wl.executions;

  for (const c of evidence.conversations) {
    nextConvs = appendConversationRecord(nextConvs, c).conversations;
  }
  for (const e of evidence.executions) {
    nextExecs = appendExecutionRecord(nextExecs, e).executions;
  }

  const targetTaskId =
    taskId ??
    wl.workItems.find((w) => w.agent_id === roleId && w.status !== "completed")?.task_id ??
    wl.workItems.find((w) => w.agent_id === roleId)?.task_id ??
    null;

  if (targetTaskId) {
    nextWorkItems = mergeWorkEvidence(nextWorkItems, targetTaskId, {
      session_id: rt.sessionId,
      actions: evidence.actions,
      files_changed: evidence.filesChanged,
      blockers: evidence.blockers,
    });
  }

  await saveWorklog({
    ...wl,
    workItems: nextWorkItems,
    conversations: nextConvs,
    executions: nextExecs,
  });

  return {
    ok: true,
    counts: {
      actions: evidence.actions.length,
      files: evidence.filesChanged.length,
      executions: evidence.executions.length,
      conversations: evidence.conversations.length,
      isGitRepo: evidence.isGitRepo,
    },
  };
}

/**
 * Ingests a structured or plain agent report into Work History, Conversation History,
 * and Execution History (clearly tagged `agent_reported`).
 */
export async function ingestAgentReport({ agentId, taskId = null, reportText, sessionId = null }) {
  const project = resolveProject(shared("itcc.project"));
  const parsed = parseStructuredReport(reportText);
  const wl = getWorklogStore();

  const resolvedTaskId =
    parsed?.task_id ??
    taskId ??
    wl.workItems.find((w) => w.agent_id === agentId && w.status !== "completed")?.task_id ??
    null;

  const convKind =
    parsed?.reportType === "CLARIFICATION_REQUEST"
      ? "clarification_request"
      : parsed?.reportType === "PROGRESS_UPDATE"
        ? "progress_report"
        : "final_report";

  const nextConvs = appendConversationRecord(wl.conversations, {
    project_id: project,
    agent_id: agentId,
    session_id: sessionId,
    task_id: resolvedTaskId,
    kind: convKind,
    sender: agentId,
    recipient: "tech-leader",
    content: parsed?.summary ?? reportText,
    delivery_status: "received",
    evidence_type: EVIDENCE_TYPES.AGENT_REPORTED,
    source_reference: sessionId ? `hc:${sessionId}` : `agent:${agentId}`,
  }).conversations;

  let nextWorkItems = wl.workItems;
  if (resolvedTaskId && parsed) {
    nextWorkItems = mergeWorkEvidence(nextWorkItems, resolvedTaskId, {
      session_id: sessionId,
      status: parsed.status,
      summary: parsed.summary,
      final_result: parsed.final_result,
      files_changed: parsed.files_changed,
      test_review_results: parsed.test_review_results,
      blockers: parsed.blockers,
    });
  }

  await saveWorklog({ ...wl, workItems: nextWorkItems, conversations: nextConvs });
  return { ok: true, parsed, taskId: resolvedTaskId };
}

export async function cancelOrchestrationTask(taskId, reason = "Cancelled by Product Owner") {
  const store = makeStore();
  const orch = getOrchestrationStore();
  const target = orch.tasks.find((t) => t.task_id === taskId);
  if (!target) return { ok: false, error: "Task not found." };

  const nextTasks = cancelTask(orch.tasks, taskId, reason);
  const nextOrch = { ...orch, tasks: nextTasks };
  setShared("itcc.orchestration", nextOrch);
  await store.save("orchestration", nextOrch);

  const wl = getWorklogStore();
  const nextWorkItems = mergeWorkEvidence(wl.workItems, taskId, {
    status: "cancelled",
    blockers: [{ description: reason, resolved: false }],
    decisions: [{ decision: `Cancelled task: ${reason}`, by: "product-owner" }],
  });
  await saveWorklog({ ...wl, workItems: nextWorkItems });

  await recordActivity({
    project_id: target.project_id,
    agent_id: target.assigned_to,
    task_id: taskId,
    event_type: "task_failed",
    description: `Task "${target.title}" cancelled: ${reason}`,
    execution_status: "cancelled",
    source_reference: `task:${taskId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  return { ok: true };
}

export async function createApprovalRequest({ agentId, taskId = null, actionType, summary }) {
  const store = makeStore();
  const project = resolveProject(shared("itcc.project"));
  const orch = getOrchestrationStore();
  const res = requestHumanApproval(orch.approvals, {
    project_id: project,
    agent_id: agentId,
    task_id: taskId,
    action_type: actionType,
    summary,
  });
  if (!res.required) return res;

  const nextOrch = { ...orch, approvals: res.approvals };
  setShared("itcc.orchestration", nextOrch);
  await store.save("orchestration", nextOrch);

  const wl = getWorklogStore();
  const nextExecs = appendExecutionRecord(wl.executions, {
    project_id: project,
    agent_id: agentId,
    task_id: taskId,
    kind: "approval_request",
    summary: `[${actionType}] ${res.approval.summary}`,
    status: "awaiting_input",
    source_reference: `approval:${res.approval.approval_id}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  }).executions;
  await saveWorklog({ ...wl, executions: nextExecs });

  await recordActivity({
    project_id: project,
    agent_id: agentId,
    task_id: taskId,
    event_type: "approval_requested",
    description: `Human approval requested (${actionType}): ${res.approval.summary}`,
    execution_status: "awaiting_input",
    source_reference: `approval:${res.approval.approval_id}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  return res;
}

export async function decideApproval(approvalId, decision) {
  const store = makeStore();
  const orch = getOrchestrationStore();
  const res = resolveHumanApproval(orch.approvals, approvalId, decision);
  if (!res.ok) return res;

  const nextOrch = { ...orch, approvals: res.approvals };
  setShared("itcc.orchestration", nextOrch);
  await store.save("orchestration", nextOrch);

  const wl = getWorklogStore();
  const nextExecs = appendExecutionRecord(wl.executions, {
    project_id: res.approval.project_id,
    agent_id: res.approval.agent_id,
    task_id: res.approval.task_id,
    kind: "approval_decision",
    summary: `Product Owner ${decision}: [${res.approval.action_type}] ${res.approval.summary}`,
    status: decision,
    source_reference: `approval:${approvalId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  }).executions;
  const nextWorkItems = res.approval.task_id
    ? mergeWorkEvidence(wl.workItems, res.approval.task_id, {
        decisions: [
          {
            decision: `${decision} (${res.approval.action_type})`,
            by: "product-owner",
          },
        ],
      })
    : wl.workItems;
  await saveWorklog({ ...wl, workItems: nextWorkItems, executions: nextExecs });

  await recordActivity({
    project_id: res.approval.project_id,
    agent_id: res.approval.agent_id,
    task_id: res.approval.task_id,
    event_type: "status_changed",
    description: `Product Owner ${decision} request ${approvalId} (${res.approval.action_type}).`,
    execution_status: decision,
    source_reference: `approval:${approvalId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  return res;
}

// ======================== MVP 3: Persistent Kanban Actions ========================

export async function createTaskAction(input) {
  const project = input.project_id ?? resolveProject(shared("itcc.project"));
  const cur = getTasksStore().tasks;
  const res = createKanbanTask(cur, { ...input, project_id: project });
  if (!res.ok) return res;

  await saveTasks(res.tasks);
  await recordActivity({
    project_id: project,
    agent_id: res.task.assigned_agent ?? res.task.created_by,
    task_id: res.task.task_id,
    event_type: "task_assigned",
    description: `Created task ${res.task.task_id}: "${res.task.title}" (${res.task.status}, ${res.task.priority}).`,
    execution_status: res.task.status,
    source_reference: `task:${res.task.task_id}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  return res;
}

export async function createBreakdownAction(parentInput, subtaskInputs = []) {
  const project = parentInput.project_id ?? resolveProject(shared("itcc.project"));
  const cur = getTasksStore().tasks;
  const res = createTaskBreakdown(cur, { ...parentInput, project_id: project }, subtaskInputs);
  if (!res.ok) return res;

  await saveTasks(res.tasks);
  await recordActivity({
    project_id: project,
    agent_id: "tech-leader",
    task_id: res.parent.task_id,
    event_type: "analysis_performed",
    description: `Tech Leader created parent task ${res.parent.task_id} with ${res.subtasks.length} subtask(s).`,
    execution_status: "ok",
    source_reference: `task:${res.parent.task_id}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  return res;
}

export async function editTaskAction(taskId, patch) {
  const cur = getTasksStore().tasks;
  const res = editKanbanTask(cur, taskId, patch);
  if (!res.ok) return res;
  await saveTasks(res.tasks);
  return res;
}

export async function assignTaskAction(taskId, agentId, reviewerId = undefined) {
  const cur = getTasksStore().tasks;
  const res = assignKanbanTask(cur, taskId, agentId, reviewerId);
  if (!res.ok) return res;
  await saveTasks(res.tasks);

  await recordActivity({
    project_id: res.task.project_id,
    agent_id: agentId ?? "tech-leader",
    task_id: taskId,
    event_type: "task_assigned",
    description: `Assigned ${taskId} to ${agentId ?? "unassigned"}${reviewerId ? ` (reviewer: ${reviewerId})` : ""}.`,
    execution_status: res.task.status,
    source_reference: `task:${taskId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  if (agentId) {
    await emitNotificationAction({
      project_id: res.task.project_id,
      source_agent_id: agentId,
      task_id: taskId,
      event_type: "task_assigned",
      severity: "info",
      title: `Task assigned: ${taskId}`,
      description: `${res.task.title} assigned to ${agentId}.`,
      source_reference: `task:${taskId}`,
    });
  }
  return res;
}

export async function moveTaskStatusAction(taskId, nextStatus, opts = {}) {
  const cur = getTasksStore().tasks;
  const prevTask = cur.find((t) => t.task_id === taskId) ?? null;
  const res = transitionKanbanTask(cur, taskId, nextStatus, opts);
  if (!res.ok) return res;

  await saveTasks(res.tasks);

  // MVP 7: If a previously accepted/done task is reopened, flag derived skills for revalidation.
  if (prevTask?.status === "done" && (nextStatus === "in_progress" || nextStatus === "todo")) {
    const rev = flagSkillsForRevalidation(getSkillsStore(), {
      taskId,
      affectedRevision: (prevTask.revision_history?.length ?? 0) + 1,
      reason: `Previously accepted task ${taskId} reopened to ${nextStatus}`,
    });
    if (rev.flagged.length > 0) {
      await saveSkills(rev.store);
      await emitNotificationAction({
        project_id: res.task.project_id,
        source_agent_id: "system",
        task_id: taskId,
        event_type: "changes_requested",
        severity: "warning",
        title: `Skill revalidation required (${taskId})`,
        description: `${rev.flagged.length} skill(s) derived from ${taskId} suspended for revalidation.`,
        source_reference: `task:${taskId}`,
      });
    }
  }

  const wl = getWorklogStore();
  const nextWorkItems = mergeWorkEvidence(wl.workItems, taskId, {
    status: nextStatus === "done" ? "completed" : nextStatus,
    final_result: opts.execution_result ?? undefined,
    blockers: opts.blocker ? [{ description: opts.blocker, resolved: false }] : [],
  });
  await saveWorklog({ ...wl, workItems: nextWorkItems });

  await recordActivity({
    project_id: res.task.project_id,
    agent_id: res.task.assigned_agent ?? "tech-leader",
    session_id: res.task.session_id,
    task_id: taskId,
    event_type: nextStatus === "done" ? "task_completed" : "status_changed",
    description: `Task ${taskId} transitioned to ${nextStatus}.`,
    execution_status: nextStatus,
    source_reference: `task:${taskId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  if (nextStatus === "done" || nextStatus === "blocked") {
    await emitNotificationAction({
      project_id: res.task.project_id,
      source_agent_id: res.task.assigned_agent ?? "tech-leader",
      task_id: taskId,
      event_type: nextStatus === "done" ? "task_completed" : "task_blocked",
      severity: nextStatus === "blocked" ? "critical" : "info",
      title: nextStatus === "done" ? `Task completed: ${taskId}` : `Task blocked: ${taskId}`,
      description: opts.blocker || res.task.title,
      source_reference: `task:${taskId}`,
    });
  }
  return res;
}

/**
 * Starts actual agent execution for a Kanban task:
 * checks dependencies, activates assigned agent on demand, delivers objective + acceptance criteria,
 * links session_id, creates/updates Work History, and transitions task to `in_progress`.
 */
export async function startKanbanTaskAction(taskId) {
  const cur = getTasksStore().tasks;
  const task = cur.find((t) => t.task_id === taskId);
  if (!task) return { ok: false, error: `Task ${taskId} not found.` };
  if (!task.assigned_agent) {
    return { ok: false, error: "Assign an agent before starting execution." };
  }

  const moveCheck = transitionKanbanTask(cur, taskId, "in_progress");
  if (!moveCheck.ok) return moveCheck;

  // MVP 7: Resolve scoped Memory + Active Skills and persist a traceable Context Manifest.
  const ctxRes = await resolveContextAndManifestAction(task.assigned_agent, taskId);
  const manifestHint =
    ctxRes?.manifest?.skills?.length > 0
      ? ` Active skills loaded (${ctxRes.manifest.manifest_id}): ${ctxRes.manifest.skills.map((s) => `${s.slug}@v${s.version}`).join(", ")}.`
      : "";

  const criteriaText =
    task.acceptance_criteria.length > 0
      ? ` Acceptance criteria: ${task.acceptance_criteria.join("; ")}.`
      : "";

  const delegated = await delegateTaskToRole({
    title: task.title,
    objective: `${task.description || task.title}${criteriaText}${manifestHint}`,
    assignedBy: "tech-leader",
    assignedTo: task.assigned_agent,
  });

  if (!delegated.ok) {
    const failedMove = transitionKanbanTask(cur, taskId, "blocked", {
      blocker: delegated.error ?? "Execution failed to start.",
    });
    if (failedMove.ok) await saveTasks(failedMove.tasks);
    return { ok: false, error: delegated.error };
  }

  let updatedTasks = transitionKanbanTask(cur, taskId, "in_progress", {
    session_id: delegated.sessionId ?? null,
  }).tasks;
  if (delegated.task?.task_id) {
    updatedTasks = linkWorkHistoryToTask(updatedTasks, taskId, delegated.task.task_id);
  }
  await saveTasks(updatedTasks);

  // Also ensure Work History has a direct record keyed by Kanban task_id.
  const wl = getWorklogStore();
  const workRec = createWorkRecord({
    task_id: task.task_id,
    project_id: task.project_id,
    title: task.title,
    objective: task.description || task.title,
    instruction: `${task.description || task.title}${criteriaText}`,
    agent_id: task.assigned_agent,
    assigned_by: "tech-leader",
    session_id: delegated.sessionId ?? null,
    status: "in_progress",
  });
  await saveWorklog({ ...wl, workItems: upsertWorkRecord(wl.workItems, workRec) });

  return { ok: true, sessionId: delegated.sessionId, task: updatedTasks.find((t) => t.task_id === taskId) };
}

/**
 * Submits completed implementation work to the QA Reviewer with requirement, criteria,
 * summary, and verified file changes. Idempotent per revision round so repeated status
 * events never dispatch duplicate review executions.
 */
export async function submitKanbanTaskForReviewAction(taskId, implementationSummary = "") {
  const cur = getTasksStore().tasks;
  const task = cur.find((t) => t.task_id === taskId);
  if (!task) return { ok: false, error: `Task ${taskId} not found.` };

  const currentRound = (task.revision_history?.length ?? 0) + 1;
  if (task.status === "in_review" && task.review_dispatch_round >= currentRound) {
    return {
      ok: true,
      idempotent: true,
      task,
      note: `Review for ${taskId} (round ${currentRound}) was already dispatched.`,
    };
  }

  const reviewerId = task.reviewer || "qa-reviewer";
  let nextTasks = assignKanbanTask(cur, taskId, task.assigned_agent, reviewerId).tasks;
  const moved = transitionKanbanTask(nextTasks, taskId, "in_review", {
    execution_result: implementationSummary || task.execution_result || "Implementation submitted for QA review.",
  });
  if (!moved.ok) return moved;

  const markedTasks = moved.tasks.map((t) =>
    t.task_id === taskId ? { ...t, review_dispatch_round: currentRound } : t,
  );
  await saveTasks(markedTasks);
  const updatedTask = markedTasks.find((t) => t.task_id === taskId);

  const wl = getWorklogStore();
  const workRec = wl.workItems.find((w) => w.task_id === taskId);
  const filesList = (workRec?.files_changed ?? []).map((f) => f.path).join(", ") || "none recorded";

  // Deliver review request for the SAME task_id if QA Reviewer is active.
  const qaRt = getLiveRuntime()[reviewerId];
  if (qaRt?.sessionId) {
    await deliverInterAgentMessage({
      messages: getOrchestrationStore().messages,
      input: {
        sender_agent: "tech-leader",
        recipient_agent: reviewerId,
        project_id: task.project_id,
        task_id: taskId,
        message_type: "review_request",
        content: `Review ${taskId} (${task.title}, round ${currentRound}). Criteria: ${(task.acceptance_criteria ?? []).join("; ") || "match requirement"}. Summary: ${updatedTask.execution_result}. Files: ${filesList}.`,
      },
      targetAddress: qaRt.sessionId,
      replyAddress: getLiveRuntime()["tech-leader"]?.sessionId ?? null,
      hcFn: hc,
    });
  }

  const nextWorkItems = mergeWorkEvidence(wl.workItems, taskId, {
    status: "review",
    summary: updatedTask.execution_result,
    actions: [
      {
        kind: currentRound > 1 ? "re_review_requested" : "review_requested",
        description: `Submitted ${taskId} to ${reviewerId} for ${currentRound > 1 ? `re-review (round ${currentRound})` : "QA review"}.`,
        evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
        source_reference: `task:${taskId}`,
      },
    ],
  });
  await saveWorklog({ ...wl, workItems: nextWorkItems });

  await recordActivity({
    project_id: task.project_id,
    agent_id: reviewerId,
    task_id: taskId,
    event_type: "review_requested",
    description: `Submitted ${taskId} ("${task.title}") to ${reviewerId} (round ${currentRound}).`,
    execution_status: "in_review",
    source_reference: `task:${taskId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  return { ok: true, task: updatedTask, tasks: markedTasks };
}

export async function recordKanbanReviewAction(taskId, outcome, notes = "") {
  const cur = getTasksStore().tasks;
  const res = recordTaskReviewOutcome(cur, taskId, outcome, notes);
  if (!res.ok) return res;
  await saveTasks(res.tasks);

  const wl = getWorklogStore();
  const nextWorkItems = mergeWorkEvidence(wl.workItems, taskId, {
    status: res.task.status,
    test_review_results: [
      {
        kind: "qa_review",
        status: outcome,
        summary: notes || `QA review outcome: ${outcome}`,
        evidence_type: EVIDENCE_TYPES.AGENT_REPORTED,
      },
    ],
    blockers:
      outcome === "changes_requested" || outcome === "blocked"
        ? [{ description: notes || `QA review: ${outcome}`, resolved: false }]
        : [],
  });
  await saveWorklog({ ...wl, workItems: nextWorkItems });

  await recordActivity({
    project_id: res.task.project_id,
    agent_id: res.task.reviewer ?? "qa-reviewer",
    task_id: taskId,
    event_type: "review_completed",
    description: `QA review for ${taskId}: ${outcome}${notes ? ` — ${notes}` : ""}.`,
    execution_status: outcome,
    source_reference: `task:${taskId}`,
    evidence_type: EVIDENCE_TYPES.AGENT_REPORTED,
  });
  await emitNotificationAction({
    project_id: res.task.project_id,
    source_agent_id: res.task.reviewer ?? "qa-reviewer",
    task_id: taskId,
    event_type: outcome === "changes_requested" ? "changes_requested" : "review_completed",
    severity: outcome === "changes_requested" || outcome === "blocked" ? "warning" : "info",
    title: `Review ${outcome}: ${taskId}`,
    description: notes || `${res.task.title} (${outcome})`,
    source_reference: `task:${taskId}`,
  });
  if (outcome === "passed" && res.task.status === "awaiting_approval") {
    await createApprovalRequestAction({
      project_id: res.task.project_id,
      workspace_id: res.task.workspace_id ?? res.task.project_id,
      task_id: taskId,
      implementation_revision: (res.task.revision_history?.length ?? 0) + 1,
      requesting_agent_id: res.task.assigned_agent ?? "tech-leader",
      session_id: res.task.session_id,
      category: "task_result",
      governance_type: GOVERNANCE_TYPES.TASK_RESULT,
      title: `Task result approval: ${taskId} — ${res.task.title}`,
      description: notes || res.task.execution_result || res.task.title,
      requested_action: `Approve task result for ${taskId} (rev #${(res.task.revision_history?.length ?? 0) + 1}) to move to Done (does not authorize push/merge/deploy).`,
      requested_scope: res.task.project_id,
      risk_level: "low",
      source_evidence: `task:${taskId}`,
      native_handoff_required: false,
    });
  }
  return res;
}

export async function recordKanbanApprovalAction(taskId, decision, feedback = "") {
  const cur = getTasksStore().tasks;
  const res = recordTaskApprovalDecision(cur, taskId, decision, feedback);
  if (!res.ok) return res;
  await saveTasks(res.tasks);

  const wl = getWorklogStore();
  const nextWorkItems = mergeWorkEvidence(wl.workItems, taskId, {
    status: res.task.status === "done" ? "completed" : res.task.status,
    final_result: res.task.status === "done" ? res.task.execution_result : undefined,
    decisions: [
      {
        decision: `Task ${decision}${feedback ? `: ${feedback}` : ""} (task result only — does not authorize push/merge/deploy)`,
        by: "product-owner",
      },
    ],
  });
  const nextExecs = appendExecutionRecord(wl.executions, {
    project_id: res.task.project_id,
    agent_id: res.task.assigned_agent ?? "tech-leader",
    task_id: taskId,
    kind: "approval_decision",
    summary: `Product Owner ${decision} task ${taskId}${feedback ? `: ${feedback}` : ""}`,
    status: decision,
    source_reference: `task:${taskId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  }).executions;
  await saveWorklog({ ...wl, workItems: nextWorkItems, executions: nextExecs });

  await recordActivity({
    project_id: res.task.project_id,
    agent_id: res.task.assigned_agent ?? "tech-leader",
    task_id: taskId,
    event_type: res.task.status === "done" ? "task_completed" : "status_changed",
    description: `Product Owner ${decision} task ${taskId} (now ${res.task.status}).`,
    execution_status: res.task.status,
    source_reference: `task:${taskId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });

  // MVP 7: Mandatory Learning Eligibility Gate & Optional PO Rejection Persistence
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? res.task.workspace_id ?? res.task.project_id;
  if (decision === "approved" && res.task.status === "done") {
    const workRec = getWorklogStore().workItems.find((w) => w.task_id === taskId) ?? null;
    const lrn = evaluateAcceptedTaskForLearning({
      task: res.task,
      workspaceId: wsId,
      componentId: res.task.component_id ?? null,
      acceptanceRef: `po-approval:${taskId}`,
      learningStore: getLearningStore(),
      memoryStore: getMemoryStore(),
      skillsStore: getSkillsStore(),
      workRecord: workRec,
    });
    if (lrn.ok) {
      await saveLearning(lrn.learningStore);
      if (lrn.memoryStore !== getMemoryStore()) await saveMemory(lrn.memoryStore);
      if (lrn.skillsStore !== getSkillsStore()) await saveSkills(lrn.skillsStore);
      if (lrn.evaluation.generated_skill_ids.length > 0) {
        await emitNotificationAction({
          project_id: res.task.project_id,
          source_agent_id: "system",
          task_id: taskId,
          event_type: "approval_requested",
          severity: "info",
          title: `Skill draft pending review (${taskId})`,
          description: lrn.evaluation.reason,
          source_reference: `lrn:${lrn.evaluation.learning_id}`,
        });
      }
    }
  } else if (decision === "rejected") {
    const rejRes = recordProductOwnerRejection(getLearningStore(), {
      task: res.task,
      workspaceId: wsId,
      reason: feedback,
      decisionMaker: "product-owner",
    });
    if (rejRes.ok) await saveLearning(rejRes.store);
  }

  return res;
}

export async function archiveKanbanTaskAction(taskId, confirmed = false) {
  const cur = getTasksStore().tasks;
  const res = archiveKanbanTask(cur, taskId, confirmed);
  if (!res.ok) return res;
  await saveTasks(res.tasks);

  const wl = getWorklogStore();
  const nextWorkItems = mergeWorkEvidence(wl.workItems, taskId, {
    decisions: [{ decision: `Archived task ${taskId} (preserved status: ${res.task.status})`, by: "product-owner" }],
  });
  await saveWorklog({ ...wl, workItems: nextWorkItems });

  await recordActivity({
    project_id: res.task.project_id,
    agent_id: res.task.assigned_agent ?? "tech-leader",
    task_id: taskId,
    event_type: "status_changed",
    description: `Archived task ${taskId} ("${res.task.title}"); workflow status "${res.task.status}" preserved.`,
    execution_status: "ok",
    source_reference: `task:${taskId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  return res;
}

export async function unarchiveKanbanTaskAction(taskId) {
  const cur = getTasksStore().tasks;
  const res = unarchiveKanbanTask(cur, taskId);
  if (!res.ok) return res;
  await saveTasks(res.tasks);

  const wl = getWorklogStore();
  const nextWorkItems = mergeWorkEvidence(wl.workItems, taskId, {
    decisions: [{ decision: `Unarchived/restored task ${taskId} to ${res.task.status}`, by: "product-owner" }],
  });
  await saveWorklog({ ...wl, workItems: nextWorkItems });

  await recordActivity({
    project_id: res.task.project_id,
    agent_id: res.task.assigned_agent ?? "tech-leader",
    task_id: taskId,
    event_type: "status_changed",
    description: `Restored archived task ${taskId} ("${res.task.title}") to "${res.task.status}".`,
    execution_status: res.task.status,
    source_reference: `task:${taskId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  return res;
}

export async function consolidateDuplicateReviewTaskAction(duplicateTaskId, originalTaskId, confirmed = false) {
  const cur = getTasksStore().tasks;
  const res = consolidateDuplicateReviewTask(cur, duplicateTaskId, originalTaskId, confirmed);
  if (!res.ok) return res;
  await saveTasks(res.tasks);

  await recordActivity({
    project_id: cur.find((t) => t.task_id === originalTaskId)?.project_id ?? "default",
    agent_id: "tech-leader",
    task_id: originalTaskId,
    event_type: "status_changed",
    description: `Consolidated redundant review card ${duplicateTaskId} into ${originalTaskId} and archived ${duplicateTaskId}.`,
    execution_status: "ok",
    source_reference: `task:${originalTaskId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  return res;
}

// ---------------------------------------------------------------------------
// MVP 4 — Communication, Notifications & Central Approval Controller Actions
// ---------------------------------------------------------------------------

export async function emitNotificationAction(input) {
  const cur = getNotificationsStore();
  const res = appendNotification(cur, input);
  if (!res.added) return res;
  await saveNotifications(res.store);

  const alert = shouldDeliverAlert(res.record, res.store.preferences);
  if (alert.toast) {
    try {
      const level =
        res.record.severity === "critical"
          ? "error"
          : res.record.severity === "warning"
            ? "warning"
            : "info";
      notify({
        title: res.record.title,
        body: res.record.description.slice(0, 140),
        level,
        timeout: 4500,
      });
    } catch {
      // Ignore in check/headless mode.
    }
  }
  const herdrSoundEnabled = herdrSettings()?.sounds?.enabled !== false;
  if (alert.sound && herdrSoundEnabled) {
    try {
      playSound(res.record.severity === "critical" ? "blocked" : "done");
    } catch {
      // Ignore in check/headless mode.
    }
  }
  return res;
}

async function syncHerdrSoundSetting(enabled) {
  if (checking()) return;
  const sep = appHome().includes("\\") ? "\\" : "/";
  const settingsPath = `${appHome().replace(/[\\/]+$/, "")}${sep}settings.json`;
  try {
    const raw = await readTextFile(settingsPath);
    const parsed = raw ? JSON.parse(String(raw).replace(/^\uFEFF/, "")) : {};
    const next = {
      ...parsed,
      sounds: {
        ...(parsed.sounds && typeof parsed.sounds === "object" ? parsed.sounds : {}),
        enabled: Boolean(enabled),
      },
    };
    await writeTextFile(settingsPath, JSON.stringify(next, null, 2) + "\n", raw ?? null);
  } catch {
    // Non-fatal: keep ITCC notification preferences saved even if settings.json write fails.
  }
}

export async function markNotificationReadAction(notificationId, read = true) {
  const next = markNotificationRead(getNotificationsStore(), notificationId, read);
  await saveNotifications(next);
  return { ok: true, store: next };
}

export async function markAllNotificationsReadAction(projectId = null) {
  const next = markAllNotificationsRead(getNotificationsStore(), projectId);
  await saveNotifications(next);
  return { ok: true, store: next };
}

export async function updateNotificationPreferencesAction(patch) {
  const next = updateNotificationPreferences(getNotificationsStore(), patch);
  await saveNotifications(next);
  if (patch && typeof patch.sound_enabled === "boolean") {
    await syncHerdrSoundSetting(patch.sound_enabled);
  }
  return { ok: true, preferences: next.preferences };
}

export async function sendInboxMessageAction({
  projectId = null,
  senderId = "product-owner",
  recipientId,
  taskId = null,
  threadId = null,
  replyToId = null,
  messageType = "general_message",
  content,
  deliverNow = true,
}) {
  const project = projectId ?? resolveProject(shared("itcc.project"));
  const text = String(content ?? "").trim();
  if (!text) return { ok: false, error: "Message content cannot be empty." };
  if (!recipientId) return { ok: false, error: "Recipient is required." };

  const team = getActiveProjectTeam(project);
  const recipientRole = team.roles.find((r) => r.id === recipientId) ?? null;
  const runtime = getLiveRuntime();
  const recipientRt = runtime[recipientId] ?? null;
  const coord = getPrimaryCoordinator(team);
  const replySessionId = runtime[coord?.id]?.sessionId ?? null;

  const added = appendInboxMessage(getMessagesStore(), {
    thread_id: threadId,
    project_id: project,
    task_id: taskId,
    sender_id: senderId,
    recipient_ids: [recipientId],
    message_type: messageType,
    content: text,
    reply_to_id: replyToId,
    session_id: recipientRt?.sessionId ?? null,
    delivery_status: recipientId === "product-owner" ? DELIVERY_STATES.DELIVERED : DELIVERY_STATES.PENDING,
    read: senderId === "product-owner",
  });

  if (!added.added) {
    return { ok: false, error: added.error ?? "Duplicate message suppressed." };
  }

  let nextStore = added.store;
  let deliveryResult = { ok: true, record: added.record };

  if (deliverNow && recipientId !== "product-owner") {
    deliveryResult = await deliverMessageToAgent({
      store: nextStore,
      messageId: added.record.message_id,
      recipientRole,
      recipientRuntime: recipientRt,
      replySessionId,
      hcFn: hc,
    });
    nextStore = deliveryResult.store;
  }

  await saveMessages(nextStore);

  // Sync to Work History Conversation log (reusing MVP 2.1 worklog store).
  const wl = getWorklogStore();
  const nextConvs = appendConversationRecord(wl.conversations, {
    project_id: project,
    task_id: taskId,
    agent_id: senderId === "product-owner" ? recipientId : senderId,
    session_id: recipientRt?.sessionId ?? null,
    direction: senderId === "product-owner" ? "outbound" : "inbound",
    sender: senderId,
    recipient: recipientId,
    kind: messageType,
    content: text,
    delivery_status: deliveryResult.record?.delivery_status ?? added.record.delivery_status,
  }).conversations;
  await saveWorklog({ ...wl, conversations: nextConvs });

  if (senderId !== "product-owner") {
    await emitNotificationAction({
      project_id: project,
      source_agent_id: senderId,
      task_id: taskId,
      message_id: added.record.message_id,
      event_type: messageType === "clarification_request" ? "clarification_requested" : "message_received",
      severity: messageType === "clarification_request" ? "warning" : "info",
      title:
        messageType === "clarification_request"
          ? `Clarification from ${senderId}`
          : `Message from ${senderId}`,
      description: text.slice(0, 140),
      source_reference: `msg:${added.record.message_id}`,
    });
  }

  return {
    ok: deliveryResult.ok,
    heldForApproval: Boolean(deliveryResult.heldForApproval),
    error: deliveryResult.error ?? null,
    record: nextStore.messages.find((m) => m.message_id === added.record.message_id),
  };
}

export async function retryInboxMessageAction(messageId) {
  const store = getMessagesStore();
  const msg = store.messages.find((m) => m.message_id === messageId);
  if (!msg) return { ok: false, error: `Message ${messageId} not found.` };
  const recipientId = msg.recipient_ids?.[0];
  const team = getActiveProjectTeam(msg.project_id);
  const recipientRole = team.roles.find((r) => r.id === recipientId) ?? null;
  const runtime = getLiveRuntime();
  const coord = getPrimaryCoordinator(team);

  const res = await deliverMessageToAgent({
    store,
    messageId,
    recipientRole,
    recipientRuntime: runtime[recipientId] ?? null,
    replySessionId: runtime[coord?.id]?.sessionId ?? null,
    hcFn: hc,
  });
  await saveMessages(res.store);
  return res;
}

export async function cancelInboxMessageAction(messageId) {
  const res = cancelPendingMessage(getMessagesStore(), messageId);
  if (!res.ok) return res;
  await saveMessages(res.store);
  return res;
}

export async function markInboxThreadReadAction(threadId, read = true) {
  const next = markThreadRead(getMessagesStore(), threadId, read);
  await saveMessages(next);
  return { ok: true };
}

export async function archiveInboxThreadAction(threadId, archive = true) {
  const next = archive
    ? archiveThread(getMessagesStore(), threadId)
    : restoreThread(getMessagesStore(), threadId);
  await saveMessages(next);
  return { ok: true };
}

export async function createApprovalRequestAction(input) {
  const project = input.project_id ?? resolveProject(shared("itcc.project"));
  const res = createApprovalRequest(getApprovalsStore(), { ...input, project_id: project });
  if (!res.created) return { ok: true, duplicate: true, approval: res.approval };

  await saveApprovals(res.store);

  await emitNotificationAction({
    project_id: project,
    source_agent_id: res.approval.requesting_agent_id,
    task_id: res.approval.task_id,
    approval_id: res.approval.approval_id,
    event_type:
      res.approval.governance_type === GOVERNANCE_TYPES.PROVIDER_PERMISSION
        ? "agent_requires_input"
        : "approval_requested",
    severity: res.approval.risk_level === "high" || res.approval.risk_level === "critical" ? "critical" : "warning",
    title: res.approval.title,
    description: res.approval.requested_action || res.approval.description,
    source_reference: `approval:${res.approval.approval_id}`,
  });

  await recordActivity({
    project_id: project,
    agent_id: res.approval.requesting_agent_id,
    session_id: res.approval.session_id,
    task_id: res.approval.task_id,
    event_type: "approval_requested",
    description: `Approval requested (${res.approval.category}): ${res.approval.title}`,
    execution_status: "pending",
    source_reference: `approval:${res.approval.approval_id}`,
    evidence_type:
      res.approval.governance_type === GOVERNANCE_TYPES.PROVIDER_PERMISSION
        ? EVIDENCE_TYPES.VERIFIED_RUNTIME
        : EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });

  return { ok: true, approval: res.approval };
}

export async function decideCentralApprovalAction(approvalId, { decision, feedback = "" } = {}) {
  const curStore = getApprovalsStore();
  const target = curStore.approvals.find((a) => a.approval_id === approvalId);
  if (!target) return { ok: false, error: `Approval ${approvalId} not found.` };

  const runtime = getLiveRuntime();
  const liveSession = runtime[target.requesting_agent_id]?.sessionId ?? null;
  if (
    target.governance_type === GOVERNANCE_TYPES.PROVIDER_PERMISSION &&
    target.session_id &&
    !liveSession
  ) {
    return {
      ok: false,
      error: `Provider session ${target.session_id} is no longer live; approval cannot be applied to an exited session.`,
    };
  }
  const linkedTask = target.task_id
    ? getTasksStore().tasks.find((t) => t.task_id === target.task_id) ?? null
    : null;
  const currentRevision = linkedTask ? (linkedTask.revision_history?.length ?? 0) + 1 : null;

  const res = decideApprovalRequest(curStore, approvalId, {
    decision,
    feedback,
    decisionMaker: "product-owner",
    expectedSessionId:
      target.governance_type === GOVERNANCE_TYPES.PROVIDER_PERMISSION ? liveSession : null,
    expectedFingerprint: target.action_fingerprint,
    expectedRevision:
      decision === APPROVAL_STATES.APPROVED && target.category === "task_result" ? currentRevision : null,
    expectedProjectId:
      decision === APPROVAL_STATES.APPROVED && linkedTask ? linkedTask.project_id : null,
  });
  await saveApprovals(res.store);
  if (!res.ok) return res;

  const apr = res.approval;

  // Synchronize with Kanban task when applicable (without creating duplicate tasks).
  if (apr.task_id) {
    if (apr.category === "task_result" && (decision === APPROVAL_STATES.APPROVED || decision === APPROVAL_STATES.REJECTED)) {
      await recordKanbanApprovalAction(apr.task_id, decision, feedback);
    } else if (decision === APPROVAL_STATES.CHANGES_REQUESTED) {
      const curTasks = getTasksStore().tasks;
      const task = curTasks.find((t) => t.task_id === apr.task_id);
      if (task && (task.status === "awaiting_approval" || task.status === "in_review")) {
        const rev = recordTaskReviewOutcome(curTasks, apr.task_id, "changes_requested", feedback || "Changes requested via Approval Center.");
        if (rev.ok) await saveTasks(rev.tasks);
      }
    }
  }

  // Emit meaningful workflow notifications on approval/rejection.
  if (decision === APPROVAL_STATES.APPROVED && apr.category === "task_result") {
    await emitNotificationAction({
      project_id: apr.project_id,
      source_agent_id: "product-owner",
      task_id: apr.task_id,
      approval_id: apr.approval_id,
      event_type: "task_completed",
      severity: "info",
      title: `Task accepted: ${apr.task_id ?? apr.approval_id}`,
      description: `Product Owner approved ${apr.title}.`,
      source_reference: `approval:${apr.approval_id}`,
    });
  } else if (decision === APPROVAL_STATES.REJECTED) {
    await emitNotificationAction({
      project_id: apr.project_id,
      source_agent_id: "product-owner",
      task_id: apr.task_id,
      approval_id: apr.approval_id,
      event_type: "changes_requested",
      severity: "warning",
      title: `Task rejected: ${apr.task_id ?? apr.approval_id}`,
      description: feedback?.trim()
        ? `Product Owner rejected ${apr.title}: ${feedback.trim()}`
        : `Product Owner rejected ${apr.title} (no reason supplied).`,
      source_reference: `approval:${apr.approval_id}`,
    });
  }

  // Record in Work History execution evidence.
  const wl = getWorklogStore();
  const nextExecs = appendExecutionRecord(wl.executions, {
    project_id: apr.project_id,
    agent_id: apr.requesting_agent_id,
    session_id: apr.session_id,
    task_id: apr.task_id,
    kind: "approval_decision",
    summary: `Approval ${apr.approval_id} (${apr.category}): ${decision}${feedback ? ` — ${feedback}` : ""}`,
    status: decision,
    source_reference: `approval:${apr.approval_id}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  }).executions;
  await saveWorklog({ ...wl, executions: nextExecs });

  // Notify requesting implementer AND primary coordinator (Tech Leader) via Inbox/hc on rejection/changes_requested
  // (never inject ordinary messages into active native provider prompts).
  if (
    !apr.native_handoff_required &&
    (decision === APPROVAL_STATES.REJECTED || decision === APPROVAL_STATES.CHANGES_REQUESTED)
  ) {
    const team = getActiveProjectTeam(apr.project_id);
    const coord = getPrimaryCoordinator(team);
    const recipients = [...new Set([apr.requesting_agent_id, coord?.id].filter(Boolean))];
    const body = `Approval ${apr.approval_id} (${apr.title}) ${decision.toUpperCase()}.${feedback?.trim() ? ` Revision feedback: ${feedback.trim()}` : " (No reason supplied.)"}`;
    for (const recipientId of recipients) {
      await sendInboxMessageAction({
        projectId: apr.project_id,
        senderId: "product-owner",
        recipientId,
        taskId: apr.task_id,
        messageType: decision === APPROVAL_STATES.CHANGES_REQUESTED ? "review_feedback" : "decision_request",
        content: body,
        deliverNow: true,
      });
    }
  }

  await recordActivity({
    project_id: apr.project_id,
    agent_id: apr.requesting_agent_id,
    session_id: apr.session_id,
    task_id: apr.task_id,
    event_type: "status_changed",
    description: `Approval ${apr.approval_id} marked ${decision}${feedback ? ` (${feedback})` : ""}.`,
    execution_status: decision,
    source_reference: `approval:${apr.approval_id}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });

  return { ok: true, approval: apr };
}

export async function recordCentralApprovalOutcomeAction(approvalId, outcome, notes = "") {
  const res = recordApprovalExecutionOutcome(getApprovalsStore(), approvalId, outcome, notes);
  if (!res.ok) return res;
  await saveApprovals(res.store);

  const apr = res.approval;
  const wl = getWorklogStore();
  const nextExecs = appendExecutionRecord(wl.executions, {
    project_id: apr.project_id,
    agent_id: apr.requesting_agent_id,
    session_id: apr.session_id,
    task_id: apr.task_id,
    kind: "approval_execution",
    summary: `Approval ${apr.approval_id} execution ${outcome}${notes ? `: ${notes}` : ""}`,
    status: outcome,
    source_reference: `approval:${apr.approval_id}`,
    evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
  }).executions;
  await saveWorklog({ ...wl, executions: nextExecs });
  return { ok: true, approval: apr };
}

// ---------------------------------------------------------------------------
// MVP 5 — Real Git Repository, PR Draft & CI/CD Controller Actions
// ---------------------------------------------------------------------------

async function saveGitStore(nextGitStore) {
  const store = makeStore();
  setShared("itcc.git", nextGitStore);
  await store.save("git-state", nextGitStore);
  return nextGitStore;
}

function detectRepoPathForProject(projectId) {
  const gitStore = getGitStore();
  const explicit = gitStore.repoByProject?.[projectId];
  if (explicit) return explicit;

  // Fallback: inspect live Herdr panes or role working directories (never hardcoded paths).
  const activePane = (panes() ?? []).find((p) => p.focused && p.cwd) ?? (panes() ?? []).find((p) => p.cwd);
  if (activePane?.cwd) return activePane.cwd;
  const roleCwd = getActiveProjectRoles({ projectId }).find((r) => r.cwd)?.cwd;
  return roleCwd || null;
}

export async function setProjectRepoPathAction(projectId, repoPath) {
  const cur = getGitStore();
  const next = {
    ...cur,
    repoByProject: {
      ...(cur.repoByProject ?? {}),
      [projectId]: String(repoPath),
    },
  };
  await saveGitStore(next);
  return { ok: true, repoPath };
}

export async function refreshGitAndCicdAction(projectId = null) {
  const project = projectId ?? resolveProject(shared("itcc.project"));
  const repoPath = detectRepoPathForProject(project);

  const snap = await inspectGitRepository(repoPath, exec);
  const gitLive = { ...(shared("itcc.gitLive") ?? {}), [project]: snap };
  setShared("itcc.gitLive", gitLive);

  if (snap.isRepo && snap.branch) {
    setShared("itcc.branch", snap.branch);
  }

  const [prList, cicdSnap, infraSnap] = await Promise.all([
    fetchGitHubPullRequests(snap.isRepo ? snap.repoPath : null, exec),
    fetchGitHubWorkflowRuns(snap.isRepo ? snap.repoPath : null, exec),
    inspectLocalInfraReadiness(snap.isRepo ? snap.repoPath : null, exec),
  ]);

  setShared("itcc.prLive", { ...(shared("itcc.prLive") ?? {}), [project]: prList });
  setShared("itcc.cicdLive", { ...(shared("itcc.cicdLive") ?? {}), [project]: cicdSnap });
  setShared("itcc.infraLive", { ...(shared("itcc.infraLive") ?? {}), [project]: infraSnap });
  return { snap, prList, cicdSnap, infraSnap };
}

export async function createLocalBranchAction(projectId, branchName) {
  const repoPath = detectRepoPathForProject(projectId);
  const res = await createLocalBranch(repoPath, branchName, exec);
  if (res.ok) await refreshGitAndCicdAction(projectId);
  return res;
}

export async function switchLocalBranchAction(projectId, branchName) {
  const repoPath = detectRepoPathForProject(projectId);
  const res = await switchLocalBranch(repoPath, branchName, exec);
  if (res.ok) await refreshGitAndCicdAction(projectId);
  return res;
}

export async function readRepoDiffAction(projectId, opts = {}) {
  const snap = getLiveGitSnapshot(projectId);
  const repoPath = snap?.repoPath ?? detectRepoPathForProject(projectId);
  return readRepoDiff(repoPath, exec, {
    ...opts,
    readTextFileFn: (p) => readTextFile(p),
  });
}

export async function createPrDraftAction(projectId, input) {
  const snap = getLiveGitSnapshot(projectId);
  const changedFiles = snap?.isRepo
    ? [
        ...snap.status.staged.map((f) => f.path),
        ...snap.status.unstaged.map((f) => f.path),
        ...snap.status.untracked.map((f) => f.path),
      ]
    : [];

  const created = createLocalPrDraft(getGitStore(), {
    ...input,
    project_id: projectId,
    changed_files: input.changed_files ?? changedFiles,
    diff_summary: input.diff_summary ?? snap?.diffPreview ?? "",
  });
  await saveGitStore(created.store);
  return { ok: true, draft: created.draft };
}

export async function requestPrPublishApprovalAction(projectId, draftId) {
  const gitStore = getGitStore();
  const draft = (gitStore.prDrafts ?? []).find((d) => d.draft_id === draftId);
  if (!draft) return { ok: false, error: `PR draft ${draftId} not found.` };

  const aprRes = await createApprovalRequestAction({
    project_id: projectId,
    task_id: draft.task_id,
    requesting_agent_id: "tech-leader",
    category: "git_operation",
    governance_type: GOVERNANCE_TYPES.PLATFORM_WORKFLOW,
    title: `Publish PR: ${draft.title}`,
    description: `Push branch ${draft.source_branch} and open PR into ${draft.target_branch} (QA: ${draft.qa_status}).`,
    requested_action: `git push + create PR (${draft.source_branch} -> ${draft.target_branch})`,
    command_details: `git push -u origin ${draft.source_branch} && gh pr create --base ${draft.target_branch}`,
    requested_scope: projectId,
    affected_resources: draft.changed_files,
    risk_level: "high",
    source_evidence: `pr-draft:${draft.draft_id}`,
  });

  if (aprRes.ok && aprRes.approval) {
    const nextDrafts = (gitStore.prDrafts ?? []).map((d) =>
      d.draft_id === draftId
        ? { ...d, status: "approval_requested", approval_id: aprRes.approval.approval_id }
        : d,
    );
    await saveGitStore({ ...gitStore, prDrafts: nextDrafts });
  }
  return aprRes;
}

// ---------------------------------------------------------------------------
// MVP 6 Extension — Workspace, Component & 5-Scope Memory Controller Actions
// ---------------------------------------------------------------------------

async function saveWorkspaces(nextWsStore) {
  const store = makeStore();
  setShared("itcc.workspaces", nextWsStore);
  await store.save("workspaces", nextWsStore);
  return nextWsStore;
}

async function saveMemory(nextMemStore) {
  const store = makeStore();
  setShared("itcc.memory", nextMemStore);
  await store.save("memory", nextMemStore);
  return nextMemStore;
}

export async function createWorkspaceAction(input) {
  const res = createWorkspace(getWorkspacesStore(), { ...input, activate: true });
  if (!res.ok) return res;
  await saveWorkspaces(res.store);
  setShared("itcc.project", res.workspace.name);
  syncWorkspaceSpace(res.workspace);
  if (res.workspace.root_dir) {
    await setProjectRepoPathAction(res.workspace.name, res.workspace.root_dir);
    await refreshGitAndCicdAction(res.workspace.name);
  }
  return res;
}

export async function switchWorkspaceAction(workspaceId) {
  // Never stops or disrupts running background agents in the previous workspace.
  const res = switchActiveWorkspace(getWorkspacesStore(), workspaceId);
  if (!res.ok) return res;
  await saveWorkspaces(res.store);
  const projectAlias = res.workspace.legacy_project_aliases?.[0] ?? res.workspace.name;
  setShared("itcc.project", projectAlias);
  syncWorkspaceSpace(res.workspace);
  await refreshGitAndCicdAction(projectAlias);
  return res;
}

export async function renameWorkspaceAction(workspaceId, newName) {
  const res = updateWorkspace(getWorkspacesStore(), workspaceId, { name: newName });
  if (!res.ok) return res;
  await saveWorkspaces(res.store);
  return res;
}

export async function archiveWorkspaceAction(workspaceId, archive = true) {
  const res = archive
    ? archiveWorkspace(getWorkspacesStore(), workspaceId)
    : restoreWorkspace(getWorkspacesStore(), workspaceId);
  if (!res.ok) return res;
  await saveWorkspaces(res.store);
  return res;
}

export async function addComponentAction(workspaceId, input) {
  const wsStore = getWorkspacesStore();
  const ws = resolveWorkspace(wsStore, workspaceId);
  if (!ws) return { ok: false, error: `Workspace "${workspaceId}" not found.` };
  const added = addComponentToWorkspace(ws, input);
  if (!added.ok) return added;
  const updated = updateWorkspace(wsStore, ws.workspace_id, {
    components: added.workspace.components,
    repositories: added.workspace.repositories,
  });
  await saveWorkspaces(updated.store);
  return { ok: true, component: added.component, workspace: updated.workspace };
}

export async function archiveComponentAction(workspaceId, componentId, archived = true) {
  const wsStore = getWorkspacesStore();
  const ws = resolveWorkspace(wsStore, workspaceId);
  if (!ws) return { ok: false, error: `Workspace "${workspaceId}" not found.` };
  const res = archiveComponentInWorkspace(ws, componentId, archived);
  if (!res.ok) return res;
  const updated = updateWorkspace(wsStore, ws.workspace_id, { components: res.workspace.components });
  await saveWorkspaces(updated.store);
  return { ok: true, component: res.component };
}

export async function createMemoryAction(input) {
  const res = createMemoryRecord(getMemoryStore(), input);
  if (!res.ok) return res;
  if (!res.duplicate) await saveMemory(res.store);
  return res;
}

export async function editMemoryAction(memoryId, patch) {
  const res = editMemoryRecord(getMemoryStore(), memoryId, patch);
  if (!res.ok) return res;
  await saveMemory(res.store);
  return res;
}

export async function archiveMemoryAction(memoryId, archived = true) {
  const res = archiveMemoryRecord(getMemoryStore(), memoryId, archived);
  if (!res.ok) return res;
  await saveMemory(res.store);
  return res;
}

export async function deleteMemoryAction(memoryId, confirmed = false) {
  const res = deleteMemoryRecord(getMemoryStore(), memoryId, confirmed);
  if (!res.ok) return res;
  await saveMemory(res.store);
  return res;
}

export async function promoteMemoryAction(memoryId, targetScope, opts = {}) {
  const res = promoteMemoryRecord(getMemoryStore(), memoryId, targetScope, opts);
  if (!res.ok) return res;
  if (!res.duplicate) await saveMemory(res.store);
  return res;
}

export function buildContextForRoleAction(roleId, taskId = null, maxChars = 4000) {
  const ws = getActiveWorkspace();
  const team = getActiveProjectTeam();
  const role = team.roles.find((r) => r.id === roleId) ?? null;
  const task = taskId ? getTasksStore().tasks.find((t) => t.task_id === taskId) ?? null : null;
  const assignedComps = (ws?.components ?? []).filter(
    (c) => !c.archived && (c.assigned_agents.length === 0 || c.assigned_agents.includes(roleId)),
  );
  return buildAgentExecutionContext({
    memoryStore: getMemoryStore(),
    workspace: ws,
    components: assignedComps,
    role,
    task,
    maxChars,
  });
}

// ---------------------------------------------------------------------------
// MVP 6.1 — Local Changes, Review Findings, Checkpoints & Build/Test Actions
// ---------------------------------------------------------------------------

async function saveChanges(nextStore) {
  const store = makeStore();
  setShared("itcc.changes", nextStore);
  await store.save("changes", nextStore);
  return nextStore;
}

async function saveBuildTest(nextStore) {
  const store = makeStore();
  setShared("itcc.buildTest", nextStore);
  await store.save("build-test", nextStore);
  return nextStore;
}

export async function createReviewFindingAction(input) {
  const res = createReviewFinding(getChangesStore(), input);
  if (!res.ok) return res;
  await saveChanges(res.store);
  return res;
}

export async function resolveReviewFindingAction(findingId, resolved = true) {
  const res = resolveReviewFinding(getChangesStore(), findingId, resolved);
  if (!res.ok) return res;
  await saveChanges(res.store);
  return res;
}

export async function createLocalCheckpointAction(input) {
  const res = createLocalCheckpoint(getChangesStore(), input);
  if (!res.ok) return res;
  await saveChanges(res.store);
  return res;
}

export async function addBuildCommandAction(input) {
  const res = addBuildCommand(getBuildTestStore(), input);
  if (!res.ok) return res;
  await saveBuildTest(res.store);
  return res;
}

export async function toggleBuildCommandAction(commandId) {
  const cur = getBuildTestStore();
  const target = cur.commands.find((c) => c.command_id === commandId);
  if (!target) return { ok: false, error: "Command not found." };
  const res = editBuildCommand(cur, commandId, { enabled: !target.enabled });
  if (!res.ok) return res;
  await saveBuildTest(res.store);
  return res;
}

export async function setValidationPolicyAction(workspaceId, policy) {
  const res = setWorkspaceValidationPolicy(getBuildTestStore(), workspaceId, policy);
  if (!res.ok) return res;
  await saveBuildTest(res.store);
  return res;
}

export async function runBuildCommandAction(commandId, { taskId = null } = {}) {
  const ws = getActiveWorkspace();
  const project = resolveProject(shared("itcc.project"));
  const cwdFallback = ws?.root_dir || detectRepoPathForProject(project) || undefined;

  const res = await runConfiguredCommand({
    store: getBuildTestStore(),
    commandId,
    execFn: exec,
    taskId,
    initiatedBy: "product-owner",
    cwdFallback,
  });

  if (res.execution) {
    await saveBuildTest(res.store);
    const wl = getWorklogStore();
    const nextExecs = appendExecutionRecord(wl.executions, {
      project_id: project,
      agent_id: "product-owner",
      task_id: taskId,
      kind: "test_run",
      summary: `${res.execution.command_name}: ${res.execution.status.toUpperCase()} (exit ${res.execution.exit_code ?? "?"}, ${res.execution.duration_ms}ms)`,
      status: res.execution.status,
      source_reference: `bex:${res.execution.execution_id}`,
      evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
    }).executions;
    await saveWorklog({ ...wl, executions: nextExecs });

    if (res.execution.status === "failed" || res.execution.status === "timed_out") {
      await emitNotificationAction({
        project_id: project,
        source_agent_id: "system",
        task_id: taskId,
        event_type: "execution_error",
        severity: "critical",
        title: `Build/Test failed: ${res.execution.command_name}`,
        description: res.execution.error_summary || `Exited with code ${res.execution.exit_code}`,
        source_reference: `bex:${res.execution.execution_id}`,
      });
    }
  }
  return res;
}

export async function requestFailureInvestigationAction(executionId) {
  const bt = getBuildTestStore();
  const ex = bt.executions.find((e) => e.execution_id === executionId);
  if (!ex) return { ok: false, error: `Execution ${executionId} not found.` };
  const project = resolveProject(shared("itcc.project"));
  const team = getActiveProjectTeam(project);
  const coord = getPrimaryCoordinator(team);

  return sendInboxMessageAction({
    projectId: project,
    senderId: "product-owner",
    recipientId: coord?.id ?? "tech-leader",
    taskId: ex.task_id,
    messageType: "blocker_report",
    content: `Investigate failed local validation "${ex.command_name}" ($ ${ex.command_display}, exit ${ex.exit_code ?? "?"}): ${ex.error_summary || ex.output.slice(0, 200)}`,
    deliverNow: true,
  });
}

// ---------------------------------------------------------------------------
// MVP 7 — Knowledge, Skill Registry & Learning Controller Actions
// ---------------------------------------------------------------------------

async function saveSkills(nextStore) {
  const store = makeStore();
  setShared("itcc.skills", nextStore);
  await store.save("skills", nextStore);
  return nextStore;
}

async function saveLearning(nextStore) {
  const store = makeStore();
  setShared("itcc.learning", nextStore);
  await store.save("learning", nextStore);
  return nextStore;
}

export async function createSkillAction(input) {
  const res = createSkillRecord(getSkillsStore(), input);
  if (!res.ok) return res;
  if (!res.duplicate) await saveSkills(res.store);
  return res;
}

export async function transitionSkillStatusAction(skillId, nextStatus, opts = {}) {
  const res = transitionSkillStatus(getSkillsStore(), skillId, nextStatus, opts);
  if (!res.ok) return res;
  await saveSkills(res.store);
  return res;
}

export async function updateSkillAction(skillId, patch) {
  const curStore = getSkillsStore();
  const target = (curStore.skills ?? []).find((s) => s.skill_id === skillId);
  if (!target) return { ok: false, error: `Skill ${skillId} not found.` };

  const verRes = updateSkillWithNewVersion(curStore, skillId, {
    instructions: patch.instructions ?? target.instructions,
    change_reason: patch.change_reason || "Edited via Skill Detail dialog",
    source_evidence: patch.source_evidence ?? target.source_references?.[0] ?? null,
    author: "product-owner",
    activate: target.status === "active",
  });
  if (!verRes.ok) return verRes;

  const nextSkills = verRes.store.skills.map((s) =>
    s.skill_id === skillId
      ? {
          ...s,
          name: patch.name !== undefined && patch.name.trim() ? patch.name.trim() : s.name,
          description: patch.description !== undefined ? patch.description : s.description,
          role_assignments: Array.isArray(patch.role_assignments) ? patch.role_assignments : s.role_assignments,
          expected_outputs: patch.expected_outputs !== undefined ? patch.expected_outputs : s.expected_outputs,
          validation_criteria: patch.validation_criteria !== undefined ? patch.validation_criteria : s.validation_criteria,
        }
      : s,
  );
  const nextStore = { ...verRes.store, skills: nextSkills };
  await saveSkills(nextStore);
  return { ok: true, skill: nextSkills.find((s) => s.skill_id === skillId) };
}

export async function rollbackSkillAction(skillId, versionNumber) {
  const res = rollbackSkillVersion(getSkillsStore(), skillId, versionNumber, "product-owner");
  if (!res.ok) return res;
  await saveSkills(res.store);
  return res;
}

export async function promoteSkillAction(skillId, targetScope, explicitUserApproval = false) {
  const res = promoteSkillRecord(getSkillsStore(), skillId, targetScope, { explicitUserApproval });
  if (!res.ok) return res;
  await saveSkills(res.store);
  return res;
}

export async function setLearningModeAction(mode) {
  const cur = getLearningStore();
  const next = { ...cur, policy: { ...(cur.policy ?? {}), mode } };
  await saveLearning(next);
  return { ok: true, mode };
}

export async function resolveContextAndManifestAction(roleId, taskId = null) {
  const ws = getActiveWorkspace();
  const team = getActiveProjectTeam();
  const role = team.roles.find((r) => r.id === roleId) ?? null;
  const task = taskId ? getTasksStore().tasks.find((t) => t.task_id === taskId) ?? null : null;
  const assignedComps = (ws?.components ?? []).filter(
    (c) => !c.archived && (c.assigned_agents.length === 0 || c.assigned_agents.includes(roleId)),
  );
  const res = resolveExecutionContextWithSkills({
    workspace: ws,
    components: assignedComps,
    role,
    task,
    provider: role?.provider ?? "unknown",
    model: role?.model ?? null,
    memoryStore: getMemoryStore(),
    skillsStore: getSkillsStore(),
    learningStore: getLearningStore(),
  });
  await saveSkills(res.skillsStore);
  await saveLearning(res.learningStore);
  return res;
}
