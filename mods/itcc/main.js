// IT Command Center — MVP 2: Agent Orchestration & Activity Tracking.
// Preserves the approved MVP 1 Soft Retro Terminal + Pixel Comic visual foundation.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, TextareaState } from "gpui-base";
import {
  props,
  shared,
  setShared,
  run,
  openOverlay,
  nextCommand,
  terminals,
  window as win,
  checking,
} from "herdr";
import {
  C,
  STATUS_COLORS,
  PRIORITY_COLORS,
  sectionBadge,
  columnHeader,
  retroButton,
  pixelAvatar,
  panelBox,
  cardBox,
  themedBorder,
  chalkDivider,
  mockTag,
  THEMES,
  THEME_ORDER,
  THEME_STYLES,
  THEME_STYLE_ORDER,
  APPEARANCE_PRESETS,
  TEXT_SIZE_PRESETS,
  TEXT_SIZE_ORDER,
  uiTextSize,
  DEFAULT_APPEARANCE,
  getThemeTokens,
  getAppearanceSettings,
  updateAppearanceSetting,
  uiFontSize,
  uiGap,
  evidenceBadge,
  statusDot,
  chalkBorderOr,
} from "./ui.js";
import { NAV_ITEMS, DEFAULT_PROJECTS } from "./nav.js";
import {
  normalizeNav,
  normalizeAgentTab,
  cycleValue,
  resolveProject,
  resolveBranch,
  commandToNav,
} from "./state.js";
import { STATUS_DISPLAY } from "./runtime.js";
import { ACTIVITY_TYPES, filterActivities, formatActivityTime } from "./activity.js";
import { getProvider } from "./providers.js";
import {
  getConfigStore,
  getActiveWorkspace,
  saveAppearanceAction,
  getActiveProjectTeam,
  getActiveProjectRoles,
  getActivityStore,
  getOrchestrationStore,
  getEffectiveWorklogStore,
  getTasksStore,
  getMessagesStore,
  getNotificationsStore,
  getApprovalsStore,
  getSkillsStore,
  getMemoryStore,
  getInstallMeta,
  getEfficiencySettings,
  saveEfficiencySettingsAction,
  APP_VERSION,
  getLiveGitSnapshot,
  getLiveRuntime,
  hydrateStores,
  refreshExternalStores,
  refreshGitAndCicdAction,
  refreshGitLiveSnapshotAction,
  syncRuntimeTransitions,
  launchRole,
  launchAllRolesAction,
  stopRole,
  stopAllRolesAction,
  focusRole,
  toggleRoleEnabled,
  decideApproval,
  decideCentralApprovalAction,
  focusApprovalTerminalAction,
  getWorkspaceHealthSnapshot,
  getHealthStore,
  getSchedulerStore,
  refreshAgentHealthAction,
  executeIncidentRecoveryAction,
  toggleAgentMonitoringAction,
} from "./controller.js";
import { summarizeScheduler } from "./scheduler-service.js";
import { getUnreadMessageCount } from "./message-service.js";
import { getUnreadNotificationCount } from "./notification-service.js";
import {
  getPendingApprovalCount,
  APPROVAL_STATES,
  REQUEST_TYPE_LABELS,
  getWaitingDurationMs,
  formatWaitingDuration,
  supportsDirectApproval,
  sortApprovalsForQueue,
} from "./approval-service.js";
import { filterRecords } from "./work-history.js";
import { scopeRecordsToWorkspace } from "./workspace-service.js";
import {
  renderHistoryViewTabs,
  renderWorkHistoryList,
  renderConversationHistoryList,
  renderExecutionHistoryList,
} from "./history-views.js";
import { renderAgentDetailView } from "./detail.js";
import { renderKanbanBoard } from "./kanban.js";
import { renderCreateTaskModal, renderTaskDetailModal } from "./task-detail.js";
import { renderTeamManagementModal } from "./team-modal.js";
import { renderInboxView as renderLiveInboxView } from "./inbox-view.js";
import { renderNotificationsModal } from "./notifications-view.js";
import { renderApprovalsView as renderLiveApprovalsView } from "./approvals-view.js";
import { renderPullRequestsView as renderLivePrView } from "./pr-view.js";
import { renderCicdView as renderLiveCicdView } from "./cicd-view.js";
import { renderWorkspaceManagerModal } from "./workspace-modal.js";
import { renderKnowledgeView } from "./knowledge-view.js";
import { renderSecurityView } from "./security-view.js";
import { renderCommandPaletteModal } from "./command-palette-modal.js";
import { renderAgentPresetsModal } from "./preset-modal.js";
import { renderScratchpadView } from "./scratchpad-view.js";
import { renderConsultationModal } from "./consultation-modal.js";
import { renderDeliverablesView } from "./deliverables-view.js";
import { renderProjectRunnerView } from "./project-runner-view.js";
import { renderWatchdogModal } from "./watchdog-view.js";
import { EXECUTION_MODES, computeAdaptivePollIntervalMs } from "./execution-efficiency-service.js";
import { renderIncidentDetailModal } from "./incident-modal.js";
import { renderWorkflowManagerModal } from "./workflow-modal.js";
import { renderCodeIntelModal } from "./code-intel-modal.js";
import { renderAnalyticsModal } from "./analytics-modal.js";
import { renderRecoveryCenterModal } from "./recovery-modal.js";
import { HEALTH_STATUSES, ACTIVE_INCIDENT_STATES } from "./health-service.js";
import {
  renderSkillDetailModal,
  renderMemoryDetailModal,
  renderSkillCreateModal,
  renderMemoryCreateModal,
} from "./knowledge-modals.js";

export default class ItCommandCenter extends View {
  init(_props, cx) {
    const part = props()?.part ?? "main";
    this.prevRuntime = null;
    this.syncing = false;
    this.overviewHistoryView = "work";
    this.expandedWorkId = null;
    this.globalFilters = {
      project_id: "all",
      agent_id: "all",
      task_id: "all",
      event_type: "all",
      execution_status: "all",
      date: "all",
    };

    if (part === "detail") {
      const team = getActiveProjectTeam();
      const roles = team.roles ?? [];
      const roleId = props()?.role ?? team.primary_coordinator_id ?? roles[0]?.id;
      const role = roles.find((r) => r.id === roleId) ?? roles[0] ?? null;
      this.detailTab = props()?.tab ?? "overview";
      this.detailBanner = null;
      this.confirmStop = false;
      this.historyFilters = {
        event_type: "all",
        execution_status: "all",
        date: "all",
        task_id: "all",
      };
      this.configDraft = role
        ? { ...role, args: [...(role.args ?? [])], permissions: { ...(role.permissions ?? {}) } }
        : null;
      this.taskInput = InputState.new({
        value: "",
        placeholder: !role
          ? "No roles configured..."
          : role.id === "tech-leader"
            ? "Describe a requirement for Tech Leader..."
            : `Describe a scoped task for ${role.name}...`,
      });
      this.cmdInput = InputState.new({ value: role?.command ?? "" });
      this.argsInput = InputState.new({ value: (role?.args ?? []).join(" ") });
      this.modelInput = InputState.new({ value: role?.model ?? "default" });
      this.cwdInput = InputState.new({ value: role?.cwd ?? "" });
      return;
    }

    if (part === "task-create") {
      this.taskBanner = null;
      this.newTaskDraft = {
        priority: "P2",
        task_type: "feature",
        assigned_agent: "programmer",
        reviewer: "qa-reviewer",
        status: "todo",
      };
      this.ctTitleInput = InputState.new({ value: "", placeholder: "Short task title..." });
      this.ctDescInput = TextareaState.new({
        value: "",
        placeholder: "Requirement / objective...",
        rows: 4,
      });
      this.ctCriteriaInput = InputState.new({ value: "", placeholder: "Criteria 1; Criteria 2" });
      return;
    }

    if (part === "team-mgmt") {
      const team = getActiveProjectTeam(props()?.project ?? null);
      this.teamTab = "roster";
      this.teamBanner = null;
      this.editingRoleId = null;
      this.showArchivedRoles = false;
      this.archiveConfirmRole = null;
      this.archiveReassignTo = null;
      this.roleDraft = {
        provider: "agy",
        avatar: "security-engineer",
        activation_policy: "on_demand",
        max_concurrent_instances: 1,
        reports_to: team.primary_coordinator_id ?? "product-owner",
      };
      this.rmNameInput = InputState.new({ value: "", placeholder: "e.g. Security Engineer" });
      this.rmIdInput = InputState.new({ value: "", placeholder: "e.g. security-engineer" });
      this.rmDescInput = TextareaState.new({ value: "", placeholder: "Role description...", rows: 3 });
      this.rmCapsInput = TextareaState.new({ value: "", placeholder: "security, audit, owasp", rows: 2 });
      this.rmRespInput = TextareaState.new({ value: "", placeholder: "Threat modeling; Security review", rows: 3 });
      this.rmInstInput = TextareaState.new({ value: "", placeholder: "Custom role instructions...", rows: 5 });
      this.rmCmdInput = InputState.new({ value: "agy", placeholder: "e.g. agy, claude, gemini" });
      this.rmArgsInput = InputState.new({ value: "", placeholder: "e.g. --no-daemon" });
      this.rmModelInput = InputState.new({ value: "default", placeholder: "e.g. default, sonnet" });
      this.rmCwdInput = InputState.new({ value: "", placeholder: "Optional working directory..." });
      return;
    }

    if (part === "task-detail") {
      this.taskDetailTab = "details";
      this.taskBanner = null;
      this.confirmArchive = false;
      return;
    }

    if (part === "notifications") {
      this.notifTab = props()?.tab ?? "list";
      this.notifFilters = { project_id: "all", severity: "all", unreadOnly: false };
      return;
    }

    if (part === "workflow-mgr") {
      this.wfTab = props()?.tab ?? "workflows";
      this.wfBanner = null;
      return;
    }
    if (part === "code-intel") {
      this.ciBanner = null;
      this.ciSelectedFile = null;
      this.ciSearchInput = InputState.new({ value: "", placeholder: "Search files, symbols, or API endpoints..." });
      this.ciSearchInput.on("change", (_e, cx) => cx.notify());
      return;
    }
    if (part === "analytics") {
      this.anaTab = "agents";
      this.anaBanner = null;
      return;
    }
    if (part === "recovery-center") {
      this.rcBanner = null;
      this.selectedCheckpointId = null;
      return;
    }

    if (part === "skill-detail") {
      const sk = (getSkillsStore().skills ?? []).find((s) => s.skill_id === props()?.skillId);
      this.modalBanner = null;
      this.skEditNameInput = InputState.new({ value: sk?.name ?? "", placeholder: "Skill name" });
      this.skEditDescInput = InputState.new({ value: sk?.description ?? "", placeholder: "Short description" });
      this.skEditRolesInput = InputState.new({
        value: (sk?.role_assignments ?? []).join(", "),
        placeholder: "programmer, qa-reviewer",
      });
      this.skEditInstInput = TextareaState.new({
        value: sk?.instructions ?? "",
        placeholder: "Step-by-step instructions...",
        rows: 6,
      });
      this.skEditOutInput = InputState.new({ value: sk?.expected_outputs ?? "", placeholder: "Expected outputs" });
      this.skEditValInput = InputState.new({ value: sk?.validation_criteria ?? "", placeholder: "Validation criteria" });
      this.skEditReasonInput = InputState.new({ value: "", placeholder: "Reason for new version..." });
      return;
    }

    if (part === "memory-detail") {
      const mem = (getMemoryStore().records ?? []).find((m) => m.memory_id === props()?.memoryId);
      this.modalBanner = null;
      this.memEditCategory = mem?.category ?? "summary";
      this.memEditTitleInput = InputState.new({ value: mem?.title ?? "", placeholder: "Memory title" });
      this.memEditContentInput = TextareaState.new({
        value: mem?.content ?? "",
        placeholder: "Structured memory content...",
        rows: 6,
      });
      this.memEditSourceInput = InputState.new({
        value: mem?.source_reference ?? "",
        placeholder: "Source reference (e.g. task:math-01)",
      });
      return;
    }

    if (part === "skill-create") {
      this.modalBanner = null;
      this.skCreateScope = "workspace";
      this.skCreateNameInput = InputState.new({ value: "", placeholder: "Skill name (e.g. Safe API Migration)" });
      this.skCreateDescInput = InputState.new({ value: "", placeholder: "Short description" });
      this.skCreateRolesInput = InputState.new({ value: "", placeholder: "programmer, qa-reviewer" });
      this.skCreateInstInput = TextareaState.new({
        value: "",
        placeholder: "Step-by-step reusable procedure...",
        rows: 7,
      });
      this.skCreateOutInput = InputState.new({ value: "", placeholder: "Expected outputs" });
      this.skCreateValInput = InputState.new({ value: "", placeholder: "Validation criteria" });
      return;
    }

    if (part === "memory-create") {
      this.modalBanner = null;
      this.memCreateScope = "workspace";
      this.memCreateCategory = "architecture";
      this.memCreateTitleInput = InputState.new({ value: "", placeholder: "Memory title" });
      this.memCreateContentInput = TextareaState.new({
        value: "",
        placeholder: "Structured fact, convention, or decision...",
        rows: 7,
      });
      this.memCreateSourceInput = InputState.new({
        value: "user:manual",
        placeholder: "Source reference (e.g. user:manual)",
      });
      return;
    }

    if (part === "workspace-mgmt") {
      this.wsTab = props()?.tab ?? "workspaces";
      this.wsBanner = null;
      this.showArchivedWs = false;
      this.showArchivedMem = false;
      this.memScopeFilter = "all";
      this.memCatFilter = "all";
      this.newMemScope = "workspace";
      this.confirmDelMemId = null;
      this.wsSearchInput = InputState.new({ value: "", placeholder: "Search workspaces..." });
      this.wsSearchInput.on("change", (_e, cx) => cx.notify());
      this.wsNewNameInput = InputState.new({ value: "", placeholder: "New workspace name..." });

      // QoL-1 inputs for Scratchpad & Deliverables
      this.noteSearchInput = InputState.new({ value: "", placeholder: "Search notes..." });
      this.noteSearchInput.on("change", (_e, cx) => cx.notify());
      this.noteTitleInput = InputState.new({ value: "", placeholder: "Note title..." });
      this.noteTagsInput = InputState.new({ value: "", placeholder: "Tags (comma-separated)..." });
      this.noteContentInput = TextareaState.new({ value: "", placeholder: "Write Markdown or plain text...", rows: 10 });
      this.delSearchInput = InputState.new({ value: "", placeholder: "Search deliverables..." });
      this.delSearchInput.on("change", (_e, cx) => cx.notify());
      this.delPathInput = InputState.new({ value: "", placeholder: "Relative or absolute file path inside workspace..." });
      this.delDescInput = InputState.new({ value: "", placeholder: "Short description..." });
      this.runnerNameInput = InputState.new({ value: "", placeholder: "Runner display name..." });
      this.runnerExeInput = InputState.new({ value: "", placeholder: "Executable (e.g. npm, node, python, cargo)..." });
      this.runnerArgsInput = InputState.new({ value: "", placeholder: "Arguments (space-separated)..." });
      this.runnerCwdInput = InputState.new({ value: "", placeholder: "Working directory..." });
      this.runnerPortInput = InputState.new({ value: "", placeholder: "Port (e.g. 3000)" });
      this.runnerTimeoutInput = InputState.new({ value: "15000", placeholder: "Timeout ms" });
      this.runnerDepsInput = InputState.new({ value: "", placeholder: "Depends on runner IDs (comma-separated)..." });
      this.runnerEnvInput = TextareaState.new({ value: "", placeholder: "KEY=VALUE per line...", rows: 4 });
      this.cmpNameInput = InputState.new({ value: "", placeholder: "Component name" });
      this.cmpTypeInput = InputState.new({ value: "application", placeholder: "type (e.g. android)" });
      this.cmpStackInput = InputState.new({ value: "", placeholder: "Stack: kotlin, compose" });
      this.memSearchInput = InputState.new({ value: "", placeholder: "Search memory..." });
      this.memSearchInput.on("change", (_e, cx) => cx.notify());
      this.memTitleInput = InputState.new({ value: "", placeholder: "Memory title" });
      this.memContentInput = InputState.new({ value: "", placeholder: "Structured fact / convention / contract..." });
      return;
    }

    if (part === "main") {
      this.kanbanFilters = {
        assigned_agent: "all",
        priority: "all",
        task_type: "all",
        includeArchived: false,
      };
      this.kanbanSearchInput = InputState.new({ value: "", placeholder: "Search ID or title..." });
      this.kanbanSearchInput.on("change", (_e, cx) => cx.notify());

      this.inboxFilters = {
        project_id: resolveProject(shared("itcc.project")),
        agent_id: "all",
        message_type: "all",
        includeArchived: false,
      };
      this.selectedThreadId = null;
      this.showNewMsgComposer = false;
      this.composeRecipientId = null;
      this.composeMessageType = "general_message";
      this.inboxBanner = null;
      this.inboxSearchInput = InputState.new({ value: "", placeholder: "Search messages..." });
      this.inboxSearchInput.on("change", (_e, cx) => cx.notify());
      this.inboxComposeInput = InputState.new({ value: "", placeholder: "Write message to agent..." });
      this.inboxReplyInput = InputState.new({ value: "", placeholder: "Write reply to thread..." });

      this.approvalFilters = {
        project_id: "all",
        agent_id: "all",
        category: "all",
        status: "all",
        date: "all",
      };
      this.selectedApprovalId = null;
      this.approvalBanner = null;
      this.approvalFeedbackInput = TextareaState.new({
        value: "",
        placeholder: "Optional multiline rejection reason / decision feedback (Enter for new line)...",
        rows: 3,
      });

      this.prSubTab = "repo";
      this.prTargetBranch = "main";
      this.gitBanner = null;
      this.cicdBanner = null;
      this.activeDiffText = "";
      this.activeDiffLabel = "";
      this.newBranchInput = InputState.new({ value: "", placeholder: "feature/my-branch" });
      this.prTitleInput = InputState.new({ value: "", placeholder: "Pull request title..." });

      // MVP 6.1 inline Changes and Workspace/Memory inputs
      this.changesTab = "all";
      this.changesBanner = null;
      this.diffSearchInput = InputState.new({ value: "", placeholder: "Search diff..." });
      this.diffSearchInput.on("change", (_e, cx) => cx.notify());
      this.findingFileInput = InputState.new({ value: "", placeholder: "file path" });
      this.findingDescInput = InputState.new({ value: "", placeholder: "Review finding description..." });

      this.wsBanner = null;
      this.showArchivedWs = false;
      this.showArchivedMem = false;
      this.memScopeFilter = "all";
      this.memCatFilter = "all";
      this.newMemScope = "workspace";
      this.confirmDelMemId = null;
      this.wsSearchInput = InputState.new({ value: "", placeholder: "Search workspaces..." });
      this.wsSearchInput.on("change", (_e, cx) => cx.notify());
      this.wsNewNameInput = InputState.new({ value: "", placeholder: "New workspace name..." });

      // QoL-1 inputs for Scratchpad & Deliverables
      this.noteSearchInput = InputState.new({ value: "", placeholder: "Search notes..." });
      this.noteSearchInput.on("change", (_e, cx) => cx.notify());
      this.noteTitleInput = InputState.new({ value: "", placeholder: "Note title..." });
      this.noteTagsInput = InputState.new({ value: "", placeholder: "Tags (comma-separated)..." });
      this.noteContentInput = TextareaState.new({ value: "", placeholder: "Write Markdown or plain text...", rows: 10 });
      this.delSearchInput = InputState.new({ value: "", placeholder: "Search deliverables..." });
      this.delSearchInput.on("change", (_e, cx) => cx.notify());
      this.delPathInput = InputState.new({ value: "", placeholder: "Relative or absolute file path inside workspace..." });
      this.delDescInput = InputState.new({ value: "", placeholder: "Short description..." });
      this.runnerNameInput = InputState.new({ value: "", placeholder: "Runner display name..." });
      this.runnerExeInput = InputState.new({ value: "", placeholder: "Executable (e.g. npm, node, python, cargo)..." });
      this.runnerArgsInput = InputState.new({ value: "", placeholder: "Arguments (space-separated)..." });
      this.runnerCwdInput = InputState.new({ value: "", placeholder: "Working directory..." });
      this.runnerPortInput = InputState.new({ value: "", placeholder: "Port (e.g. 3000)" });
      this.runnerTimeoutInput = InputState.new({ value: "15000", placeholder: "Timeout ms" });
      this.runnerDepsInput = InputState.new({ value: "", placeholder: "Depends on runner IDs (comma-separated)..." });
      this.runnerEnvInput = TextareaState.new({ value: "", placeholder: "KEY=VALUE per line...", rows: 4 });
      this.cmpNameInput = InputState.new({ value: "", placeholder: "Component name" });
      this.cmpTypeInput = InputState.new({ value: "application", placeholder: "type (e.g. android)" });
      this.cmpStackInput = InputState.new({ value: "", placeholder: "Stack: kotlin, compose" });
      this.memSearchInput = InputState.new({ value: "", placeholder: "Search memory..." });
      this.memSearchInput.on("change", (_e, cx) => cx.notify());
      this.memTitleInput = InputState.new({ value: "", placeholder: "Memory title" });
      this.memContentInput = InputState.new({ value: "", placeholder: "Structured fact / convention..." });

      this.knowledgeTab = "skills";
      this.knBanner = null;
      this.skillScopeFilter = "all";
      this.skillStatusFilter = "all";
      this.skillSearchInput = InputState.new({ value: "", placeholder: "Search skills..." });
      this.skillSearchInput.on("change", (_e, cx) => cx.notify());
      this.skillNameInput = InputState.new({ value: "", placeholder: "Skill name" });
      this.skillInstInput = InputState.new({ value: "", placeholder: "Step-by-step reusable procedure..." });
      this.skillDiscoverQueryInput = InputState.new({
        value: "",
        placeholder: "Search GitHub (e.g. code review, react) or owner/repo / git URL...",
      });
      this.skillDiscoverState = {
        loading: false,
        mode: "local",
        localItems: [],
        repos: [],
        repoFiles: [],
        selectedRepo: null,
      };
      this.incBanner = null;
      this.wfTab = "workflows";
      this.wfBanner = null;
      this.ciBanner = null;
      this.ciSelectedFile = null;
      this.ciSearchInput = InputState.new({ value: "", placeholder: "Search files, symbols, or API endpoints..." });
      this.ciSearchInput.on("change", (_e, cx) => cx.notify());
      this.anaTab = "agents";
      this.anaBanner = null;
      this.rcBanner = null;
      this.selectedCheckpointId = null;
    }

    if (checking()) return;

    if (part === "main") {
      cx.spawn(async (cx) => {
        await hydrateStores();
        this.prevRuntime = getLiveRuntime();
        await syncRuntimeTransitions(null, this.prevRuntime);
        cx.notify();
      });

      const pollEpoch = Number(shared("itcc._pollEpoch") ?? 0) + 1;
      setShared("itcc._pollEpoch", pollEpoch);
      let idleTicks = 0;
      let adaptivePollInFlight = false;
      const scheduleAdaptivePoll = () => {
        if (shared("itcc._pollEpoch") !== pollEpoch) return;
        const eff = getEfficiencySettings();
        const rt = getLiveRuntime();
        const hasActiveAgents = Object.values(rt).some(
          (r) => r?.status === "working" || r?.status === "starting",
        );
        const delayMs = computeAdaptivePollIntervalMs({
          hasActiveAgents,
          consecutiveIdleTicks: idleTicks,
          adaptiveEnabled: eff.adaptiveRuntimePolling,
        });
        cx.timer.after(delayMs, (cx) => {
          if (shared("itcc._pollEpoch") !== pollEpoch) return;
          if (win()?.visible === false || adaptivePollInFlight) {
            idleTicks++;
            scheduleAdaptivePoll();
            return;
          }
          adaptivePollInFlight = true;
          cx.spawn(async (cx) => {
            try {
              await refreshExternalStores();
              if (hasActiveAgents || idleTicks % 2 === 0) {
                await refreshGitLiveSnapshotAction();
              }
              const nextRt = getLiveRuntime();
              if (!checking() && this.prevRuntime && !this.syncing) {
                const prevSnapshot = this.prevRuntime;
                this.prevRuntime = nextRt;
                this.syncing = true;
                try {
                  await syncRuntimeTransitions(prevSnapshot, nextRt);
                } finally {
                  this.syncing = false;
                }
              }
              const stillActive = Object.values(nextRt).some(
                (r) => r?.status === "working" || r?.status === "starting",
              );
              idleTicks = stillActive ? 0 : idleTicks + 1;
              cx.notify();
            } catch {
              idleTicks++;
            } finally {
              adaptivePollInFlight = false;
              scheduleAdaptivePoll();
            }
          });
        });
      };
      scheduleAdaptivePoll();

      // Dedicated lightweight Kanban/external store auto-sync (decoupled from 15s idle backoff and git/runtime errors)
      let externalSyncInFlight = false;
      cx.timer.every(2500, (cx) => {
        if (shared("itcc._pollEpoch") !== pollEpoch) return;
        if (win()?.visible === false || externalSyncInFlight) return;
        externalSyncInFlight = true;
        cx.spawn(async (cx) => {
          try {
            const res = await refreshExternalStores();
            if (res?.changed || res?.tasksChanged) {
              cx.notify();
            }
          } catch {
          } finally {
            externalSyncInFlight = false;
          }
        });
      });

      cx.spawn(async (cx) => {
        for (;;) {
          const cmd = await nextCommand();
          if (!cmd) break;
          if (cmd === "nav-project-runner") {
            setShared("itcc.nav", "project-runner");
            cx.notify();
            continue;
          }
          const nav = commandToNav(cmd);
          if (nav) {
            setShared("itcc.nav", nav);
            cx.notify();
            continue;
          }
          if (cmd === "open-notifications") {
            this.openNotifications("list");
          } else if (cmd === "open-create-task") {
            this.openCreateTask();
          } else if (cmd === "open-team") {
            this.openTeamManagement();
          } else if (cmd === "open-workspaces") {
            this.openWorkspaceManager("workspaces");
          } else if (cmd === "open-skill-create") {
            this.openSkillCreate();
          } else if (cmd === "open-memory-create") {
            this.openMemoryCreate();
          } else if (cmd === "open-agent-detail") {
            this.openDetail("tech-leader", "overview");
          } else if (cmd === "open-approval-center") {
            setShared("itcc.nav", "approvals");
            cx.notify();
          } else if (cmd === "start-sequential-review") {
            setShared("itcc.startSequentialReview", true);
            setShared("itcc.nav", "approvals");
            cx.notify();
          } else if (cmd === "tab-skills") {
            setShared("itcc.nav", "memory");
            this.knowledgeTab = "skills";
            cx.notify();
          } else if (cmd === "tab-memory") {
            setShared("itcc.nav", "memory");
            this.knowledgeTab = "memory";
            cx.notify();
          } else if (cmd === "tab-learning") {
            setShared("itcc.nav", "memory");
            this.knowledgeTab = "history";
            cx.notify();
          } else if (cmd === "open-command-palette") {
            this.openCommandPalette();
          }
        }
      });
    }
    if (part === "command-palette") {
      this.paletteSelectedIdx = 0;
      this.paletteInput = InputState.new({ value: "", placeholder: "Type a command, agent, task, page, note, or preset..." });
      this.paletteInput.on("change", (_e, cx) => {
        this.paletteSelectedIdx = 0;
        cx.notify();
      });
      return;
    }
    if (part === "agent-presets") {
      this.presetBanner = null;
      this.presetMode = "preview";
      this.selectedPresetId = props()?.presetId ?? null;
      this.presetNameInput = InputState.new({ value: "", placeholder: "Preset name..." });
      this.presetDescInput = TextareaState.new({ value: "", placeholder: "Preset description...", rows: 3 });
      this.presetImportInput = TextareaState.new({ value: "", placeholder: "Paste exported preset JSON...", rows: 8 });
      return;
    }
    if (part === "consultation") {
      this.consultBanner = null;
      this.consultQuestionInput = InputState.new({ value: "", placeholder: "Question for target agent..." });
      this.consultContextInput = TextareaState.new({ value: "", placeholder: "Relevant context (files, errors, task scope)...", rows: 3 });
      return;
    }
    if (part === "watchdog") {
      this.watchdogBanner = null;
      return;
    }
    if (part === "workflow-mgr") {
      this.wfTab = props()?.tab ?? "workflows";
      this.wfBanner = null;
      return;
    }
    if (part === "code-intel") {
      this.ciBanner = null;
      this.ciSelectedFile = null;
      this.ciSearchInput = InputState.new({ value: "", placeholder: "Search files, symbols, or API endpoints..." });
      this.ciSearchInput.on("change", (_e, cx) => cx.notify());
      return;
    }
    if (part === "analytics") {
      this.anaTab = "agents";
      this.anaBanner = null;
      return;
    }
    if (part === "recovery-center") {
      this.rcBanner = null;
      this.selectedCheckpointId = null;
      return;
    }
  }

  syncConfigInputs(role) {
    if (!this.cmdInput) return;
    this.configDraft = { ...role, args: [...role.args], permissions: { ...role.permissions } };
    this.cmdInput.set_value(role.command ?? "");
    this.argsInput.set_value((role.args ?? []).join(" "));
    this.modelInput.set_value(role.model ?? "default");
    this.cwdInput.set_value(role.cwd ?? "");
  }

  async close() {
    this.taskInput?.release?.();
    this.cmdInput?.release?.();
    this.argsInput?.release?.();
    this.modelInput?.release?.();
    this.cwdInput?.release?.();
    this.ctTitleInput?.release?.();
    this.ctDescInput?.release?.();
    this.ctCriteriaInput?.release?.();
    this.kanbanSearchInput?.release?.();
    this.rmNameInput?.release?.();
    this.rmIdInput?.release?.();
    this.rmDescInput?.release?.();
    this.rmCapsInput?.release?.();
    this.rmRespInput?.release?.();
    this.rmInstInput?.release?.();
    this.rmCmdInput?.release?.();
    this.rmArgsInput?.release?.();
    this.rmModelInput?.release?.();
    this.rmCwdInput?.release?.();
    this.inboxSearchInput?.release?.();
    this.inboxComposeInput?.release?.();
    this.inboxReplyInput?.release?.();
    this.approvalFeedbackInput?.release?.();
    this.newBranchInput?.release?.();
    this.prTitleInput?.release?.();
    this.wsSearchInput?.release?.();
    this.wsNewNameInput?.release?.();
    this.cmpNameInput?.release?.();
    this.cmpTypeInput?.release?.();
    this.cmpStackInput?.release?.();
    this.paletteInput?.release?.();
    this.presetNameInput?.release?.();
    this.presetDescInput?.release?.();
    this.presetImportInput?.release?.();
    this.noteSearchInput?.release?.();
    this.noteTitleInput?.release?.();
    this.noteTagsInput?.release?.();
    this.noteContentInput?.release?.();
    this.consultQuestionInput?.release?.();
    this.consultContextInput?.release?.();
    this.delSearchInput?.release?.();
    this.delPathInput?.release?.();
    this.delDescInput?.release?.();
    this.memSearchInput?.release?.();
    this.memTitleInput?.release?.();
    this.memContentInput?.release?.();
    this.diffSearchInput?.release?.();
    this.findingFileInput?.release?.();
    this.findingDescInput?.release?.();
    this.skillSearchInput?.release?.();
    this.skillNameInput?.release?.();
    this.skillInstInput?.release?.();
    this.skillDiscoverQueryInput?.release?.();
    this.ciSearchInput?.release?.();
    this.skEditNameInput?.release?.();
    this.skEditDescInput?.release?.();
    this.skEditRolesInput?.release?.();
    this.skEditInstInput?.release?.();
    this.skEditOutInput?.release?.();
    this.skEditValInput?.release?.();
    this.skEditReasonInput?.release?.();
    this.memEditTitleInput?.release?.();
    this.memEditContentInput?.release?.();
    this.memEditSourceInput?.release?.();
    this.skCreateNameInput?.release?.();
    this.skCreateDescInput?.release?.();
    this.skCreateRolesInput?.release?.();
    this.skCreateInstInput?.release?.();
    this.skCreateOutInput?.release?.();
    this.skCreateValInput?.release?.();
    this.memCreateTitleInput?.release?.();
    this.memCreateContentInput?.release?.();
    this.memCreateSourceInput?.release?.();
  }

  openSkillCreate() {
    openOverlay({
      mod: "itcc",
      props: { part: "skill-create" },
      kind: "dialog",
      width: 820,
      height: 600,
    });
  }

  openMemoryCreate() {
    openOverlay({
      mod: "itcc",
      props: { part: "memory-create" },
      kind: "dialog",
      width: 760,
      height: 540,
    });
  }

  openSkillDetail(skillId) {
    openOverlay({
      mod: "itcc",
      props: { part: "skill-detail", skillId },
      kind: "dialog",
      width: 820,
      height: 620,
    });
  }

  openMemoryDetail(memoryId) {
    openOverlay({
      mod: "itcc",
      props: { part: "memory-detail", memoryId },
      kind: "dialog",
      width: 760,
      height: 520,
    });
  }

  openWorkspaceManager(tab = "workspaces") {
    openOverlay({
      mod: "itcc",
      props: { part: "workspace-mgmt", tab },
      kind: "dialog",
      width: 880,
      height: 640,
    });
  }

  openNotifications(tab = "list") {
    openOverlay({
      mod: "itcc",
      props: { part: "notifications", tab, project: resolveProject(shared("itcc.project")) },
      kind: "dialog",
      width: 780,
      height: 580,
    });
  }

  openIncidentDetail(incidentId) {
    openOverlay({
      mod: "itcc",
      props: { part: "incident-detail", incidentId },
      kind: "dialog",
      width: 700,
      height: 520,
    });
  }

  openWorkflowManager(tab = "workflows") {
    openOverlay({
      mod: "itcc",
      props: { part: "workflow-mgr", tab },
      kind: "dialog",
      width: 900,
      height: 640,
    });
  }

  openCodeIntel() {
    openOverlay({
      mod: "itcc",
      props: { part: "code-intel" },
      kind: "dialog",
      width: 900,
      height: 640,
    });
  }

  openAnalytics() {
    openOverlay({
      mod: "itcc",
      props: { part: "analytics" },
      kind: "dialog",
      width: 880,
      height: 600,
    });
  }

  openRecoveryCenter() {
    openOverlay({
      mod: "itcc",
      props: { part: "recovery-center" },
      kind: "dialog",
      width: 880,
      height: 600,
    });
  }

  openCommandPalette() {
    openOverlay({
      mod: "itcc",
      props: { part: "command-palette" },
      kind: "dialog",
      width: 720,
      height: 500,
    });
  }

  openAgentPresets(presetId = null) {
    openOverlay({
      mod: "itcc",
      props: { part: "agent-presets", presetId },
      kind: "dialog",
      width: 880,
      height: 620,
    });
  }

  openConsultationModal(targetRoleId = null) {
    openOverlay({
      mod: "itcc",
      props: { part: "consultation", targetRoleId },
      kind: "dialog",
      width: 820,
      height: 600,
    });
  }

  openWatchdog() {
    openOverlay({
      mod: "itcc",
      props: { part: "watchdog" },
      kind: "dialog",
      width: 840,
      height: 580,
    });
  }

  openTeamManagement() {
    openOverlay({
      mod: "itcc",
      props: { part: "team-mgmt", project: resolveProject(shared("itcc.project")) },
      kind: "dialog",
      width: 860,
      height: 640,
    });
  }

  openDetail(roleId, tab = "overview") {
    setShared("itcc.agent", roleId);
    openOverlay({
      mod: "itcc",
      props: { part: "detail", role: roleId, tab },
      kind: "dialog",
      width: 840,
      height: 640,
    });
  }

  openCreateTask() {
    openOverlay({
      mod: "itcc",
      props: { part: "task-create", project: resolveProject(shared("itcc.project")) },
      kind: "dialog",
      width: 620,
      height: 480,
    });
  }

  openTaskDetail(taskId) {
    openOverlay({
      mod: "itcc",
      props: { part: "task-detail", taskId },
      kind: "dialog",
      width: 860,
      height: 640,
    });
  }

  render(cx) {
    const part = props()?.part ?? "main";
    if (part === "detail") {
      return renderAgentDetailView(this, props()?.role ?? "tech-leader", props()?.overlay);
    }
    if (part === "task-create") {
      return renderCreateTaskModal(this, props()?.project ?? resolveProject(shared("itcc.project")), props()?.overlay);
    }
    if (part === "task-detail") {
      return renderTaskDetailModal(this, props()?.taskId, props()?.overlay);
    }
    if (part === "team-mgmt") {
      return renderTeamManagementModal(this, props()?.project ?? resolveProject(shared("itcc.project")), props()?.overlay);
    }
    if (part === "notifications") {
      return renderNotificationsModal(this, props()?.project ?? resolveProject(shared("itcc.project")), props()?.overlay);
    }
    if (part === "workspace-mgmt") {
      return renderWorkspaceManagerModal(this, props()?.overlay);
    }

    if (part === "skill-detail") {
      return renderSkillDetailModal(this, props()?.skillId, props()?.overlay);
    }
    if (part === "memory-detail") {
      return renderMemoryDetailModal(this, props()?.memoryId, props()?.overlay);
    }
    if (part === "skill-create") {
      return renderSkillCreateModal(this, props()?.overlay);
    }
    if (part === "memory-create") {
      return renderMemoryCreateModal(this, props()?.overlay);
    }
    if (part === "incident-detail") {
      return renderIncidentDetailModal(this, props()?.incidentId, props()?.overlay);
    }
    if (part === "workflow-mgr") {
      return renderWorkflowManagerModal(this, props()?.overlay);
    }
    if (part === "code-intel") {
      return renderCodeIntelModal(this, props()?.overlay);
    }
    if (part === "analytics") {
      return renderAnalyticsModal(this, props()?.overlay);
    }
    if (part === "recovery-center") {
      return renderRecoveryCenterModal(this, props()?.overlay);
    }
    if (part === "command-palette") {
      return renderCommandPaletteModal(this, props()?.overlay);
    }
    if (part === "agent-presets") {
      return renderAgentPresetsModal(this, props()?.overlay);
    }
    if (part === "consultation") {
      return renderConsultationModal(this, props()?.targetRoleId ?? null, props()?.overlay);
    }
    if (part === "watchdog") {
      return renderWatchdogModal(this, props()?.overlay);
    }
    if (part === "topbar") return this.renderTopBar();
    if (part === "sidebar") return this.renderSidebar();
    if (part === "term-tabs") return this.renderTermTabs();
    if (part === "right") return this.renderRightPanel();

    const curProject = resolveProject(shared("itcc.project"));
    if (this._lastRenderedProject && this._lastRenderedProject !== curProject) {
      this.prevRuntime = null;
      this.expandedWorkId = null;
      this.globalFilters = {
        project_id: "all",
        agent_id: "all",
        task_id: "all",
        event_type: "all",
        execution_status: "all",
        date: "all",
      };
      this.selectedThreadId = null;
      this.inboxFilters = {
        project_id: curProject,
        agent_id: "all",
        message_type: "all",
        includeArchived: false,
      };
      this.selectedApprovalId = null;
      this.approvalFilters = {
        project_id: "all",
        agent_id: "all",
        category: "all",
        status: "all",
        date: "all",
      };
      this.ciSelectedFile = null;
      this.ciBanner = null;
      this.secBanner = null;
      this.gitBanner = null;
      this.selectedCheckpointId = null;
      this.rcBanner = null;
      this.anaBanner = null;
      this.knBanner = null;
      this.agentsBanner = null;
      this.selectedDeliverableId = null;
      this.delBanner = null;
      this.delCategoryFilter = "All";
      this.delShowRegisterForm = false;
      this.delRegTaskId = null;
      this.delPreviewText = null;
      this.delSearchInput?.set_value?.("");
      this.delPathInput?.set_value?.("");
      this.delDescInput?.set_value?.("");
      setShared("itcc.selectedDeliverableId", null);
      this.selectedNoteId = null;
      this._loadedNoteId = null;
      this.noteDirty = false;
      this.noteBanner = null;
      this.noteScopeFilter = "all";
      this.noteShowArchived = false;
      if (this._autosaveTimer) {
        clearTimeout(this._autosaveTimer);
        this._autosaveTimer = null;
      }
      this.noteSearchInput?.set_value?.("");
      this.noteTitleInput?.set_value?.("");
      this.noteTagsInput?.set_value?.("");
      this.noteContentInput?.set_value?.("");
      setShared("itcc.selectedNoteId", null);
      this.selectedRunnerId = null;
      this.runnerSelectedIds = [];
      this.runnerEditingId = null;
      this.runnerShowForm = false;
      this.runnerBanner = null;
      this.runnerLogsOpen = true;
      setShared("itcc.notice", null);
    }
    this._lastRenderedProject = curProject;

    // Main host observes live runtime transitions and persists verified activity events.
    if (!checking() && this.prevRuntime && !this.syncing) {
      const nextRuntime = getLiveRuntime();
      const prevSnapshot = this.prevRuntime;
      this.prevRuntime = nextRuntime;
      this.syncing = true;
      cx.spawn(async () => {
        try {
          await syncRuntimeTransitions(prevSnapshot, nextRuntime);
        } finally {
          this.syncing = false;
        }
      });
    }

    return this.renderMain(cx);
  }

  renderTopBar() {
    const project = resolveProject(shared("itcc.project"), DEFAULT_PROJECTS);
    const gitSnap = getLiveGitSnapshot(project);
    const branch = gitSnap
      ? (gitSnap.isRepo ? gitSnap.branch : "no-repo")
      : resolveBranch(shared("itcc.branch"));
    const unreadCount = getUnreadMessageCount(getMessagesStore(), project);
    const bellCount = getUnreadNotificationCount(getNotificationsStore(), project);
    const appearance = getAppearanceSettings();
    const approvalScope = appearance.approvalShowAllWorkspaces ? null : project;
    const approvalCount = getPendingApprovalCount(getApprovalsStore(), approvalScope);
    if (this.lastApprovalCount !== undefined && approvalCount > this.lastApprovalCount) {
      this.approvalHighlight = true;
    } else if (approvalCount === 0) {
      this.approvalHighlight = false;
    }
    this.lastApprovalCount = approvalCount;
    const approvalLabel = appearance.approvalShowPendingCount !== false
      ? `[APPROVAL ${approvalCount}]`
      : "[APPROVAL]";

    return h_flex()
      .id("itcc-topbar")
      .size_full()
      .relative()
      .overflow_hidden()
      .px(12)
      .items_center()
      .justify_between()
      .bg(C.panel)
      .when(true, chalkBorderOr(C.borderInner))
      .child(
        h_flex()
          .items_center()
          .gap(20)
          .child(
            div()
              .text_size(uiTextSize(13.5))
              .font_semibold()
              .text_color(C.text)
              .child("[ IT COMMAND CENTER ]"),
          )
          .child(
            h_flex()
              .id("itcc-project-select")
              .px(6)
              .py(3)
              .gap(5)
              .items_center()
              .cursor_pointer()
              .hover((s) => s.bg(C.hover))
              .on_click(() => this.openWorkspaceManager("workspaces"))
              .child(div().text_size(uiTextSize(12.5)).text_color(C.muted).child("Workspace:"))
              .child(div().text_size(uiTextSize(12.5)).text_color(C.text).child(project)),
          )
          .child(
            h_flex()
              .id("itcc-branch-select")
              .px(6)
              .py(3)
              .gap(5)
              .items_center()
              .cursor_pointer()
              .hover((s) => s.bg(C.hover))
              .on_click((_e, cx) => {
                setShared("itcc.nav", "pr");
                cx.spawn(async (cx) => {
                  await refreshGitAndCicdAction(project);
                  cx.notify();
                });
              })
              .child(div().text_size(uiTextSize(12.5)).text_color(C.muted).child("Branch:"))
              .child(div().text_size(uiTextSize(12.5)).text_color(gitSnap?.isRepo ? C.green : C.muted).child(branch)),
          ),
      )
      .child(
        h_flex()
          .items_center()
          .gap(8)
          .child(
            retroButton("btn-msg", `[MSG ${unreadCount}]`, () =>
              setShared("itcc.nav", "inbox"),
            ),
          )
          .child(
            retroButton("btn-bell", `[BELL ${bellCount}]`, () =>
              this.openNotifications("list"),
            ),
          )
          .child(
            retroButton(
              "btn-approval-global",
              approvalLabel,
              (_e, cx) => {
                this.approvalHighlight = false;
                setShared("itcc.nav", "approvals");
                cx.notify();
              },
              { active: approvalCount > 0 || Boolean(this.approvalHighlight) },
            ),
          )
          .child(
            retroButton("btn-new-task", "[+ TASK]", () => this.openCreateTask()),
          )
          .child(
            retroButton("btn-cmd-palette", "[CTRL+K]", () => this.openCommandPalette()),
          ),
      );
  }

  renderSidebar() {
    const rawNav = shared("itcc.nav");
    const activeNav = rawNav === "project-runner" ? "project-runner" : normalizeNav(rawNav);
    const kTab = shared("itcc.knowledgeTab") ?? "memory";

    const navRow = (id, label, active, onClick) =>
      div()
        .id(id)
        .w_full()
        .px(8)
        .py(4)
        .bg(active ? C.activeNav : C.panel)
        .border_l_2()
        .border_color(active ? C.sage : C.panel)
        .text_size(uiTextSize(12.5))
        .font_semibold()
        .text_color(active ? C.text : C.muted)
        .cursor_pointer()
        .hover((s) => s.bg(active ? C.activeNav : C.hover).text_color(C.text))
        .on_click(onClick)
        .child(active ? `> ${label}` : `  ${label}`);

    const workspaceNavIds = ["overview", "agents", "kanban", "inbox", "approvals", "scratchpad", "deliverables"];
    const workspaceItems = NAV_ITEMS.filter((item) => workspaceNavIds.includes(item.id));

    return panelBox("itcc-sidebar")
      .size_full()
      .justify_between()
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .w_full()
          .child(
            div()
              .w_full()
              .py(10)
              .flex()
              .items_center()
              .justify_center()
              .child(pixelAvatar("retro-computer", 96, 72)),
          )
          .child(
            v_flex()
              .id("itcc-nav-list")
              .flex_1()
              .min_h(0)
              .w_full()
              .py(6)
              .px(6)
              .gap(2)
              .overflow_y_scrollbar()
              .children(
                workspaceItems.map((item) =>
                  navRow(`nav-${item.id}`, item.label, item.id === activeNav, () => {
                    setShared("itcc.nav", item.id);
                    setShared("itcc.notice", null);
                  }),
                ),
              )
              .child(chalkDivider("Engineering"))
              .child(
                navRow("nav-workflows", "Workflows", activeNav === "workflows", () => {
                  setShared("itcc.nav", "workflows");
                  setShared("itcc.notice", null);
                }),
              )
              .child(
                navRow("nav-project-runner", "Project Runner", activeNav === "project-runner", () => {
                  setShared("itcc.nav", "project-runner");
                  setShared("itcc.notice", null);
                }),
              )
              .child(
                navRow("nav-pr", "Pull Requests", activeNav === "pr", () => {
                  setShared("itcc.nav", "pr");
                  setShared("itcc.notice", null);
                }),
              )
              .child(
                navRow("nav-cicd", "CI/CD", activeNav === "cicd", () => {
                  setShared("itcc.nav", "cicd");
                  setShared("itcc.notice", null);
                }),
              )
              .child(
                navRow("nav-code-intel", "Code Intel", activeNav === "code-intel", () => {
                  setShared("itcc.nav", "code-intel");
                  setShared("itcc.notice", null);
                }),
              )
              .child(chalkDivider("Operations"))
              .child(
                navRow("nav-security", "Security", activeNav === "security", () => {
                  setShared("itcc.nav", "security");
                  setShared("itcc.notice", null);
                }),
              )
              .child(
                navRow("nav-health", "Health", activeNav === "health", () => {
                  setShared("itcc.nav", "health");
                  setShared("itcc.notice", null);
                }),
              )
              .child(
                navRow("nav-analytics", "Analytics", activeNav === "analytics", () => {
                  setShared("itcc.nav", "analytics");
                  setShared("itcc.notice", null);
                }),
              )
              .child(chalkDivider("Knowledge"))
              .child(
                navRow(
                  "nav-memory",
                  "Memory",
                  activeNav === "memory",
                  () => {
                    setShared("itcc.nav", "memory");
                    setShared("itcc.notice", null);
                  },
                ),
              )
              .child(
                navRow(
                  "nav-skills",
                  "Skills",
                  activeNav === "skills",
                  () => {
                    setShared("itcc.nav", "skills");
                    setShared("itcc.notice", null);
                  },
                ),
              )
              .child(chalkDivider())
              .child(
                navRow("nav-settings", "Settings", activeNav === "settings", () => {
                  setShared("itcc.nav", "settings");
                  setShared("itcc.notice", null);
                }),
              ),
          ),
      )
      .child(
        div()
          .w_full()
          .pb(8)
          .pt(6)
          .flex()
          .items_center()
          .justify_center()
          .child(pixelAvatar("programmer-laptop", 116, 86)),
      );
  }

  renderMain(cx) {
    const rawNav = shared("itcc.nav");
    const activeNav = rawNav === "project-runner" ? "project-runner" : normalizeNav(rawNav);
    const project = resolveProject(shared("itcc.project"));
    const notice = shared("itcc.notice");

    if (activeNav === "overview") return this.renderOverview(project);
    if (activeNav === "agents") return this.renderAgentsView(project);
    if (activeNav === "inbox") return renderLiveInboxView(this, project);
    if (activeNav === "approvals") return renderLiveApprovalsView(this, project);
    if (activeNav === "scratchpad") return renderScratchpadView(this, cx);
    if (activeNav === "deliverables") return renderDeliverablesView(this, cx);
    if (activeNav === "workflows") return renderWorkflowManagerModal(this, null);
    if (activeNav === "project-runner") return renderProjectRunnerView(this, cx);
    if (activeNav === "pr") return renderLivePrView(this, project);
    if (activeNav === "cicd") return renderLiveCicdView(this, project);
    if (activeNav === "code-intel") return renderCodeIntelModal(this, null);
    if (activeNav === "security") return renderSecurityView(this, project);
    if (activeNav === "health") return renderRecoveryCenterModal(this, null);
    if (activeNav === "analytics") return renderAnalyticsModal(this, null);
    if (activeNav === "memory") return renderKnowledgeView(this, project, { mode: "memory" });
    if (activeNav === "skills") return renderKnowledgeView(this, project, { mode: "skills" });
    if (activeNav === "settings") return this.renderSettingsView();
    return this.renderKanbanView(project, notice);
  }

  renderKanbanView(project, notice) {
    return renderKanbanBoard(this, project, notice);
  }

  renderOverview(project) {
    const team = getActiveProjectTeam(project);
    const activeRoles = getActiveProjectRoles({ projectId: project });
    const runtime = getLiveRuntime();
    const actStore = getActivityStore();
    const wlStore = getEffectiveWorklogStore();
    const activeWs = getActiveWorkspace();
    const roleById = new Map((team.roles ?? []).map((r) => [r.id, r]));
    const liveIds = new Set(
      terminals()
        .filter((t) => t.state === "live")
        .map((t) => t.address),
    );

    const scopedWorkItems = scopeRecordsToWorkspace(wlStore.workItems, project, activeWs);
    const scopedConversations = scopeRecordsToWorkspace(wlStore.conversations, project, activeWs);
    const scopedExecutions = scopeRecordsToWorkspace(wlStore.executions, project, activeWs);
    const scopedEvents = scopeRecordsToWorkspace(actStore.events, project, activeWs);

    const states = activeRoles.map((r) => runtime[r.id]).filter(Boolean);
    const activeCount = states.filter((s) => Boolean(s.sessionId)).length;
    const workingCount = states.filter((s) => s.status === "working").length;
    const workCount = scopedWorkItems.length;
    const execCount = scopedExecutions.length;
    const healthSnap = getWorkspaceHealthSnapshot(project);
    const hSum = healthSnap.summary;
    const recentIncidents = (getHealthStore().incidents ?? [])
      .filter((i) => i.workspace_id === healthSnap.workspaceId && ACTIVE_INCIDENT_STATES.has(i.state))
      .slice(0, 3);

    const subView = this.overviewHistoryView ?? "work";
    const f = this.globalFilters;

    const workItems = filterRecords(scopedWorkItems, {
      agent_id: f.agent_id,
      task_id: f.task_id,
      date: f.date,
    });
    const convItems = filterRecords(scopedConversations, {
      agent_id: f.agent_id,
      task_id: f.task_id,
      date: f.date,
    });
    const execItems = filterRecords(scopedExecutions, {
      agent_id: f.agent_id,
      task_id: f.task_id,
      date: f.date,
    });
    const runtimeItems = filterActivities(scopedEvents, {
      agent_id: f.agent_id,
      task_id: f.task_id,
      event_type: f.event_type,
      execution_status: f.execution_status,
      date: f.date,
    });

    const cycleGlobal = (key, values) => {
      const idx = values.indexOf(f[key]);
      this.globalFilters = { ...f, [key]: values[(idx + 1) % values.length] };
    };

    const roleFilterOpts = ["all", ...activeRoles.map((r) => r.id)];

    return panelBox("itcc-overview")
      .size_full()
      .p(12)
      .gap(10)
      .child(
        h_flex()
          .w_full()
          .flex_none()
          .items_center()
          .justify_between()
          .child(
            h_flex()
              .items_center()
              .gap(10)
              .child(sectionBadge("OVERVIEW"))
              .child(div().text_size(uiTextSize(12.5)).text_color(C.muted).child(`— Project: ${project}`)),
          )
          .child(
            h_flex()
              .items_center()
              .gap(6)
              .child(
                retroButton(
                  "ov-open-wf",
                  `[ WORKFLOWS & QUEUE (${summarizeScheduler(getSchedulerStore(), healthSnap.workspaceId).queued}) ]`,
                  () => this.openWorkflowManager("workflows"),
                  { size: 10.5, px: 7, py: 2 },
                ),
              )
              .child(
                retroButton(
                  "ov-open-ci",
                  "[ CODE INTEL ]",
                  () => this.openCodeIntel(),
                  { size: 10.5, px: 7, py: 2 },
                ),
              )
              .child(
                retroButton(
                  "ov-open-ana",
                  "[ ANALYTICS ]",
                  () => this.openAnalytics(),
                  { size: 10.5, px: 7, py: 2 },
                ),
              )
              .child(
                retroButton(
                  "ov-open-rec",
                  "[ RECOVERY ]",
                  () => this.openRecoveryCenter(),
                  { size: 10.5, px: 7, py: 2 },
                ),
              )
              .child(mockTag("LIVE WORK HISTORY")),
          ),
      )
      .child(
        h_flex()
          .w_full()
          .flex_none()
          .gap(8)
          .children([
            { label: "ACTIVE AGENTS", value: `${activeCount} / ${activeRoles.filter((r) => r.enabled).length}`, color: C.green },
            { label: "HEALTHY", value: String(hSum.healthy), color: C.green },
            { label: "WARN / CRIT", value: `${hSum.warning} / ${hSum.critical}`, color: hSum.critical > 0 ? C.red : hSum.warning > 0 ? C.amber : C.muted },
            { label: "RECOVERING", value: String(hSum.recovering), color: C.amber },
            { label: "INCIDENTS", value: String(hSum.active_incidents), color: hSum.active_incidents > 0 ? C.red : C.muted },
            { label: "WORK SESSIONS", value: String(workCount), color: C.purple },
          ].map((stat) =>
            v_flex()
              .flex_1()
              .p(9)
              .gap(4)
              .bg(C.card)
              .when(true, chalkBorderOr(C.borderInner))
              .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child(stat.label))
              .child(div().text_size(uiTextSize(18)).font_semibold().text_color(stat.color).child(stat.value)),
          )),
      )
      .when(recentIncidents.length > 0, (el) =>
        el.child(
          h_flex()
            .w_full()
            .flex_none()
            .p(7)
            .gap(8)
            .items_center()
            .bg(C.card)
            .when(true, chalkBorderOr(C.amber))
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.amber).child("ACTIVE INCIDENTS:"))
            .children(
              recentIncidents.map((inc) =>
                retroButton(
                  `ov-inc-${inc.incident_id}`,
                  `[${inc.severity.toUpperCase()}] ${inc.agent_id}: ${inc.category}`,
                  () => this.openIncidentDetail(inc.incident_id),
                  { size: 10, px: 6, py: 2 },
                ),
              ),
            ),
        ),
      )
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .w_full()
          .p(10)
          .gap(8)
          .bg(C.card)
          .when(true, chalkBorderOr(C.borderInner))
          .child(
            h_flex()
              .w_full()
              .flex_none()
              .items_center()
              .justify_between()
              .gap(8)
              .child(
                renderHistoryViewTabs(
                  subView,
                  (next) => {
                    this.overviewHistoryView = next;
                  },
                  "ohv",
                ),
              )
              .child(
                h_flex()
                  .items_center()
                  .gap(6)
                  .child(
                    retroButton(
                      "gf-agent",
                      `Agent: ${f.agent_id}`,
                      (_e, cx) => {
                        cycleGlobal("agent_id", roleFilterOpts);
                        cx.notify();
                      },
                      { size: 10.5, px: 7, py: 2 },
                    ),
                  )
                  .child(
                    retroButton(
                      "gf-date",
                      `Date: ${f.date}`,
                      (_e, cx) => {
                        cycleGlobal("date", ["all", "today"]);
                        cx.notify();
                      },
                      { size: 10.5, px: 7, py: 2 },
                    ),
                  )
                  .when(f.task_id !== "all", (t) =>
                    t.child(
                      retroButton(
                        "gf-clear-task",
                        `Task: ${f.task_id} [x]`,
                        (_e, cx) => {
                          this.globalFilters = { ...f, task_id: "all" };
                          cx.notify();
                        },
                        { size: 10.5, px: 7, py: 2 },
                      ),
                    ),
                  ),
              ),
          )
          .child(
            v_flex()
              .id("global-timeline-scroll")
              .flex_1()
              .min_h(0)
              .w_full()
              .gap(6)
              .overflow_y_scrollbar()
              .when(subView === "work", (el) =>
                el.child(
                  renderWorkHistoryList({
                    items: workItems,
                    roleById,
                    liveSessionIds: liveIds,
                    expandedId: this.expandedWorkId ?? workItems[0]?.work_id ?? null,
                    onToggleExpand: (id) => {
                      this.expandedWorkId = id;
                    },
                    onOpenConversations: (taskId) => {
                      this.globalFilters = { ...f, task_id: taskId ?? "all" };
                      this.overviewHistoryView = "conversations";
                    },
                    onOpenExecution: (taskId) => {
                      this.globalFilters = { ...f, task_id: taskId ?? "all" };
                      this.overviewHistoryView = "execution";
                    },
                    onOpenAgentDetail: (roleId) => this.openDetail(roleId, "history"),
                    onFocusAgent: (roleId) => focusRole(roleId),
                    idPrefix: "owh",
                  }),
                ),
              )
              .when(subView === "conversations", (el) =>
                el.child(
                  renderConversationHistoryList({
                    items: convItems,
                    roleById,
                    idPrefix: "och",
                  }),
                ),
              )
              .when(subView === "execution", (el) =>
                el.child(
                  renderExecutionHistoryList({
                    items: execItems,
                    roleById,
                    idPrefix: "oeh",
                  }),
                ),
              )
              .when(subView === "runtime", (el) =>
                el
                  .when(runtimeItems.length === 0, (empty) =>
                    empty.child(
                      div()
                        .w_full()
                        .p(14)
                        .bg(C.panel)
                        .when(true, chalkBorderOr(C.borderInner))
                        .text_size(uiTextSize(11.5))
                        .text_color(C.dim)
                        .child("No runtime log transitions recorded yet."),
                    ),
                  )
                  .when(runtimeItems.length > 0, (list) =>
                    list.children(
                      runtimeItems.slice(0, 80).map((evt) => {
                        const role = roleById.get(evt.agent_id);
                        return h_flex()
                          .id(`gt-${evt.event_id}`)
                          .w_full()
                          .p(7)
                          .gap(8)
                          .items_center()
                          .justify_between()
                          .bg(C.panel)
                          .when(true, chalkBorderOr(C.borderInner))
                          .child(
                            h_flex()
                              .flex_1()
                              .min_w(0)
                              .items_center()
                              .gap(8)
                              .child(pixelAvatar(role?.avatar ?? "tech-leader", 16, 16))
                              .child(div().text_size(uiTextSize(10.5)).text_color(C.dim).child(formatActivityTime(evt.timestamp)))
                              .child(evidenceBadge(evt.evidence_type))
                              .child(div().truncate().text_size(uiTextSize(11.5)).text_color(C.muted).child(evt.description)),
                          )
                          .child(
                            div()
                              .flex_none()
                              .text_size(uiTextSize(10.5))
                              .font_semibold()
                              .text_color(STATUS_COLORS[evt.execution_status] ?? C.slate)
                              .child(evt.execution_status),
                          );
                      }),
                    ),
                  ),
              ),
          ),
      );
  }

  renderAgentsView(project) {
    const team = getActiveProjectTeam(project);
    const visibleRoles = getActiveProjectRoles({ projectId: project });
    const runtime = getLiveRuntime();
    const banner = shared("itcc.agentsBanner");
    const startableCount = visibleRoles.filter((r) => r.enabled && !runtime[r.id]?.sessionId).length;
    const runningCount = visibleRoles.filter((r) => Boolean(runtime[r.id]?.sessionId)).length;
    const confirmStopAll = Boolean(shared("itcc.confirmStopAll")) && runningCount > 0;

    return panelBox("itcc-agents")
      .size_full()
      .p(12)
      .gap(10)
      .child(
        h_flex()
          .w_full()
          .flex_none()
          .items_center()
          .justify_between()
          .child(
            h_flex()
              .items_center()
              .gap(10)
              .child(sectionBadge("AGENTS"))
              .child(div().text_size(uiTextSize(12.5)).text_color(C.muted).child(`— ${project} Division`)),
          )
          .child(
            h_flex()
              .items_center()
              .gap(6)
              .child(mockTag(`${visibleRoles.filter((r) => r.enabled).length} ENABLED`))
              .child(
                retroButton(
                  "btn-start-all-agents",
                  "[ START ALL ]",
                  (_e, cx) => {
                    cx.spawn(async () => {
                      const res = await launchAllRolesAction(project);
                      setShared("itcc.agentsBanner", res.summary);
                    });
                  },
                  { active: startableCount > 0, size: 11, px: 8, py: 3, disabled: startableCount === 0 },
                ),
              )
              .child(
                retroButton(
                  "btn-stop-all-agents",
                  confirmStopAll ? "[ CONFIRM STOP ALL ]" : "[ STOP ALL ]",
                  (_e, cx) => {
                    cx.spawn(async () => {
                      const res = await stopAllRolesAction(project, confirmStopAll);
                      setShared("itcc.confirmStopAll", res.needsConfirmation.length > 0);
                      setShared("itcc.agentsBanner", res.summary);
                    });
                  },
                  { danger: runningCount > 0, size: 11, px: 8, py: 3, disabled: runningCount === 0 },
                ),
              )
              .child(
                retroButton(
                  "btn-agent-presets",
                  "[ PRESETS ]",
                  () => this.openAgentPresets(),
                  { size: 11, px: 8, py: 3 },
                ),
              )
              .child(
                retroButton(
                  "btn-team-mgmt",
                  "[ TEAM MGMT ]",
                  () => this.openTeamManagement(),
                  { active: true, size: 11, px: 8, py: 3 },
                ),
              ),
          ),
      )
      .when(Boolean(banner), (el) =>
        el.child(
          h_flex()
            .w_full()
            .flex_none()
            .px(8)
            .py(4)
            .bg(C.card)
            .when(true, chalkBorderOr(C.amber))
            .items_center()
            .justify_between()
            .child(div().text_size(uiTextSize(11.5)).text_color(C.amber).child(banner))
            .child(
              div()
                .id("agents-dismiss-banner")
                .text_size(uiTextSize(11))
                .text_color(C.muted)
                .cursor_pointer()
                .on_click(() => setShared("itcc.agentsBanner", null))
                .child("[x]"),
            ),
        ),
      )
      .child(
        v_flex()
          .id("agents-scroll")
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(8)
          .overflow_y_scrollbar()
          .children(
            visibleRoles.map((role) => {
              const rt = runtime[role.id] ?? { status: "offline", sessionId: null };
              const info = STATUS_DISPLAY[rt.status] ?? STATUS_DISPLAY.unknown;
              const color = C[info.colorKey] ?? C.slate;
              const isRunning = Boolean(rt.sessionId);
              const healthSnap = getWorkspaceHealthSnapshot(project);
              const hEval = healthSnap.byRole[role.id];
              const hStatus = hEval?.healthStatus ?? HEALTH_STATUSES.UNKNOWN;
              const hColor =
                hStatus === HEALTH_STATUSES.CRITICAL
                  ? C.red
                  : hStatus === HEALTH_STATUSES.WARNING || hStatus === HEALTH_STATUSES.RECOVERING
                    ? C.amber
                    : hStatus === HEALTH_STATUSES.HEALTHY
                      ? C.green
                      : C.dim;
              const activeInc = hEval?.activeIncident ?? null;
              const durSec = Math.round((hEval?.signals?.executionDurationMs ?? 0) / 1000);
              const agentPendingAprs = (getApprovalsStore()?.approvals ?? []).filter(
                (a) =>
                  a.status === APPROVAL_STATES.PENDING &&
                  a.requesting_agent_id === role.id &&
                  (a.project_id === project || a.workspace_id === project),
              );

              return h_flex()
                .id(`agent-row-${role.id}`)
                .w_full()
                .p(10)
                .gap(10)
                .items_center()
                .justify_between()
                .bg(C.card)
                .when(true, chalkBorderOr(activeInc ? C.amber : isRunning ? C.sage : C.borderInner))
                .child(
                  h_flex()
                    .flex_1()
                    .min_w(0)
                    .items_center()
                    .gap(10)
                    .child(pixelAvatar(role.avatar, 36, 36))
                    .child(
                      v_flex()
                        .flex_1()
                        .min_w(0)
                        .gap(2)
                        .child(
                          h_flex()
                            .items_center()
                            .gap(8)
                            .child(
                              div()
                                .text_size(uiTextSize(12.5))
                                .font_semibold()
                                .text_color(role.enabled ? C.text : C.dim)
                                .child(role.name),
                            )
                            .child(statusDot(rt.status))
                            .child(
                              div()
                                .text_size(uiTextSize(11.5))
                                .font_semibold()
                                .text_color(color)
                                .child(info.label),
                            )
                            .child(
                              div()
                                .px(4)
                                .bg(C.bg)
                                .text_size(uiTextSize(10))
                                .font_semibold()
                                .text_color(hColor)
                                .child(`[${hStatus.toUpperCase()}]`),
                            )
                            .when(agentPendingAprs.length > 0, (apEl) =>
                              apEl.child(
                                div()
                                  .id(`agent-apr-ind-${role.id}`)
                                  .px(5)
                                  .py(1)
                                  .bg(C.bg)
                                  .when(true, chalkBorderOr(C.amber))
                                  .text_size(uiTextSize(10))
                                  .font_semibold()
                                  .text_color(C.amber)
                                  .cursor_pointer()
                                  .on_click(() => {
                                    setShared("itcc.selectedApprovalId", agentPendingAprs[0].approval_id);
                                    setShared("itcc.nav", "approvals");
                                  })
                                  .child(`!${agentPendingAprs.length}`),
                              ),
                            )
                            .when(Boolean(activeInc), (incEl) =>
                              incEl.child(
                                div()
                                  .text_size(uiTextSize(10))
                                  .text_color(C.amber)
                                  .child(`! ${activeInc.category} (att:${activeInc.recovery_attempts ?? 0})`),
                              ),
                            )
                            .when(!role.enabled, (el) =>
                              el.child(
                                div().text_size(uiTextSize(10.5)).text_color(C.dim).child("[DISABLED]"),
                              ),
                            ),
                        )
                        .child(
                          div()
                            .truncate()
                            .text_size(uiTextSize(11))
                            .text_color(C.muted)
                            .child(
                              `${getProvider(role.provider).label} | prov: ${hEval?.signals?.providerState ?? "unknown"} | session: ${rt.sessionId ?? "offline"} | dur: ${durSec}s`,
                            ),
                        ),
                    ),
                )
                .child(
                  h_flex()
                    .flex_none()
                    .items_center()
                    .gap(5)
                    .when(Boolean(activeInc), (el) =>
                      el
                        .child(
                          retroButton(
                            `inc-${role.id}`,
                            "[ INCIDENT ]",
                            () => this.openIncidentDetail(activeInc.incident_id),
                            { size: 10.5, px: 6, py: 3 },
                          ),
                        )
                        .child(
                          retroButton(
                            `rec-${role.id}`,
                            "[ RECOVER ]",
                            (_e, cx) => {
                              cx.spawn(async (cx) => {
                                const r = await executeIncidentRecoveryAction(activeInc.incident_id, { authorized: false });
                                setShared("itcc.agentsBanner", r.outcome || r.error || "Recovery triggered.");
                                cx.notify();
                              });
                            },
                            { active: true, size: 10.5, px: 6, py: 3 },
                          ),
                        ),
                    )
                    .child(
                      retroButton(
                        `ref-${role.id}`,
                        "[ REFRESH ]",
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            await refreshAgentHealthAction(role.id);
                            cx.notify();
                          });
                        },
                        { size: 10.5, px: 6, py: 3 },
                      ),
                    )
                    .child(
                      retroButton(
                        `mon-${role.id}`,
                        hStatus === HEALTH_STATUSES.MONITORING_DISABLED ? "[ MON: OFF ]" : "[ MON: ON ]",
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            await toggleAgentMonitoringAction(role.id);
                            cx.notify();
                          });
                        },
                        { size: 10.5, px: 6, py: 3 },
                      ),
                    )
                    .when(!isRunning, (el) =>
                      el.child(
                        retroButton(
                          `start-${role.id}`,
                          "[ START ]",
                          (_e, cx) => {
                            cx.spawn(async () => {
                              const res = await launchRole(role.id);
                              setShared(
                                "itcc.agentsBanner",
                                res.ok
                                  ? `Started ${role.name} (${res.sessionId}).`
                                  : res.error,
                              );
                            });
                          },
                          { size: 11, px: 7, py: 3, disabled: !role.enabled },
                        ),
                      ),
                    )
                    .when(isRunning, (el) =>
                      el
                        .child(
                          retroButton(
                            `focus-${role.id}`,
                            "[ FOCUS ]",
                            () => focusRole(role.id),
                            { size: 11, px: 7, py: 3 },
                          ),
                        )
                        .child(
                          retroButton(
                            `stop-${role.id}`,
                            "[ STOP ]",
                            (_e, cx) => {
                              cx.spawn(async () => {
                                const res = await stopRole(role.id, false);
                                if (res.needsConfirmation) {
                                  this.openDetail(role.id, "overview");
                                  setShared("itcc.agentsBanner", res.error);
                                } else {
                                  setShared(
                                    "itcc.agentsBanner",
                                    res.ok ? `Stopped ${role.name}.` : res.error,
                                  );
                                }
                              });
                            },
                            { size: 11, px: 7, py: 3, danger: true },
                          ),
                        ),
                    )
                    .child(
                      retroButton(
                        `detail-${role.id}`,
                        "[ DETAILS ]",
                        () => this.openDetail(role.id, "overview"),
                        { size: 11, px: 7, py: 3 },
                      ),
                    )
                    .child(
                      retroButton(
                        `cfg-${role.id}`,
                        "[ CONFIG ]",
                        () => this.openDetail(role.id, "config"),
                        { size: 11, px: 7, py: 3 },
                      ),
                    )
                    .child(
                      retroButton(
                        `toggle-${role.id}`,
                        role.enabled ? "[ ON ]" : "[ OFF ]",
                        (_e, cx) => {
                          cx.spawn(async () => {
                            await toggleRoleEnabled(role.id);
                          });
                        },
                        { size: 11, px: 6, py: 3, active: role.enabled },
                      ),
                    ),
                );
            }),
          ),
      );
  }

  renderSettingsView() {
    const cfg = getConfigStore();
    const meta = getInstallMeta();
    const appPrefs = getAppearanceSettings();
    const previewId = this.previewThemeId ?? appPrefs.theme;
    const pt = getThemeTokens(previewId);

    const applySetting = (key, values, cx) => {
      const nextVal = cycleValue(values, appPrefs[key]);
      const next = updateAppearanceSetting(key, nextVal);
      cx.spawn(async (cx) => {
        await saveAppearanceAction(next);
        cx.notify();
      });
    };

    return panelBox("itcc-settings")
      .size_full()
      .p(12)
      .gap(10)
      .overflow_y_scrollbar()
      .child(
        h_flex()
          .w_full()
          .items_center()
          .justify_between()
          .child(sectionBadge("SETTINGS"))
          .child(mockTag(`v${meta.version || APP_VERSION}`)),
      )
      .child(
        v_flex()
          .w_full()
          .p(10)
          .gap(8)
          .bg(C.card)
          .when(true, chalkBorderOr(C.border))
          .child(
            h_flex()
              .w_full()
              .items_center()
              .justify_between()
              .child(
                div()
                  .text_size(uiFontSize(0))
                  .font_semibold()
                  .text_color(C.text)
                  .child("APPEARANCE & THEME SYSTEM"),
              )
              .child(
                div()
                  .text_size(uiTextSize(11))
                  .text_color(C.muted)
                  .child(
                    `Active: ${appPrefs.theme === "classic-chalkboard" ? "Chalk" : (THEMES[appPrefs.theme]?.label ?? appPrefs.theme)} · ${TEXT_SIZE_PRESETS[appPrefs.textSize]?.label ?? "Medium (100%)"}`,
                  ),
              ),
          )
          .child(
            div()
              .text_size(uiTextSize(10.5))
              .font_semibold()
              .text_color(C.muted)
              .child("THEME"),
          )
          .child(
            h_flex()
              .flex_wrap()
              .items_center()
              .gap(8)
              .children(
                [
                  { id: "slate-terminal", label: "Slate Terminal", theme: "slate-terminal", themeStyle: "classic-terminal" },
                  { id: "darcula", label: "Darcula", theme: "darcula", themeStyle: "classic-terminal" },
                  { id: "chalk", label: "Chalk", theme: "classic-chalkboard", themeStyle: "chalk" },
                ].map((opt) => {
                  const isActive = appPrefs.theme === opt.theme;
                  return retroButton(
                    `theme-pick-${opt.id}`,
                    isActive ? `[ * ${opt.label} ]` : `[ ${opt.label} ]`,
                    (_e, cx) => {
                      this.previewThemeId = opt.theme;
                      const next = {
                        ...getAppearanceSettings(),
                        theme: opt.theme,
                        themeStyle: opt.themeStyle,
                      };
                      setShared("itcc.appearance", next);
                      cx.spawn(async (cx) => {
                        await saveAppearanceAction(next);
                        cx.notify();
                      });
                    },
                    { active: isActive },
                  );
                }),
              )
              .child(
                retroButton("theme-reset", "[ RESET TO DEFAULT ]", (_e, cx) => {
                  this.previewThemeId = DEFAULT_APPEARANCE.theme;
                  setShared("itcc.appearance", { ...DEFAULT_APPEARANCE });
                  cx.spawn(async (cx) => {
                    await saveAppearanceAction({ ...DEFAULT_APPEARANCE });
                    cx.notify();
                  });
                }),
              ),
          )
          .child(
            div()
              .text_size(uiTextSize(10.5))
              .font_semibold()
              .text_color(C.muted)
              .child("TEXT SIZE (INDEPENDENT)"),
          )
          .child(
            h_flex()
              .flex_wrap()
              .items_center()
              .gap(8)
              .children(
                TEXT_SIZE_ORDER.map((szId) => {
                  const sz = TEXT_SIZE_PRESETS[szId];
                  const isActive = (appPrefs.textSize ?? "medium") === szId;
                  return retroButton(
                    `text-size-${szId}`,
                    isActive ? `[ * ${sz.label} ]` : `[ ${sz.label} ]`,
                    (_e, cx) => {
                      const next = updateAppearanceSetting("textSize", szId);
                      cx.spawn(async (cx) => {
                        await saveAppearanceAction(next);
                        cx.notify();
                      });
                    },
                    { active: isActive },
                  );
                }),
              ),
          )
          .child(
            v_flex()
              .w_full()
              .p(8)
              .gap(4)
              .bg(C.panel)
              .when(true, chalkBorderOr(C.borderInner))
              .child(
                div()
                  .text_size(uiTextSize(12.5))
                  .font_semibold()
                  .text_color(C.text)
                  .child("Live Typography Preview — Heading & Card Title"),
              )
              .child(
                div()
                  .text_size(uiTextSize(11.5))
                  .text_color(C.muted)
                  .child("Body text: Task requirements, agent status, and QA findings scale immediately without restarting agents."),
              )
              .child(
                div()
                  .text_size(uiTextSize(10))
                  .text_color(C.dim)
                  .child("Terminal font note: Herdr manages live terminal font size via layout/app zoom (no independent JS terminal font_size API)."),
              ),
          )
          .child(
            v_flex()
              .w_full()
              .mt(8)
              .p(8)
              .gap(6)
              .bg(C.panel)
              .when(true, chalkBorderOr(C.borderInner))
              .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.sage).child("EXECUTION EFFICIENCY (QoL-2)"))
              .child(
                h_flex()
                  .gap(6)
                  .children(
                    EXECUTION_MODES.map((m) => {
                      const eff = getEfficiencySettings();
                      return retroButton(
                        `eff-mode-${m}`,
                        eff.defaultExecutionMode === m ? `[ * ${m} ]` : `[ ${m} ]`,
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            await saveEfficiencySettingsAction({ ...eff, defaultExecutionMode: m });
                            cx.notify();
                          });
                        },
                        { active: eff.defaultExecutionMode === m },
                      );
                    }),
                  ),
              )
              .child(
                h_flex()
                  .gap(6)
                  .children(
                    [
                      ["conciseCommunication", "Concise Comms"],
                      ["reuseHealthySessions", "Reuse Sessions"],
                      ["automaticStageHandoff", "Auto Handoff"],
                      ["parallelIndependentTasks", "Parallel Tasks"],
                      ["adaptiveRuntimePolling", "Adaptive Poll"],
                      ["proportionalValidation", "Proportional QA"],
                      ["lightweightReporting", "Light Reports"],
                    ].map(([key, label]) => {
                      const eff = getEfficiencySettings();
                      const on = Boolean(eff[key]);
                      return retroButton(
                        `eff-tog-${key}`,
                        `${label}: ${on ? "ON" : "OFF"}`,
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            await saveEfficiencySettingsAction({ ...eff, [key]: !on });
                            cx.notify();
                          });
                        },
                        { active: on, size: 10.5, px: 6, py: 2 },
                      );
                    }),
                  ),
              ),
          )
          .child(
            v_flex()
              .id("theme-live-preview")
              .w_full()
              .p(10)
              .gap(6)
              .bg(pt.bg)
              .when(true, chalkBorderOr(pt.border))
              .child(
                h_flex()
                  .w_full()
                  .items_center()
                  .justify_between()
                  .child(
                    div()
                      .px(8)
                      .py(2)
                      .bg(pt.heading)
                      .text_size(uiTextSize(11.5))
                      .font_semibold()
                      .text_color(pt.text)
                      .child(`LIVE PREVIEW — ${pt.label.toUpperCase()}`),
                  )
                  .child(
                    div()
                      .px(8)
                      .py(2)
                      .bg(pt.activeNav)
                      .text_size(uiTextSize(11))
                      .text_color(pt.text)
                      .child("> Active Selection"),
                  ),
              )
              .child(
                h_flex()
                  .w_full()
                  .p(8)
                  .gap(12)
                  .items_center()
                  .justify_between()
                  .bg(pt.panel)
                  .when(true, chalkBorderOr(pt.border))
                  .child(
                    v_flex()
                      .gap(2)
                      .child(div().text_size(uiTextSize(12)).font_semibold().text_color(pt.text).child("Primary Text (#" + pt.text.slice(1) + ")"))
                      .child(div().text_size(uiTextSize(11)).text_color(pt.muted).child("Secondary Text (#" + pt.muted.slice(1) + ")")),
                  )
                  .child(
                    h_flex()
                      .gap(10)
                      .child(div().text_size(uiTextSize(11)).font_semibold().text_color(pt.green).child("● working"))
                      .child(div().text_size(uiTextSize(11)).font_semibold().text_color(pt.amber).child("● approval"))
                      .child(div().text_size(uiTextSize(11)).font_semibold().text_color(pt.purple).child("● review"))
                      .child(div().text_size(uiTextSize(11)).font_semibold().text_color(pt.red).child("● error")),
                  ),
              ),
          )
          .child(
            h_flex()
              .flex_wrap()
              .gap(8)
              .child(
                retroButton("app-font", `Font: ${appPrefs.fontSize}px`, (_e, cx) =>
                  applySetting("fontSize", [12, 13, 14], cx),
                ),
              )
              .child(
                retroButton("app-spacing", `Spacing: ${appPrefs.lineSpacing}`, (_e, cx) =>
                  applySetting("lineSpacing", ["compact", "comfortable", "relaxed"], cx),
                ),
              )
              .child(
                retroButton("app-border", `Border: ${appPrefs.borderIntensity}`, (_e, cx) =>
                  applySetting("borderIntensity", ["subtle", "normal", "chalk"], cx),
                ),
              )
              .child(
                retroButton("app-tex", `Texture: ${Math.round((appPrefs.chalkTextureIntensity ?? 0) * 100)}%`, (_e, cx) =>
                  applySetting("chalkTextureIntensity", [0, 0.04, 0.08], cx),
                ),
              )
              .child(
                retroButton("app-density", `Density: ${appPrefs.panelDensity}`, (_e, cx) =>
                  applySetting("panelDensity", ["standard", "compact"], cx),
                ),
              ),
          ),
      )
      .child(
        v_flex()
          .w_full()
          .p(10)
          .gap(8)
          .bg(C.card)
          .when(true, chalkBorderOr(C.borderInner))
          .child(
            div()
              .text_size(uiTextSize(12.5))
              .font_semibold()
              .text_color(C.text)
              .child(`IT COMMAND CENTER — v${meta.version || APP_VERSION} (${meta.installMode || "portable"})`),
          )
          .child(
            div()
              .text_size(uiTextSize(11.5))
              .text_color(C.green)
              .child(
                `Installed: ${meta.installedAt ? meta.installedAt.slice(0, 19).replace("T", " ") : "local dev"} • Upgraded: ${meta.updatedAt ? meta.updatedAt.slice(0, 19).replace("T", " ") : "—"}${meta.herdrVersion ? ` • Herdr: ${meta.herdrVersion}` : ""}`,
              ),
          )
          .child(
            div()
              .text_size(uiTextSize(12))
              .text_color(C.muted)
              .child(
                `Activity retention: max ${cfg.retention.maxEvents} events / ${cfg.retention.maxAgeDays} days (redacted local JSON).`,
              ),
          )
          .child(
            div()
              .text_size(uiTextSize(12))
              .text_color(C.muted)
              .child(
                "Approval layers: Platform Workflow (policy gates) • Provider Permission (native terminal handoff) • Task Result (Kanban Done gate).",
              ),
          )
          .child(
            div()
              .text_size(uiTextSize(12))
              .text_color(C.muted)
              .child("Click any agent in IT DIVISION or Agents to edit independent provider/model/permission settings."),
          )
          .child(
            v_flex()
              .w_full()
              .p(10)
              .gap(8)
              .bg(C.card)
              .when(true, chalkBorderOr(C.border))
              .child(
                div()
                  .text_size(uiFontSize(0))
                  .font_semibold()
                  .text_color(C.text)
                  .child("APPROVAL & QUEUE SETTINGS"),
              )
              .child(
                h_flex()
                  .flex_wrap()
                  .items_center()
                  .gap(8)
                  .child(
                    retroButton(
                      "set-apr-autofocus",
                      `Auto Focus Next: ${appPrefs.approvalAutoFocusNext ? "ON" : "OFF"}`,
                      (_e, cx) => applySetting("approvalAutoFocusNext", [false, true], cx),
                      { active: Boolean(appPrefs.approvalAutoFocusNext) },
                    ),
                  )
                  .child(
                    retroButton(
                      "set-apr-restore",
                      `Restore Terminal: ${appPrefs.approvalRestorePreviousTerminal !== false ? "ON" : "OFF"}`,
                      (_e, cx) => applySetting("approvalRestorePreviousTerminal", [true, false], cx),
                      { active: appPrefs.approvalRestorePreviousTerminal !== false },
                    ),
                  )
                  .child(
                    retroButton(
                      "set-apr-sound",
                      `Approval Sound: ${appPrefs.approvalNotificationSound !== false ? "ON" : "OFF"}`,
                      (_e, cx) => applySetting("approvalNotificationSound", [true, false], cx),
                      { active: appPrefs.approvalNotificationSound !== false },
                    ),
                  )
                  .child(
                    retroButton(
                      "set-apr-count",
                      `Show Pending Count: ${appPrefs.approvalShowPendingCount !== false ? "ON" : "OFF"}`,
                      (_e, cx) => applySetting("approvalShowPendingCount", [true, false], cx),
                      { active: appPrefs.approvalShowPendingCount !== false },
                    ),
                  )
                  .child(
                    retroButton(
                      "set-apr-sort",
                      `Queue Sort: ${appPrefs.approvalQueueSorting ?? "oldest_first"}`,
                      (_e, cx) => applySetting("approvalQueueSorting", ["oldest_first", "highest_risk", "agent"], cx),
                    ),
                  )
                  .child(
                    retroButton(
                      "set-apr-allws",
                      `All Workspaces: ${appPrefs.approvalShowAllWorkspaces ? "ON" : "OFF"}`,
                      (_e, cx) => applySetting("approvalShowAllWorkspaces", [false, true], cx),
                      { active: Boolean(appPrefs.approvalShowAllWorkspaces) },
                    ),
                  ),
              )
              .child(
                div()
                  .text_size(uiTextSize(11))
                  .text_color(C.muted)
                  .child(
                    "Shortcuts: Alt+Shift+6 (Open Approval Center) • Alt+Shift+R (Start Sequential Review) • Alt+Left/Right (Prev/Next) • Escape (Exit Queue). No conflicts with Herdr or provider keys.",
                  ),
              ),
          )
          .child(
            h_flex()
              .pt(4)
              .gap(8)
              .child(
                retroButton(
                  "btn-settings-workspaces",
                  "[ WORKSPACES ]",
                  () => this.openWorkspaceManager("workspaces"),
                  { active: true },
                ),
              )
              .child(
                retroButton(
                  "btn-settings-memory",
                  "[ MEMORY ]",
                  () => this.openWorkspaceManager("memory"),
                ),
              )
              .child(
                retroButton(
                  "btn-settings-team-mgmt",
                  "[ MANAGE TEAM ]",
                  () => this.openTeamManagement(),
                ),
              )
              .child(
                retroButton(
                  "btn-settings-notifs",
                  "[ NOTIFICATIONS ]",
                  () => this.openNotifications("prefs"),
                ),
              )
              .child(
                retroButton("btn-open-herdr-settings", "[ HERDR SETTINGS ]", () =>
                  run("app.settings", { section: "look" }),
                ),
              )
              .child(
                retroButton("btn-switch-main", "[ DEFAULT LAYOUT ]", () =>
                  run("layout.switch", { name: "main" }),
                ),
              ),
          ),
      );
  }

  renderTermTabs() {
    const enabledRoles = getActiveProjectRoles({ onlyEnabled: true });
    const runtime = getLiveRuntime();
    const activeTab = normalizeAgentTab(shared("itcc.agent"), enabledRoles);
    const activeRole = enabledRoles.find((r) => r.id === activeTab) ?? enabledRoles[0];
    const activeRt = activeRole
      ? runtime[activeRole.id] ?? { status: "offline", sessionId: null }
      : { status: "offline", sessionId: null };
    const statusInfo = STATUS_DISPLAY[activeRt.status] ?? STATUS_DISPLAY.unknown;

    return h_flex()
      .id("itcc-term-tabs")
      .size_full()
      .px(10)
      .items_center()
      .justify_between()
      .bg(C.panel)
      .border_b_1()
      .border_color(C.borderInner)
      .child(
        h_flex()
          .items_center()
          .gap(6)
          .children(
            enabledRoles.map((r) => {
              const rt = runtime[r.id] ?? { status: "offline", sessionId: null };
              const isSelected = r.id === activeTab;
              const tabPendingCount = (getApprovalsStore()?.approvals ?? []).filter(
                (a) => a.status === APPROVAL_STATES.PENDING && a.requesting_agent_id === r.id,
              ).length;
              return themedBorder(
                h_flex()
                  .id(`tab-${r.id}`)
                  .px(8)
                  .py(3)
                  .gap(5)
                  .items_center()
                  .bg(isSelected ? C.sage : C.card)
                  .cursor_pointer()
                  .hover((s) => s.bg(isSelected ? C.sage : C.hover))
                  .on_click(() => {
                    setShared("itcc.agent", r.id);
                    if (rt.sessionId) {
                      focusRole(r.id);
                    } else {
                      this.openDetail(r.id, "overview");
                    }
                  })
                  .child(statusDot(rt.status))
                  .child(
                    div()
                      .text_size(uiTextSize(11.5))
                      .font_semibold()
                      .text_color(isSelected ? C.darkText : C.text)
                      .child(r.tabLabel),
                  )
                  .when(tabPendingCount > 0, (tp) =>
                    tp.child(
                      div()
                        .text_size(uiTextSize(10.5))
                        .font_semibold()
                        .text_color(C.amber)
                        .child(`!${tabPendingCount}`),
                    ),
                  ),
                {
                  borderColor: tabPendingCount > 0 ? C.amber : isSelected ? C.border : C.borderInner,
                  opacity: isSelected ? 0.85 : 0.55,
                },
              );
            }),
          ),
      )
      .child(
        div()
          .text_size(uiTextSize(11))
          .text_color(C.muted)
          .child(
            activeRt.sessionId
              ? `AI(${activeRole.shortName})> ${activeRt.sessionId} (${statusInfo.short})`
              : `AI(${activeRole.shortName})> offline`,
          ),
      );
  }

  renderRightPanel() {
    const project = resolveProject(shared("itcc.project"), DEFAULT_PROJECTS);
    const visibleRoles = getActiveProjectRoles();
    const runtime = getLiveRuntime();
    const activeTab = normalizeAgentTab(shared("itcc.agent"), visibleRoles);
    const activeWs = getActiveWorkspace();
    const healthSnap = getWorkspaceHealthSnapshot(project);
    const allTasks = scopeRecordsToWorkspace(getTasksStore().tasks, project, activeWs);
    const activeTasksByAgent = new Map();
    for (const t of allTasks) {
      if (t.archived) continue;
      if ((t.status === "in_progress" || t.status === "in_review") && t.assigned_agent) {
        if (!activeTasksByAgent.has(t.assigned_agent)) {
          activeTasksByAgent.set(t.assigned_agent, t);
        }
      }
    }

    const aprStore = getApprovalsStore();
    const appearance = getAppearanceSettings();
    const rawPendingApprovals = appearance.approvalShowAllWorkspaces
      ? (aprStore.approvals ?? []).filter((a) => a.status === APPROVAL_STATES.PENDING)
      : scopeRecordsToWorkspace(
          (aprStore.approvals ?? []).filter((a) => a.status === APPROVAL_STATES.PENDING),
          project,
          activeWs,
        );
    const pendingApprovals = sortApprovalsForQueue(
      rawPendingApprovals,
      appearance.approvalQueueSorting ?? "oldest_first",
    );
    const pendingAprsByAgent = new Map();
    for (const a of pendingApprovals) {
      if (!pendingAprsByAgent.has(a.requesting_agent_id)) {
        pendingAprsByAgent.set(a.requesting_agent_id, []);
      }
      pendingAprsByAgent.get(a.requesting_agent_id).push(a);
    }

    const wlStore = getEffectiveWorklogStore();
    const recentWork = scopeRecordsToWorkspace(wlStore.workItems, project, activeWs)
      .filter((w) => !/^(agent_idle|agent_working)$/i.test(String(w.event_type ?? "")))
      .slice(0, 3);

    const hSum = healthSnap.summary ?? { healthy: 0, warning: 0, critical: 0 };
    const totalAgents = healthSnap.list?.length ?? hSum.total ?? 0;
    const healthOverall = hSum.critical > 0
      ? { label: "critical", color: C.red }
      : hSum.warning > 0
        ? { label: "warning", color: C.amber }
        : { label: "healthy", color: C.green };

    return v_flex()
      .id("itcc-right")
      .size_full()
      .bg(C.bg)
      .gap(8)
      .child(
        panelBox("right-division")
          .flex_1()
          .min_h(0)
          .w_full()
          .p(10)
          .gap(8)
          .child(
            h_flex()
              .w_full()
              .items_center()
              .justify_between()
              .child(sectionBadge("IT DIVISION"))
              .child(
                retroButton(
                  "right-team-btn",
                  "[ + ]",
                  () => this.openTeamManagement(),
                  { size: 10.5, px: 6, py: 2 },
                ),
              ),
          )
          .child(
            v_flex()
              .id("right-division-list")
              .flex_1()
              .min_h(0)
              .w_full()
              .gap(6)
              .overflow_y_scrollbar()
              .children(
                visibleRoles.map((r) => {
                  const rt = runtime[r.id] ?? { status: "offline", sessionId: null };
                  const info = STATUS_DISPLAY[rt.status] ?? STATUS_DISPLAY.unknown;
                  const hEval = healthSnap.byRole[r.id];
                  const activeInc = hEval?.activeIncident ?? null;
                  const hStatus = hEval?.healthStatus ?? HEALTH_STATUSES.UNKNOWN;
                  const currentTask = activeTasksByAgent.get(r.id) ?? null;
                  const rolePendingAprs = pendingAprsByAgent.get(r.id) ?? [];
                  const statusLabel = !r.enabled
                    ? "disabled"
                    : activeInc
                      ? `${hStatus}`
                      : rt.status === "offline"
                        ? "offline"
                        : `${info.short}`;
                  const statusColor = !r.enabled
                    ? C.dim
                    : hStatus === HEALTH_STATUSES.CRITICAL
                      ? C.red
                      : hStatus === HEALTH_STATUSES.WARNING || hStatus === HEALTH_STATUSES.RECOVERING
                        ? C.amber
                        : C[info.colorKey] ?? C.slate;
                  const selected = r.id === activeTab;

                  return v_flex()
                    .id(`div-${r.id}`)
                    .w_full()
                    .px(6)
                    .py(4)
                    .gap(2)
                    .bg(selected ? C.hover : C.card)
                    .cursor_pointer()
                    .hover((s) => s.bg(C.hover))
                    .on_click(() =>
                      activeInc
                        ? this.openIncidentDetail(activeInc.incident_id)
                        : this.openDetail(r.id, "overview"),
                    )
                    .child(
                      h_flex()
                        .w_full()
                        .items_center()
                        .justify_between()
                        .gap(6)
                        .child(
                          h_flex()
                            .flex_1()
                            .min_w(0)
                            .items_center()
                            .gap(8)
                            .child(pixelAvatar(r.avatar, 30, 30))
                            .child(
                              div()
                                .flex_1()
                                .min_w(0)
                                .truncate()
                                .text_size(uiTextSize(12.5))
                                .text_color(r.enabled ? C.text : C.dim)
                                .child(r.name),
                            ),
                        )
                        .child(
                          h_flex()
                            .flex_none()
                            .items_center()
                            .gap(5)
                            .when(rolePendingAprs.length > 0, (ap) =>
                              ap.child(
                                div()
                                  .id(`div-apr-${r.id}`)
                                  .px(4)
                                  .bg(C.bg)
                                  .when(true, chalkBorderOr(C.amber))
                                  .text_size(uiTextSize(10))
                                  .font_semibold()
                                  .text_color(C.amber)
                                  .cursor_pointer()
                                  .on_click(() => {
                                    setShared("itcc.selectedApprovalId", rolePendingAprs[0].approval_id);
                                    setShared("itcc.nav", "approvals");
                                  })
                                  .child(`!${rolePendingAprs.length}`),
                              ),
                            )
                            .child(div().text_size(uiTextSize(12)).text_color(C.muted).child(":"))
                            .child(
                              div()
                                .text_size(uiTextSize(12))
                                .font_semibold()
                                .text_color(statusColor)
                                .child(statusLabel),
                            ),
                        ),
                    )
                    .when(Boolean(activeInc), (ai) =>
                      ai.child(
                        div()
                          .pl(34)
                          .w_full()
                          .truncate()
                          .text_size(uiTextSize(10.5))
                          .text_color(statusColor)
                          .child(`! ${activeInc.category}`),
                      ),
                    )
                    .when(Boolean(currentTask), (ct) =>
                      ct.child(
                        div()
                          .pl(34)
                          .w_full()
                          .truncate()
                          .text_size(uiTextSize(10.5))
                          .text_color(C.muted)
                          .child(`${currentTask.task_id}: ${currentTask.title}`),
                      ),
                    );
                }),
              ),
          ),
      )
      .child(
        panelBox("right-approval")
          .flex_none()
          .w_full()
          .p(9)
          .gap(6)
          .child(
            h_flex()
              .w_full()
              .items_center()
              .justify_between()
              .child(sectionBadge(`APPROVAL QUEUE (${pendingApprovals.length})`))
              .when(pendingApprovals.length > 0, (p) =>
                p.child(
                  div()
                    .text_size(uiTextSize(10))
                    .font_semibold()
                    .text_color(C.amber)
                    .child(`${pendingApprovals.length} pending`),
                ),
              ),
          )
          .child(
            pendingApprovals.length > 0
              ? v_flex()
                  .w_full()
                  .gap(6)
                  .children(
                    pendingApprovals.slice(0, 3).map((apr) => {
                      const canDirect = supportsDirectApproval(apr);
                      const roleObj = visibleRoles.find((r) => r.id === apr.requesting_agent_id);
                      const waitTxt = formatWaitingDuration(getWaitingDurationMs(apr));
                      const opTxt = apr.requested_operation || apr.requested_action || apr.title || apr.approval_id;
                      const typeTxt = REQUEST_TYPE_LABELS[apr.request_type] ?? "Permission";
                      return cardBox(`qapr-${apr.approval_id}`, { texture: false, opacity: 0.55 })
                        .w_full()
                        .p(6)
                        .gap(3)
                        .child(
                          h_flex()
                            .w_full()
                            .items_center()
                            .justify_between()
                            .child(
                              div()
                                .text_size(uiTextSize(11))
                                .font_semibold()
                                .text_color(C.text)
                                .child(roleObj?.name ?? apr.requesting_agent_id),
                            )
                            .child(
                              div()
                                .text_size(uiTextSize(10))
                                .font_semibold()
                                .text_color(
                                  apr.risk_level === "high" || apr.risk_level === "critical"
                                    ? C.red
                                    : apr.risk_level === "medium"
                                      ? C.amber
                                      : C.green,
                                )
                                .child(`Risk: ${String(apr.risk_level ?? "unknown").toUpperCase()}`),
                            ),
                        )
                        .child(
                          div()
                            .text_size(uiTextSize(10))
                            .text_color(C.muted)
                            .child(`${typeTxt} • Waiting: ${waitTxt}`),
                        )
                        .child(
                          div()
                            .w_full()
                            .truncate()
                            .text_size(uiTextSize(11))
                            .text_color(C.text)
                            .child(opTxt),
                        )
                        .child(
                          h_flex()
                            .w_full()
                            .justify_end()
                            .gap(4)
                            .when(canDirect, (dEl) =>
                              dEl
                                .child(
                                  retroButton(
                                    `qapr-ok-${apr.approval_id}`,
                                    "[ APPROVE ]",
                                    (_e, cx) => {
                                      cx.spawn(async (cx) => {
                                        await decideCentralApprovalAction(apr.approval_id, {
                                          decision: APPROVAL_STATES.APPROVED,
                                        });
                                        cx.notify();
                                      });
                                    },
                                    { active: true, size: 9.5, px: 5, py: 1 },
                                  ),
                                )
                                .child(
                                  retroButton(
                                    `qapr-rej-${apr.approval_id}`,
                                    "[ REJECT ]",
                                    (_e, cx) => {
                                      cx.spawn(async (cx) => {
                                        await decideCentralApprovalAction(apr.approval_id, {
                                          decision: APPROVAL_STATES.REJECTED,
                                        });
                                        cx.notify();
                                      });
                                    },
                                    { size: 9.5, px: 5, py: 1 },
                                  ),
                                ),
                            )
                            .child(
                              retroButton(
                                `qapr-rev-${apr.approval_id}`,
                                "[ REVIEW ]",
                                () => {
                                  setShared("itcc.selectedApprovalId", apr.approval_id);
                                  setShared("itcc.nav", "approvals");
                                },
                                { size: 9.5, px: 5, py: 1 },
                              ),
                            )
                            .when(Boolean(apr.session_id), (fEl) =>
                              fEl.child(
                                retroButton(
                                  `qapr-foc-${apr.approval_id}`,
                                  "[ FOCUS ]",
                                  () => focusApprovalTerminalAction(apr.approval_id),
                                  { size: 9.5, px: 5, py: 1 },
                                ),
                              ),
                            ),
                        );
                    }),
                  )
                  .child(
                    retroButton(
                      "right-apr-review-all",
                      "[ REVIEW ALL REQUESTS ]",
                      () => {
                        setShared("itcc.startSequentialReview", true);
                        setShared("itcc.nav", "approvals");
                      },
                      { active: true, size: 10, px: 7, py: 2 },
                    ),
                  )
              : div()
                  .text_size(uiTextSize(11))
                  .text_color(C.dim)
                  .child("No pending approval requests."),
          ),
      )
      .child(
        panelBox("right-activity")
          .flex_none()
          .w_full()
          .p(9)
          .gap(5)
          .child(sectionBadge("ACTIVITY"))
          .child(
            recentWork.length > 0
              ? v_flex()
                  .w_full()
                  .gap(4)
                  .children(
                    recentWork.map((w, idx) =>
                      div()
                        .id(`right-act-${idx}`)
                        .w_full()
                        .truncate()
                        .text_size(uiTextSize(10.5))
                        .text_color(C.muted)
                        .child(`[${formatActivityTime(w.timestamp)}] ${w.summary ?? w.event_type ?? "activity"}`),
                    ),
                  )
              : div()
                  .text_size(uiTextSize(11))
                  .text_color(C.dim)
                  .child("No recent activity."),
          ),
      )
      .child(
        panelBox("right-system-health")
          .flex_none()
          .w_full()
          .p(8)
          .cursor_pointer()
          .hover((s) => s.bg(C.hover))
          .on_click(() => this.openRecoveryCenter())
          .child(
            h_flex()
              .w_full()
              .items_center()
              .justify_between()
              .gap(6)
              .child(sectionBadge("SYSTEM HEALTH"))
              .child(
                h_flex()
                  .items_center()
                  .gap(5)
                  .child(div().text_size(uiTextSize(11.5)).text_color(C.muted).child(":"))
                  .child(
                    div()
                      .text_size(uiTextSize(11.5))
                      .font_semibold()
                      .text_color(healthOverall.color)
                      .child(`${healthOverall.label} (${hSum.healthy}/${totalAgents})`),
                  ),
              ),
          ),
      );
  }
}
