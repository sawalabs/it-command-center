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
  createDefaultRunnersStore,
  migrateConfigStore,
  migrateActivityStore,
  migrateOrchestrationStore,
  migrateWorklogStore,
  migrateRunnersStore,
} from "./storage.js";
import { probeInstalledProviders } from "./providers.js";
import {
  buildRuntimeSnapshot,
  detectRuntimeTransitions,
  startAgentSession,
  stopAgentSession,
  focusAgentSession,
  launchAllScopedAgents,
  stopAllScopedAgents,
} from "./runtime.js";
import { appendActivityEvent, EVIDENCE_TYPES } from "./activity.js";
import { deliverInterAgentMessage, buildCompletionRelayMessage } from "./comms.js";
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
  hasTasksStoreChanged,
} from "./task-service.js";
import {
  ensureProjectTeam,
  getSortedRoles,
  getPrimaryCoordinator,
  addCustomRole,
  editRoleInTeam,
  duplicateRoleInTeam,
  copyRoleFromWorkspace,
  reorderRoleInTeam,
  archiveRoleInTeam,
  unarchiveRoleInTeam,
  deleteRolePermanentlyInTeam,
  setPrimaryCoordinator,
  validateDynamicDelegationTarget,
} from "./team-service.js";
import {
  parseStructuredReport,
  collectSessionEvidence,
} from "./collector.js";
import { createMinimalTeamTemplate } from "./roles.js";
import { validateAgentConfig, sanitizeEnvForPersistence } from "./security.js";
import { resolveProject } from "./state.js";
import {
  createDefaultMessagesStore,
  migrateMessagesStore,
  mergeMessagesStores,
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
  resolveApprovalNotifications,
} from "./notification-service.js";
import {
  createDefaultApprovalsStore,
  migrateApprovalsStore,
  createApprovalRequest,
  decideApprovalRequest,
  recordApprovalExecutionOutcome,
  reconcileInterruptedApprovals,
  classifyAwaitingInput,
  detectPendingTerminalRequest,
  verifyNativeTerminalResolution,
  skipApprovalRequest,
  classifyApprovalRisk,
  computeActionFingerprint,
  REQUEST_TYPES,
  REQUEST_TYPE_LABELS,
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
  scoreTerminalForWorkspace,
} from "./workspace-service.js";
import {
  createDefaultPresetsStore,
  migratePresetsStore,
  createPreset,
  updatePreset,
  duplicatePreset,
  deletePreset,
  saveTeamAsPreset,
  importPresetJson,
  previewPresetApplication,
  applyPresetToTeam,
} from "./preset-service.js";
import {
  createDefaultScratchpadStore,
  migrateScratchpadStore,
  createNote,
  updateNote,
  duplicateNote,
  deleteNote,
  buildNoteSharePayload,
  noteToKanbanTaskInput,
} from "./scratchpad-service.js";
import {
  createDefaultConsultationsStore,
  migrateConsultationsStore,
  requestConsultation,
  transitionConsultation,
  buildConsultationRuntimeMessage,
  CONSULTATION_STATES,
} from "./consultation-service.js";
import {
  createDefaultDeliverablesStore,
  migrateDeliverablesStore,
  resolveWorkspaceFilePath,
  isMeaningfulArtifactPath,
  extractArtifactPathsFromReport,
  registerDeliverable,
  verifyDeliverableFile,
  updateDeliverableStatus,
  syncDeliverablesForTaskLifecycle,
  removeDeliverableRegistration,
  isPathWithinWorkspace,
  DELIVERABLE_STATUSES,
} from "./deliverable-service.js";
import {
  createDefaultWatchdogStore,
  migrateWatchdogStore,
  getWorkspaceWatchdogConfig,
  updateWorkspaceWatchdogConfig,
  analyzeTaskWatchdog,
  mergeWatchdogFindings,
  dismissWatchdogFinding,
} from "./watchdog-service.js";
import {
  DEFAULT_EFFICIENCY_SETTINGS,
  evaluateImmediateStageHandoff,
  canReuseAgentSession,
  shouldEmitTransitionOnce,
  formatConciseTaskAssignment,
} from "./execution-efficiency-service.js";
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
  saveLeaderContinuitySnapshot,
  buildLeaderStartupMemoryContext,
} from "./memory-service.js";
import {
  createDefaultChangesStore,
  migrateChangesStore,
  createReviewFinding,
  resolveReviewFinding,
  createLocalCheckpoint,
} from "./changes-service.js";
import {
  STARTER_SKILL_TEMPLATES,
  createDefaultSkillsStore,
  migrateSkillsStore,
  createSkillRecord,
  transitionSkillStatus,
  updateSkillWithNewVersion,
  rollbackSkillVersion,
  promoteSkillRecord,
  flagSkillsForRevalidation,
  importSkillFromMarkdown,
  parseSkillFrontmatter,
  resolveBootstrapActiveSkills,
} from "./skill-service.js";
import {
  createDefaultLearningStore,
  migrateLearningStore,
  recordProductOwnerRejection,
  evaluateAcceptedTaskForLearning,
  resolveExecutionContextWithSkills,
} from "./learning-service.js";
import {
  LEARNING_TRIGGERS,
  runCentralizedKnowledgeExtraction,
} from "./knowledge-extractor.js";
import {
  HEALTH_STATUSES,
  INCIDENT_CATEGORIES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATES,
  ACTIVE_INCIDENT_STATES,
  createDefaultHealthStore,
  migrateHealthStore,
  heartbeatKey,
  classifyProviderOutput,
  updateHeartbeatRecord,
  evaluateStallSignal,
  recordOrUpdateIncident,
  resolveIncidentsForAgent,
  evaluateAgentHealth,
  summarizeWorkspaceHealth,
} from "./health-service.js";
import {
  createDefaultWorkflowStore,
  migrateWorkflowStore,
  duplicateWorkflowToWorkspace,
  updateWorkflowInStore,
  resolveWorkflowForTask,
} from "./workflow-service.js";
import {
  createDefaultSchedulerStore,
  migrateSchedulerStore,
  createWorkflowExecutionInstance,
  selectNextDispatch,
  markQueueDispatched,
  setSchedulerPaused,
  setQueueEntryState,
  setQueueEntryPriority,
  reconcileSchedulerOnRestart,
} from "./scheduler-service.js";
import {
  createDefaultSecurityStore,
  migrateSecurityStore,
  scanSourceContent,
  recordSecurityFindings,
  classifyCommandRisk,
  recordCommandAudit,
  transitionFindingStatus,
  acceptFindingRisk,
  resolveEffectiveSecurityPolicy,
  evaluateSecurityGate,
} from "./security-center-service.js";
import {
  collectSystemMetrics,
  evaluateResourceThresholds,
} from "./resource-monitor.js";
import {
  createDefaultCodeIntelStore,
  migrateCodeIntelStore,
  indexWorkspaceFiles,
} from "./code-intel-service.js";
import {
  createDefaultAnalyticsStore,
  migrateAnalyticsStore,
} from "./analytics-service.js";
import {
  createDefaultCheckpointStore,
  migrateCheckpointStore,
  createTaskCheckpoint,
} from "./checkpoint-service.js";
import {
  RECOVERY_MODES,
  RECOVERY_ACTIONS,
  planRecoveryAction,
  recordRecoveryAttempt,
  buildRecoveryContextBundle,
} from "./recovery-service.js";
import {
  RUNNER_STATUSES,
  RUNNER_ORIGINS,
  RUNNER_SERVICE_KINDS,
  createDefaultRunnerRuntime,
  appendRunnerLog,
  normalizeRunnerRecord,
  extractPortFromOutput,
  parseListeningPortsOutput,
  detectPortConflict,
  detectWorkspaceRunners,
  mergeDetectedRunners,
  resetRunnerToDetected,
  createManualRunner,
  updateRunner,
  duplicateRunner,
  deleteRunner,
  toggleRunnerEnabled,
  resolveStartupOrder,
  validateRunnerConfig,
  isExecutableDeliverable,
  buildDeliverableRunnerSpec,
} from "./project-runner-service.js";

const storeSnapshots = new Map();

function makeStore() {
  return new LocalStore({
    baseDir: appHome(),
    readFile: (p) => readTextFile(p),
    writeFile: (p, text, expected) => writeTextFile(p, text, expected),
    cache: typeof localStorage !== "undefined" ? localStorage : null,
    snapshots: storeSnapshots,
  });
}

export function getConfigStore() {
  return shared("itcc.config") ?? createDefaultConfigStore();
}

export async function saveAppearanceAction(nextAppearance) {
  const store = makeStore();
  const saved = { ...nextAppearance, updatedAt: new Date().toISOString() };
  setShared("itcc.appearance", saved);
  await store.save("appearance", saved);
  let themeApplied = true;
  let themeError = null;
  if (!checking() && saved.theme) {
    try {
      const res = run("app.theme", { name: saved.theme });
      if (res && typeof res === "object" && res.error) {
        themeApplied = false;
        themeError = String(res.error);
      }
    } catch (err) {
      themeApplied = false;
      themeError = String(err?.message ?? err);
    }
  }
  if (themeError) {
    setShared("itcc.notice", { kind: "error", text: `Theme apply failed (${saved.theme}): ${themeError}` });
  }
  return { ...saved, themeApplied, themeError };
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
  const allSpaces = spaces() ?? [];
  if (!dir) {
    const byName = allSpaces.find(
      (s) => s.name && ws.name && s.name.toLowerCase() === ws.name.toLowerCase(),
    );
    if (byName) {
      if (!byName.active) run("space.select", { id: byName.id });
      return true;
    }
    return false;
  }
  const normDir = normalizeFsPath(dir);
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

/**
 * Automatically focuses the active workspace's live agent terminal (or resets the selected
 * agent tab) so switching workspaces updates the terminal pane immediately without a manual click.
 */
export function syncWorkspaceTerminalFocus(ws, projectAlias = null) {
  if (!ws) return false;
  const project = projectAlias ?? ws.legacy_project_aliases?.[0] ?? ws.name;
  const team = getActiveProjectTeam(project);
  const enabledRoles = getActiveProjectRoles({ projectId: project, onlyEnabled: true });
  const runtime = getLiveRuntime();
  const currentAgent = shared("itcc.agent");
  const coord = getPrimaryCoordinator(team);

  const preferredOrder = [
    enabledRoles.find((r) => r.id === currentAgent),
    coord && enabledRoles.some((r) => r.id === coord.id) ? coord : null,
    ...enabledRoles,
  ].filter(Boolean);

  const liveTarget = preferredOrder.find((r) => Boolean(runtime[r.id]?.sessionId)) ?? null;
  if (liveTarget) {
    setShared("itcc.agent", liveTarget.id);
    if (!checking()) {
      return focusAgentSession(runtime[liveTarget.id], run, spaces());
    }
    return true;
  }

  const fallbackRole = coord?.id ?? enabledRoles[0]?.id ?? "tech-leader";
  setShared("itcc.agent", fallbackRole);
  return false;
}

export function getMemoryStore() {
  return shared("itcc.memory") ?? createDefaultMemoryStore();
}

export function getChangesStore() {
  return shared("itcc.changes") ?? createDefaultChangesStore();
}

export function getSkillsStore() {
  return shared("itcc.skills") ?? createDefaultSkillsStore();
}

export function getHealthStore() {
  return shared("itcc.health") ?? createDefaultHealthStore();
}

export function getWorkflowsStore() {
  return shared("itcc.workflows") ?? createDefaultWorkflowStore();
}

export function getSchedulerStore() {
  return shared("itcc.scheduler") ?? createDefaultSchedulerStore();
}

async function saveWorkflowsStore(nextStore) {
  const store = makeStore();
  setShared("itcc.workflows", nextStore);
  await store.save("workflows", nextStore);
  return nextStore;
}

async function saveSchedulerStore(nextStore) {
  const store = makeStore();
  setShared("itcc.scheduler", nextStore);
  await store.save("scheduler", nextStore);
  return nextStore;
}

export function getSecurityStore() {
  return shared("itcc.security") ?? createDefaultSecurityStore();
}

async function saveSecurityStore(nextStore) {
  const store = makeStore();
  setShared("itcc.security", nextStore);
  await store.save("security", nextStore);
  return nextStore;
}

export function getResourceSnapshot() {
  return shared("itcc.resources") ?? null;
}

export function getCodeIntelStore() {
  return shared("itcc.codeIntel") ?? createDefaultCodeIntelStore();
}

async function saveCodeIntelStore(nextStore) {
  const store = makeStore();
  setShared("itcc.codeIntel", nextStore);
  await store.save("code-intel", nextStore);
  return nextStore;
}

export function getAnalyticsStore() {
  return shared("itcc.analytics") ?? createDefaultAnalyticsStore();
}

export function getCheckpointStore() {
  return shared("itcc.checkpoints") ?? createDefaultCheckpointStore();
}

async function saveCheckpointStore(nextStore) {
  const store = makeStore();
  setShared("itcc.checkpoints", nextStore);
  await store.save("checkpoints", nextStore);
  return nextStore;
}

async function saveHealthStore(nextStore) {
  const store = makeStore();
  setShared("itcc.health", nextStore);
  await store.save("health", nextStore);
  return nextStore;
}

export const APP_VERSION = "0.2.0";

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
  const activeWs = getActiveWorkspace();
  return buildRuntimeSnapshot({
    roles: team.roles,
    terminalsList: liveTerms,
    agentsList: agents(),
    panesList: panes(),
    startingRoles,
    pendingApprovals: activeProviderPrompts,
    activeWorkspace: activeWs,
  });
}

export function getCurrentProjectName() {
  return resolveProject(shared("itcc.project"));
}

export function getPresetsStore() {
  return shared("itcc.presets") ?? createDefaultPresetsStore();
}

export function getScratchpadStore() {
  return shared("itcc.scratchpad") ?? createDefaultScratchpadStore();
}

export function getConsultationsStore() {
  return shared("itcc.consultations") ?? createDefaultConsultationsStore();
}

export function getDeliverablesStore() {
  return shared("itcc.deliverables") ?? createDefaultDeliverablesStore();
}

export function getRunnersStore() {
  return shared("itcc.runners") ?? createDefaultRunnersStore();
}

export function getWorkspaceRunners(wsId = null) {
  const ws = wsId ? resolveWorkspace(getWorkspacesStore(), wsId) : getActiveWorkspace();
  const targetWsId = ws?.workspace_id ?? wsId ?? null;
  const targetProj = ws?.name ?? (typeof wsId === "string" ? wsId : null);
  return (getRunnersStore().runners ?? []).filter((r) => {
    if (!targetWsId && !targetProj) return true;
    return (
      (targetWsId && r.workspace_id === targetWsId) ||
      (targetProj && r.project_id === targetProj)
    );
  });
}

function getRunnerRuntimeMap() {
  return shared("itcc.runnerRuntime") ?? {};
}

export function getRunnerRuntime(runnerId) {
  return getRunnerRuntimeMap()[runnerId] ?? createDefaultRunnerRuntime();
}

export function getRunnerLogs(runnerId) {
  return getRunnerRuntime(runnerId).logs ?? [];
}

function setRunnerRuntime(runnerId, nextRt) {
  const cur = getRunnerRuntimeMap();
  setShared("itcc.runnerRuntime", {
    ...cur,
    [runnerId]: createDefaultRunnerRuntime(nextRt),
  });
}

async function saveRunnersStore(nextStore) {
  setShared("itcc.runners", nextStore);
  await makeStore().save("runners", nextStore);
  return nextStore;
}

export function getWatchdogStore() {
  return shared("itcc.watchdog") ?? createDefaultWatchdogStore();
}

export function getEfficiencySettings() {
  return { ...DEFAULT_EFFICIENCY_SETTINGS, ...(shared("itcc.efficiency") ?? {}) };
}

export async function saveEfficiencySettingsAction(nextSettings) {
  const store = makeStore();
  const merged = { ...DEFAULT_EFFICIENCY_SETTINGS, ...(nextSettings ?? {}) };
  setShared("itcc.efficiency", merged);
  await store.save("efficiency", merged);
  return { ok: true, settings: merged };
}

export async function hydrateStores() {
  const store = makeStore();
  const [cfg, act, orch, worklog, tasks, messages, notifications, rawApprovals, gitStore, rawWs, memStore, chgStore, skillsStore, learningStore, healthStore, wfStore, rawSchStore, secStore, ciStore, anaStore, ckStore, presetsStore, scratchpadStore, consultationsStore, deliverablesStore, watchdogStore, runnersStore, efficiencyStore, appearanceStore, installMeta] = await Promise.all([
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
    store.load("skills", migrateSkillsStore),
    store.load("learning", migrateLearningStore),
    store.load("health", migrateHealthStore),
    store.load("workflows", migrateWorkflowStore),
    store.load("scheduler", migrateSchedulerStore),
    store.load("security", migrateSecurityStore),
    store.load("code-intel", migrateCodeIntelStore),
    store.load("analytics", migrateAnalyticsStore),
    store.load("checkpoints", migrateCheckpointStore),
    store.load("presets", migratePresetsStore),
    store.load("scratchpad", migrateScratchpadStore),
    store.load("consultations", migrateConsultationsStore),
    store.load("deliverables", migrateDeliverablesStore),
    store.load("watchdog", migrateWatchdogStore),
    store.load("runners", migrateRunnersStore),
    store.load("efficiency", (raw) =>
      raw && typeof raw === "object" ? { ...DEFAULT_EFFICIENCY_SETTINGS, ...raw } : { ...DEFAULT_EFFICIENCY_SETTINGS },
    ),
    store.load("appearance", (raw) =>
      raw && typeof raw === "object"
        ? { theme: raw.theme === "darcula" ? "darcula" : "slate-terminal", ...raw }
        : { theme: "slate-terminal", fontSize: 13, lineSpacing: "comfortable", borderIntensity: "normal", chalkTextureIntensity: 0, panelDensity: "standard" },
    ),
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
  setShared("itcc.appearance", appearanceStore);
  if (!checking() && appearanceStore?.theme) {
    try { run("app.theme", { name: appearanceStore.theme }); } catch {}
  }
  setShared("itcc.activity", act);
  setShared("itcc.orchestration", orch);
  setShared("itcc.worklog", worklog);
  setShared("itcc.tasks", tasks);
  setShared("itcc.messages", messages);
  setShared("itcc.notifications", notifications);
  setShared("itcc.approvals", approvals);
  setShared("itcc.git", gitStore);
  setShared("itcc.workspaces", wsStore);
  await syncAwaitingApprovalTasks(tasks.tasks);
  setShared("itcc.memory", memStore);
  setShared("itcc.changes", chgStore);
  const recSch = reconcileSchedulerOnRestart(rawSchStore, liveIds);
  const schedulerStore = recSch.store;
  if (recSch.changed) {
    await store.save("scheduler", schedulerStore);
  }

  setShared("itcc.skills", skillsStore);
  setShared("itcc.learning", learningStore);
  setShared("itcc.health", healthStore);
  setShared("itcc.workflows", wfStore);
  setShared("itcc.scheduler", schedulerStore);
  setShared("itcc.security", secStore);
  setShared("itcc.codeIntel", ciStore);
  setShared("itcc.analytics", anaStore);
  setShared("itcc.checkpoints", ckStore);
  setShared("itcc.presets", presetsStore);
  setShared("itcc.scratchpad", scratchpadStore);
  setShared("itcc.consultations", consultationsStore);
  setShared("itcc.deliverables", deliverablesStore);
  setShared("itcc.watchdog", watchdogStore);
  setShared("itcc.runners", runnersStore);
  setShared("itcc.efficiency", efficiencyStore);
  setShared("itcc.installMeta", installMeta);

  const prefSound = notifications?.preferences?.sound_enabled;
  if (typeof prefSound === "boolean" && (herdrSettings()?.sounds?.enabled !== false) !== prefSound) {
    await syncHerdrSoundSetting(prefSound);
  }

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

let externalStoresInFlight = null;

export async function refreshExternalStores(storeOverride = null) {
  if (!storeOverride && externalStoresInFlight) {
    return externalStoresInFlight;
  }
  const runRefresh = async () => {
    const store = storeOverride ?? makeStore();
    const [tasksRes, msgsRes, notifsRes, aprsRes, wlRes] = await Promise.allSettled([
      store.load("tasks", migrateTasksStore),
      store.load("messages", migrateMessagesStore),
      store.load("notifications", migrateNotificationsStore),
      store.load("approvals", migrateApprovalsStore),
      store.load("worklog", migrateWorklogStore),
    ]);

    const curTasks = getTasksStore();
    const tasks = tasksRes.status === "fulfilled" ? tasksRes.value : curTasks;
    const tasksChanged = tasksRes.status === "fulfilled" && hasTasksStoreChanged(tasks, curTasks);
    if (tasksChanged) {
      setShared("itcc.tasks", tasks);
    }

    const curMsgs = getMessagesStore();
    const messages = msgsRes.status === "fulfilled" ? msgsRes.value : curMsgs;
    const msgsChanged =
      msgsRes.status === "fulfilled" &&
      (messages.updatedAt !== curMsgs.updatedAt || messages.messages.length !== curMsgs.messages.length);
    if (msgsChanged) {
      setShared("itcc.messages", messages);
    }

    const curNotifs = getNotificationsStore();
    const notifications = notifsRes.status === "fulfilled" ? notifsRes.value : curNotifs;
    const notifsChanged =
      notifsRes.status === "fulfilled" &&
      (notifications.updatedAt !== curNotifs.updatedAt ||
        notifications.notifications.length !== curNotifs.notifications.length);
    if (notifsChanged) {
      setShared("itcc.notifications", notifications);
    }

    const curAprs = getApprovalsStore();
    const approvals = aprsRes.status === "fulfilled" ? aprsRes.value : curAprs;
    const aprsChanged =
      aprsRes.status === "fulfilled" &&
      (approvals.updatedAt !== curAprs.updatedAt || approvals.approvals.length !== curAprs.approvals.length);
    if (aprsChanged) {
      setShared("itcc.approvals", approvals);
    }

    // Sync any Kanban task moved to "awaiting_approval" externally (e.g. by Tech Leader/QA)
    // into Approval Center so pending task approvals always appear there.
    if (tasksRes.status === "fulfilled") {
      await syncAwaitingApprovalTasks(tasks.tasks);
    }

    const curWl = getWorklogStore();
    const worklog = wlRes.status === "fulfilled" ? wlRes.value : curWl;
    const wlChanged =
      wlRes.status === "fulfilled" &&
      (worklog.updatedAt !== curWl.updatedAt ||
        worklog.workItems.length !== curWl.workItems.length ||
        worklog.conversations.length !== curWl.conversations.length ||
        worklog.executions.length !== curWl.executions.length);
    if (wlChanged) {
      setShared("itcc.worklog", worklog);
    }

    const changed = tasksChanged || msgsChanged || notifsChanged || aprsChanged || wlChanged;
    return {
      tasks,
      messages,
      notifications,
      approvals,
      worklog,
      changed,
      tasksChanged,
      msgsChanged,
      notifsChanged,
      aprsChanged,
      wlChanged,
    };
  };

  if (storeOverride) {
    return runRefresh();
  }
  externalStoresInFlight = runRefresh().finally(() => {
    externalStoresInFlight = null;
  });
  return externalStoresInFlight;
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
  const res = await store.save("messages", nextMessagesStore);
  if (!res.ok && res.conflict) {
    const fresh = await store.load("messages", migrateMessagesStore);
    const merged = mergeMessagesStores(fresh, nextMessagesStore);
    setShared("itcc.messages", merged);
    const retry = await store.save("messages", merged);
    return {
      ok: retry.ok,
      error: retry.error ?? null,
      store: retry.ok ? merged : fresh,
    };
  }
  return {
    ok: res.ok,
    error: res.error ?? null,
    store: nextMessagesStore,
  };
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

async function readLatestTerminalOutput(sessionId) {
  if (!sessionId) return "";
  try {
    const res = await exec("hc", ["read", sessionId], { timeout: 5000 });
    if (res?.code === 0 && typeof res.stdout === "string" && res.stdout.trim()) {
      const lines = res.stdout
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter((l) => l.trim().length > 0 && !/^[─━═]{4,}$/.test(l.trim()));
      return lines.slice(-60).join("\n").slice(-2500);
    }
  } catch {}
  return readTerminalSnippet(sessionId);
}
async function syncAwaitingApprovalTasks(tasksList) {
  const latestAprs = getApprovalsStore().approvals ?? [];
  const secStore = getSecurityStore();
  for (const t of tasksList ?? []) {
    if (t.archived || t.status !== "awaiting_approval") continue;
    if (t.approval_status === "approved" || t.approval_status === "rejected") continue;
    if (t.blocker || t.review_status === "blocked" || t.current_stage === "blocked") continue;
    const secGate = evaluateSecurityGate(secStore, {
      workspaceId: t.workspace_id ?? t.project_id,
      taskId: t.task_id,
      componentId: t.component_id ?? null,
    });
    if (!secGate.allowed) continue;
    const hasPending = latestAprs.some(
      (a) => a.task_id === t.task_id && a.status === APPROVAL_STATES.PENDING,
    );
    if (!hasPending) {
      await createApprovalRequestAction({
        project_id: t.project_id,
        workspace_id: t.workspace_id ?? t.project_id,
        task_id: t.task_id,
        implementation_revision: (t.revision_history?.length ?? 0) + 1,
        requesting_agent_id: t.assigned_agent ?? "tech-leader",
        category: "task_result",
        governance_type: GOVERNANCE_TYPES.TASK_RESULT,
        title: `Approve task result: ${t.title || t.task_id}`,
        description:
          t.review_result ||
          t.execution_result ||
          `Task ${t.task_id} is awaiting Product Owner approval.`,
        requested_action: `Accept or reject deliverable for ${t.task_id}`,
        requested_scope: t.project_id,
        risk_level: t.priority === "P0" || t.priority === "P1" ? "high" : "medium",
        source_evidence: `task:${t.task_id}`,
      });
    }
  }
}

export function readTerminalSnippet(sessionId, rowsReader = terminalRows) {
  if (!sessionId) return "";
  try {
    const head = rowsReader(sessionId, 0, 1);
    const total = Number(head?.total ?? 0);
    const count = 40;
    const from = total > count ? total - count : 0;
    const view = total > 1 ? rowsReader(sessionId, from, count) : head;
    if (!view || !Array.isArray(view.rows)) return "";
    return view.rows
      .slice(-26)
      .map((r) => (r.cells ?? []).map((c) => c.text ?? "").join("").trimEnd())
      .filter(Boolean)
      .join("\n")
      .slice(0, 1500);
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

const pendingBootstrapBySession = new Map();
const lastCompletionRelayByKey = new Map();
const COMPLETION_RELAY_COOLDOWN_MS = 15000;

function resolveCoordinatorRoleId(projectId = null) {
  const team = getActiveProjectTeam(projectId);
  const coord = getPrimaryCoordinator(team);
  return coord?.id ?? team?.primary_coordinator_id ?? "tech-leader";
}

function resolveCoordinatorSession(snapshot = null, projectId = null) {
  const rt = snapshot ?? getLiveRuntime();
  const coordinatorId = resolveCoordinatorRoleId(projectId);
  return {
    coordinatorId,
    sessionId: rt?.[coordinatorId]?.sessionId ?? null,
    runtime: rt?.[coordinatorId] ?? null,
  };
}

async function flushPendingBootstrap(sessionId) {
  const entry = pendingBootstrapBySession.get(sessionId);
  if (!entry) return false;
  const rt = getLiveRuntime()[entry.roleId];
  if (rt?.sessionId && rt.sessionId !== sessionId) {
    pendingBootstrapBySession.delete(sessionId);
    return false;
  }
  if (rt?.status === "awaiting_input" || rt?.rawStatus === "blocked") {
    return false;
  }
  pendingBootstrapBySession.delete(sessionId);
  try {
    const res = await hc(["send", sessionId, entry.prompt]);
    return Boolean(res && res.code === 0);
  } catch {
    return false;
  }
}

async function relayAgentCompletionToCoordinator({
  eventProject,
  agentId,
  sessionId,
  executionStatus,
  outputSnippet = "",
  snapshot = null,
}) {
  if (!agentId || !sessionId) return { ok: false, skipped: true };
  const team = getActiveProjectTeam(eventProject);
  const coord = getPrimaryCoordinator(team);
  const coordId = coord?.id ?? team?.primary_coordinator_id ?? null;
  if (!coordId || coordId === agentId) return { ok: false, skipped: true };

  const rtMap = snapshot ?? getLiveRuntime();
  let coordRt = rtMap?.[coordId] ?? null;
  let coordSession = coordRt?.sessionId ?? null;
  if (!coordSession) {
    // Fallback: scan live terminals belonging to this workspace/project for the coordinator role
    // (including generic "tech-leader" label when coordinator ID is workspace-prefixed).
    const ws = (getWorkspacesStore()?.workspaces ?? []).find(
      (w) =>
        w.name === eventProject ||
        w.workspace_id === eventProject ||
        (w.legacy_project_aliases ?? []).includes(eventProject),
    );
    const liveTerms = (terminals() ?? []).filter((t) => t.state === "live");
    const coordTerm = liveTerms.find((t) => {
      if (ws && scoreTerminalForWorkspace(t, ws) < 2) return false;
      const r = t.labels?.["itcc.role"] ?? t.labels?.role ?? "";
      return r === coordId || (coordId.endsWith("-tech-leader") && r === "tech-leader");
    });
    if (coordTerm?.address) {
      coordSession = coordTerm.address;
      const st = typeof coordTerm.status === "string" ? coordTerm.status : coordTerm.status?.state;
      if (st === "blocked") {
        return { ok: false, skipped: true, reason: "coordinator_awaiting_input" };
      }
    }
  }
  if (!coordSession) return { ok: false, skipped: true };
  if (coordRt?.status === "awaiting_input" || coordRt?.rawStatus === "blocked") {
    return { ok: false, skipped: true, reason: "coordinator_awaiting_input" };
  }

  const now = Date.now();
  const relayKey = `${eventProject}:${agentId}:${sessionId}`;
  const lastAt = lastCompletionRelayByKey.get(relayKey) ?? 0;
  if (now - lastAt < COMPLETION_RELAY_COOLDOWN_MS) {
    return { ok: false, skipped: true, reason: "cooldown" };
  }

  // Skip auto-relay if a structured/final report from this agent was already ingested recently.
  const wl = getWorklogStore();
  const recentReport = (wl.conversations ?? []).some((c) => {
    if (c.sender !== agentId || c.kind !== "final_report") return false;
    const ts = Date.parse(c.timestamp ?? "") || 0;
    return now - ts < COMPLETION_RELAY_COOLDOWN_MS;
  });
  if (recentReport) {
    return { ok: false, skipped: true, reason: "already_reported" };
  }

  const activeTasks = getTasksStore().tasks.filter(
    (t) =>
      t.project_id === eventProject &&
      !t.archived &&
      (t.status === "in_progress" || t.status === "in_review") &&
      (t.assigned_agent === agentId || t.reviewer === agentId || t.current_executing_agent === agentId),
  );
  const relatedTaskId = activeTasks[0]?.task_id ?? null;
  const agentRole = (team?.roles ?? []).find((r) => r.id === agentId);

  const wireText = buildCompletionRelayMessage({
    agentId,
    agentName: agentRole?.name ?? agentId,
    sessionId,
    projectId: eventProject,
    taskId: relatedTaskId,
    executionStatus: executionStatus || "completed",
    outputSnippet,
  });

  lastCompletionRelayByKey.set(relayKey, now);
  try {
    const res = await hc(["send", coordSession, wireText]);
    if (res && res.code === 0) {
      await sendInboxMessageAction({
        projectId: eventProject,
        senderId: agentId,
        recipientId: coordId,
        taskId: relatedTaskId,
        messageType: "completion_report",
        content: wireText,
        deliverNow: false,
      });
      await recordActivity({
        project_id: eventProject,
        agent_id: agentId,
        session_id: sessionId,
        task_id: relatedTaskId,
        event_type: "agent_completed",
        description: `Auto-relayed completion of ${agentId} (${sessionId}) to coordinator ${coordId} (${coordSession}).`,
        execution_status: executionStatus || "completed",
        source_reference: `hc:${coordSession}`,
        evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
      });
      return { ok: true, coordId, coordSession, taskId: relatedTaskId };
    }
    return { ok: false, error: res?.stderr || res?.stdout || "hc send failed" };
  } catch (err) {
    return { ok: false, error: err?.message ?? String(err) };
  }
}

export async function syncRuntimeTransitions(prevSnapshot, nextSnapshot) {
  const fallbackProject = resolveProject(shared("itcc.project"));

  // Deliver queued bootstrap prompts for non-agy providers as soon as their terminal is idle.
  if (pendingBootstrapBySession.size > 0 && nextSnapshot) {
    for (const [sid, entry] of [...pendingBootstrapBySession.entries()]) {
      const rt = nextSnapshot[entry.roleId];
      if (!rt || rt.sessionId !== sid) continue;
      if (rt.status === "idle" || rt.status === "completed") {
        await flushPendingBootstrap(sid);
      }
    }
  }

  const emitted = detectRuntimeTransitions(prevSnapshot, nextSnapshot, fallbackProject);
  const seenTransitions = (shared("itcc._seenTransitions") instanceof Map ? shared("itcc._seenTransitions") : new Map());
  setShared("itcc._seenTransitions", seenTransitions);
  const dispatchedHandoffs = (shared("itcc._dispatchedHandoffs") instanceof Set ? shared("itcc._dispatchedHandoffs") : new Set());
  setShared("itcc._dispatchedHandoffs", dispatchedHandoffs);

  for (const evt of emitted) {
    if (!shouldEmitTransitionOnce(seenTransitions, `${evt.agent_id}:${evt.event_type}:${evt.session_id ?? ""}`)) {
      continue;
    }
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
      const errSnippet = scopedEvt.session_id ? await readLatestTerminalOutput(scopedEvt.session_id) : "";
      await triggerAutomaticLearningAction({
        trigger: LEARNING_TRIGGERS.TASK_FAILED,
        projectId: eventProject,
        agentId: scopedEvt.agent_id,
        observations: [scopedEvt.description, errSnippet].filter(Boolean),
        verified: true,
      });
    } else if (scopedEvt.event_type === "agent_completed" || scopedEvt.event_type === "agent_stopped") {
      if (scopedEvt.event_type === "agent_stopped" && scopedEvt.session_id) {
        pendingBootstrapBySession.delete(scopedEvt.session_id);
      }
      const doneSnippet = scopedEvt.session_id ? await readLatestTerminalOutput(scopedEvt.session_id) : "";
      if (scopedEvt.event_type === "agent_completed" && scopedEvt.session_id) {
        await relayAgentCompletionToCoordinator({
          eventProject,
          agentId: scopedEvt.agent_id,
          sessionId: scopedEvt.session_id,
          executionStatus: scopedEvt.execution_status,
          outputSnippet: doneSnippet,
          snapshot: nextSnapshot,
        });
        // Immediate workflow stage handoff (QoL-2): auto-dispatch QA review when eligible
        const eff = getEfficiencySettings();
        if (eff.automaticStageHandoff) {
          const activeTask = getTasksStore().tasks.find(
            (t) =>
              !t.archived &&
              t.project_id === eventProject &&
              (t.status === "in_review" || t.status === "in_progress") &&
              t.assigned_agent === scopedEvt.agent_id,
          );
          if (activeTask) {
            const roles = getActiveProjectRoles({ projectId: eventProject, onlyEnabled: true });
            const handoff = evaluateImmediateStageHandoff({
              task: activeTask,
              roles,
              activeLocks: getSchedulerStore().locks ?? [],
              alreadyDispatchedTasks: dispatchedHandoffs,
              settings: eff,
            });
            if (handoff.eligible) {
              const targetRt = nextSnapshot?.[handoff.targetAgentId];
              const ws = (getWorkspacesStore()?.workspaces ?? []).find(
                (w) => w.name === eventProject || w.workspace_id === eventProject,
              );
              const reuseCheck = targetRt?.sessionId
                ? canReuseAgentSession({
                    session: (terminals() ?? []).find((t) => t.address === targetRt.sessionId),
                    roleId: handoff.targetAgentId,
                    workspace: ws,
                  })
                : { reusable: false };
              if (reuseCheck.reusable && !checking()) {
                dispatchedHandoffs.add(`${activeTask.task_id}:qa_review`);
                const qaCtxRes = await resolveContextAndManifestAction(handoff.targetAgentId, activeTask.task_id);
                const msg = formatConciseTaskAssignment({
                  task: activeTask,
                  executionResult: activeTask.execution_result || doneSnippet || null,
                  contextText: qaCtxRes?.text || null,
                  constraints: ["Immediate QA handoff", "Report PASS or CHANGES REQUESTED"],
                });
                try {
                  await hc(["send", targetRt.sessionId, msg]);
                } catch {}
              }
            }
          }
        }
      }
      await triggerAutomaticLearningAction({
        trigger: LEARNING_TRIGGERS.SESSION_COMPLETED,
        projectId: eventProject,
        agentId: scopedEvt.agent_id,
        observations: [scopedEvt.description, doneSnippet].filter(Boolean),
        verified: false,
      });
    } else if (scopedEvt.event_type === "approval_requested" && scopedEvt.session_id) {
      // Inspect available terminal context to classify request type & separate Clarification vs Permission.
      const snippet = readTerminalSnippet(scopedEvt.session_id);
      const rtInfo = nextSnapshot?.[scopedEvt.agent_id] ?? {};
      const team = getActiveProjectTeam(eventProject);
      const roleObj = (team.roles ?? []).find((r) => r.id === scopedEvt.agent_id);
      const ws = (getWorkspacesStore()?.workspaces ?? []).find(
        (w) => w.name === eventProject || w.workspace_id === eventProject,
      );
      const detected = detectPendingTerminalRequest(snippet, {
        working_directory: rtInfo.cwd || ws?.root_dir || "Unavailable",
      });
      const activeTasks = getTasksStore().tasks.filter(
        (t) =>
          t.project_id === eventProject &&
          !t.archived &&
          t.status === "in_progress" &&
          (t.assigned_agent === scopedEvt.agent_id || t.current_executing_agent === scopedEvt.agent_id),
      );
      const activeTask = activeTasks[0] ?? null;
      const relatedTaskId = activeTask?.task_id ?? null;

      if (detected.is_clarification || detected.request_type === REQUEST_TYPES.CLARIFICATION_REQUEST) {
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
        const riskEval = classifyApprovalRisk({
          request_type: detected.request_type,
          requested_operation: detected.requested_operation,
          command_arguments: detected.command_arguments,
          working_directory: detected.working_directory,
          workspace_root: ws?.root_dir ?? null,
        });
        const typeLabel = REQUEST_TYPE_LABELS[detected.request_type] ?? "Permission Request";
        await createApprovalRequestAction({
          project_id: eventProject,
          workspace_id: ws?.workspace_id ?? eventProject,
          component_id: activeTask?.component_id ?? null,
          task_id: relatedTaskId,
          requesting_agent_id: scopedEvt.agent_id,
          agent_role: roleObj?.name ?? scopedEvt.agent_id,
          provider: roleObj?.provider ?? "Unknown",
          session_id: scopedEvt.session_id,
          category:
            detected.request_type === REQUEST_TYPES.FILE_MODIFICATION
              ? "file_workspace_access"
              : "other_permission",
          governance_type: GOVERNANCE_TYPES.PROVIDER_PERMISSION,
          request_type: detected.request_type,
          input_kind: detected.input_kind,
          title: `${roleObj?.name ?? scopedEvt.agent_id}: ${typeLabel}`,
          description:
            snippet ||
            `Live session ${scopedEvt.session_id} reported awaiting input. Focus terminal to respond natively.`,
          requested_action: detected.requested_operation,
          requested_operation: detected.requested_operation,
          command_arguments: detected.command_arguments,
          working_directory: detected.working_directory,
          requested_scope: eventProject,
          risk_level: riskEval.risk_level,
          risk_reason: riskEval.risk_reason,
          detection_confidence: detected.detection_confidence,
          source_evidence: `hc:${scopedEvt.session_id}`,
          native_handoff_required: true,
        });
      }
    }
  }

  // Ensure any live terminal currently in awaiting_input/blocked has a pending approval entry
  // (covers terminals that were already blocked before startup or missed a transition).
  await syncPendingBlockedApprovals(nextSnapshot);

  // Verify resolution of any pending provider_permission approvals against live terminals.
  await verifyPendingProviderApprovals();

  await runHealthMonitorCycle(prevSnapshot, nextSnapshot, { force: emitted.length > 0 });
}

async function createBlockedTerminalApproval({
  roleId,
  sessionId,
  cwd,
  eventProject,
  existingBySession,
}) {
  if (!sessionId || existingBySession.has(sessionId)) return;
  const snippet = readTerminalSnippet(sessionId);
  const team = getActiveProjectTeam(eventProject);
  const roleObj = (team.roles ?? []).find((r) => r.id === roleId);
  const ws = (getWorkspacesStore()?.workspaces ?? []).find(
    (w) => w.name === eventProject || w.workspace_id === eventProject || (w.legacy_project_aliases ?? []).includes(eventProject),
  );
  const detected = detectPendingTerminalRequest(snippet, {
    working_directory: cwd || ws?.root_dir || "Unavailable",
  });
  if (detected.is_clarification || detected.request_type === REQUEST_TYPES.CLARIFICATION_REQUEST) {
    return;
  }

  const activeTasks = getTasksStore().tasks.filter(
    (t) =>
      t.project_id === eventProject &&
      !t.archived &&
      t.status === "in_progress" &&
      (t.assigned_agent === roleId || t.current_executing_agent === roleId),
  );
  const activeTask = activeTasks[0] ?? null;
  const riskEval = classifyApprovalRisk({
    request_type: detected.request_type,
    requested_operation: detected.requested_operation,
    command_arguments: detected.command_arguments,
    working_directory: detected.working_directory,
    workspace_root: ws?.root_dir ?? null,
  });
  const typeLabel = REQUEST_TYPE_LABELS[detected.request_type] ?? "Permission Request";
  await createApprovalRequestAction({
    project_id: eventProject,
    workspace_id: ws?.workspace_id ?? eventProject,
    component_id: activeTask?.component_id ?? null,
    task_id: activeTask?.task_id ?? null,
    requesting_agent_id: roleId,
    agent_role: roleObj?.name ?? roleId,
    provider: roleObj?.provider ?? "Unknown",
    session_id: sessionId,
    category:
      detected.request_type === REQUEST_TYPES.FILE_MODIFICATION
        ? "file_workspace_access"
        : "other_permission",
    governance_type: GOVERNANCE_TYPES.PROVIDER_PERMISSION,
    request_type: detected.request_type,
    input_kind: detected.input_kind,
    title: `${roleObj?.name ?? roleId}: ${typeLabel}`,
    description:
      snippet ||
      `Live session ${sessionId} reported awaiting input. Focus terminal to respond natively.`,
    requested_action: detected.requested_operation,
    requested_operation: detected.requested_operation,
    command_arguments: detected.command_arguments,
    working_directory: detected.working_directory,
    requested_scope: eventProject,
    risk_level: riskEval.risk_level,
    risk_reason: riskEval.risk_reason,
    detection_confidence: detected.detection_confidence,
    source_evidence: `hc:${sessionId}`,
    native_handoff_required: true,
  });
  existingBySession.add(sessionId);
}

async function syncPendingBlockedApprovals(snapshot) {
  if (!snapshot) return;
  const fallbackProject = resolveProject(shared("itcc.project"));
  const existingPending = (getApprovalsStore()?.approvals ?? []).filter(
    (a) => a.status === APPROVAL_STATES.PENDING,
  );
  const existingBySession = new Set(existingPending.map((a) => a.session_id).filter(Boolean));

  for (const [roleId, rt] of Object.entries(snapshot)) {
    if (!rt?.sessionId) continue;
    if (rt.status !== "awaiting_input" && rt.rawStatus !== "blocked") continue;
    const eventProject = resolveBackgroundEventProject(
      { agent_id: roleId, session_id: rt.sessionId, cwd: rt.cwd },
      fallbackProject,
    );
    await createBlockedTerminalApproval({
      roleId,
      sessionId: rt.sessionId,
      cwd: rt.cwd,
      eventProject,
      existingBySession,
    });
  }

  // Also scan ALL live blocked terminals across workspaces so cross-workspace
  // or unmapped agent sessions never miss Approval Center detection.
  const allWs = getWorkspacesStore()?.workspaces ?? [];
  for (const term of terminals() ?? []) {
    if (term?.state !== "live" || !term.address) continue;
    const st = typeof term.status === "string" ? term.status : term.status?.state;
    if (st !== "blocked") continue;
    if (existingBySession.has(term.address)) continue;

    let bestWs = null;
    let bestScore = 0;
    for (const w of allWs) {
      const sc = scoreTerminalForWorkspace(term, w);
      if (sc > bestScore) {
        bestScore = sc;
        bestWs = w;
      }
    }
    const termCwd = term.foreground?.cwd ?? term.cwd ?? null;
    const eventProject =
      bestScore >= 2 && bestWs
        ? bestWs.legacy_project_aliases?.[0] ?? bestWs.name
        : resolveBackgroundEventProject({ session_id: term.address, cwd: termCwd }, fallbackProject);
    const roleId =
      term.labels?.["itcc.role"] ??
      term.labels?.role ??
      term.template ??
      term.name ??
      term.address;
    await createBlockedTerminalApproval({
      roleId,
      sessionId: term.address,
      cwd: termCwd,
      eventProject,
      existingBySession,
    });
  }
}

async function verifyPendingProviderApprovals() {
  const aprStore = getApprovalsStore();
  const pendingProvider = (aprStore.approvals ?? []).filter(
    (a) =>
      a.status === APPROVAL_STATES.PENDING &&
      a.governance_type === GOVERNANCE_TYPES.PROVIDER_PERMISSION &&
      a.session_id,
  );
  if (pendingProvider.length === 0) return;

  const liveTerms = new Map((terminals() ?? []).map((t) => [t.address, t]));
  let nextStore = aprStore;
  let changed = false;
  const resolvedItems = [];

  for (const apr of pendingProvider) {
    const term = liveTerms.get(apr.session_id) ?? null;
    const snippet = term?.state === "live" ? readTerminalSnippet(apr.session_id) : "";
    const ver = verifyNativeTerminalResolution({
      approval: apr,
      term,
      terminalText: snippet,
    });
    if (!ver.resolved) continue;

    changed = true;
    const updatedApr = {
      ...apr,
      status: ver.nextStatus,
      decision:
        ver.nextStatus === APPROVAL_STATES.APPROVED || ver.nextStatus === APPROVAL_STATES.REJECTED
          ? ver.nextStatus
          : null,
      decision_at: ver.decidedAt ?? new Date().toISOString(),
      decision_maker: ver.crashed || ver.mutated ? "system" : "native-terminal",
      resolution_evidence: ver.evidence,
      execution_outcome:
        ver.nextStatus === APPROVAL_STATES.APPROVED
          ? "executed"
          : ver.nextStatus === APPROVAL_STATES.EXPIRED || ver.nextStatus === APPROVAL_STATES.REJECTED
            ? "not_executed"
            : "pending",
      execution_notes: ver.evidence,
    };
    nextStore = {
      ...nextStore,
      approvals: nextStore.approvals.map((a) =>
        a.approval_id === apr.approval_id ? updatedApr : a,
      ),
    };
    resolvedItems.push(updatedApr);
  }

  if (!changed) return;
  await saveApprovals(nextStore);

  let notifStore = getNotificationsStore();
  let notifChanged = false;
  for (const apr of resolvedItems) {
    const resNotif = resolveApprovalNotifications(notifStore, apr.approval_id, apr.status);
    if (resNotif.changed) {
      notifStore = resNotif.store;
      notifChanged = true;
    }
    const wl = getWorklogStore();
    const nextExecs = appendExecutionRecord(wl.executions, {
      project_id: apr.project_id,
      agent_id: apr.requesting_agent_id,
      session_id: apr.session_id,
      task_id: apr.task_id,
      kind: "approval_resolution",
      summary: `Native approval ${apr.approval_id} -> ${apr.status}: ${apr.resolution_evidence ?? ""}`,
      status: apr.status,
      source_reference: `approval:${apr.approval_id}`,
      evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
    }).executions;
    await saveWorklog({ ...wl, executions: nextExecs });
  }
  if (notifChanged) {
    setShared("itcc.notifications", notifStore);
    await makeStore().save("notifications", notifStore);
  }

  // Trigger Auto Focus Next if a sequential review session is active.
  if (shared("itcc.reviewSessionActive")) {
    const appCfg = shared("itcc.appearance") ?? {};
    if (appCfg.approvalAutoFocusNext) {
      const remaining = (nextStore.approvals ?? []).filter(
        (a) => a.status === APPROVAL_STATES.PENDING,
      );
      if (remaining.length > 0) {
        const nextApr = remaining[0];
        setShared("itcc.selectedApprovalId", nextApr.approval_id);
        if (nextApr.session_id) {
          focusApprovalTerminalAction(nextApr.approval_id);
        }
      } else if (appCfg.approvalRestorePreviousTerminal !== false) {
        restoreTerminalFocusContext(shared("itcc.reviewSavedContext"));
        setShared("itcc.reviewSessionActive", false);
        setShared("itcc.reviewSavedContext", null);
      }
    }
  }
}

async function saveProjectTeam(nextTeam, projectId = null) {
  const store = makeStore();
  const project = projectId ?? resolveProject(shared("itcc.project"));
  const baseCfg = !store.snapshots.has("config")
    ? await store.load("config", migrateConfigStore)
    : getConfigStore();
  let finalCfg = {
    ...baseCfg,
    teamsByProject: {
      ...(baseCfg.teamsByProject ?? {}),
      [project]: nextTeam,
    },
  };
  let saved = await store.save("config", finalCfg);
  if (!saved.ok && saved.conflict) {
    const freshCfg = await store.load("config", migrateConfigStore);
    finalCfg = {
      ...freshCfg,
      teamsByProject: {
        ...(freshCfg.teamsByProject ?? {}),
        [project]: nextTeam,
      },
    };
    saved = await store.save("config", finalCfg);
  }
  if (saved.ok) {
    setShared("itcc.config", finalCfg);
  }
  return { ok: saved.ok, error: saved.error ?? null, team: nextTeam };
}

export async function saveRoleConfiguration(updatedRole) {
  const team = getActiveProjectTeam();
  const prevRole = team.roles.find((r) => r.id === updatedRole.id) ?? null;
  const res = editRoleInTeam(team, updatedRole.id, updatedRole);
  if (!res.ok) return { ok: false, error: res.error };
  const agentBackendChanged =
    prevRole &&
    (prevRole.provider !== res.role.provider ||
      prevRole.model !== res.role.model ||
      prevRole.command !== res.role.command ||
      JSON.stringify(prevRole.args ?? []) !== JSON.stringify(res.role.args ?? []));
  if (agentBackendChanged && isCoordinatorRole(team, updatedRole.id, prevRole)) {
    await captureLeaderContinuityAction({
      roleId: updatedRole.id,
      reason: "agent_switched",
      previousRole: prevRole,
    });
  }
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
  const activeWs = getActiveWorkspace();
  const workspaceName = activeWs?.name ?? resolveProject(shared("itcc.project"));
  const res = addCustomRole(team, input, { workspaceName });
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

export async function copyRoleFromWorkspaceAction(sourceWorkspaceId, sourceRoleId, targetProject = null) {
  const wsStore = getWorkspacesStore();
  const workspaces = wsStore.workspaces ?? [];
  const sourceWs = workspaces.find((w) => w.workspace_id === sourceWorkspaceId || w.name === sourceWorkspaceId);
  if (!sourceWs) return { ok: false, error: "Source workspace not found." };
  const sourceTeam = getActiveProjectTeam(sourceWs.name);
  const sourceRole = (sourceTeam?.roles ?? []).find((r) => r.id === sourceRoleId);
  if (!sourceRole) return { ok: false, error: "Source role not found." };

  const targetWs = targetProject
    ? workspaces.find((w) => w.name === targetProject || w.workspace_id === targetProject) ?? getActiveWorkspace()
    : getActiveWorkspace();
  const targetName = targetWs?.name ?? targetProject ?? "workspace";
  const team = getActiveProjectTeam(targetName);
  const res = copyRoleFromWorkspace(team, sourceRole, targetName, {
    sourceWorkspaceName: sourceWs.name,
    knownWorkspaceNames: workspaces.map((w) => w.name),
  });
  if (!res.ok) return res;
  const saved = await saveProjectTeam(res.team, targetName);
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
  const prevCoord = getPrimaryCoordinator(team);
  const prevCoordId = prevCoord?.id ?? team?.primary_coordinator_id ?? null;
  const res = setPrimaryCoordinator(team, roleId);
  if (!res.ok) return res;
  if (prevCoordId && prevCoordId !== roleId) {
    await captureLeaderContinuityAction({
      roleId: prevCoordId,
      reason: "coordinator_switched",
      previousRole: prevCoord,
    });
  }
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

export async function unarchiveRoleAction(roleId) {
  const project = resolveProject(shared("itcc.project"));
  const team = getActiveProjectTeam(project);
  const res = unarchiveRoleInTeam(team, roleId);
  if (!res.ok) return res;
  const saved = await saveProjectTeam(res.team, project);
  return { ...res, ok: saved.ok, error: saved.error };
}

export async function deleteRolePermanentlyAction(roleId, { confirmed = false, reassignTo = null } = {}) {
  const project = resolveProject(shared("itcc.project"));
  const team = getActiveProjectTeam(project);
  const allTasks = getTasksStore().tasks;
  const projectTasks = allTasks.filter((t) => t.project_id === project);

  const res = deleteRolePermanentlyInTeam(team, roleId, {
    activeTasks: projectTasks,
    confirmed,
    reassignTo,
  });
  if (!res.ok) return res;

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

function isCoordinatorRole(team, roleId, roleObj = null) {
  const coord = getPrimaryCoordinator(team);
  const coordId = coord?.id ?? team?.primary_coordinator_id ?? null;
  if (coordId) return roleId === coordId;
  const r = roleObj ?? (team?.roles ?? []).find((item) => item.id === roleId);
  return r?.reports_to === "product-owner";
}

function collectLiveWorkersSummary(liveSnapshot, excludeRoleId = null) {
  return Object.entries(liveSnapshot ?? {})
    .filter(([rid, rt]) => rid !== excludeRoleId && rt?.sessionId)
    .map(([rid, rt]) => ({ roleId: rid, sessionId: rt.sessionId, status: rt.status || "live" }));
}

export async function captureLeaderContinuityAction({
  roleId,
  reason = "session_end",
  sessionId = null,
  previousRole = null,
  persist = true,
} = {}) {
  const ws = getActiveWorkspace();
  if (!ws?.workspace_id) return { ok: false, skipped: true };
  const project = resolveProject(shared("itcc.project"));
  const team = getActiveProjectTeam(project);
  const liveSnapshot = getLiveRuntime();
  const rt = liveSnapshot?.[roleId] ?? null;
  const sid = sessionId ?? rt?.sessionId ?? null;
  const roleObj = previousRole ?? team.roles.find((r) => r.id === roleId) ?? { id: roleId };

  let terminalExcerpt = "";
  if (sid && !checking()) {
    try {
      const readRes = await hc(["read", "--lines", "80", sid]);
      if (readRes && readRes.code === 0) terminalExcerpt = readRes.stdout ?? "";
    } catch {
      terminalExcerpt = "";
    }
  }

  const snapRes = saveLeaderContinuitySnapshot(getMemoryStore(), {
    workspaceId: ws.workspace_id,
    projectId: project,
    previousRole: {
      id: roleObj.id,
      provider: roleObj.provider,
      model: roleObj.model,
      sessionId: sid,
    },
    reason,
    tasks: getTasksStore().tasks,
    activities: getActivityStore().events,
    liveWorkers: collectLiveWorkersSummary(liveSnapshot, roleId),
    terminalExcerpt,
  });
  if (persist && snapRes.ok && !snapRes.duplicate) {
    await saveMemory(snapRes.store);
  }
  return snapRes;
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

  const home = String(appHome() ?? "").replace(/[\\/]+$/, "");
  const sep = home.includes("\\") ? "\\" : "/";
  const itccDataDir = home ? `${home}${sep}data${sep}itcc` : null;

  const liveSnapshot = getLiveRuntime();
  const coord = getPrimaryCoordinator(team);
  const coordId = coord?.id ?? team.primary_coordinator_id ?? null;
  const coordinatorSessionId = coordId ? liveSnapshot[coordId]?.sessionId ?? null : null;

  const activeSkills = resolveBootstrapActiveSkills({
    skillsStore: getSkillsStore(),
    workspaceId: activeWs?.workspace_id ?? null,
    roleId,
  });

  let memoryContext = null;
  if (opts.includeMemory !== false && isCoordinatorRole(team, roleId, role)) {
    const assignedComps = (activeWs?.components ?? []).filter(
      (c) => !c.archived && (c.assigned_agents.length === 0 || c.assigned_agents.includes(roleId)),
    );
    memoryContext = buildLeaderStartupMemoryContext({
      memoryStore: getMemoryStore(),
      workspace: activeWs,
      components: assignedComps,
      role,
      tasks: getTasksStore().tasks,
      activities: getActivityStore().events,
      liveWorkers: collectLiveWorkersSummary(liveSnapshot, roleId),
      maxChars: 3200,
    }).text;
  }

  const res = await startAgentSession({
    roleCfg: role,
    currentRuntime: runtime,
    projectId: project,
    workspaceId: activeWs?.workspace_id ?? null,
    workspaceName: activeWs?.name ?? project,
    teamRoles: team.roles ?? [],
    primaryCoordinatorId: coordId,
    coordinatorSessionId,
    dataDir: itccDataDir,
    cwdOverride: effectiveCwdOverride,
    initialTask: opts.initialTask ?? null,
    activeSkills,
    memoryContext,
    allowDuplicate: allowDup,
    takenSessionNames: (terminals() ?? [])
      .filter((t) => t.state === "live" && t.name)
      .map((t) => t.name),
    execFn: exec,
    hcFn: hc,
    platform,
  });

  if (res.ok) {
    if (!checking() && opts.attach !== false) {
      run("terminal.keep", { terminal: res.sessionId, place: "tab" });
    }
    if (!res.bootstrapDeliveredViaFlag && res.bootstrapPrompt && res.sessionId) {
      pendingBootstrapBySession.set(res.sessionId, {
        prompt: res.bootstrapPrompt,
        roleId,
        projectId: project,
        queuedAt: Date.now(),
      });
      if (!checking() && typeof setTimeout === "function") {
        setTimeout(() => {
          flushPendingBootstrap(res.sessionId).catch(() => {});
        }, 2500);
      }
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

/**
 * Starts all enabled, non-archived scoped roles for the given project that are not already running.
 * @param {string|null} projectId
 * @param {object} [opts]
 * @returns {Promise<{ ok: boolean, started: Array<{ roleId: string, name: string, sessionId: string | null }>, skipped: string[], failed: Array<{ roleId: string, name: string, error: string }>, summary: string }>}
 */
export async function launchAllRolesAction(projectId = null, opts = {}) {
  const project = projectId ?? resolveProject(shared("itcc.project"));
  const scopedRoles = opts.roles ?? getActiveProjectRoles({ projectId: project, onlyEnabled: true });
  const runtime = opts.runtime ?? getLiveRuntime();
  const launchFn = opts.launchFn ?? ((roleId) => launchRole(roleId, opts));
  return launchAllScopedAgents({ roles: scopedRoles, runtime, launchFn });
}

export async function stopAllRolesAction(projectId = null, confirmed = false, opts = {}) {
  const project = projectId ?? resolveProject(shared("itcc.project"));
  const scopedRoles = opts.roles ?? getActiveProjectRoles({ projectId: project });
  const runtime = opts.runtime ?? getLiveRuntime();
  const stopFn = opts.stopFn ?? ((roleId, isConfirmed) => stopRole(roleId, isConfirmed, opts));
  return stopAllScopedAgents({ roles: scopedRoles, runtime, stopFn, confirmed });
}

export async function stopRole(roleId, confirmed = false, opts = {}) {
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const wsId = ws?.workspace_id ?? project;
  const stopKey = `${wsId}:${roleId}`;
  const team = getActiveProjectTeam(project);
  const runtime = getLiveRuntime()[roleId];
  const canStopNow = confirmed || (runtime?.status !== "working" && runtime?.status !== "awaiting_input");
  let pendingSnap = null;
  if (runtime?.sessionId && canStopNow && isCoordinatorRole(team, roleId)) {
    pendingSnap = await captureLeaderContinuityAction({
      roleId,
      reason: opts.reason ?? "stopped",
      sessionId: runtime.sessionId,
      persist: false,
    });
  }
  intentionalStops.add(stopKey);
  const res = await stopAgentSession({ runtime, confirmed, hcFn: hc });
  if (!res.ok) intentionalStops.delete(stopKey);
  if (res.ok) {
    if (pendingSnap?.ok && !pendingSnap.duplicate) {
      await saveMemory(pendingSnap.store);
    }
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
    const stopped = await stopRole(roleId, confirmed, { reason: "restarted" });
    if (!stopped.ok) return stopped;
  } else {
    const team = getActiveProjectTeam();
    if (isCoordinatorRole(team, roleId)) {
      await captureLeaderContinuityAction({ roleId, reason: "restarted" });
    }
  }
  return launchRole(roleId);
}

export function focusRole(roleId) {
  const runtime = getLiveRuntime()[roleId];
  if (!runtime?.sessionId) return false;
  setShared("itcc.agent", roleId);
  return focusAgentSession(runtime, run, spaces());
}

export function captureTerminalFocusContext() {
  const allSpaces = spaces() ?? [];
  const activeSpace = allSpaces.find((s) => s.active) ?? null;
  const activeTab = (activeSpace?.tabs ?? []).find((t) => t.active) ?? null;
  const allPanes = panes() ?? [];
  const focusedPane = allPanes.find((p) => p.focused) ?? null;
  return {
    nav: shared("itcc.nav") ?? "overview",
    agent: shared("itcc.agent") ?? null,
    spaceId: activeSpace?.id ?? null,
    tabId: activeTab?.id ?? null,
    paneId: focusedPane?.pane ?? null,
    terminalId: focusedPane?.terminal ?? null,
  };
}

export function restoreTerminalFocusContext(ctx) {
  if (!ctx) return false;
  if (ctx.nav) setShared("itcc.nav", ctx.nav);
  if (ctx.agent) setShared("itcc.agent", ctx.agent);
  if (ctx.spaceId) run("space.select", { id: ctx.spaceId });
  if (ctx.tabId) run("tab.select", { id: ctx.tabId });
  if (ctx.paneId) {
    run("pane.focus", { pane: ctx.paneId });
  } else if (ctx.terminalId) {
    run("pane.focus", { terminal: ctx.terminalId });
  }
  return true;
}

export function focusApprovalTerminalAction(approvalId) {
  const apr = getApprovalsStore().approvals.find((a) => a.approval_id === approvalId);
  if (!apr) return { ok: false, error: "Approval not found." };
  if (!apr.session_id) {
    return { ok: false, error: "No terminal session associated with this request." };
  }
  const allPanes = panes() ?? [];
  const paneInfo = allPanes.find((p) => p.terminal === apr.session_id) ?? null;
  const ok = focusAgentSession(
    {
      sessionId: apr.session_id,
      hasPane: Boolean(paneInfo),
      paneId: paneInfo?.pane ?? null,
      tabId: paneInfo?.tab ?? null,
    },
    run,
    spaces(),
  );
  return { ok, sessionId: apr.session_id };
}

export async function skipCentralApprovalAction(approvalId) {
  const res = skipApprovalRequest(getApprovalsStore(), approvalId);
  if (!res.ok) return res;
  await saveApprovals(res.store);
  return { ok: true, approval: res.approval };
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
  taskId = null,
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
      `${effectiveSender} assigned "${task.title}" to ${assignedTo}.`,
      task.status,
    ),
  );

  let snapshot = getLiveRuntime();
  let targetSession = snapshot[assignedTo]?.sessionId ?? null;
  const { sessionId: coordSession } = resolveCoordinatorSession(snapshot, project);
  const leadSession =
    (effectiveSender && effectiveSender !== "product-owner"
      ? snapshot[effectiveSender]?.sessionId
      : null) ??
    coordSession;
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
    assigned_by: effectiveSender,
    session_id: targetSession,
    cwd: effectiveCwd,
    started_at: task.started_at,
    status: task.status,
    actions: [
      {
        timestamp: task.started_at,
        kind: "delegation",
        description: `Assigned by ${effectiveSender} to ${assignedTo}.`,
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
    kind: effectiveSender === "product-owner" ? "user_prompt" : "task_delegation",
    sender: effectiveSender,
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

  const reportTaskId = taskId || task.task_id;

  if (!targetSession) {
    const launched = await launchRole(assignedTo, {
      cwdOverride: worktreePath || null,
      taskId: reportTaskId,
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
    ? ` Report back via: hc send ${leadSession} "[ITCC RESULT_REPORT | task:${reportTaskId} | status:completed | files:<paths or none> | tests:<summary or none> | blockers:<none or text>] <final summary>"`
    : "";

  const delivered = await deliverInterAgentMessage({
    messages: nextMessages,
    input: {
      sender_agent: effectiveSender,
      recipient_agent: assignedTo,
      project_id: project,
      task_id: reportTaskId,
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

  if (delivered.ok && objective && String(objective).trim().length >= 10) {
    await triggerAutomaticLearningAction({
      trigger: LEARNING_TRIGGERS.USER_FEEDBACK,
      projectId: project,
      agentId: assignedTo,
      task,
      userFeedback: effectiveSender === "product-owner" ? objective : "",
      rawText: `${title}\n${objective}`,
      observations: [objective],
      verified: true,
    });
  }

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
    recipient: resolveCoordinatorRoleId(project),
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

  await sendInboxMessageAction({
    projectId: project,
    senderId: agentId,
    recipientId: convKind === "clarification_request" ? "product-owner" : resolveCoordinatorRoleId(project),
    taskId: resolvedTaskId,
    messageType: convKind === "clarification_request" ? "clarification_request" : "status_update",
    content: parsed?.summary ?? reportText,
    deliverNow: false,
  });

  if (convKind === "final_report" && String(reportText ?? "").trim().length >= 15) {
    const summaryText = parsed?.summary ?? reportText;
    const reportTask = resolvedTaskId
      ? (getTasksStore().tasks ?? []).find((t) => t.task_id === resolvedTaskId) ?? { task_id: resolvedTaskId }
      : null;
    await autoRegisterTaskDeliverablesAction({
      task: reportTask,
      agentId,
      reportText,
      filePaths: (parsed?.files_changed ?? []).map((f) => f?.path ?? f).filter(Boolean),
    });
    await triggerAutomaticLearningAction({
      trigger: LEARNING_TRIGGERS.TASK_COMPLETED,
      projectId: project,
      agentId,
      observations: [summaryText, parsed?.test_review_results].filter(Boolean),
      successfulSolutions: parsed?.status === "completed" ? [summaryText] : [],
      rawText: reportText,
      verified: true,
    });
  }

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
  const resolvedContextBlock = ctxRes?.text?.trim() ? `\n\n${ctxRes.text.trim()}` : "";

  const criteriaText =
    task.acceptance_criteria.length > 0
      ? ` Acceptance criteria: ${task.acceptance_criteria.join("; ")}.`
      : "";

  const coordId = resolveCoordinatorRoleId(task.project_id);
  const delegated = await delegateTaskToRole({
    title: task.title,
    objective: `${task.description || task.title}${criteriaText}${manifestHint}${resolvedContextBlock}`,
    assignedBy: coordId,
    assignedTo: task.assigned_agent,
    taskId,
  });

  const latestTasks = getTasksStore().tasks;

  if (!delegated.ok) {
    const failedMove = transitionKanbanTask(latestTasks, taskId, "blocked", {
      blocker: delegated.error ?? "Execution failed to start.",
    });
    if (failedMove.ok) await saveTasks(failedMove.tasks);
    return { ok: false, error: delegated.error };
  }

  const moved = transitionKanbanTask(latestTasks, taskId, "in_progress", {
    session_id: delegated.sessionId ?? null,
  });
  let updatedTasks = moved.ok ? moved.tasks : latestTasks;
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
    assigned_by: coordId,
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
  await autoRegisterTaskDeliverablesAction({
    task: updatedTask,
    agentId: updatedTask.assigned_agent,
    reportText: implementationSummary || updatedTask.execution_result || "",
    filePaths: (workRec?.files_changed ?? []).map((f) => f?.path ?? f).filter(Boolean),
  });
  await syncDeliverablesLifecycleAction(updatedTask, { event: "submitted_for_review" });
  const filesList = (workRec?.files_changed ?? []).map((f) => f.path).join(", ") || "none recorded";

  // Deliver review request for the SAME task_id if QA Reviewer is active.
  const runtimeSnapshot = getLiveRuntime();
  const qaRt = runtimeSnapshot[reviewerId];
  const { coordinatorId: coordId, sessionId: coordSession } = resolveCoordinatorSession(
    runtimeSnapshot,
    task.project_id,
  );
  if (qaRt?.sessionId) {
    const qaCtxRes = await resolveContextAndManifestAction(reviewerId, taskId);
    const qaContextBlock = qaCtxRes?.text?.trim() ? `\n\n${qaCtxRes.text.trim()}` : "";
    await deliverInterAgentMessage({
      messages: getOrchestrationStore().messages,
      input: {
        sender_agent: coordId,
        recipient_agent: reviewerId,
        project_id: task.project_id,
        task_id: taskId,
        message_type: "review_request",
        content: `Review ${taskId} (${task.title}, round ${currentRound}). Criteria: ${(task.acceptance_criteria ?? []).join("; ") || "match requirement"}. Summary: ${updatedTask.execution_result}. Files: ${filesList}.${qaContextBlock}`,
      },
      targetAddress: qaRt.sessionId,
      replyAddress: coordSession,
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

  if (outcome === "passed" && res.task.status === "awaiting_approval") {
    const secGate = evaluateSecurityGate(getSecurityStore(), {
      workspaceId: res.task.workspace_id ?? res.task.project_id,
      taskId,
      componentId: res.task.component_id ?? null,
    });
    if (!secGate.allowed) {
      await emitNotificationAction({
        project_id: res.task.project_id,
        source_agent_id: "security",
        task_id: taskId,
        event_type: "agent_failed",
        severity: "critical",
        title: `Security Gate blocked ${taskId}`,
        description: secGate.blockers.join(" "),
        source_reference: `task:${taskId}`,
      });
      return {
        ok: false,
        blockedBySecurityGate: true,
        error: secGate.blockers.join(" "),
        task: cur.find((t) => t.task_id === taskId) ?? res.task,
      };
    }
  }

  await saveTasks(res.tasks);

  if (outcome === "passed") {
    await syncDeliverablesLifecycleAction(res.task, {
      event: "qa_passed",
      actor: res.task.reviewer ?? "qa-reviewer",
      evidence: notes || res.task.review_result || "QA passed",
    });
  } else if (outcome === "changes_requested") {
    await syncDeliverablesLifecycleAction(res.task, {
      event: "qa_changes_requested",
      actor: res.task.reviewer ?? "qa-reviewer",
      evidence: notes,
    });
  }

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
    await syncDeliverablesLifecycleAction(res.task, {
      event: "po_accepted",
      actor: "product-owner",
    });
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
      securityStore: getSecurityStore(),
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

export async function deleteKanbanTaskAction(taskId, confirmed = false) {
  if (!confirmed) return { ok: false, error: "Confirmation required to delete task." };
  const cur = getTasksStore().tasks;
  const target = cur.find((t) => t.task_id === taskId);
  if (!target) return { ok: false, error: `Task "${taskId}" not found.` };
  const nextTasks = cur.filter((t) => t.task_id !== taskId);
  await saveTasks(nextTasks);

  await recordActivity({
    project_id: target.project_id,
    agent_id: target.assigned_agent ?? "tech-leader",
    task_id: taskId,
    event_type: "status_changed",
    description: `Permanently deleted task ${taskId} ("${target.title}").`,
    execution_status: "ok",
    source_reference: `task:${taskId}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });
  return { ok: true, task: target };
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
  let raw = null;
  try {
    raw = await readTextFile(settingsPath);
  } catch {
    raw = null;
  }
  try {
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

  const saveRes = await saveMessages(nextStore);
  if (!saveRes.ok) {
    return { ok: false, error: saveRes.error ?? "Failed to persist message." };
  }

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

  if (senderId === "product-owner" && text.trim().length >= 10) {
    await triggerAutomaticLearningAction({
      trigger: LEARNING_TRIGGERS.USER_FEEDBACK,
      projectId: project,
      agentId: recipientId,
      userFeedback: text,
      rawText: text,
      verified: true,
    });
  }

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

export async function deleteInboxThreadAction(threadId) {
  const store = getMessagesStore();
  const next = {
    ...store,
    updatedAt: new Date().toISOString(),
    messages: (store.messages ?? []).filter((m) => m.thread_id !== threadId),
    archivedThreads: (store.archivedThreads ?? []).filter((id) => id !== threadId),
  };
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
    !liveSession &&
    decision === APPROVAL_STATES.APPROVED
  ) {
    return {
      ok: false,
      error: `Provider session ${target.session_id} is no longer live; approval cannot be applied to an exited session. You can Reject/Cancel it instead.`,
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

  // Mark any unread notifications for this approval as resolved.
  const resNotif = resolveApprovalNotifications(getNotificationsStore(), apr.approval_id, decision);
  if (resNotif.changed) {
    setShared("itcc.notifications", resNotif.store);
    await makeStore().save("notifications", resNotif.store);
  }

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

  if (
    decision === APPROVAL_STATES.APPROVED &&
    typeof apr.source_evidence === "string" &&
    apr.source_evidence.startsWith("incident:")
  ) {
    const incId = apr.source_evidence.slice("incident:".length);
    await executeIncidentRecoveryAction(incId, { authorized: true });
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
  if (!store.snapshots.has("git-state")) {
    await store.load("git-state", migrateGitStore);
  }
  setShared("itcc.git", nextGitStore);
  const saved = await store.save("git-state", nextGitStore);
  if (!saved.ok && saved.conflict) {
    await store.load("git-state", migrateGitStore);
    await store.save("git-state", nextGitStore);
  }
  return nextGitStore;
}

function detectRepoPathForProject(projectId) {
  const gitStore = getGitStore();
  const ws = (getWorkspacesStore()?.workspaces ?? []).find(
    (w) =>
      w.workspace_id === projectId ||
      w.name === projectId ||
      (w.legacy_project_aliases ?? []).includes(projectId),
  );

  const explicit =
    gitStore.repoByProject?.[projectId] ??
    (ws ? gitStore.repoByProject?.[ws.name] ?? gitStore.repoByProject?.[ws.workspace_id] : null);
  if (explicit) return explicit;

  if (ws) {
    if (ws.root_dir) return ws.root_dir;
    const repoRoot = (ws.repositories ?? []).find((r) => r.repo_root)?.repo_root;
    if (repoRoot) return repoRoot;
    const compDir = (ws.components ?? []).find((c) => c.working_dir)?.working_dir;
    if (compDir) return compDir;
  }

  // Fallback: inspect live Herdr panes belonging to this workspace or role working directories.
  const allPanes = panes() ?? [];
  const matchingPane = ws
    ? allPanes.find((p) => p.cwd && scoreTerminalForWorkspace(p, ws) >= 2)
    : allPanes.find((p) => p.focused && p.cwd) ?? allPanes.find((p) => p.cwd);
  if (matchingPane?.cwd) return matchingPane.cwd;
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

const gitSnapshotInFlightByProject = new Map();

export async function refreshGitLiveSnapshotAction(projectId = null) {
  const project = projectId ?? resolveProject(shared("itcc.project"));
  if (gitSnapshotInFlightByProject.has(project)) {
    return gitSnapshotInFlightByProject.get(project);
  }
  const repoPath = detectRepoPathForProject(project);

  const task = (async () => {
    const snap = await inspectGitRepository(repoPath, exec);
    const gitLive = { ...(shared("itcc.gitLive") ?? {}), [project]: snap };
    setShared("itcc.gitLive", gitLive);

    setShared("itcc.branch", snap.isRepo && snap.branch ? snap.branch : "");
    return snap;
  })().finally(() => {
    gitSnapshotInFlightByProject.delete(project);
  });

  gitSnapshotInFlightByProject.set(project, task);
  return task;
}

export async function refreshGitAndCicdAction(projectId = null) {
  const project = projectId ?? resolveProject(shared("itcc.project"));
  const snap = await refreshGitLiveSnapshotAction(project);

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
  if (!store.snapshots.has("workspaces")) {
    await store.load("workspaces", migrateWorkspacesStore);
  }
  let saved = await store.save("workspaces", nextWsStore);
  if (!saved.ok && saved.conflict) {
    await store.load("workspaces", migrateWorkspacesStore);
    saved = await store.save("workspaces", nextWsStore);
  }
  if (saved.ok) {
    setShared("itcc.workspaces", saved.data ?? nextWsStore);
  }
  return { ok: saved.ok, error: saved.error ?? null, store: saved.data ?? nextWsStore };
}

async function saveMemory(nextMemStore) {
  const store = makeStore();
  setShared("itcc.memory", nextMemStore);
  await store.save("memory", nextMemStore);
  return nextMemStore;
}

export async function createWorkspaceAction(input) {
  const store = makeStore();
  const baseStore = !store.snapshots.has("workspaces")
    ? await store.load("workspaces", migrateWorkspacesStore)
    : getWorkspacesStore();
  const res = createWorkspace(baseStore, { ...input, activate: true });
  if (!res.ok) return res;
  const saved = await saveWorkspaces(res.store);
  if (!saved.ok) {
    return { ok: false, error: saved.error || "Failed to persist new workspace." };
  }
  setShared("itcc.project", res.workspace.name);
  setShared("itcc.branch", "");
  await saveProjectTeam(createMinimalTeamTemplate(res.workspace.name), res.workspace.name);
  syncWorkspaceSpace(res.workspace);
  syncWorkspaceTerminalFocus(res.workspace, res.workspace.name);
  if (res.workspace.root_dir) {
    await setProjectRepoPathAction(res.workspace.name, res.workspace.root_dir);
  }
  await refreshGitAndCicdAction(res.workspace.name);
  return res;
}

export async function switchWorkspaceAction(workspaceId) {
  // Never stops or disrupts running background agents in the previous workspace.
  const res = switchActiveWorkspace(getWorkspacesStore(), workspaceId);
  if (!res.ok) return res;
  await saveWorkspaces(res.store);
  const projectAlias = res.workspace.legacy_project_aliases?.[0] ?? res.workspace.name;
  setShared("itcc.project", projectAlias);
  const cachedSnap = getLiveGitSnapshot(projectAlias);
  setShared("itcc.branch", cachedSnap?.isRepo && cachedSnap.branch ? cachedSnap.branch : "");
  syncWorkspaceSpace(res.workspace);
  syncWorkspaceTerminalFocus(res.workspace, projectAlias);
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

export async function deleteWorkspaceAction(workspaceId) {
  const store = getWorkspacesStore();
  const list = store.workspaces ?? [];
  const target = list.find((w) => w.workspace_id === workspaceId);
  if (!target) return { ok: false, error: `Workspace "${workspaceId}" not found.` };
  const remaining = list.filter((w) => w.workspace_id !== workspaceId);
  if (remaining.length === 0) {
    return { ok: false, error: "Cannot delete the last workspace." };
  }
  const nextActiveId =
    store.activeWorkspaceId === workspaceId ? remaining[0].workspace_id : store.activeWorkspaceId;
  const nextStore = {
    ...store,
    updatedAt: new Date().toISOString(),
    workspaces: remaining,
    activeWorkspaceId: nextActiveId,
  };
  await saveWorkspaces(nextStore);
  if (store.activeWorkspaceId === workspaceId) {
    setShared("itcc.project", remaining[0].name);
  }
  return { ok: true, workspace: target, store: nextStore };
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

export async function deleteComponentAction(workspaceId, componentId) {
  const wsStore = getWorkspacesStore();
  const ws = resolveWorkspace(wsStore, workspaceId);
  if (!ws) return { ok: false, error: `Workspace "${workspaceId}" not found.` };
  const nextComponents = (ws.components ?? []).filter((c) => c.component_id !== componentId);
  if (nextComponents.length === (ws.components ?? []).length) {
    return { ok: false, error: `Component "${componentId}" not found.` };
  }
  const updated = updateWorkspace(wsStore, ws.workspace_id, { components: nextComponents });
  await saveWorkspaces(updated.store);
  return { ok: true };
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

export async function createLocalCheckpointAction(input) {
  const res = createLocalCheckpoint(getChangesStore(), input);
  if (!res.ok) return res;
  await saveChanges(res.store);
  return res;
}

// ---------------------------------------------------------------------------
// MVP 7 — Knowledge, Skill Registry & Learning Controller Actions
// ---------------------------------------------------------------------------

async function saveSkills(nextStore) {
  const store = makeStore();
  const res = await store.save("skills", nextStore);
  if (!res?.ok) {
    return { ok: false, error: res?.error ?? "Failed to save skills store." };
  }
  setShared("itcc.skills", nextStore);
  return { ok: true, store: nextStore };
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
  const liveRt = getLiveRuntime()[roleId];
  const alreadyInjectedSlugs = liveRt?.sessionId
    ? resolveBootstrapActiveSkills({
        skillsStore: getSkillsStore(),
        workspaceId: ws?.workspace_id ?? null,
        roleId,
      }).map((s) => s.slug)
    : [];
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
    alreadyInjectedSlugs,
  });
  await saveSkills(res.skillsStore);
  await saveLearning(res.learningStore);
  return res;
}

// ---------------------------------------------------------------------------
// Skill Discovery & Import (Starter Templates, Local CLI Skills, Git/GitHub)
// ---------------------------------------------------------------------------

function isWinPlatform() {
  return (win()?.platform ?? "windows") === "windows";
}

function parseSkillMarkdownMeta(markdown, fallbackName = "Skill") {
  const { meta } = parseSkillFrontmatter(markdown);
  return {
    name: meta.name || fallbackName,
    description: meta.description || "",
  };
}

function parseGitHubRepoSlug(input) {
  const raw = String(input ?? "").trim();
  if (!raw) return null;
  const ghUrl = raw.match(/^https?:\/\/github\.com\/([^/\s]+\/[^/\s#?]+?)(?:\.git)?(?:\/.*)?$/i);
  if (ghUrl) return ghUrl[1];
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw)) return raw;
  return null;
}

export async function loadStarterSkillsAction() {
  let store = getSkillsStore();
  let added = 0;
  for (const tpl of STARTER_SKILL_TEMPLATES) {
    const res = createSkillRecord(
      store,
      {
        ...tpl,
        status: "active",
        is_template: true,
        source_kind: "template",
        explicitUserApproval: true,
      },
      { allowGlobalAuto: true },
    );
    if (res.ok && !res.duplicate) {
      store = res.store;
      added += 1;
    }
  }
  if (added > 0) await saveSkills(store);
  return { ok: true, added, total: (store.skills ?? []).length };
}

export async function scanLocalGlobalSkillsAction() {
  if (checking()) return { ok: false, items: [], error: "Unavailable in check mode." };
  const psScript = [
    "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8",
    "$ErrorActionPreference='SilentlyContinue'",
    "$roots=@(",
    "  (Join-Path $HOME '.gemini\\antigravity-cli\\skills'),",
    "  (Join-Path $HOME '.gemini\\antigravity-cli\\builtin\\skills'),",
    "  (Join-Path $HOME '.claude\\skills'),",
    "  (Join-Path $HOME '.codex\\skills'),",
    "  (Join-Path $HOME '.agents\\skills')",
    ")",
    "$out=@()",
    "foreach($r in $roots){",
    "  if(Test-Path $r){",
    "    Get-ChildItem -Path $r -Filter 'SKILL.md' -Recurse -File | ForEach-Object {",
    "      $dirName = Split-Path -Leaf $_.DirectoryName",
    "      $lines = Get-Content $_.FullName -TotalCount 20 -Encoding UTF8",
    "      $sname = $dirName; $sdesc = ''",
    "      foreach($ln in $lines){",
    "        if($ln -match '^name:\\s*(.+)$'){ $sname = $Matches[1].Trim() }",
    "        elseif($ln -match '^description:\\s*(.+)$'){ $sdesc = $Matches[1].Trim() }",
    "      }",
    "      if($sdesc.Length -gt 120){ $sdesc = $sdesc.Substring(0,120) + '...' }",
    "      $out += [pscustomobject]@{ name=$sname; description=$sdesc; path=$_.FullName }",
    "    }",
    "  }",
    "}",
    "if($out.Count -eq 0){ '[]' } else { ConvertTo-Json -InputObject @($out) -Compress -Depth 3 }",
  ].join("\n");

  const res = isWinPlatform()
    ? await exec("pwsh", ["-NoProfile", "-Command", psScript], { timeout: 15000 })
    : await exec("sh", ["-c", "python3 -c 'import os,json,glob,re; roots=[os.path.expanduser(p) for p in [\"~/.gemini/antigravity-cli/skills\",\"~/.gemini/antigravity-cli/builtin/skills\",\"~/.claude/skills\",\"~/.codex/skills\",\"~/.agents/skills\"]]; out=[];\nfor r in roots:\n if os.path.isdir(r):\n  for f in glob.glob(r+\"/**/SKILL.md\",recursive=True):\n   txt=\"\".join(open(f,encoding=\"utf-8\",errors=\"ignore\").readlines()[:20])\n   nm=re.search(r\"^name:\\s*(.+)$\",txt,re.M); ds=re.search(r\"^description:\\s*(.+)$\",txt,re.M)\n   out.append({\"name\":(nm.group(1).strip() if nm else os.path.basename(os.path.dirname(f))),\"description\":((ds.group(1).strip()[:120]) if ds else \"\"),\"path\":f})\nprint(json.dumps(out))'"], { timeout: 15000 });

  if (!res?.ok) {
    return { ok: false, items: [], error: res?.stderr || "Failed to scan local skills." };
  }
  try {
    const parsed = JSON.parse((res.stdout || "[]").trim() || "[]");
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const items = arr.filter(Boolean).map((it) => ({
      name: it.name || "Local Skill",
      description: it.description || "",
      path: it.path,
      source: "local",
    }));
    return { ok: true, items };
  } catch (err) {
    return { ok: false, items: [], error: `Parse error: ${err?.message ?? err}` };
  }
}

export async function searchGitHubSkillReposAction(query) {
  if (checking()) return { ok: false, repos: [], error: "Unavailable in check mode." };
  const q = String(query ?? "").trim();
  const fullQuery = q ? `${q} skill OR SKILL.md` : "SKILL.md agent skills";
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(fullQuery)}&sort=stars&order=desc&per_page=10`;

  const psScript = `$ErrorActionPreference='Stop'; $h=@{'User-Agent'='herdr-itcc';'Accept'='application/vnd.github+json'}; $r=Invoke-RestMethod -Uri '${url}' -Headers $h -TimeoutSec 15; $items=@($r.items | ForEach-Object { [pscustomobject]@{ full_name=$_.full_name; description=$_.description; stars=$_.stargazers_count; default_branch=$_.default_branch; html_url=$_.html_url } }); if($items.Count -eq 0){'[]'}else{$items | ConvertTo-Json -Compress -Depth 4}`;
  const res = isWinPlatform()
    ? await exec("pwsh", ["-NoProfile", "-Command", psScript], { timeout: 20000 })
    : await exec("curl", ["-fsSL", "-H", "User-Agent: herdr-itcc", "-H", "Accept: application/vnd.github+json", url], { timeout: 20000 });

  if (!res?.ok) {
    return { ok: false, repos: [], error: res?.stderr || "GitHub search failed (check internet or rate limit)." };
  }
  try {
    const parsed = JSON.parse((res.stdout || "[]").trim() || "[]");
    const rawItems = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [parsed];
    const repos = rawItems.filter(Boolean).map((r) => ({
      full_name: r.full_name,
      description: r.description || "",
      stars: r.stars ?? r.stargazers_count ?? 0,
      default_branch: r.default_branch || "main",
      html_url: r.html_url || `https://github.com/${r.full_name}`,
    }));
    return { ok: true, repos };
  } catch (err) {
    return { ok: false, repos: [], error: `Parse error: ${err?.message ?? err}` };
  }
}

export async function fetchGitRepoSkillsAction(repoOrUrl) {
  if (checking()) return { ok: false, files: [], error: "Unavailable in check mode." };
  const input = String(repoOrUrl ?? "").trim();
  if (!input) return { ok: false, files: [], error: "Enter an owner/repo or Git URL." };

  const ghSlug = parseGitHubRepoSlug(input);
  if (ghSlug) {
    const treeUrl = `https://api.github.com/repos/${ghSlug}/git/trees/HEAD?recursive=1`;
    const psScript = `$ErrorActionPreference='Stop'; $h=@{'User-Agent'='herdr-itcc';'Accept'='application/vnd.github+json'}; $r=Invoke-RestMethod -Uri '${treeUrl}' -Headers $h -TimeoutSec 15; $files=@($r.tree | Where-Object { $_.type -eq 'blob' -and $_.path -match '(^|/)SKILL\\.md$' } | Select-Object -First 40 | ForEach-Object { [pscustomobject]@{ path=$_.path; raw_url=('https://raw.githubusercontent.com/${ghSlug}/HEAD/' + $_.path) } }); if($files.Count -eq 0){'[]'}else{$files | ConvertTo-Json -Compress -Depth 4}`;
    const res = isWinPlatform()
      ? await exec("pwsh", ["-NoProfile", "-Command", psScript], { timeout: 20000 })
      : await exec("curl", ["-fsSL", "-H", "User-Agent: herdr-itcc", "-H", "Accept: application/vnd.github+json", treeUrl], { timeout: 20000 });

    if (!res?.ok) {
      return { ok: false, files: [], error: res?.stderr || `Failed to inspect ${ghSlug}.` };
    }
    try {
      const parsed = JSON.parse((res.stdout || "[]").trim() || "[]");
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.tree)
          ? parsed.tree
              .filter((x) => x.type === "blob" && /(^|\/)SKILL\.md$/.test(x.path))
              .slice(0, 40)
              .map((x) => ({ path: x.path, raw_url: `https://raw.githubusercontent.com/${ghSlug}/HEAD/${x.path}` }))
          : [parsed];
      const files = arr.filter(Boolean).map((f) => {
        const parts = String(f.path).split("/");
        const name = parts.length >= 2 ? parts[parts.length - 2] : ghSlug;
        return { name, path: f.path, rawUrl: f.raw_url, repo: ghSlug };
      });
      return { ok: true, repo: ghSlug, files };
    } catch (err) {
      return { ok: false, files: [], error: `Parse error: ${err?.message ?? err}` };
    }
  }

  // Fallback for arbitrary Git URLs via shallow clone
  if (/[;&|`$<>]/.test(input)) {
    return { ok: false, files: [], error: "Invalid characters in Git URL." };
  }
  const psClone = `$ErrorActionPreference='Stop'; $tmp=Join-Path ([System.IO.Path]::GetTempPath()) ('itcc-sk-' + [guid]::NewGuid().ToString('N').Substring(0,8)); try { git clone --depth 1 --quiet '${input.replace(/'/g, "''")}' $tmp; $out=@(Get-ChildItem -Path $tmp -Filter 'SKILL.md' -Recurse -File | Select-Object -First 40 | ForEach-Object { [pscustomobject]@{ name=(Split-Path -Leaf $_.DirectoryName); path=$_.FullName.Substring($tmp.Length+1).Replace('\\','/'); markdown=(Get-Content $_.FullName -Raw) } }); if($out.Count -eq 0){'[]'}else{$out | ConvertTo-Json -Compress -Depth 4} } finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }`;
  const res = isWinPlatform()
    ? await exec("pwsh", ["-NoProfile", "-Command", psClone], { timeout: 30000 })
    : await exec("sh", ["-c", `tmp=$(mktemp -d) && trap 'rm -rf "$tmp"' EXIT && git clone --depth 1 --quiet '${input.replace(/'/g, "'\\''")}' "$tmp" && python3 -c 'import os,json,glob,sys; d=sys.argv[1]; out=[{"name":os.path.basename(os.path.dirname(f)),"path":os.path.relpath(f,d),"markdown":open(f,encoding="utf-8",errors="ignore").read()} for f in glob.glob(d+"/**/SKILL.md",recursive=True)[:40]]; print(json.dumps(out))' "$tmp"`], { timeout: 30000 });

  if (!res?.ok) {
    return { ok: false, files: [], error: res?.stderr || "Git clone failed." };
  }
  try {
    const parsed = JSON.parse((res.stdout || "[]").trim() || "[]");
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const files = arr.filter(Boolean).map((f) => {
      const meta = parseSkillMarkdownMeta(f.markdown, f.name);
      return { name: meta.name, description: meta.description, path: f.path, markdown: f.markdown, repo: input };
    });
    return { ok: true, repo: input, files };
  } catch (err) {
    return { ok: false, files: [], error: `Parse error: ${err?.message ?? err}` };
  }
}

export async function importDiscoveredSkillAction({
  markdown = null,
  rawUrl = null,
  localPath = null,
  scope = "workspace",
  sourceReference = null,
  activate = true,
}) {
  let md = markdown;
  if (!md && localPath) {
    try {
      md = await readTextFile(localPath);
    } catch (err) {
      return { ok: false, error: `Failed to read ${localPath}: ${err?.message ?? err}` };
    }
  }
  if (!md && rawUrl) {
    const psFetch = `$ErrorActionPreference='Stop'; (Invoke-WebRequest -Uri '${String(rawUrl).replace(/'/g, "''")}' -Headers @{'User-Agent'='herdr-itcc'} -TimeoutSec 15).Content`;
    const res = isWinPlatform()
      ? await exec("pwsh", ["-NoProfile", "-Command", psFetch], { timeout: 20000 })
      : await exec("curl", ["-fsSL", "-H", "User-Agent: herdr-itcc", rawUrl], { timeout: 20000 });
    if (!res?.ok || !res.stdout) {
      return { ok: false, error: res?.stderr || "Failed to download SKILL.md." };
    }
    md = res.stdout;
  }
  if (!md) return { ok: false, error: "No SKILL.md content to import." };

  const ws = getActiveWorkspace();
  const project = resolveProject(shared("itcc.project"));
  const wsId = ws?.workspace_id ?? project;

  const res = importSkillFromMarkdown(getSkillsStore(), md, {
    workspaceId: wsId,
    scope,
    explicitUserApproval: scope === "global",
    sourceReference: sourceReference || rawUrl || null,
    activate,
  });
  if (!res.ok) return res;
  if (!res.duplicate) await saveSkills(res.store);
  return res;
}

// ---------------------------------------------------------------------------
// MVP 9 — Agent Health Monitoring & Automated Recovery Controller Actions
// ---------------------------------------------------------------------------

let lastHealthPollMs = 0;
const intentionalStops = new Set();

export function getWorkspaceHealthSnapshot(projectId = null) {
  const ws = projectId
    ? getWorkspacesStore().workspaces.find((w) => w.name === projectId || w.workspace_id === projectId)
    : getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const wsId = ws?.workspace_id ?? project;
  const roles = getActiveProjectRoles({ projectId: project }).filter((r) => r.enabled && !r.archived);
  const runtime = getLiveRuntime();
  const healthStore = getHealthStore();
  const probes = shared("itcc.providers") ?? {};
  const tasks = getTasksStore().tasks ?? [];

  const byRole = {};
  const list = [];
  for (const role of roles) {
    const rt = runtime[role.id] ?? { status: "offline", sessionId: null };
    const activeTask =
      tasks.find(
        (t) =>
          t.project_id === project &&
          !t.archived &&
          t.status === "in_progress" &&
          (t.assigned_agent === role.id || t.current_executing_agent === role.id),
      ) ?? null;
    const ev = evaluateAgentHealth({
      workspaceId: wsId,
      role,
      runtimeSnapshot: rt,
      activeTask,
      healthStore,
      providerProbe: probes[role.provider] ?? null,
    });
    byRole[role.id] = ev;
    list.push({ role, runtime: rt, activeTask, ...ev });
  }

  const summary = summarizeWorkspaceHealth(list, healthStore.incidents, wsId);
  return { workspaceId: wsId, project, byRole, list, summary };
}

export async function runHealthMonitorCycle(prevSnapshot, nextSnapshot, { force = false } = {}) {
  if (checking()) return { ok: false, skipped: true };
  let hStore = getHealthStore();
  const pollMs = hStore.config?.pollIntervalMs ?? 5000;
  const nowMs = Date.now();
  if (!force && nowMs - lastHealthPollMs < pollMs) {
    return { ok: true, throttled: true };
  }
  lastHealthPollMs = nowMs;

  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const wsId = ws?.workspace_id ?? project;
  const team = getActiveProjectTeam(project);
  const coord = getPrimaryCoordinator(team);
  const roles = getActiveProjectRoles({ projectId: project }).filter((r) => r.enabled && !r.archived);
  const tasks = getTasksStore().tasks ?? [];

  let changed = false;
  const nextHeartbeats = { ...(hStore.heartbeats ?? {}) };
  const pendingNotify = [];

  for (const role of roles) {
    const key = heartbeatKey(wsId, role.id);
    if (hStore.config?.disabledAgents?.[key]) continue;

    const rt = nextSnapshot?.[role.id] ?? { status: "offline", sessionId: null };
    const prevRt = prevSnapshot?.[role.id] ?? { status: "offline", sessionId: null };
    const activeTask =
      tasks.find(
        (t) =>
          t.project_id === project &&
          !t.archived &&
          t.status === "in_progress" &&
          (t.assigned_agent === role.id || t.current_executing_agent === role.id),
      ) ?? null;

    const prevBeat = nextHeartbeats[key];
    let updatedBeat = updateHeartbeatRecord(prevBeat, {
      runtimeSnapshot: rt,
      activeTask,
      nowMs,
      monitoringSource: "herdr_runtime_poll",
      pollSucceeded: true,
    });

    const hasPendingApr = (getApprovalsStore()?.approvals ?? []).some(
      (a) =>
        a.status === APPROVAL_STATES.PENDING &&
        a.requesting_agent_id === role.id &&
        (a.project_id === project || a.workspace_id === wsId),
    );
    const stall = evaluateStallSignal({
      runtimeSnapshot: rt,
      heartbeat: updatedBeat,
      activeTask,
      hasPendingApproval: hasPendingApr,
      config: hStore.config,
      nowMs,
    });

    // Resolve active incidents when agent has a live session in healthy working/completed/idle state.
    // Escalated possible_stall incidents also auto-resolve on idle/completed or working without active stall,
    // while non-stall escalated incidents (auth_failure, rate_limit, unexpected_exit) remain protected.
    const includeEscalatedStall =
      rt.status === "idle" ||
      rt.status === "completed" ||
      (rt.status === "working" && !stall.possibleStall);
    if (
      rt.sessionId &&
      (rt.status === "working" || rt.status === "completed" || rt.status === "idle") &&
      (hStore.incidents ?? []).some(
        (i) =>
          ACTIVE_INCIDENT_STATES.has(i.state) &&
          i.workspace_id === wsId &&
          i.agent_id === role.id &&
          (i.state !== INCIDENT_STATES.ESCALATED ||
            (includeEscalatedStall && i.category === INCIDENT_CATEGORIES.POSSIBLE_STALL)),
      )
    ) {
      hStore = resolveIncidentsForAgent(
        hStore,
        wsId,
        role.id,
        `Agent ${role.id} is live and ${rt.status}.`,
        { includeEscalatedStall },
      );
      changed = true;
    }

    // 1. Unexpected exit: any live session disappearing unexpectedly (not completed, not intentional stop)
    const stopKey = `${wsId}:${role.id}`;
    if (rt.status === "offline" && intentionalStops.has(stopKey)) {
      intentionalStops.delete(stopKey);
    } else if (
      prevRt.sessionId &&
      !rt.sessionId &&
      prevRt.status !== "completed" &&
      !intentionalStops.has(stopKey)
    ) {
      const wasActive = prevRt.status === "working" || prevRt.status === "starting" || Boolean(activeTask);
      const rec = recordOrUpdateIncident(
        hStore,
        {
          workspace_id: wsId,
          component_id: activeTask?.component_id ?? null,
          agent_id: role.id,
          session_id: prevRt.sessionId,
          task_id: activeTask?.task_id ?? null,
          category: INCIDENT_CATEGORIES.UNEXPECTED_EXIT,
          severity: wasActive ? INCIDENT_SEVERITIES.HIGH : INCIDENT_SEVERITIES.WARNING,
          confidence: "confirmed",
          description: activeTask
            ? `Agent ${role.name} exited unexpectedly while working on ${activeTask.task_id}.`
            : `Agent ${role.name} session ${prevRt.sessionId} exited unexpectedly (was ${prevRt.status}).`,
          supporting_evidence: [
            `Transition: ${prevRt.status} (${prevRt.sessionId}) -> offline`,
            ...(activeTask ? [`Task: ${activeTask.task_id}`] : []),
          ],
          probable_cause: "Agent terminal process terminated unexpectedly.",
          recommended_action: RECOVERY_ACTIONS.RESTART_AGENT,
          assigned_coordinator: coord?.id ?? null,
        },
        { nowMs, cooldownMs: hStore.config?.notificationCooldownMs ?? 60_000 },
      );
      hStore = rec.store;
      changed = true;
      if (rec.shouldNotify) pendingNotify.push(rec.incident);
    }

    // 2. Runtime error + terminal output classification
    if (rt.status === "error") {
      const snippet = rt.sessionId ? readTerminalSnippet(rt.sessionId) : "";
      const classified = classifyProviderOutput(snippet);
      const rec = recordOrUpdateIncident(
        hStore,
        {
          workspace_id: wsId,
          component_id: activeTask?.component_id ?? null,
          agent_id: role.id,
          session_id: rt.sessionId ?? null,
          task_id: activeTask?.task_id ?? null,
          category: classified?.category ?? INCIDENT_CATEGORIES.EXPLICIT_COMMAND_FAILURE,
          severity: classified?.severity ?? INCIDENT_SEVERITIES.HIGH,
          confidence: "confirmed",
          description: classified?.probableCause ?? `Agent ${role.name} reported runtime error.`,
          supporting_evidence: snippet ? [snippet.slice(0, 200)] : ["Runtime status: error"],
          probable_cause: classified?.probableCause ?? "Agent reported error status.",
          recommended_action:
            classified?.category === INCIDENT_CATEGORIES.AUTH_FAILURE ||
            classified?.category === INCIDENT_CATEGORIES.RATE_LIMIT
              ? RECOVERY_ACTIONS.ESCALATE
              : RECOVERY_ACTIONS.RECONCILE_SESSION,
          assigned_coordinator: coord?.id ?? null,
        },
        { nowMs, cooldownMs: hStore.config?.notificationCooldownMs ?? 60_000 },
      );
      hStore = rec.store;
      changed = true;
      if (rec.shouldNotify) pendingNotify.push(rec.incident);
    }

    // 3. Evidence-based stall evaluation
    if (stall.observationIncrement) {
      updatedBeat = { ...updatedBeat, stall_observations: (updatedBeat.stall_observations ?? 0) + 1 };
    }
    if (stall.possibleStall) {
      const rec = recordOrUpdateIncident(
        hStore,
        {
          workspace_id: wsId,
          component_id: activeTask?.component_id ?? null,
          agent_id: role.id,
          session_id: rt.sessionId ?? null,
          task_id: activeTask?.task_id ?? null,
          category: INCIDENT_CATEGORIES.POSSIBLE_STALL,
          severity: INCIDENT_SEVERITIES.WARNING,
          confidence: "suspected",
          description: `Agent ${role.name} has no progress update for ${Math.round(stall.sinceProgressMs / 1000)}s (threshold: ${Math.round(stall.thresholdMs / 1000)}s).`,
          supporting_evidence: [
            `Elapsed: ${Math.round(stall.elapsedMs / 1000)}s`,
            `Observations: ${stall.observations}`,
          ],
          probable_cause: "Possible stall or long-running operation with low observable output.",
          recommended_action: RECOVERY_ACTIONS.REQUEST_CLARIFICATION,
          assigned_coordinator: coord?.id ?? null,
        },
        { nowMs, cooldownMs: hStore.config?.notificationCooldownMs ?? 60_000 },
      );
      hStore = rec.store;
      changed = true;
      if (rec.shouldNotify) pendingNotify.push(rec.incident);
    }

    if (JSON.stringify(prevBeat) !== JSON.stringify(updatedBeat)) {
      changed = true;
    }
    nextHeartbeats[key] = updatedBeat;
  }

  hStore = { ...hStore, heartbeats: nextHeartbeats };
  if (changed) {
    await saveHealthStore(hStore);
  }

  for (const inc of pendingNotify) {
    await emitNotificationAction({
      project_id: project,
      source_agent_id: inc.agent_id,
      task_id: inc.task_id,
      event_type: inc.category === INCIDENT_CATEGORIES.POSSIBLE_STALL ? "agent_stalled" : "agent_failed",
      severity: inc.severity === INCIDENT_SEVERITIES.CRITICAL ? "critical" : "warning",
      title: `Health Incident (${inc.severity.toUpperCase()}): ${inc.agent_id}`,
      description: inc.description,
      source_reference: `inc:${inc.incident_id}`,
    });

    if (coord && coord.id !== inc.agent_id) {
      await sendInboxMessageAction({
        projectId: project,
        senderId: "system",
        recipientId: coord.id,
        taskId: inc.task_id,
        messageType: "blocker_report",
        content: `[Health Monitor] ${inc.category} on ${inc.agent_id} (${inc.confidence}): ${inc.description}`,
        deliverNow: false,
      });
    }

    // Evaluate automated safe recovery
    const plan = planRecoveryAction(inc, hStore, { nowMs });
    if (plan.action !== RECOVERY_ACTIONS.NONE && !plan.requiresApproval) {
      await executeIncidentRecoveryAction(inc.incident_id, { authorized: false });
    } else if (plan.requiresApproval && plan.action !== RECOVERY_ACTIONS.NONE) {
      await createApprovalRequestAction({
        project_id: project,
        task_id: inc.task_id,
        requesting_agent_id: inc.agent_id,
        session_id: inc.session_id,
        category: "sensitive_command",
        governance_type: GOVERNANCE_TYPES.PLATFORM_WORKFLOW,
        title: `Authorize Recovery (${plan.action}): ${inc.agent_id}`,
        description: `${inc.description} — Proposed recovery: ${plan.action}.`,
        requested_action: `Execute ${plan.action} for incident ${inc.incident_id}`,
        requested_scope: project,
        risk_level: "medium",
        source_evidence: `incident:${inc.incident_id}`,
      });
    }
  }

  return { ok: true, changed, notified: pendingNotify.length };
}

export async function refreshAgentHealthAction(agentId) {
  const nextRuntime = getLiveRuntime();
  await runHealthMonitorCycle(nextRuntime, nextRuntime, { force: true });
  return { ok: true, agentId };
}

export async function executeIncidentRecoveryAction(incidentId, { authorized = false } = {}) {
  let hStore = getHealthStore();
  const inc = (hStore.incidents ?? []).find((i) => i.incident_id === incidentId);
  if (!inc) return { ok: false, error: `Incident ${incidentId} not found.` };

  const plan = planRecoveryAction(inc, hStore, { isAuthorized: authorized });
  if (plan.action === RECOVERY_ACTIONS.NONE) {
    return { ok: false, error: plan.reason, plan };
  }
  if (plan.requiresApproval && !authorized) {
    const project = resolveProject(shared("itcc.project"));
    await createApprovalRequestAction({
      project_id: project,
      task_id: inc.task_id,
      requesting_agent_id: inc.agent_id,
      session_id: inc.session_id,
      category: "sensitive_command",
      governance_type: GOVERNANCE_TYPES.PLATFORM_WORKFLOW,
      title: `Authorize Recovery (${plan.action}): ${inc.agent_id}`,
      description: `${inc.description} — Proposed recovery: ${plan.action}.`,
      requested_action: `Execute ${plan.action} for incident ${inc.incident_id}`,
      requested_scope: project,
      risk_level: "medium",
      source_evidence: `incident:${inc.incident_id}`,
    });
    return { ok: false, pendingApproval: true, error: plan.reason, plan };
  }

  const ws = getWorkspacesStore().workspaces.find((w) => w.workspace_id === inc.workspace_id) ?? getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  let succeeded = false;
  let outcome = "";
  let isRestart = false;

  if (plan.action === RECOVERY_ACTIONS.REFRESH_STATUS || plan.action === RECOVERY_ACTIONS.RECONCILE_SESSION) {
    const rt = getLiveRuntime();
    succeeded = Boolean(rt[inc.agent_id]?.sessionId);
    outcome = succeeded
      ? `Reconciled live session ${rt[inc.agent_id].sessionId}.`
      : "No live session found during reconciliation.";
  } else if (plan.action === RECOVERY_ACTIONS.REQUEST_CLARIFICATION) {
    await sendInboxMessageAction({
      projectId: project,
      senderId: "system",
      recipientId: inc.agent_id,
      taskId: inc.task_id,
      messageType: "clarification_request",
      content: `[Health Monitor] Please report current progress on ${inc.task_id ?? "your current task"}.`,
      deliverNow: true,
    });
    succeeded = false;
    outcome = "Sent progress clarification request to agent.";
  } else if (plan.action === RECOVERY_ACTIONS.RESTART_AGENT) {
    isRestart = true;
    const task = inc.task_id ? getTasksStore().tasks.find((t) => t.task_id === inc.task_id) ?? null : null;
    const mems = (getMemoryStore().memory ?? []).filter((m) => !m.archived && m.workspace_id === inc.workspace_id);
    const skills = (getSkillsStore().skills ?? []).filter((s) => s.status === "active");
    const bundle = buildRecoveryContextBundle({
      task,
      incident: inc,
      originalAssignee: inc.agent_id,
      recoveryAssignee: inc.agent_id,
      approvedMemory: mems,
      applicableSkills: skills,
    });
    const launchRes = await launchRole(inc.agent_id);
    succeeded = Boolean(launchRes?.ok);
    outcome = succeeded
      ? `Safe restart succeeded (task ${bundle.original_task_id ?? "none"} context preserved).`
      : `Safe restart failed: ${launchRes?.error ?? "unknown error"}`;
  } else if (plan.action === RECOVERY_ACTIONS.ESCALATE) {
    succeeded = false;
    outcome = plan.reason;
  } else {
    outcome = `Executed ${plan.action}.`;
  }

  const recRes = recordRecoveryAttempt(hStore, incidentId, {
    action: plan.action,
    succeeded,
    outcome,
    isRestart,
  });
  await saveHealthStore(recRes.store);

  await recordActivity({
    project_id: project,
    agent_id: inc.agent_id,
    task_id: inc.task_id,
    event_type: "status_changed",
    description: `Recovery (${plan.action}) for ${inc.incident_id}: ${outcome}`,
    execution_status: succeeded ? "ok" : "error",
    source_reference: `inc:${inc.incident_id}`,
    evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  });

  return { ok: true, succeeded, outcome, incident: recRes.incident };
}

export async function escalateIncidentAction(incidentId) {
  const hStore = getHealthStore();
  const nowIso = new Date().toISOString();
  let target = null;
  const incidents = (hStore.incidents ?? []).map((inc) => {
    if (inc.incident_id !== incidentId) return inc;
    target = { ...inc, state: INCIDENT_STATES.ESCALATED, last_observed_at: nowIso };
    return target;
  });
  if (!target) return { ok: false, error: "Incident not found." };
  await saveHealthStore({ ...hStore, updatedAt: nowIso, incidents });
  await emitNotificationAction({
    project_id: resolveProject(shared("itcc.project")),
    source_agent_id: target.agent_id,
    task_id: target.task_id,
    event_type: "agent_failed",
    severity: "critical",
    title: `Escalated Incident: ${target.agent_id}`,
    description: target.description,
    source_reference: `inc:${target.incident_id}`,
  });
  return { ok: true, incident: target };
}

export async function toggleAgentMonitoringAction(agentId) {
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? resolveProject(shared("itcc.project"));
  const key = heartbeatKey(wsId, agentId);
  const hStore = getHealthStore();
  const curDisabled = Boolean(hStore.config?.disabledAgents?.[key]);
  const nextDisabled = { ...(hStore.config?.disabledAgents ?? {}) };
  if (curDisabled) delete nextDisabled[key];
  else nextDisabled[key] = true;
  await saveHealthStore({
    ...hStore,
    updatedAt: new Date().toISOString(),
    config: { ...hStore.config, disabledAgents: nextDisabled },
  });
  return { ok: true, enabled: curDisabled };
}

export async function setRecoveryModeAction(mode) {
  const hStore = getHealthStore();
  await saveHealthStore({
    ...hStore,
    updatedAt: new Date().toISOString(),
    policies: { ...hStore.policies, globalMode: mode },
  });
  return { ok: true, mode };
}

// ---------------------------------------------------------------------------
// Centralized Automatic Knowledge Extraction Trigger
// ---------------------------------------------------------------------------

const recentLearningFingerprints = new Map();

export async function triggerAutomaticLearningAction({
  trigger = LEARNING_TRIGGERS.SESSION_COMPLETED,
  projectId = null,
  agentId = null,
  task = null,
  workRecord = null,
  observations = [],
  toolResults = [],
  errors = [],
  attemptedSolutions = [],
  successfulSolutions = [],
  constraints = [],
  userFeedback = "",
  rawText = "",
  verified = true,
  saveSkillsFn = null,
} = {}) {
  try {
    const ws = projectId
      ? getWorkspacesStore().workspaces.find(
          (w) =>
            w.name === projectId ||
            w.workspace_id === projectId ||
            (w.legacy_project_aliases ?? []).includes(projectId),
        )
      : getActiveWorkspace();
    const project = ws?.name ?? resolveProject(shared("itcc.project"));
    const wsId = ws?.workspace_id ?? project;

    // Attach active or latest task / workRecord for this agent if not explicitly supplied
    const resolvedTask =
      task ??
      (agentId
        ? getTasksStore().tasks.find(
            (t) =>
              t.project_id === project &&
              !t.archived &&
              (t.assigned_agent === agentId || t.current_executing_agent === agentId),
          ) ?? null
        : null);
    const resolvedWork =
      workRecord ??
      (resolvedTask
        ? getWorklogStore().workItems.find((w) => w.task_id === resolvedTask.task_id) ?? null
        : null);

    const fp = `${trigger}::${wsId}::${resolvedTask?.task_id ?? agentId ?? "sys"}::${String(rawText || observations[0] || successfulSolutions[0] || userFeedback).slice(0, 60)}`;
    const now = Date.now();
    if (recentLearningFingerprints.has(fp) && now - recentLearningFingerprints.get(fp) < 30_000) {
      return { ok: true, duplicate: true };
    }
    recentLearningFingerprints.set(fp, now);

    const curLearning = getLearningStore();
    const curMem = getMemoryStore();
    const curSkills = getSkillsStore();
    const secGate = evaluateSecurityGate(getSecurityStore(), {
      workspaceId: wsId,
      taskId: resolvedTask?.task_id ?? null,
      componentId: resolvedTask?.component_id ?? null,
    });
    const taskApproved = resolvedTask
      ? resolvedTask.status === "done" &&
        resolvedTask.review_status === "passed" &&
        resolvedTask.approval_status === "approved" &&
        !resolvedTask.blocker &&
        secGate.allowed
      : false;
    const effectiveVerified = Boolean(verified) && (resolvedTask ? taskApproved : false);

    const res = runCentralizedKnowledgeExtraction({
      trigger,
      workspaceId: wsId,
      componentId: resolvedTask?.component_id ?? null,
      agentId,
      task: resolvedTask,
      workRecord: resolvedWork,
      observations,
      toolResults,
      errors,
      attemptedSolutions,
      successfulSolutions,
      constraints,
      userFeedback,
      rawText,
      verified: effectiveVerified,
      securityGate: secGate,
      learningStore: curLearning,
      memoryStore: curMem,
      skillsStore: curSkills,
    });

    let trace = res.trace;
    if (res.ok && !res.skipped) {
      if (res.memoryStore !== curMem) {
        await saveMemory(res.memoryStore);
      }

      if (res.persistedSkillIds.length > 0 && res.skillsStore !== curSkills) {
        const persistFn = saveSkillsFn ?? saveSkills;
        let savedOk = false;
        let lastErr = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const sr = await persistFn(res.skillsStore);
            if (sr && sr.ok === false) {
              lastErr = sr.error ?? "Persistence returned ok:false";
            } else {
              savedOk = true;
              break;
            }
          } catch (err) {
            lastErr = err?.message ?? String(err);
          }
        }

        if (!savedOk) {
          trace = {
            ...trace,
            decision: "LEARNING_FAILED",
            persistence_status: "failed",
            registry_status: "not_persisted",
            error_details: redactSensitive(lastErr || "Unknown persistence failure"),
          };
          const failedLrn = {
            ...curLearning,
            updatedAt: new Date().toISOString(),
            traces: [trace, ...(curLearning.traces ?? [])].slice(0, 100),
          };
          await saveLearning(failedLrn);
          return { ok: false, error: trace.error_details, trace };
        }

        // Verify skill is discoverable in registry
        const verifiedInRegistry = res.persistedSkillIds.every((id) =>
          (getSkillsStore().skills ?? []).some((s) => s.skill_id === id),
        );
        trace = {
          ...trace,
          persistence_status: "persisted",
          registry_status: verifiedInRegistry ? "verified_in_registry" : "registry_mismatch",
        };

        await recordActivity({
          project_id: project,
          agent_id: agentId ?? "system",
          task_id: resolvedTask?.task_id ?? null,
          event_type: "status_changed",
          description: `AutoSkill (${trace.decision}): persisted ${res.persistedSkillIds.join(", ")} (${trace.skill_candidate}).`,
          execution_status: "ok",
          source_reference: `lex:${trace.learning_execution_id}`,
          evidence_type: EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
        });
      }
    }

    if (trace) {
      const nextLrn = {
        ...curLearning,
        updatedAt: new Date().toISOString(),
        traces: [trace, ...(curLearning.traces ?? [])].slice(0, 100),
      };
      await saveLearning(nextLrn);
    }

    return { ...res, trace };
  } catch (err) {
    return { ok: false, error: redactSensitive(err?.message ?? String(err)) };
  }
}

// ---------------------------------------------------------------------------
// MVP 10 — Workflow Builder & Task Scheduler Controller Actions
// ---------------------------------------------------------------------------

export async function duplicateWorkflowToWorkspaceAction(sourceWorkflowId) {
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? resolveProject(shared("itcc.project"));
  const res = duplicateWorkflowToWorkspace(getWorkflowsStore(), sourceWorkflowId, wsId);
  if (!res.ok) return res;
  await saveWorkflowsStore(res.store);
  return res;
}

export async function toggleWorkflowEnabledAction(workflowId) {
  const wf = (getWorkflowsStore().workflows ?? []).find((w) => w.workflow_id === workflowId);
  if (!wf) return { ok: false, error: "Workflow not found." };
  const res = updateWorkflowInStore(getWorkflowsStore(), workflowId, { enabled: !wf.enabled });
  if (!res.ok) return res;
  await saveWorkflowsStore(res.store);
  return res;
}

export async function reorderWorkflowStageAction(workflowId, stageId, direction) {
  const wf = (getWorkflowsStore().workflows ?? []).find((w) => w.workflow_id === workflowId);
  if (!wf) return { ok: false, error: "Workflow not found." };
  const stages = [...wf.stages];
  const idx = stages.findIndex((s) => s.stage_id === stageId);
  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  if (idx < 0 || swapIdx < 0 || swapIdx >= stages.length) return { ok: false, error: "Cannot move stage." };
  [stages[idx], stages[swapIdx]] = [stages[swapIdx], stages[idx]];
  const res = updateWorkflowInStore(getWorkflowsStore(), workflowId, { stages });
  if (!res.ok) return res;
  await saveWorkflowsStore(res.store);
  return res;
}

export async function addWorkflowStageAction(workflowId, stageInput) {
  const wf = (getWorkflowsStore().workflows ?? []).find((w) => w.workflow_id === workflowId);
  if (!wf) return { ok: false, error: "Workflow not found." };
  const stages = [...wf.stages, { ...stageInput, stage_id: `stg-${Date.now().toString(36)}` }];
  const res = updateWorkflowInStore(getWorkflowsStore(), workflowId, { stages });
  if (!res.ok) return res;
  await saveWorkflowsStore(res.store);
  return res;
}

export async function enqueueTaskWorkflowAction(task, explicitWorkflowId = null) {
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? resolveProject(shared("itcc.project"));
  const resolved = resolveWorkflowForTask(getWorkflowsStore(), {
    workspaceId: wsId,
    componentId: task.component_id ?? null,
    taskType: task.task_type ?? "feature",
    explicitWorkflowId,
  });
  if (!resolved.ok) return resolved;
  const enq = createWorkflowExecutionInstance(getSchedulerStore(), {
    workflow: resolved.workflow,
    task,
    workspaceId: wsId,
    componentId: task.component_id ?? null,
  });
  if (!enq.duplicate) await saveSchedulerStore(enq.store);
  return enq;
}

export async function toggleSchedulerPausedAction() {
  const cur = getSchedulerStore();
  await saveSchedulerStore(setSchedulerPaused(cur, !cur.config?.paused));
  return { ok: true, paused: !cur.config?.paused };
}

export async function setSchedulerModeAction(mode) {
  const cur = getSchedulerStore();
  await saveSchedulerStore({
    ...cur,
    updatedAt: new Date().toISOString(),
    config: { ...cur.config, mode },
  });
  return { ok: true, mode };
}

export async function updateQueueEntryStateAction(queueEntryId, nextState, reason = null) {
  const next = setQueueEntryState(getSchedulerStore(), queueEntryId, nextState, reason);
  await saveSchedulerStore(next);
  return { ok: true };
}

export async function setQueueEntryPriorityAction(queueEntryId, priority) {
  const next = setQueueEntryPriority(getSchedulerStore(), queueEntryId, priority);
  await saveSchedulerStore(next);
  return { ok: true };
}

export async function dispatchSchedulerTickAction() {
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const wsId = ws?.workspace_id ?? project;

  const secPolicy = resolveEffectiveSecurityPolicy(getSecurityStore(), { workspaceId: wsId });
  const resCheck = evaluateResourceThresholds(getResourceSnapshot(), secPolicy.resource_thresholds, resourceBreachState);
  if (resCheck.shouldDeferScheduler) {
    return { ok: false, reason: `Scheduler deferred by resource policy: ${resCheck.alerts.map((a) => a.message).join(" ")}` };
  }

  const roles = getActiveProjectRoles({ projectId: project });
  const runtime = getLiveRuntime();
  const healthSnap = getWorkspaceHealthSnapshot(project);

  const pick = selectNextDispatch(getSchedulerStore(), {
    rolesByWorkspace: { [wsId]: roles },
    runtimeByWorkspace: { [wsId]: runtime },
    healthByWorkspace: { [wsId]: healthSnap.byRole },
    providerProbes: shared("itcc.providers") ?? {},
    workingDirByWorkspace: { [wsId]: ws?.root_dir ?? null },
  });
  if (!pick.ok) return pick;

  const disp = markQueueDispatched(getSchedulerStore(), pick.entry.queue_entry_id, {
    agentId: pick.agent.id,
    sessionId: pick.sessionId,
    workingDir: ws?.root_dir ?? null,
  });
  if (disp.ok) await saveSchedulerStore(disp.store);
  return { ok: true, entry: pick.entry, agent: pick.agent };
}

// ---------------------------------------------------------------------------
// MVP 11 — Security & Risk Center Controller Actions
// ---------------------------------------------------------------------------

let resourceBreachState = {};

export async function sampleSystemResourcesAction() {
  if (checking()) return { ok: false };
  const platform = win()?.platform ?? "windows";
  const snap = await collectSystemMetrics(exec, platform);
  setShared("itcc.resources", snap);

  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const wsId = ws?.workspace_id ?? project;
  const policy = resolveEffectiveSecurityPolicy(getSecurityStore(), { workspaceId: wsId });
  const check = evaluateResourceThresholds(snap, policy.resource_thresholds, resourceBreachState);
  resourceBreachState = check.breachState;

  for (const alert of check.alerts) {
    await emitNotificationAction({
      project_id: project,
      source_agent_id: "system",
      event_type: "execution_error",
      severity: alert.severity === "critical" ? "critical" : "warning",
      title: `Resource Alert (${alert.metric.toUpperCase()})`,
      description: alert.message,
      source_reference: `res:${alert.metric}`,
    });
  }
  return { ok: true, snapshot: snap, alerts: check.alerts };
}

async function collectWorkspaceTextFiles(root, { limit = 80, includeExts = null } = {}) {
  const escapedRoot = String(root).replace(/'/g, "''");
  const extFilter = Array.isArray(includeExts) && includeExts.length > 0
    ? ` -and ($_.Extension -in @(${includeExts.map((e) => `'${e}'`).join(",")}))`
    : "";
  const ps = [
    "$ErrorActionPreference='SilentlyContinue'",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    `$root = (Resolve-Path -LiteralPath '${escapedRoot}').Path.TrimEnd('\\','/')`,
    "if (-not $root) { '[]'; exit 0 }",
    "$skipDir = '(\\\\|/)(node_modules|\\.git|backups|dist|build|target|\\.next)(\\\\|/)'",
    "$binExt = '\\.(png|jpe?g|gif|webp|ico|bmp|svg|woff2?|ttf|eot|exe|dll|so|dylib|zip|tar|gz|7z|pdf|mp3|mp4|wav|wasm|lock)$'",
    `$files = Get-ChildItem -LiteralPath $root -Recurse -File | Where-Object { $_.FullName -notmatch $skipDir -and $_.Name -notmatch $binExt -and $_.Length -le 524288${extFilter} } | Select-Object -First ${limit}`,
    "$out = @($files | ForEach-Object { [pscustomobject]@{ path=$_.FullName.Substring($root.Length).TrimStart('\\','/'); fullPath=$_.FullName; mtimeMs=[int64](($_.LastWriteTimeUtc - [datetime]'1970-01-01').TotalMilliseconds) } })",
    "if($out.Count -eq 0){'[]'}else{ConvertTo-Json -InputObject @($out) -Compress -Depth 2}",
  ].join("\n");

  const execRes = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], { timeout: 15000 });
  if (!execRes || execRes.code !== 0) {
    return { ok: false, error: execRes?.stderr || "Workspace file scan failed.", files: [] };
  }

  let entries = [];
  try {
    const parsed = JSON.parse((execRes.stdout || "[]").trim() || "[]");
    entries = Array.isArray(parsed) ? parsed : [parsed];
  } catch (err) {
    return { ok: false, error: `Output parse error: ${err?.message ?? err}`, files: [] };
  }

  const files = [];
  for (const entry of entries) {
    if (!entry?.path || !entry?.fullPath) continue;
    try {
      const content = await readTextFile(entry.fullPath);
      if (typeof content === "string" && !content.includes("\u0000")) {
        files.push({
          path: entry.path,
          mtimeMs: entry.mtimeMs,
          content,
        });
      }
    } catch {
      // Skip unreadable or non-UTF8 files without failing the entire scan.
    }
  }
  return { ok: true, files };
}

export async function runSecurityScanAction() {
  if (checking()) return { ok: false, error: "Unavailable in check mode." };
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const wsId = ws?.workspace_id ?? project;
  const root = ws?.root_dir || detectRepoPathForProject(project);
  if (!root) return { ok: false, error: "No workspace directory configured." };

  const collected = await collectWorkspaceTextFiles(root, {
    limit: 60,
    includeExts: [".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".json", ".yaml", ".yml", ".env", ".kt", ".java", ".go", ".rs"],
  });
  if (!collected.ok) return { ok: false, error: collected.error };

  const allFindings = [];
  for (const f of collected.files) {
    if (!f?.path || !f?.content) continue;
    allFindings.push(...scanSourceContent({ workspaceId: wsId, file: f.path, content: f.content }));
  }

  const rec = recordSecurityFindings(getSecurityStore(), allFindings, {
    scanMeta: {
      workspace_id: wsId,
      tool_used: "static+secret-scanner",
      coverage: `${collected.files.length} file(s) scanned`,
      finding_count: allFindings.length,
    },
  });
  await saveSecurityStore(rec.store);

  const critOrHigh = allFindings.filter((f) => f.severity === "critical" || f.severity === "high").length;
  if (rec.addedCount > 0 && critOrHigh > 0) {
    await emitNotificationAction({
      project_id: project,
      source_agent_id: "security",
      event_type: "agent_failed",
      severity: "critical",
      title: `Security Scan: ${rec.addedCount} new finding(s)`,
      description: `Detected ${critOrHigh} critical/high finding(s) across ${collected.files.length} scanned files.`,
      source_reference: `scan:${wsId}`,
    });
  }

  return { ok: true, scannedFiles: collected.files.length, addedCount: rec.addedCount, reopenedCount: rec.reopenedCount };
}

export async function transitionFindingStatusAction(findingId, nextStatus, opts = {}) {
  const res = transitionFindingStatus(getSecurityStore(), findingId, nextStatus, opts);
  if (!res.ok) return res;
  await saveSecurityStore(res.store);
  return res;
}

export async function acceptFindingRiskAction(findingId, reason) {
  const res = acceptFindingRisk(getSecurityStore(), findingId, {
    actor: "product-owner",
    reason,
  });
  if (!res.ok) return res;
  await saveSecurityStore(res.store);
  return res;
}

export async function toggleSecurityPolicyFlagAction(flagKey) {
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? resolveProject(shared("itcc.project"));
  const cur = getSecurityStore();
  const curWsPol = cur.policies?.byWorkspace?.[wsId] ?? {};
  const eff = resolveEffectiveSecurityPolicy(cur, { workspaceId: wsId });
  const nextVal = !eff[flagKey];
  const nextStore = {
    ...cur,
    updatedAt: new Date().toISOString(),
    policies: {
      ...cur.policies,
      byWorkspace: {
        ...cur.policies.byWorkspace,
        [wsId]: { ...curWsPol, [flagKey]: nextVal },
      },
    },
    riskHistory: [
      {
        event_id: `rh-${Date.now().toString(36)}`,
        finding_id: null,
        workspace_id: wsId,
        action: `policy:${flagKey}`,
        actor: "product-owner",
        detail: `Set ${flagKey}=${nextVal}`,
        timestamp: new Date().toISOString(),
      },
      ...(cur.riskHistory ?? []),
    ].slice(0, 300),
  };
  await saveSecurityStore(nextStore);
  return { ok: true, value: nextVal };
}

export async function auditCommandAction(command, { agentId = null, taskId = null, approved = false } = {}) {
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? resolveProject(shared("itcc.project"));
  const cls = classifyCommandRisk(command, { workspaceRoot: ws?.root_dir ?? null });
  const rec = recordCommandAudit(getSecurityStore(), {
    workspaceId: wsId,
    agentId,
    taskId,
    classification: cls,
    approved,
  });
  await saveSecurityStore(rec.store);
  return { ...rec.entry, requires_approval: cls.requires_approval };
}

// ---------------------------------------------------------------------------
// MVP 12 & 14 — Code Intelligence Indexing & Task Checkpoint Actions
// ---------------------------------------------------------------------------

export async function reindexWorkspaceCodeAction() {
  if (checking()) return { ok: false, error: "Unavailable in check mode." };
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const wsId = ws?.workspace_id ?? project;
  const root = ws?.root_dir || detectRepoPathForProject(project);
  if (!root) return { ok: false, error: "No workspace directory configured." };

  const collected = await collectWorkspaceTextFiles(root, { limit: 80 });
  if (!collected.ok) return { ok: false, error: collected.error };

  const res = indexWorkspaceFiles(getCodeIntelStore(), wsId, collected.files);
  await saveCodeIntelStore(res.store);
  return res;
}

export async function createCheckpointForTaskAction(taskId, eventType = "significant_work") {
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const wsId = ws?.workspace_id ?? project;
  const task = getTasksStore().tasks.find((t) => t.task_id === taskId);
  if (!task) return { ok: false, error: "Task not found." };

  const gitSnap = getLiveGitSnapshot(project);
  const changedFiles = [
    ...(gitSnap?.status?.staged ?? []),
    ...(gitSnap?.status?.unstaged ?? []),
    ...(gitSnap?.status?.untracked ?? []),
  ]
    .map((f) => (typeof f === "string" ? f : f?.path))
    .filter(Boolean);

  const ckRes = createTaskCheckpoint(getCheckpointStore(), {
    event_type: eventType,
    workspace_id: wsId,
    component_id: task.component_id ?? null,
    task_id: task.task_id,
    agent_id: task.assigned_agent ?? null,
    objective: task.title,
    completed_work: task.execution_result ?? "",
    pending_work: task.description ?? "",
    changed_files: changedFiles,
    runtime_state: task.status,
  });
  await saveCheckpointStore(ckRes.store);
  return ckRes;
}

// ---------------------------------------------------------------------------
// QoL-1 — Presets, Scratchpad, Consultation, Deliverable Center, Watchdog
// ---------------------------------------------------------------------------

async function emitQolNotification({
  projectId,
  title,
  summary,
  type = "message_received",
  severity = "info",
  sourceAgentId = "system",
  taskId = null,
}) {
  const store = makeStore();
  const cur = getNotificationsStore();
  const res = appendNotification(cur, {
    project_id: projectId,
    source_agent_id: sourceAgentId,
    task_id: taskId,
    event_type: type,
    severity,
    title,
    description: summary,
  });
  setShared("itcc.notifications", res.store);
  await store.save("notifications", res.store);
}

export async function savePresetAction(presetId, input) {
  const store = makeStore();
  const cur = getPresetsStore();
  const res = presetId ? updatePreset(cur, presetId, input) : createPreset(cur, input);
  if (!res.ok) return res;
  setShared("itcc.presets", res.store);
  await store.save("presets", res.store);
  return res;
}

export async function saveCurrentTeamAsPresetAction(name, description = "") {
  const store = makeStore();
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const team = getActiveProjectTeam(project);
  const res = saveTeamAsPreset(getPresetsStore(), {
    name,
    description,
    team,
    workspaceName: project,
  });
  if (!res.ok) return res;
  setShared("itcc.presets", res.store);
  await store.save("presets", res.store);
  return res;
}

export async function duplicatePresetAction(presetId) {
  const store = makeStore();
  const res = duplicatePreset(getPresetsStore(), presetId);
  if (!res.ok) return res;
  setShared("itcc.presets", res.store);
  await store.save("presets", res.store);
  return res;
}

export async function deletePresetAction(presetId) {
  const store = makeStore();
  const res = deletePreset(getPresetsStore(), presetId);
  if (!res.ok) return res;
  setShared("itcc.presets", res.store);
  await store.save("presets", res.store);
  return res;
}

export async function importPresetAction(jsonText) {
  const store = makeStore();
  const res = importPresetJson(getPresetsStore(), jsonText);
  if (!res.ok) return res;
  setShared("itcc.presets", res.store);
  await store.save("presets", res.store);
  return res;
}

export async function applyPresetToActiveWorkspaceAction(presetId, { overwriteExisting = false } = {}) {
  const preset = (getPresetsStore().presets ?? []).find((p) => p.preset_id === presetId);
  if (!preset) return { ok: false, error: "Preset not found." };
  const ws = getActiveWorkspace();
  const targetName = ws?.name ?? resolveProject(shared("itcc.project"));
  const team = getActiveProjectTeam(targetName);
  const knownNames = (getWorkspacesStore().workspaces ?? []).map((w) => w.name);

  const preview = previewPresetApplication({
    preset,
    targetTeam: team,
    targetWorkspaceName: targetName,
    knownWorkspaceNames: knownNames,
  });
  const res = applyPresetToTeam({
    preset,
    targetTeam: team,
    targetWorkspaceName: targetName,
    knownWorkspaceNames: knownNames,
    overwriteExisting,
  });
  if (!res.ok) return res;
  await saveProjectTeam(res.team, targetName);
  if (preview.ok && preview.conflicts.length > 0) {
    await emitQolNotification({
      projectId: targetName,
      title: "Preset Configuration Conflict",
      summary: preview.conflicts.join(" "),
      type: "preset_conflict",
      severity: "warning",
    });
  }
  return res;
}

export async function createScratchpadNoteAction(input) {
  const store = makeStore();
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const res = createNote(getScratchpadStore(), {
    ...input,
    workspace_id: input?.scope === "global_private" ? null : (ws?.workspace_id ?? null),
    project_id: input?.scope === "global_private" ? null : project,
  });
  setShared("itcc.scratchpad", res.store);
  await store.save("scratchpad", res.store);
  return res;
}

export async function updateScratchpadNoteAction(noteId, patch) {
  const store = makeStore();
  const res = updateNote(getScratchpadStore(), noteId, patch);
  if (!res.ok) return res;
  setShared("itcc.scratchpad", res.store);
  await store.save("scratchpad", res.store);
  return res;
}

export async function duplicateScratchpadNoteAction(noteId) {
  const store = makeStore();
  const res = duplicateNote(getScratchpadStore(), noteId);
  if (!res.ok) return res;
  setShared("itcc.scratchpad", res.store);
  await store.save("scratchpad", res.store);
  return res;
}

export async function deleteScratchpadNoteAction(noteId) {
  const store = makeStore();
  const res = deleteNote(getScratchpadStore(), noteId);
  if (!res.ok) return res;
  setShared("itcc.scratchpad", res.store);
  await store.save("scratchpad", res.store);
  return res;
}

export async function shareScratchpadNoteToAgentAction(noteId, targetAgentId, selectedContent = null) {
  const note = (getScratchpadStore().notes ?? []).find((n) => n.note_id === noteId);
  if (!note) return { ok: false, error: "Note not found." };
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  if (
    note.scope !== "global_private" &&
    ((ws?.workspace_id && note.workspace_id && note.workspace_id !== ws.workspace_id) ||
      (note.project_id && note.project_id !== project))
  ) {
    return { ok: false, error: "Cannot share a note belonging to another workspace." };
  }
  const payload = buildNoteSharePayload(note, targetAgentId, selectedContent);
  if (!payload) return { ok: false, error: "Target agent is required." };

  let deliveredToSession = false;
  const rt = getLiveRuntime()[targetAgentId];
  if (rt?.sessionId && !checking()) {
    try {
      await hc(["send", rt.sessionId, payload]);
      deliveredToSession = true;
    } catch {}
  }
  const store = makeStore();
  const msgRes = appendInboxMessage(getMessagesStore(), {
    project_id: project,
    sender_id: "product-owner",
    recipient_ids: [targetAgentId],
    message_type: "general_message",
    content: payload,
    delivery_status: deliveredToSession ? DELIVERY_STATES.DELIVERED : DELIVERY_STATES.PENDING,
    session_id: rt?.sessionId ?? null,
  });
  setShared("itcc.messages", msgRes.store);
  await store.save("messages", msgRes.store);
  return { ok: true };
}

export async function convertScratchpadNoteToTaskAction(noteId) {
  const note = (getScratchpadStore().notes ?? []).find((n) => n.note_id === noteId);
  if (!note) return { ok: false, error: "Note not found." };
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const roles = getActiveProjectRoles({ projectId: project, onlyEnabled: true });
  const coord = getPrimaryCoordinator(getActiveProjectTeam(project));
  const impl = roles.find((r) => r.id !== coord?.id) ?? coord;
  const input = noteToKanbanTaskInput(note, {
    projectId: project,
    workspaceId: ws?.workspace_id ?? null,
    createdBy: coord?.id ?? "product-owner",
    assignedAgent: impl?.id ?? null,
    reviewer: coord?.id ?? null,
  });
  return createTaskAction(input);
}

export async function requestConsultationAction(input) {
  const store = makeStore();
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const runtime = getLiveRuntime();
  const targetRt = runtime[input?.target_agent];
  const availability = targetRt?.sessionId
    ? (targetRt.status === "working" ? "busy" : "live")
    : "queued_offline";

  const res = requestConsultation(getConsultationsStore(), {
    ...input,
    workspace_id: ws?.workspace_id ?? project,
    project_id: project,
    availability_state: availability,
  });
  if (!res.ok) return res;
  setShared("itcc.consultations", res.store);
  await store.save("consultations", res.store);

  let dispatched = false;
  if (targetRt?.sessionId && !checking()) {
    try {
      const hcRes = await hc(["send", targetRt.sessionId, buildConsultationRuntimeMessage(res.consultation)]);
      dispatched = Boolean(hcRes && hcRes.code === 0);
    } catch {
      dispatched = false;
    }
  }
  return { ...res, dispatched };
}

export async function transitionConsultationAction(consultationId, nextStatus, opts = {}) {
  const store = makeStore();
  const res = transitionConsultation(getConsultationsStore(), consultationId, nextStatus, opts);
  if (!res.ok) return res;
  setShared("itcc.consultations", res.store);
  await store.save("consultations", res.store);

  if (nextStatus === CONSULTATION_STATES.ANSWERED) {
    await emitQolNotification({
      projectId: res.consultation.project_id ?? resolveProject(shared("itcc.project")),
      title: `Consultation Answered (${res.consultation.target_agent})`,
      summary: `${res.consultation.consultation_id}: ${res.consultation.response || "Response received."}`,
      type: "consultation_answered",
      severity: "info",
    });
  }
  return res;
}

async function statLocalFile(filePath) {
  if (checking()) return { exists: false };
  try {
    const escaped = String(filePath).replace(/'/g, "''");
    const cmd = `if (Test-Path -LiteralPath '${escaped}' -PathType Leaf) { $i = Get-Item -LiteralPath '${escaped}'; "$($i.Length)|$($i.LastWriteTimeUtc.ToUnixTimeMilliseconds())" } else { "MISSING" }`;
    const res = await exec("pwsh", ["-NoProfile", "-Command", cmd]);
    const out = String(res?.stdout ?? "").trim();
    if (!out || out === "MISSING") return { exists: false };
    const [sizeStr, mtimeStr] = out.split("|");
    return {
      exists: true,
      size: Number(sizeStr) || 0,
      mtimeMs: Number(mtimeStr) || null,
    };
  } catch {
    return { exists: false };
  }
}

export async function registerDeliverableAction(input) {
  const store = makeStore();
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const resolvedPath = resolveWorkspaceFilePath(input?.file_path, ws);
  const stat = await statLocalFile(resolvedPath);
  const res = registerDeliverable(
    getDeliverablesStore(),
    {
      ...input,
      file_path: resolvedPath,
      workspace_id: ws?.workspace_id ?? project,
      project_id: project,
    },
    { statFn: () => stat, workspace: ws },
  );
  if (!res.ok) return res;
  setShared("itcc.deliverables", res.store);
  await store.save("deliverables", res.store);
  return res;
}

export async function autoRegisterTaskDeliverablesAction({
  task = null,
  agentId = null,
  reportText = "",
  filePaths = [],
} = {}) {
  const store = makeStore();
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const wsId = ws?.workspace_id ?? project;

  const candidates = [
    ...(Array.isArray(filePaths) ? filePaths : []),
    ...extractArtifactPathsFromReport(reportText),
  ]
    .map((p) => String(p ?? "").trim())
    .filter(Boolean);

  const unique = [...new Set(candidates)].filter(isMeaningfulArtifactPath);
  if (unique.length === 0) return { ok: true, registeredCount: 0, deliverables: [] };

  let cur = getDeliverablesStore();
  const registered = [];
  const revRound = (task?.revision_history?.length ?? 0) + 1;

  for (const rawPath of unique) {
    const resolvedPath = resolveWorkspaceFilePath(rawPath, ws);
    const stat = await statLocalFile(resolvedPath);
    if (!stat?.exists) continue;

    const alreadyActive = (cur.deliverables ?? []).some(
      (d) =>
        d.status !== DELIVERABLE_STATUSES.SUPERSEDED &&
        String(d.file_path ?? "").toLowerCase() === String(resolvedPath).toLowerCase() &&
        Number(d.file_size) === Number(stat.size),
    );
    if (alreadyActive) continue;

    const reg = registerDeliverable(
      cur,
      {
        file_path: resolvedPath,
        workspace_id: wsId,
        project_id: project,
        component_id: task?.component_id ?? null,
        related_task_id: task?.task_id ?? null,
        producing_agent: agentId ?? task?.assigned_agent ?? "unknown",
        revision_round: revRound,
        auto_registered: true,
        description: task?.title ? `Artifact for ${task.task_id}: ${task.title}` : "",
      },
      { statFn: () => stat, workspace: ws },
    );
    if (reg.ok) {
      cur = reg.store;
      registered.push(reg.deliverable);
    }
  }

  if (registered.length > 0) {
    setShared("itcc.deliverables", cur);
    await store.save("deliverables", cur);
  }
  return { ok: true, registeredCount: registered.length, deliverables: registered };
}

async function syncDeliverablesLifecycleAction(task, { event, actor = null, evidence = null } = {}) {
  if (!task?.task_id) return { ok: true, updatedCount: 0 };
  const store = makeStore();
  const res = syncDeliverablesForTaskLifecycle(getDeliverablesStore(), task, { event, actor, evidence });
  if (res.updatedCount > 0) {
    setShared("itcc.deliverables", res.store);
    await store.save("deliverables", res.store);
  }
  return res;
}

export async function acceptDeliverableAction(deliverableId) {
  const store = makeStore();
  const res = updateDeliverableStatus(
    getDeliverablesStore(),
    deliverableId,
    DELIVERABLE_STATUSES.PO_ACCEPTED,
    { actor: "product-owner" },
  );
  if (!res.ok) return res;
  setShared("itcc.deliverables", res.store);
  await store.save("deliverables", res.store);
  await emitQolNotification({
    projectId: res.deliverable.project_id ?? resolveProject(shared("itcc.project")),
    title: `Deliverable Accepted: ${res.deliverable.file_name}`,
    summary: `Product Owner accepted v${res.deliverable.version} (${res.deliverable.category}).`,
    type: "deliverable_accepted",
    severity: "info",
    sourceAgentId: "product-owner",
    taskId: res.deliverable.related_task_id ?? null,
  });
  return res;
}

export async function verifyDeliverablesWorkspaceAction() {
  const store = makeStore();
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const initial = getDeliverablesStore();
  let cur = initial;
  let checked = 0;
  for (const d of cur.deliverables ?? []) {
    if (ws?.workspace_id ? d.workspace_id !== ws.workspace_id && d.project_id !== project : d.project_id !== project) {
      continue;
    }
    const stat = await statLocalFile(d.file_path);
    const ver = verifyDeliverableFile(cur, d.deliverable_id, { statFn: () => stat });
    if (ver.ok) {
      cur = ver.store;
      checked++;
    }
  }
  if (cur !== initial) {
    setShared("itcc.deliverables", cur);
    await store.save("deliverables", cur);
  }
  return { ok: true, checked };
}

export async function updateDeliverableStatusAction(deliverableId, status) {
  const store = makeStore();
  const res = updateDeliverableStatus(getDeliverablesStore(), deliverableId, status);
  if (!res.ok) return res;
  setShared("itcc.deliverables", res.store);
  await store.save("deliverables", res.store);
  if (status === DELIVERABLE_STATUSES.UNDER_REVIEW) {
    await emitQolNotification({
      projectId: res.deliverable.project_id ?? resolveProject(shared("itcc.project")),
      title: `Deliverable Ready for Review: ${res.deliverable.file_name}`,
      summary: `Version ${res.deliverable.version} (${res.deliverable.category}) is Under Review.`,
      type: "deliverable_ready",
      severity: "info",
    });
  }
  return res;
}

export async function removeDeliverableRegistrationAction(deliverableId) {
  const store = makeStore();
  const res = removeDeliverableRegistration(getDeliverablesStore(), deliverableId);
  if (!res.ok) return res;
  setShared("itcc.deliverables", res.store);
  await store.save("deliverables", res.store);
  return res;
}

function resolveDeliverableWorkspace(d) {
  return d?.workspace_id
    ? resolveWorkspace(getWorkspacesStore(), d.workspace_id)
    : getActiveWorkspace();
}

export async function openDeliverableFileAction(deliverableId) {
  const d = (getDeliverablesStore().deliverables ?? []).find((x) => x.deliverable_id === deliverableId);
  if (!d) return { ok: false, error: "Deliverable not found." };
  const ws = resolveDeliverableWorkspace(d);
  if (!isPathWithinWorkspace(d.file_path, ws)) {
    return { ok: false, error: "Blocked: deliverable path is outside workspace boundaries." };
  }
  if (isExecutableDeliverable(d)) {
    return {
      ok: false,
      executableBlocked: true,
      error: `"${d.file_name}" is an executable deliverable. Use [ RUN ] to execute it safely with approval gating.`,
    };
  }
  if (checking()) return { ok: false, error: "Unavailable in check mode." };
  try {
    const escaped = d.file_path.replace(/'/g, "''");
    await exec("pwsh", ["-NoProfile", "-Command", `Start-Process -FilePath '${escaped}'`]);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message ?? "Failed to open file." };
  }
}

export async function openDeliverableFolderAction(deliverableId) {
  const d = (getDeliverablesStore().deliverables ?? []).find((x) => x.deliverable_id === deliverableId);
  if (!d) return { ok: false, error: "Deliverable not found." };
  const ws = resolveDeliverableWorkspace(d);
  if (!isPathWithinWorkspace(d.file_path, ws)) {
    return { ok: false, error: "Blocked: deliverable path is outside workspace boundaries." };
  }
  if (checking()) return { ok: false, error: "Unavailable in check mode." };
  try {
    await exec("explorer.exe", [`/select,${d.file_path}`]);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message ?? "Failed to open folder." };
  }
}

export async function previewDeliverableAction(deliverableId) {
  const d = (getDeliverablesStore().deliverables ?? []).find((x) => x.deliverable_id === deliverableId);
  if (!d) return { ok: false, error: "Deliverable not found." };
  try {
    const text = await readTextFile(d.file_path);
    return { ok: true, preview: String(text ?? "").slice(0, 4000) };
  } catch {
    return { ok: false, error: "Binary or unreadable file for text preview." };
  }
}

export async function exportDeliverableCopyAction(deliverableId) {
  const d = (getDeliverablesStore().deliverables ?? []).find((x) => x.deliverable_id === deliverableId);
  if (!d) return { ok: false, error: "Deliverable not found." };
  const ws = resolveDeliverableWorkspace(d);
  if (!isPathWithinWorkspace(d.file_path, ws)) {
    return { ok: false, error: "Blocked: deliverable path is outside workspace boundaries." };
  }
  if (checking()) return { ok: false, error: "Unavailable in check mode." };
  try {
    const exportPath = `${d.file_path}.export`;
    const escapedSrc = d.file_path.replace(/'/g, "''");
    const escapedDst = exportPath.replace(/'/g, "''");
    await exec("pwsh", ["-NoProfile", "-Command", `Copy-Item -LiteralPath '${escapedSrc}' -Destination '${escapedDst}' -Force`]);
    return { ok: true, exportPath };
  } catch (err) {
    return { ok: false, error: err?.message ?? "Export failed." };
  }
}

export async function runWatchdogScanAction() {
  const store = makeStore();
  const ws = getActiveWorkspace();
  const project = ws?.name ?? resolveProject(shared("itcc.project"));
  const wsId = ws?.workspace_id ?? project;
  const wStore = getWatchdogStore();
  const cfg = getWorkspaceWatchdogConfig(wStore, wsId);

  const tasks = (getTasksStore().tasks ?? []).filter(
    (t) => !t.archived && (t.project_id === project || t.workspace_id === wsId),
  );
  const gitSnap = getLiveGitSnapshot(project);
  const changedFiles = [
    ...(gitSnap?.status?.staged ?? []),
    ...(gitSnap?.status?.unstaged ?? []),
    ...(gitSnap?.status?.untracked ?? []),
  ]
    .map((f) => (typeof f === "string" ? f : f?.path))
    .filter(Boolean);
  const observedFilesByTask = {};
  for (const t of tasks) {
    if (t.status === "in_progress" && changedFiles.length > 0) {
      observedFilesByTask[t.task_id] = changedFiles;
    }
  }

  const worklog = getEffectiveWorklogStore();
  const findings = analyzeTaskWatchdog({
    workspace: ws,
    tasks,
    workItems: worklog.workItems ?? [],
    executions: worklog.executions ?? [],
    pendingApprovals: getApprovalsStore().approvals ?? [],
    roles: getActiveProjectRoles({ projectId: project, onlyEnabled: false }),
    observedFilesByTask,
    config: cfg,
  });

  const merged = mergeWatchdogFindings(wStore, findings, { cooldownMs: cfg.cooldownMs });
  setShared("itcc.watchdog", merged.store);
  await store.save("watchdog", merged.store);

  for (const nf of merged.newlyAdded) {
    await emitQolNotification({
      projectId: project,
      title: `Watchdog (${nf.confidence}): ${nf.task_id}`,
      summary: nf.summary,
      type: "watchdog_deviation",
      severity: nf.confidence === "verified_deviation" ? "warning" : "info",
    });
  }

  return {
    ok: true,
    newlyAdded: merged.newlyAdded,
    totalFindings: merged.store.findings.filter((f) => f.status !== "dismissed").length,
  };
}

export async function dismissWatchdogFindingAction(findingId) {
  const store = makeStore();
  const res = dismissWatchdogFinding(getWatchdogStore(), findingId);
  setShared("itcc.watchdog", res.store);
  await store.save("watchdog", res.store);
  return res;
}

export async function sendWatchdogReminderAction(findingId) {
  const f = (getWatchdogStore().findings ?? []).find((x) => x.finding_id === findingId);
  if (!f) return { ok: false, error: "Finding not found." };
  const rt = getLiveRuntime()[f.agent_id];
  const msg = `[ITCC WATCHDOG REMINDER | task:${f.task_id}] Please stay within assigned task scope. Finding: ${f.summary}`;
  if (rt?.sessionId && !checking()) {
    try {
      await hc(["send", rt.sessionId, msg]);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message ?? "Failed to send reminder." };
    }
  }
  return { ok: false, error: `Agent "${f.agent_id}" is not live.` };
}

export async function notifyCoordinatorWatchdogAction(findingId, scopeReview = false) {
  const f = (getWatchdogStore().findings ?? []).find((x) => x.finding_id === findingId);
  if (!f) return { ok: false, error: "Finding not found." };
  const project = f.project_id ?? resolveProject(shared("itcc.project"));
  const coord = getPrimaryCoordinator(getActiveProjectTeam(project));
  const title = scopeReview ? `Scope Review Requested: ${f.task_id}` : `Watchdog Alert: ${f.task_id}`;
  await emitQolNotification({
    projectId: project,
    title,
    summary: `${f.agent_id}: ${f.summary}`,
    type: "watchdog_escalation",
    severity: "warning",
  });
  const coordRt = coord ? getLiveRuntime()[coord.id] : null;
  if (coordRt?.sessionId && !checking()) {
    try {
      await hc([
        "send",
        coordRt.sessionId,
        `[ITCC ${scopeReview ? "SCOPE_REVIEW" : "WATCHDOG_ALERT"} | task:${f.task_id} | agent:${f.agent_id}] ${f.summary}`,
      ]);
    } catch {}
  }
  return { ok: true };
}

export async function toggleWatchdogEnabledAction() {
  const store = makeStore();
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? resolveProject(shared("itcc.project"));
  const cur = getWorkspaceWatchdogConfig(getWatchdogStore(), wsId);
  const res = updateWorkspaceWatchdogConfig(getWatchdogStore(), wsId, { enabled: !cur.enabled });
  setShared("itcc.watchdog", res.store);
  await store.save("watchdog", res.store);
  return res;
}

// ---------------------------------------------------------------------------
// Project Runner Runtime, Scanning, Security & Command Palette (ITCC-018)
// ---------------------------------------------------------------------------

const RUNNER_EXCLUDED_DIR_RX = /(?:^|[\\/])(node_modules|\.git|target|dist|build|\.venv|venv|vendor|__pycache__|\.gradle|bin|obj)(?:[\\/]|$)/i;
const RUNNER_CONFIG_FILES = new Set([
  "package.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
  "build.gradle",
  "build.gradle.kts",
  "gradlew",
  "gradlew.bat",
  "pom.xml",
  "pyproject.toml",
  "uv.lock",
  "cargo.toml",
  "go.mod",
  "launch.json",
]);

function isCandidateRunnerFile(relPath) {
  const norm = String(relPath ?? "").replace(/\\/g, "/");
  if (!norm || RUNNER_EXCLUDED_DIR_RX.test(norm)) return false;
  const base = norm.split("/").pop()?.toLowerCase() ?? "";
  return RUNNER_CONFIG_FILES.has(base) || base.endsWith(".csproj") || norm.toLowerCase().endsWith(".vscode/launch.json");
}

async function collectWorkspaceRunnerFiles(ws, { execFn = exec, readFileFn = readTextFile, platform = win()?.platform ?? "windows" } = {}) {
  const files = {};
  const rootDir = String(ws?.root_dir ?? "").trim();
  const dirsToScan = [];
  if (rootDir) dirsToScan.push({ dir: rootDir, prefix: "" });
  for (const cmp of ws?.components ?? []) {
    if (cmp?.archived || !cmp?.working_dir) continue;
    const cDir = String(cmp.working_dir).trim();
    if (!cDir || cDir === rootDir) continue;
    const normRoot = rootDir.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const normCmp = cDir.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    if (!normRoot || !normCmp.startsWith(`${normRoot}/`)) {
      dirsToScan.push({ dir: cDir, prefix: cmp.component_id ? `${cmp.component_id}/` : "" });
    }
  }

  for (const { dir, prefix } of dirsToScan) {
    let relPaths = [];
    if (!checking() && execFn) {
      try {
        if (platform === "windows") {
          const esc = dir.replace(/'/g, "''");
          const ps = `Get-ChildItem -LiteralPath '${esc}' -Recurse -File -Depth 3 -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\\\(node_modules|\\.git|target|dist|build|\\.venv|venv|vendor|__pycache__|\\.gradle|bin|obj)(\\\\|$)' } | ForEach-Object { $_.FullName.Substring('${esc}'.TrimEnd('\\').Length).TrimStart('\\') }`;
          const res = await execFn("pwsh", ["-NoProfile", "-NonInteractive", "-Command", ps], { timeout: 10000 });
          if (res?.code === 0 && res.stdout) {
            relPaths = res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          }
        } else {
          const res = await execFn("find", [
            dir,
            "-maxdepth",
            "4",
            "-type",
            "f",
            "-not",
            "-path",
            "*/node_modules/*",
            "-not",
            "-path",
            "*/.git/*",
            "-not",
            "-path",
            "*/target/*",
            "-not",
            "-path",
            "*/dist/*",
            "-not",
            "-path",
            "*/build/*",
          ], { timeout: 10000 });
          if (res?.code === 0 && res.stdout) {
            const baseLen = dir.replace(/\/+$/, "").length;
            relPaths = res.stdout
              .split(/\r?\n/)
              .map((s) => s.trim().slice(baseLen).replace(/^\/+/, ""))
              .filter(Boolean);
          }
        }
      } catch {}
    }

    const candidates = relPaths.filter(isCandidateRunnerFile);
    for (const rel of candidates) {
      const full = dir.includes("\\")
        ? `${dir.replace(/[\\/]+$/, "")}\\${rel.replace(/\//g, "\\")}`
        : `${dir.replace(/[\\/]+$/, "")}/${rel.replace(/\\/g, "/")}`;
      try {
        const text = await readFileFn(full);
        if (typeof text === "string") {
          files[`${prefix}${rel.replace(/\\/g, "/")}`] = text;
        }
      } catch {}
    }
  }
  return files;
}

export async function scanWorkspaceRunnersAction(wsId = null, deps = {}) {
  const ws = wsId ? resolveWorkspace(getWorkspacesStore(), wsId) : getActiveWorkspace();
  if (!ws) return { ok: false, error: "No active workspace found." };
  const files = deps.files ?? (await collectWorkspaceRunnerFiles(ws, deps));
  const detected = detectWorkspaceRunners({
    workspace: ws,
    files,
    components: (ws.components ?? []).filter((c) => !c.archived),
  });
  const store = getRunnersStore();
  const existingWsRunners = (store.runners ?? []).filter(
    (r) => r.workspace_id === ws.workspace_id || r.project_id === ws.name,
  );
  const otherRunners = (store.runners ?? []).filter(
    (r) => r.workspace_id !== ws.workspace_id && r.project_id !== ws.name,
  );
  const mergedWs = mergeDetectedRunners(existingWsRunners, detected);
  const nextStore = {
    ...store,
    updatedAt: new Date().toISOString(),
    runners: [...mergedWs, ...otherRunners],
  };
  await saveRunnersStore(nextStore);
  if (!checking()) {
    try {
      notify("Project Runner", `Scanned ${ws.name}: ${mergedWs.length} runner(s)`);
    } catch {}
  }
  return { ok: true, workspace: ws, runners: mergedWs, detectedCount: detected.length, store: nextStore };
}

export async function createManualRunnerAction(input) {
  const ws = input?.workspace_id
    ? resolveWorkspace(getWorkspacesStore(), input.workspace_id)
    : getActiveWorkspace();
  const enriched = {
    ...input,
    workspace_id: input?.workspace_id ?? ws?.workspace_id ?? null,
    project_id: input?.project_id ?? ws?.name ?? getCurrentProjectName(),
    working_dir: input?.working_dir || ws?.root_dir || ".",
  };
  const res = createManualRunner(getRunnersStore(), enriched);
  if (!res.ok) return res;
  await saveRunnersStore(res.store);
  return res;
}

export async function updateRunnerAction(runnerId, patch) {
  const res = updateRunner(getRunnersStore(), runnerId, patch);
  if (!res.ok) return res;
  await saveRunnersStore(res.store);
  return res;
}

export async function duplicateRunnerAction(runnerId) {
  const res = duplicateRunner(getRunnersStore(), runnerId);
  if (!res.ok) return res;
  await saveRunnersStore(res.store);
  return res;
}

export async function deleteRunnerAction(runnerId, opts = {}) {
  const rt = getRunnerRuntime(runnerId);
  if (rt.status === RUNNER_STATUSES.RUNNING || rt.status === RUNNER_STATUSES.STARTING) {
    await stopRunnerAction(runnerId, opts);
  }
  const res = deleteRunner(getRunnersStore(), runnerId);
  if (!res.ok) return res;
  await saveRunnersStore(res.store);
  const curRtMap = { ...getRunnerRuntimeMap() };
  delete curRtMap[runnerId];
  setShared("itcc.runnerRuntime", curRtMap);
  return res;
}

export async function toggleRunnerEnabledAction(runnerId, enabled = null) {
  const res = toggleRunnerEnabled(getRunnersStore(), runnerId, enabled);
  if (!res.ok) return res;
  await saveRunnersStore(res.store);
  return res;
}

export async function resetRunnerToDetectedAction(runnerId, deps = {}) {
  const store = getRunnersStore();
  const runner = (store.runners ?? []).find((r) => r.runner_id === runnerId);
  if (!runner) return { ok: false, error: `Runner ${runnerId} not found.` };
  const ws = runner.workspace_id
    ? resolveWorkspace(getWorkspacesStore(), runner.workspace_id)
    : getActiveWorkspace();
  if (!ws) return { ok: false, error: "Workspace not found for runner." };
  const files = deps.files ?? (await collectWorkspaceRunnerFiles(ws, deps));
  const detected = detectWorkspaceRunners({
    workspace: ws,
    files,
    components: (ws.components ?? []).filter((c) => !c.archived),
  });
  const match = detected.find(
    (d) =>
      (runner.detected_signature && d.detected_signature === runner.detected_signature) ||
      (runner.source_file && d.source_file === runner.source_file && (d.component_id ?? null) === (runner.component_id ?? null)),
  );
  if (!match) {
    return { ok: false, error: "Original auto-detected configuration was not found in workspace." };
  }
  const reset = resetRunnerToDetected(runner, match);
  const nextStore = {
    ...store,
    updatedAt: new Date().toISOString(),
    runners: (store.runners ?? []).map((r) => (r.runner_id === runnerId ? reset : r)),
  };
  await saveRunnersStore(nextStore);
  return { ok: true, runner: reset, store: nextStore };
}

export async function listListeningPortsAction({ execFn = exec, platform = win()?.platform ?? "windows" } = {}) {
  if (checking() && execFn === exec) return [];
  try {
    const res =
      platform === "windows"
        ? await execFn("netstat", ["-ano"], { timeout: 5000 })
        : await execFn("ss", ["-tulpn"], { timeout: 5000 });
    if (res?.code === 0 && res.stdout) {
      return parseListeningPortsOutput(res.stdout);
    }
  } catch {}
  return [];
}

function findRunnerTerminal(runnerId, rt, terminalsList = []) {
  return (
    (terminalsList ?? []).find(
      (t) =>
        t?.labels?.["itcc.runner"] === runnerId ||
        (rt?.terminal_address && t?.address === rt.terminal_address),
    ) ?? null
  );
}

function makeRunnerSessionName(runner) {
  const slug = String(runner?.name ?? runner?.runner_id ?? "app")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 18) || "app";
  const suffix = Date.now().toString(36).slice(-4);
  return `runner-${slug}-${suffix}`.slice(0, 32);
}

async function ensureRunnerApprovalGate(
  runner,
  workspace,
  validation,
  { actionLabel = "run", deliverableId = null } = {},
) {
  const wsId = workspace?.workspace_id ?? runner.workspace_id ?? "default";
  const projectId = workspace?.name ?? runner.project_id ?? getCurrentProjectName();
  const cmdStr = `${runner.executable} ${(runner.args ?? []).join(" ")}`.trim();
  const effectiveWorkingDir = String(runner.working_dir || workspace?.root_dir || "").trim() || "Unavailable";
  const outOfBounds =
    Boolean(workspace && runner.working_dir && !isPathWithinWorkspace(runner.working_dir, workspace)) ||
    (validation?.errors ?? []).some((e) => /outside active workspace boundaries/i.test(e));
  const riskLevel = validation?.riskClassification?.risk_level ?? "low";
  const isHighOrCrit = riskLevel === "high" || riskLevel === "critical";
  const needsGate = Boolean(validation?.requiresApproval || isHighOrCrit || outOfBounds || actionLabel === "deliverable");

  const expectedFp = computeActionFingerprint({
    category: "sensitive_command",
    requested_action: `Execute ${cmdStr}`,
    command_details: null,
    requested_scope: projectId,
    session_id: null,
    task_id: deliverableId,
  });

  const approvals = getApprovalsStore().approvals ?? [];
  const approvedRecord = approvals.find(
    (a) =>
      a.status === APPROVAL_STATES.APPROVED &&
      (a.workspace_id === wsId || a.project_id === projectId) &&
      (a.action_fingerprint === expectedFp ||
        (a.requested_operation === cmdStr && a.working_directory === effectiveWorkingDir)),
  );

  // Always record command audit via Security Center
  const secRec = recordCommandAudit(getSecurityStore(), {
    workspaceId: wsId,
    agentId: "project-runner",
    taskId: deliverableId,
    classification: validation?.riskClassification ?? {
      command: cmdStr,
      risk_level: riskLevel,
      enforcement_scope: "itcc_controlled",
      requires_approval: needsGate,
      reasons: [],
    },
    approved: Boolean(approvedRecord),
  });
  await saveSecurityStore(secRec.store);

  if (!needsGate) return { ok: true };
  if (approvedRecord) return { ok: true, approval: approvedRecord };

  const aprReq = createApprovalRequest(getApprovalsStore(), {
    project_id: projectId,
    workspace_id: wsId,
    component_id: runner.component_id ?? null,
    task_id: deliverableId,
    requesting_agent_id: "project-runner",
    category: "sensitive_command",
    governance_type: GOVERNANCE_TYPES.PLATFORM_WORKFLOW,
    request_type: REQUEST_TYPES.SECURITY_APPROVAL,
    title: `Runner Approval: ${runner.name}`,
    requested_action: `Execute ${cmdStr}`,
    requested_operation: cmdStr,
    command_arguments: (runner.args ?? []).join(" ") || "Unavailable",
    working_directory: effectiveWorkingDir,
    description: `Runner "${runner.name}" requires explicit approval (${riskLevel} risk).`,
  });
  await saveApprovals(aprReq.store);
  return {
    ok: false,
    requiresApproval: true,
    approval: aprReq.approval,
    error: `Approval required before running "${runner.name}". Approve request ${aprReq.approval.approval_id} in Approval Center.`,
  };
}

export async function startRunnerAction(runnerId, opts = {}) {
  const store = getRunnersStore();
  const runner = (store.runners ?? []).find((r) => r.runner_id === runnerId);
  if (!runner) return { ok: false, error: `Runner ${runnerId} not found.` };
  if (!runner.enabled && !opts.force) {
    return { ok: false, error: `Runner "${runner.name}" is disabled.` };
  }

  const curRt = getRunnerRuntime(runnerId);
  if (curRt.status === RUNNER_STATUSES.STARTING || curRt.status === RUNNER_STATUSES.RUNNING) {
    return {
      ok: false,
      duplicate: true,
      terminal_address: curRt.terminal_address,
      error: `Runner "${runner.name}" is already ${curRt.status}.`,
    };
  }

  const ws = runner.workspace_id
    ? resolveWorkspace(getWorkspacesStore(), runner.workspace_id)
    : getActiveWorkspace();
  const wsId = ws?.workspace_id ?? runner.workspace_id ?? runner.project_id ?? "default";
  const effectiveWorkingDir = String(runner.working_dir || ws?.root_dir || "").trim();
  const effectiveRunner = effectiveWorkingDir && !runner.working_dir
    ? { ...runner, working_dir: effectiveWorkingDir }
    : runner;
  const secPolicy = resolveEffectiveSecurityPolicy(getSecurityStore(), {
    workspaceId: wsId,
    componentId: runner.component_id ?? null,
  });
  const validation = validateRunnerConfig(effectiveRunner, ws, secPolicy);
  if (!validation.ok) {
    const errMsg = validation.errors.join(" ");
    setRunnerRuntime(runnerId, appendRunnerLog({ ...curRt, status: RUNNER_STATUSES.FAILED, error: errMsg }, { stream: "stderr", text: errMsg }));
    return { ok: false, error: errMsg, validation };
  }

  const gate = await ensureRunnerApprovalGate(effectiveRunner, ws, validation, {
    actionLabel: opts.actionLabel ?? "run",
    deliverableId: opts.deliverableId ?? null,
  });
  if (!gate.ok) return gate;

  const execFn = opts.execFn ?? exec;
  const hcFn = opts.hcFn ?? hc;
  const platform = opts.platform ?? win()?.platform ?? "windows";

  if (runner.expected_port && !opts.ignorePortConflict) {
    const listening = await listListeningPortsAction({ execFn, platform });
    const conflict = detectPortConflict(runner.expected_port, listening, curRt.pid);
    if (conflict.conflict) {
      const msg = `Port ${runner.expected_port} is already in use by PID ${conflict.occupiedByPid ?? "unknown"}.`;
      const nextRt = appendRunnerLog(
        { ...curRt, port_conflict: conflict, port_status: "conflict", error: msg },
        { stream: "stderr", text: msg },
      );
      setRunnerRuntime(runnerId, nextRt);
      return { ok: false, portConflict: conflict, error: msg };
    }
  }

  if (checking() && hcFn === hc) {
    return { ok: false, error: "Runner launch unavailable in check mode." };
  }

  const sessionName = makeRunnerSessionName(runner);
  // Note: `hc run --help` does not expose an `--env` flag; working directory is enforced via `--cwd`.
  const hcArgs = [
    "run",
    "--json",
    "--bg",
    "--keep",
    "--outlive-parent",
    "--name",
    sessionName,
    "--label",
    `itcc.runner=${runnerId}`,
    "--label",
    `itcc.workspace=${wsId}`,
  ];
  if (effectiveWorkingDir) {
    hcArgs.push("--cwd", effectiveWorkingDir);
  }
  hcArgs.push("--", runner.executable, ...(runner.args ?? []));

  const startedAt = new Date().toISOString();
  setRunnerRuntime(runnerId, {
    ...curRt,
    status: RUNNER_STATUSES.STARTING,
    started_at: startedAt,
    ended_at: null,
    exit_code: null,
    error: null,
    port_conflict: null,
  });

  try {
    const launchRes = await hcFn(hcArgs);
    if (!launchRes || launchRes.code !== 0) {
      const errText = redactSensitive((launchRes?.stderr || launchRes?.stdout || "Failed to launch runner.").trim());
      const failRt = appendRunnerLog(
        { ...getRunnerRuntime(runnerId), status: RUNNER_STATUSES.FAILED, ended_at: new Date().toISOString(), error: errText },
        { stream: "stderr", text: errText },
      );
      setRunnerRuntime(runnerId, failRt);
      return { ok: false, error: errText };
    }

    let parsed = null;
    try {
      parsed = JSON.parse(String(launchRes.stdout ?? "").trim());
    } catch {}
    const addr = parsed?.address ?? parsed?.terminal ?? sessionName;
    const pid = Number.isFinite(Number(parsed?.pid)) ? Number(parsed.pid) : null;
    let nextRt = appendRunnerLog(
      {
        ...getRunnerRuntime(runnerId),
        status: RUNNER_STATUSES.RUNNING,
        terminal_address: addr,
        pid,
        started_at: startedAt,
        error: null,
      },
      { stream: "stdout", text: `Started ${runner.name} (${runner.executable} ${(runner.args ?? []).join(" ")}) -> ${addr}` },
    );
    setRunnerRuntime(runnerId, nextRt);
    return { ok: true, terminal_address: addr, pid, runtime: nextRt };
  } catch (err) {
    const errText = redactSensitive(err?.message ?? String(err));
    const failRt = appendRunnerLog(
      { ...getRunnerRuntime(runnerId), status: RUNNER_STATUSES.FAILED, ended_at: new Date().toISOString(), error: errText },
      { stream: "stderr", text: errText },
    );
    setRunnerRuntime(runnerId, failRt);
    return { ok: false, error: errText };
  }
}

export async function syncRunnerRuntimesAction(deps = {}) {
  const terminalsFn = deps.terminalsFn ?? terminals;
  const rowsReader = deps.rowsReader ?? terminalRows;
  const execFn = deps.execFn ?? exec;
  const platform = deps.platform ?? win()?.platform ?? "windows";

  const runners = getRunnersStore().runners ?? [];
  const termList = terminalsFn ? terminalsFn() ?? [] : [];
  const listening = await listListeningPortsAction({ execFn, platform });

  for (const runner of runners) {
    const curRt = getRunnerRuntime(runner.runner_id);
    const term = findRunnerTerminal(runner.runner_id, curRt, termList);
    if (!term) continue;

    const snippet = readTerminalSnippet(term.address, rowsReader);
    let nextRt = {
      ...curRt,
      terminal_address: term.address ?? curRt.terminal_address,
      pid: Number.isFinite(Number(term.pid)) ? Number(term.pid) : curRt.pid,
    };

    if (snippet) {
      const lastText = nextRt.logs?.[nextRt.logs.length - 1]?.text ?? "";
      if (snippet !== lastText) {
        nextRt = appendRunnerLog(nextRt, { stream: "stdout", text: snippet });
      }
      const outPort = extractPortFromOutput(snippet);
      if (outPort) nextRt.detected_port = outPort;
    }

    const checkPort = nextRt.detected_port ?? runner.expected_port;
    if (checkPort) {
      const conflict = detectPortConflict(checkPort, listening, nextRt.pid);
      nextRt.port_status = conflict.status;
      nextRt.port_conflict = conflict.conflict ? conflict : null;
    }

    if (term.state === "live") {
      nextRt.status = RUNNER_STATUSES.RUNNING;
    } else if (term.state === "finished") {
      const exitCode = Number.isFinite(Number(term.exit_code)) ? Number(term.exit_code) : 0;
      nextRt.exit_code = exitCode;
      nextRt.ended_at = nextRt.ended_at ?? new Date().toISOString();
      nextRt.status = exitCode === 0 ? RUNNER_STATUSES.EXITED : RUNNER_STATUSES.FAILED;
      if (exitCode !== 0 && !nextRt.error) {
        nextRt.error = `Process exited with code ${exitCode}.`;
      }
    }
    setRunnerRuntime(runner.runner_id, nextRt);
  }
  return { ok: true, runtimes: getRunnerRuntimeMap() };
}

export async function stopRunnerAction(runnerId, opts = {}) {
  const hcFn = opts.hcFn ?? hc;
  const terminalsFn = opts.terminalsFn ?? terminals;
  const curRt = getRunnerRuntime(runnerId);
  const termList = terminalsFn ? terminalsFn() ?? [] : [];
  const ownedTerm = findRunnerTerminal(runnerId, curRt, termList);
  const addr = ownedTerm?.address ?? curRt.terminal_address;

  if (!addr) {
    setRunnerRuntime(runnerId, { ...curRt, status: RUNNER_STATUSES.STOPPED, ended_at: new Date().toISOString() });
    return { ok: true, alreadyStopped: true };
  }
  if (ownedTerm?.labels?.["itcc.role"]) {
    return { ok: false, error: "Refusing to stop terminal owned by an AI agent role." };
  }

  if (checking() && hcFn === hc) {
    return { ok: false, error: "Unavailable in check mode." };
  }

  try {
    await hcFn(["kill", addr]);
    await hcFn(["rm", addr]).catch(() => {});
    const stoppedRt = appendRunnerLog(
      { ...curRt, status: RUNNER_STATUSES.STOPPED, terminal_address: null, ended_at: new Date().toISOString() },
      { stream: "stdout", text: `Stopped runner terminal ${addr}` },
    );
    setRunnerRuntime(runnerId, stoppedRt);
    return { ok: true, stoppedAddress: addr };
  } catch (err) {
    const errText = redactSensitive(err?.message ?? String(err));
    setRunnerRuntime(runnerId, appendRunnerLog({ ...curRt, error: errText }, { stream: "stderr", text: errText }));
    return { ok: false, error: errText };
  }
}

export async function restartRunnerAction(runnerId, opts = {}) {
  const curRt = getRunnerRuntime(runnerId);
  if (curRt.status === RUNNER_STATUSES.RUNNING || curRt.status === RUNNER_STATUSES.STARTING) {
    const stopRes = await stopRunnerAction(runnerId, opts);
    if (!stopRes.ok) return stopRes;
  }
  return startRunnerAction(runnerId, opts);
}

export async function startMultipleRunnersAction(runnerIds = null, opts = {}) {
  const wsRunners = getWorkspaceRunners(opts.workspaceId ?? null);
  const order = resolveStartupOrder(wsRunners, runnerIds);
  if (!order.ok) return order;

  const started = [];
  const skipped = [];
  for (const r of order.ordered) {
    const rt = getRunnerRuntime(r.runner_id);
    if (rt.status === RUNNER_STATUSES.RUNNING || rt.status === RUNNER_STATUSES.STARTING) {
      skipped.push(r.runner_id);
      continue;
    }
    const res = await startRunnerAction(r.runner_id, opts);
    if (!res.ok) {
      return { ok: false, error: res.error, failedRunnerId: r.runner_id, started, skipped };
    }
    started.push(r.runner_id);
  }
  return { ok: true, orderIds: order.orderIds, started, skipped };
}

export function focusRunnerTerminalAction(runnerId, { runFn = run, terminalsFn = terminals, panesFn = panes } = {}) {
  const curRt = getRunnerRuntime(runnerId);
  const term = findRunnerTerminal(runnerId, curRt, terminalsFn ? terminalsFn() : []);
  const addr = term?.address ?? curRt.terminal_address;
  if (!addr || !runFn || checking()) return { ok: false, error: "No live runner terminal to focus." };
  const pane = (panesFn ? panesFn() : []).find((p) => p.terminal === addr);
  if (pane?.pane) {
    runFn("pane.focus", { pane: pane.pane });
  } else {
    runFn("terminal.keep", { terminal: addr, place: "tab" });
  }
  return { ok: true, terminal_address: addr };
}

export async function openRunnerUrlAction(runnerId, { execFn = exec, platform = win()?.platform ?? "windows" } = {}) {
  const runner = (getRunnersStore().runners ?? []).find((r) => r.runner_id === runnerId);
  const rt = getRunnerRuntime(runnerId);
  const port = rt.detected_port ?? runner?.expected_port;
  if (!port) return { ok: false, error: "No active port detected for runner." };
  if (rt.status !== RUNNER_STATUSES.RUNNING && rt.port_status !== "listening_owned") {
    return { ok: false, error: `Runner is not active (status: ${rt.status}).` };
  }
  const url = `http://localhost:${port}`;
  if (checking() && execFn === exec) return { ok: false, error: "Unavailable in check mode." };
  try {
    if (platform === "windows") {
      await execFn("pwsh", ["-NoProfile", "-Command", `Start-Process '${url}'`]);
    } else if (platform === "darwin") {
      await execFn("open", [url]);
    } else {
      await execFn("xdg-open", [url]);
    }
    return { ok: true, url };
  } catch (err) {
    return { ok: false, error: redactSensitive(err?.message ?? String(err)) };
  }
}

export async function runExecutableDeliverableAction(deliverableId, { confirmed = false, ...opts } = {}) {
  const d = (getDeliverablesStore().deliverables ?? []).find((x) => x.deliverable_id === deliverableId);
  if (!d) return { ok: false, error: "Deliverable not found." };
  if (d.status === "missing") return { ok: false, error: "Deliverable file is missing on disk." };
  if (!isExecutableDeliverable(d)) {
    return { ok: false, error: "Deliverable is not an executable file." };
  }

  const ws = resolveDeliverableWorkspace(d);
  if (!isPathWithinWorkspace(d.file_path, ws)) {
    return { ok: false, error: "Blocked: deliverable path is outside workspace boundaries." };
  }

  const built = buildDeliverableRunnerSpec(d, ws);
  if (!built.ok) return built;

  const spec = built.runnerSpec;
  const wsId = ws?.workspace_id ?? d.workspace_id ?? "default";
  const secPolicy = resolveEffectiveSecurityPolicy(getSecurityStore(), {
    workspaceId: wsId,
    componentId: d.component_id ?? null,
  });
  const validation = validateRunnerConfig(spec, ws, secPolicy);
  if (!validation.ok) {
    return { ok: false, error: validation.errors.join(" "), validation };
  }

  const gate = await ensureRunnerApprovalGate(spec, ws, validation, {
    actionLabel: "deliverable",
    deliverableId: d.deliverable_id,
  });
  if (!gate.ok) {
    return {
      ...gate,
      requiresConfirmation: !confirmed,
      runnerSpec: spec,
    };
  }
  if (!confirmed) {
    return {
      ok: false,
      requiresConfirmation: true,
      requiresApproval: false,
      approval: gate.approval,
      runnerSpec: spec,
      error: `Explicit confirmation required before executing deliverable "${d.file_name}".`,
    };
  }

  const hcFn = opts.hcFn ?? hc;
  if (checking() && hcFn === hc) {
    return { ok: false, error: "Unavailable in check mode." };
  }

  const tempId = `deliv-${d.deliverable_id}`;
  const sessionName = makeRunnerSessionName({ name: d.file_name, runner_id: tempId });
  const effectiveWorkingDir = String(spec.working_dir || ws?.root_dir || "").trim();
  const hcArgs = [
    "run",
    "--json",
    "--bg",
    "--keep",
    "--outlive-parent",
    "--name",
    sessionName,
    "--label",
    `itcc.runner=${tempId}`,
    "--label",
    `itcc.workspace=${wsId}`,
  ];
  if (effectiveWorkingDir) {
    hcArgs.push("--cwd", effectiveWorkingDir);
  }
  hcArgs.push("--", spec.executable, ...(spec.args ?? []));
  const launchRes = await hcFn(hcArgs);
  if (!launchRes || launchRes.code !== 0) {
    return { ok: false, error: redactSensitive((launchRes?.stderr || launchRes?.stdout || "Failed to run deliverable.").trim()) };
  }
  return { ok: true, runnerSpec: spec, sessionName };
}

export async function executeRunnerCommandAction(cmd, opts = {}) {
  if (!cmd?.actionType) return { ok: false, error: "Invalid command." };
  switch (cmd.actionType) {
    case "scan-workspace-runners":
      return scanWorkspaceRunnersAction(cmd.payload?.workspaceId ?? null, opts);
    case "open-add-runner":
      setShared("itcc.nav", "project-runner");
      setShared("itcc.runnerModal", "add");
      return { ok: true, nav: "project-runner" };
    case "run-project-runner":
      return startRunnerAction(cmd.payload?.runnerId, opts);
    case "stop-project-runner":
      return stopRunnerAction(cmd.payload?.runnerId, opts);
    case "restart-project-runner":
      return restartRunnerAction(cmd.payload?.runnerId, opts);
    case "view-runner-logs":
      setShared("itcc.nav", "project-runner");
      if (cmd.payload?.runnerId) setShared("itcc.selectedRunnerId", cmd.payload.runnerId);
      setShared("itcc.runnerTab", "logs");
      return { ok: true, nav: "project-runner", runnerId: cmd.payload?.runnerId ?? null };
    default:
      return { ok: false, error: `Unsupported runner command: ${cmd.actionType}` };
  }
}
