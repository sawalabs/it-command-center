// Agent Detail View overlay: Information, Current Work, Lifecycle Controls,
// Per-Agent Activity History (with filters), and Role Configuration Editor.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { closeOverlay, pickFolder, terminals } from "herdr";
import {
  C,
  STATUS_COLORS,
  sectionBadge,
  retroButton,
  pixelAvatar,
  evidenceBadge,
  statusDot,
  uiTextSize,
  chalkBorderOr,
} from "./ui.js";
import { PROVIDERS, getProvider } from "./providers.js";
import { STATUS_DISPLAY } from "./runtime.js";
import {
  ACTIVITY_TYPES,
  filterActivities,
  formatActivityTime,
} from "./activity.js";
import { getActiveTaskForAgent } from "./orchestrator.js";
import {
  getActiveProjectTeam,
  getActivityStore,
  getOrchestrationStore,
  getEffectiveWorklogStore,
  getProviderProbes,
  getLiveRuntime,
  saveRoleConfiguration,
  toggleRoleEnabled,
  launchRole,
  stopRole,
  restartRole,
  focusRole,
  delegateTaskToRole,
  cancelOrchestrationTask,
  collectLiveEvidenceForRole,
} from "./controller.js";
import { filterRecords } from "./work-history.js";
import {
  renderHistoryViewTabs,
  renderWorkHistoryList,
  renderConversationHistoryList,
  renderExecutionHistoryList,
} from "./history-views.js";

function infoRow(label, value, valueColor = C.text) {
  return h_flex()
    .w_full()
    .min_w(0)
    .items_start()
    .justify_between()
    .gap(10)
    .child(div().flex_none().text_size(uiTextSize(11.5)).text_color(C.muted).child(label))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .text_size(uiTextSize(12))
        .text_color(valueColor)
        .child(String(value ?? "—")),
    );
}

export function renderAgentDetailView(view, roleId, overlayId) {
  const team = getActiveProjectTeam();
  const roles = team.roles ?? [];
  const role = roles.find((r) => r.id === roleId) ?? roles[0] ?? null;
  if (!role) {
    return panelBox("itcc-agent-detail-empty")
      .size_full()
      .p(16)
      .items_center()
      .justify_center()
      .child(
        div()
          .text_size(uiTextSize(12.5))
          .text_color(C.muted)
          .child("No roles configured in active project team."),
      );
  }
  const runtimeMap = getLiveRuntime();
  const rt = runtimeMap[role.id] ?? {
    status: "offline",
    statusSource: "runtime",
    sessionId: null,
  };
  const statusInfo = STATUS_DISPLAY[rt.status] ?? STATUS_DISPLAY.unknown;
  const statusColor = C[statusInfo.colorKey] ?? C.slate;
  const orch = getOrchestrationStore();
  const currentTask = getActiveTaskForAgent(orch.tasks, role.id);
  const tab = view.detailTab ?? "overview";

  const setBanner = (msg, isErr = false) => {
    view.detailBanner = { msg, isErr };
  };

  const renderOverviewTab = () => {
    const lastAct = rt.lastActivityMs
      ? formatActivityTime(new Date(rt.lastActivityMs).toISOString())
      : "—";
    const isRunning = Boolean(rt.sessionId);
    const isBusy = rt.status === "working" || rt.status === "awaiting_input";

    return v_flex()
      .flex_1()
      .min_h(0)
      .w_full()
      .gap(10)
      .overflow_y_scrollbar()
      .child(
        h_flex()
          .w_full()
          .gap(10)
          .child(
            // Agent Information
            v_flex()
              .flex_1()
              .p(10)
              .gap(6)
              .bg(C.card)
              .when(true, chalkBorderOr(C.borderInner))
              .child(sectionBadge("AGENT INFORMATION"))
              .child(infoRow("Agent Name", role.name))
              .child(infoRow("Role", role.role))
              .child(infoRow("Provider", `${getProvider(role.provider).label} (${role.command})`))
              .child(infoRow("Model", role.model || "default"))
              .child(
                infoRow(
                  "Runtime Status",
                  `${statusInfo.label} [${rt.statusSource.toUpperCase()}]`,
                  statusColor,
                ),
              )
              .child(infoRow("Session Ref", rt.sessionId ?? "none (offline)"))
              .child(infoRow("Working Dir", rt.cwd || "(inherits workspace)"))
              .child(infoRow("Last Activity", lastAct))
              .child(infoRow("Role Enabled", role.enabled ? "yes" : "disabled", role.enabled ? C.green : C.dim)),
          )
          .child(
            // Current Work
            v_flex()
              .flex_1()
              .p(10)
              .gap(6)
              .bg(C.card)
              .when(true, chalkBorderOr(C.borderInner))
              .child(sectionBadge("CURRENT WORK"))
              .when(!currentTask, (el) =>
                el
                  .child(div().pt(6).text_size(uiTextSize(12)).text_color(C.muted).child("No active orchestrated task."))
                  .child(
                    div()
                      .text_size(uiTextSize(11.5))
                      .text_color(C.dim)
                      .child("Use Delegate Task below to assign a scoped task."),
                  ),
              )
              .when(Boolean(currentTask), (el) =>
                el
                  .child(infoRow("Current Task", currentTask.title))
                  .child(infoRow("Task ID", currentTask.task_id))
                  .child(infoRow("Objective", currentTask.objective))
                  .child(infoRow("Assigned By", currentTask.assigned_by))
                  .child(infoRow("Started At", formatActivityTime(currentTask.started_at)))
                  .child(infoRow("Activity", currentTask.current_activity))
                  .child(infoRow("Progress", currentTask.reported_progress))
                  .when(Boolean(currentTask.blocker), (b) =>
                    b.child(infoRow("Blocker", currentTask.blocker, C.amber)),
                  )
                  .when(
                    currentTask.status === "assigned" ||
                      currentTask.status === "in_progress" ||
                      currentTask.status === "blocked_dependency",
                    (b) =>
                      b.child(
                        h_flex()
                          .pt(4)
                          .justify_end()
                          .child(
                            retroButton(
                              "detail-cancel-task",
                              "[ CANCEL TASK ]",
                              (_e, cx) => {
                                cx.spawn(async (cx) => {
                                  await cancelOrchestrationTask(currentTask.task_id);
                                  setBanner(`Cancelled ${currentTask.task_id}.`);
                                  cx.notify();
                                });
                              },
                              { danger: true, size: 11 },
                            ),
                          ),
                      ),
                  ),
              ),
          ),
      )
      .child(
        // Agent Controls
        v_flex()
          .w_full()
          .p(10)
          .gap(8)
          .bg(C.card)
          .when(true, chalkBorderOr(C.borderInner))
          .child(sectionBadge("AGENT CONTROLS"))
          .child(
            h_flex()
              .w_full()
              .gap(8)
              .child(
                retroButton("ctl-consult", "[ CONSULT ]", () => {
                  view.openConsultationModal?.(role.id);
                }),
              )
              .child(
                retroButton(
                  "ctl-start",
                  "[ START ]",
                  (_e, cx) => {
                    cx.spawn(async (cx) => {
                      const res = await launchRole(role.id);
                      setBanner(res.ok ? `Started session ${res.sessionId}.` : res.error, !res.ok);
                      cx.notify();
                    });
                  },
                  { disabled: isRunning || !role.enabled },
                ),
              )
              .child(
                retroButton(
                  "ctl-stop",
                  view.confirmStop ? "[ CONFIRM STOP ]" : "[ STOP ]",
                  (_e, cx) => {
                    if (isBusy && !view.confirmStop) {
                      view.confirmStop = true;
                      setBanner(`${role.name} is ${rt.status}. Click [ CONFIRM STOP ] to interrupt.`, true);
                      cx.notify();
                      return;
                    }
                    view.confirmStop = false;
                    cx.spawn(async (cx) => {
                      const res = await stopRole(role.id, true);
                      setBanner(res.ok ? `Stopped ${res.sessionId}.` : res.error, !res.ok);
                      cx.notify();
                    });
                  },
                  { disabled: !isRunning, danger: Boolean(view.confirmStop) },
                ),
              )
              .child(
                retroButton(
                  "ctl-restart",
                  "[ RESTART ]",
                  (_e, cx) => {
                    if (isBusy && !view.confirmStop) {
                      view.confirmStop = true;
                      setBanner(`${role.name} is ${rt.status}. Click [ CONFIRM STOP ] or [ RESTART ] again.`, true);
                      cx.notify();
                      return;
                    }
                    view.confirmStop = false;
                    cx.spawn(async (cx) => {
                      const res = await restartRole(role.id, true);
                      setBanner(res.ok ? `Restarted as ${res.sessionId}.` : res.error, !res.ok);
                      cx.notify();
                    });
                  },
                  { disabled: !role.enabled },
                ),
              )
              .child(
                retroButton(
                  "ctl-focus",
                  "[ FOCUS TERMINAL ]",
                  () => {
                    if (focusRole(role.id)) {
                      closeOverlay(overlayId);
                    } else {
                      setBanner("No live terminal session to focus.", true);
                    }
                  },
                  { disabled: !isRunning },
                ),
              )
              .child(
                retroButton("ctl-edit-cfg", "[ EDIT CONFIG ]", (_e, cx) => {
                  view.detailTab = "config";
                  view.syncConfigInputs(role);
                  cx.notify();
                }),
              )
              .child(
                retroButton("ctl-history", "[ ACTIVITY ]", (_e, cx) => {
                  view.detailTab = "history";
                  cx.notify();
                }),
              ),
          ),
      )
      .child(
        // Quick Task Delegation (MVP 2 orchestration)
        v_flex()
          .w_full()
          .p(10)
          .gap(8)
          .bg(C.card)
          .when(true, chalkBorderOr(C.borderInner))
          .child(
            sectionBadge(
              role.id === "tech-leader"
                ? "SUBMIT REQUIREMENT TO TECH LEADER"
                : `DELEGATE TASK TO ${role.name.toUpperCase()}`,
            ),
          )
          .child(
            Input.new(view.taskInput)
              .h(32)
              .px(8)
              .bg(C.panel)
              .border_1()
              .border_color(C.border)
              .text_size(uiTextSize(12))
              .text_color(C.text),
          )
          .child(
            h_flex()
              .w_full()
              .items_center()
              .justify_between()
              .child(
                div()
                  .text_size(uiTextSize(11))
                  .text_color(C.dim)
                  .child("Activates role on demand if offline; delivers via hc send."),
              )
              .child(
                retroButton("ctl-send-task", "[ DELEGATE ]", (_e, cx) => {
                  const text = (view.taskInput.value() ?? "").trim();
                  if (!text) {
                    setBanner("Enter a task or requirement first.", true);
                    cx.notify();
                    return;
                  }
                  const sender = role.id === "tech-leader" ? "product-owner" : "tech-leader";
                  cx.spawn(async (cx) => {
                    const res = await delegateTaskToRole({
                      title: text.slice(0, 80),
                      objective: text,
                      assignedBy: sender,
                      assignedTo: role.id,
                    });
                    if (res.ok) {
                      view.taskInput.set_value("");
                      setBanner(`Task ${res.task.task_id} delegated to ${role.name}.`);
                    } else {
                      setBanner(res.error ?? "Delegation failed.", true);
                    }
                    cx.notify();
                  });
                }),
              ),
          ),
      );
  };

  const renderHistoryTab = () => {
    const actStore = getActivityStore();
    const wlStore = getEffectiveWorklogStore();
    const roleById = new Map((team.roles ?? []).map((r) => [r.id, r]));
    const liveIds = new Set(
      terminals()
        .filter((t) => t.state === "live")
        .map((t) => t.address),
    );
    const subView = view.detailHistoryView ?? "work";
    const f = view.historyFilters ?? {
      event_type: "all",
      execution_status: "all",
      date: "all",
      task_id: "all",
    };

    const workItems = filterRecords(wlStore.workItems, {
      agent_id: role.id,
      task_id: f.task_id,
      date: f.date,
    });
    const convItems = filterRecords(wlStore.conversations, {
      agent_id: role.id,
      task_id: f.task_id,
      date: f.date,
    });
    const execItems = filterRecords(wlStore.executions, {
      agent_id: role.id,
      task_id: f.task_id,
      date: f.date,
    });
    const runtimeItems = filterActivities(actStore.events, {
      agent_id: role.id,
      ...f,
    });

    const uniqueTasks = [
      ...new Set([
        ...wlStore.workItems.filter((w) => w.agent_id === role.id).map((w) => w.task_id),
        ...actStore.events.filter((e) => e.agent_id === role.id).map((e) => e.task_id),
      ].filter(Boolean)),
    ];

    const cycleFilter = (key, values) => {
      const idx = values.indexOf(f[key]);
      f[key] = values[(idx + 1) % values.length];
      view.historyFilters = { ...f };
    };

    return v_flex()
      .flex_1()
      .min_h(0)
      .w_full()
      .gap(8)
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
                view.detailHistoryView = next;
              },
              "dhv",
            ),
          )
          .child(
            retroButton(
              "detail-sync-evidence",
              "[ SYNC EVIDENCE ]",
              (_e, cx) => {
                cx.spawn(async (cx) => {
                  const res = await collectLiveEvidenceForRole(role.id, f.task_id === "all" ? null : f.task_id);
                  setBanner(
                    res.ok
                      ? `Collected evidence: ${res.counts.actions} action(s), ${res.counts.files} file(s), ${res.counts.executions} execution(s).`
                      : res.error,
                    !res.ok,
                  );
                  cx.notify();
                });
              },
              { size: 10.5, px: 7, py: 2, disabled: !rt.sessionId },
            ),
          ),
      )
      .child(
        h_flex()
          .w_full()
          .flex_none()
          .items_center()
          .gap(6)
          .child(
            retroButton(
              "hf-task",
              `Task: ${f.task_id}`,
              (_e, cx) => {
                cycleFilter("task_id", ["all", ...uniqueTasks]);
                cx.notify();
              },
              { size: 10.5, px: 7, py: 2 },
            ),
          )
          .child(
            retroButton(
              "hf-date",
              `Date: ${f.date}`,
              (_e, cx) => {
                cycleFilter("date", ["all", "today"]);
                cx.notify();
              },
              { size: 10.5, px: 7, py: 2 },
            ),
          )
          .when(subView === "runtime", (el) =>
            el
              .child(
                retroButton(
                  "hf-type",
                  `Type: ${f.event_type}`,
                  (_e, cx) => {
                    cycleFilter("event_type", ["all", ...ACTIVITY_TYPES]);
                    cx.notify();
                  },
                  { size: 10.5, px: 7, py: 2 },
                ),
              )
              .child(
                retroButton(
                  "hf-status",
                  `Status: ${f.execution_status}`,
                  (_e, cx) => {
                    cycleFilter("execution_status", [
                      "all",
                      "ok",
                      "working",
                      "awaiting_input",
                      "completed",
                      "error",
                      "stopped",
                      "cancelled",
                    ]);
                    cx.notify();
                  },
                  { size: 10.5, px: 7, py: 2 },
                ),
              ),
          ),
      )
      .child(
        v_flex()
          .id("detail-history-scroll")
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
                expandedId: view.expandedWorkId ?? workItems[0]?.work_id ?? null,
                onToggleExpand: (id) => {
                  view.expandedWorkId = id;
                },
                onOpenConversations: (taskId) => {
                  view.historyFilters = { ...f, task_id: taskId ?? "all" };
                  view.detailHistoryView = "conversations";
                },
                onOpenExecution: (taskId) => {
                  view.historyFilters = { ...f, task_id: taskId ?? "all" };
                  view.detailHistoryView = "execution";
                },
                onFocusAgent: () => {
                  focusRole(role.id);
                  closeOverlay(overlayId);
                },
                idPrefix: "dwh",
              }),
            ),
          )
          .when(subView === "conversations", (el) =>
            el.child(
              renderConversationHistoryList({
                items: convItems,
                roleById,
                idPrefix: "dch",
              }),
            ),
          )
          .when(subView === "execution", (el) =>
            el.child(
              renderExecutionHistoryList({
                items: execItems,
                roleById,
                idPrefix: "deh",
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
                    .bg(C.card)
                    .when(true, chalkBorderOr(C.borderInner))
                    .text_size(uiTextSize(11.5))
                    .text_color(C.dim)
                    .child("No runtime transitions recorded for these filters."),
                ),
              )
              .when(runtimeItems.length > 0, (list) =>
                list.children(
                  runtimeItems.map((evt) => {
                    const sessionAlive = evt.session_id && liveIds.has(evt.session_id);
                    return h_flex()
                      .id(`d-evt-${evt.event_id}`)
                      .w_full()
                      .p(7)
                      .gap(8)
                      .items_center()
                      .justify_between()
                      .bg(C.card)
                      .when(true, chalkBorderOr(C.borderInner))
                      .child(
                        h_flex()
                          .flex_1()
                          .min_w(0)
                          .items_center()
                          .gap(8)
                          .child(div().text_size(uiTextSize(10.5)).text_color(C.dim).child(formatActivityTime(evt.timestamp)))
                          .child(evidenceBadge(evt.evidence_type))
                          .child(div().flex_1().min_w(0).text_size(uiTextSize(11.5)).text_color(C.muted).child(evt.description)),
                      )
                      .child(
                        h_flex()
                          .flex_none()
                          .items_center()
                          .gap(6)
                          .child(
                            div()
                              .text_size(uiTextSize(10.5))
                              .font_semibold()
                              .text_color(STATUS_COLORS[evt.execution_status] ?? C.slate)
                              .child(evt.execution_status),
                          )
                          .when(!sessionAlive && Boolean(evt.session_id), (ended) =>
                            ended.child(div().text_size(uiTextSize(10)).text_color(C.dim).child("ended")),
                          ),
                      );
                  }),
                ),
              ),
          ),
      );
  };

  const renderConfigTab = () => {
    const probes = getProviderProbes();
    const draft = view.configDraft ?? role;
    const prov = getProvider(draft.provider);
    const probe = probes[draft.provider];
    const availText =
      probe === undefined
        ? "checking..."
        : probe.available
          ? `INSTALLED (${probe.path ?? "custom"})`
          : "NOT FOUND ON PATH";

    return v_flex()
      .flex_1()
      .min_h(0)
      .w_full()
      .gap(8)
      .overflow_y_scrollbar()
      .child(
        v_flex()
          .w_full()
          .p(10)
          .gap(8)
          .bg(C.card)
          .when(true, chalkBorderOr(C.borderInner))
          .child(
            h_flex()
              .w_full()
              .items_center()
              .justify_between()
              .child(sectionBadge("ROLE CONFIGURATION"))
              .child(
                retroButton(
                  "cfg-toggle-enabled",
                  draft.enabled ? "[ ENABLED ]" : "[ DISABLED ]",
                  (_e, cx) => {
                    view.configDraft = { ...draft, enabled: !draft.enabled };
                    cx.notify();
                  },
                  { active: draft.enabled, size: 11 },
                ),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .items_center()
              .gap(8)
              .child(div().w(110).text_size(uiTextSize(11.5)).text_color(C.muted).child("Provider:"))
              .child(
                retroButton(
                  "cfg-provider",
                  `[ ${prov.label} ]`,
                  (_e, cx) => {
                    const idx = PROVIDERS.findIndex((p) => p.id === draft.provider);
                    const nextProv = PROVIDERS[(idx + 1) % PROVIDERS.length];
                    view.configDraft = {
                      ...draft,
                      provider: nextProv.id,
                      command: nextProv.defaultCommand || draft.command,
                      args: [...nextProv.defaultArgs],
                      model: nextProv.suggestedModels[0] ?? "default",
                    };
                    view.cmdInput.set_value(view.configDraft.command);
                    view.argsInput.set_value(view.configDraft.args.join(" "));
                    view.modelInput.set_value(view.configDraft.model);
                    cx.notify();
                  },
                  { size: 11.5 },
                ),
              )
              .child(
                div()
                  .flex_1()
                  .truncate()
                  .text_size(uiTextSize(11))
                  .text_color(probe?.available ? C.green : C.amber)
                  .child(availText),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .items_center()
              .gap(8)
              .child(div().w(110).text_size(uiTextSize(11.5)).text_color(C.muted).child("Executable:"))
              .child(
                Input.new(view.cmdInput)
                  .flex_1()
                  .h(28)
                  .px(8)
                  .bg(C.panel)
                  .border_1()
                  .border_color(C.border)
                  .text_size(uiTextSize(12))
                  .text_color(C.text),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .items_center()
              .gap(8)
              .child(div().w(110).text_size(uiTextSize(11.5)).text_color(C.muted).child("Arguments:"))
              .child(
                Input.new(view.argsInput)
                  .flex_1()
                  .h(28)
                  .px(8)
                  .bg(C.panel)
                  .border_1()
                  .border_color(C.border)
                  .text_size(uiTextSize(12))
                  .text_color(C.text),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .items_center()
              .gap(8)
              .child(div().w(110).text_size(uiTextSize(11.5)).text_color(C.muted).child("Model:"))
              .child(
                Input.new(view.modelInput)
                  .flex_1()
                  .h(28)
                  .px(8)
                  .bg(C.panel)
                  .border_1()
                  .border_color(C.border)
                  .text_size(uiTextSize(12))
                  .text_color(C.text),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .items_center()
              .gap(8)
              .child(div().w(110).text_size(uiTextSize(11.5)).text_color(C.muted).child("Working Dir:"))
              .child(
                Input.new(view.cwdInput)
                  .flex_1()
                  .h(28)
                  .px(8)
                  .bg(C.panel)
                  .border_1()
                  .border_color(C.border)
                  .text_size(uiTextSize(12))
                  .text_color(C.text),
              )
              .child(
                retroButton(
                  "cfg-pick-dir",
                  "[ BROWSE ]",
                  (_e, cx) => {
                    cx.spawn(async (cx) => {
                      const picked = await pickFolder({ prompt: "Select working directory" });
                      if (picked) {
                        view.cwdInput.set_value(picked);
                        view.configDraft = { ...draft, cwd: picked };
                        cx.notify();
                      }
                    });
                  },
                  { size: 11 },
                ),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .items_center()
              .gap(8)
              .child(div().w(110).text_size(uiTextSize(11.5)).text_color(C.muted).child("Permissions:"))
              .child(
                retroButton(
                  "cfg-perm-write",
                  `File Write: ${draft.permissions?.allowFileWrite ? "ON" : "OFF"}`,
                  (_e, cx) => {
                    view.configDraft = {
                      ...draft,
                      permissions: {
                        ...draft.permissions,
                        allowFileWrite: !draft.permissions?.allowFileWrite,
                      },
                    };
                    cx.notify();
                  },
                  { size: 11, px: 8, py: 3 },
                ),
              )
              .child(
                retroButton(
                  "cfg-perm-shell",
                  `Shell: ${draft.permissions?.allowShell ? "ON" : "OFF"}`,
                  (_e, cx) => {
                    view.configDraft = {
                      ...draft,
                      permissions: {
                        ...draft.permissions,
                        allowShell: !draft.permissions?.allowShell,
                      },
                    };
                    cx.notify();
                  },
                  { size: 11, px: 8, py: 3 },
                ),
              )
              .child(
                div()
                  .text_size(uiTextSize(10.5))
                  .text_color(C.amber)
                  .child("Approval Gate: ENFORCED"),
              ),
          )
          .child(
            v_flex()
              .w_full()
              .gap(3)
              .child(div().text_size(uiTextSize(11)).text_color(C.muted).child("Role Instructions:"))
              .child(
                div()
                  .w_full()
                  .p(8)
                  .bg(C.panel)
                  .when(true, chalkBorderOr(C.borderInner))
                  .text_size(uiTextSize(11))
                  .text_color(C.dim)
                  .child(draft.instructions),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .items_center()
              .justify_between()
              .pt(4)
              .child(
                div()
                  .text_size(uiTextSize(10.5))
                  .text_color(C.dim)
                  .child("Persisted locally in data/itcc/config.v1.json (no plaintext credentials)."),
              )
              .child(
                retroButton(
                  "cfg-save",
                  "[ SAVE CONFIG ]",
                  (_e, cx) => {
                    const argsRaw = (view.argsInput.value() ?? "").trim();
                    const nextRole = {
                      ...draft,
                      command: (view.cmdInput.value() ?? "").trim(),
                      args: argsRaw ? argsRaw.split(/\s+/) : [],
                      model: (view.modelInput.value() ?? "").trim() || "default",
                      cwd: (view.cwdInput.value() ?? "").trim(),
                      permissions: {
                        ...draft.permissions,
                        requireApprovalForConsequential: true,
                      },
                    };
                    cx.spawn(async (cx) => {
                      const res = await saveRoleConfiguration(nextRole);
                      setBanner(
                        res.ok ? `Saved ${nextRole.name} configuration.` : res.error,
                        !res.ok,
                      );
                      cx.notify();
                    });
                  },
                  { active: true },
                ),
              ),
          ),
      );
  };

  return v_flex()
    .id("itcc-detail-dialog")
    .size_full()
    .p(14)
    .gap(10)
    .bg(C.panel)
    .when(true, chalkBorderOr(C.border))
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .items_center()
        .justify_between()
        .border_b_1()
        .border_color(C.borderInner)
        .pb(10)
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .items_center()
            .gap(10)
            .child(pixelAvatar(role.avatar, 56, 56))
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
                        .text_size(uiTextSize(14))
                        .font_semibold()
                        .text_color(C.text)
                        .child(role.name),
                    )
                    .child(statusDot(rt.status))
                    .child(
                      div()
                        .text_size(uiTextSize(12))
                        .font_semibold()
                        .text_color(statusColor)
                        .child(statusInfo.label),
                    ),
                )
                .child(
                  div()
                    .w_full()
                    .truncate()
                    .text_size(uiTextSize(11))
                    .text_color(C.muted)
                    .child(role.description),
                ),
            ),
        )
        .child(
          div()
            .flex_none()
            .child(
              retroButton("detail-close", "[ ESC / CLOSE ]", () => closeOverlay(overlayId), {
                size: 11,
              }),
            ),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .items_center()
        .gap(8)
        .child(
          retroButton(
            "dtab-overview",
            "[ OVERVIEW ]",
            (_e, cx) => {
              view.detailTab = "overview";
              cx.notify();
            },
            { active: tab === "overview" },
          ),
        )
        .child(
          retroButton(
            "dtab-history",
            "[ WORK HISTORY ]",
            (_e, cx) => {
              view.detailTab = "history";
              cx.notify();
            },
            { active: tab === "history" },
          ),
        )
        .child(
          retroButton(
            "dtab-config",
            "[ CONFIGURATION ]",
            (_e, cx) => {
              view.detailTab = "config";
              view.syncConfigInputs(role);
              cx.notify();
            },
            { active: tab === "config" },
          ),
        ),
    )
    .when(Boolean(view.detailBanner), (el) =>
      el.child(
        h_flex()
          .w_full()
          .min_w(0)
          .flex_none()
          .px(8)
          .py(5)
          .gap(8)
          .bg(C.card)
          .when(true, chalkBorderOr(view.detailBanner.isErr ? C.red : C.sage))
          .items_start()
          .justify_between()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .text_size(uiTextSize(11.5))
              .text_color(view.detailBanner.isErr ? C.red : C.green)
              .child(view.detailBanner.msg),
          )
          .child(
            div()
              .id("detail-dismiss-banner")
              .flex_none()
              .text_size(uiTextSize(11))
              .text_color(C.muted)
              .cursor_pointer()
              .on_click((_e, cx) => {
                view.detailBanner = null;
                cx.notify();
              })
              .child("[x]"),
          ),
      ),
    )
    .child(
      tab === "history"
        ? renderHistoryTab()
        : tab === "config"
          ? renderConfigTab()
          : renderOverviewTab(),
    );
}
