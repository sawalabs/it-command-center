// Command Palette Modal UI (QoL-1 Feature 1).
// Supports Ctrl+K / accessible trigger, typing filter, ArrowUp/ArrowDown/Enter/Escape,
// recent commands, category labels, cross-workspace badges, and existing action dispatch.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { closeOverlay, setShared } from "herdr";
import { C, sectionBadge, retroButton,
  uiTextSize,
} from "./ui.js";
import {
  buildCommandRegistry,
  searchCommands,
  recordRecentCommand,
} from "./command-palette-service.js";
import {
  getActiveWorkspace,
  getWorkspacesStore,
  getActiveProjectRoles,
  getTasksStore,
  getApprovalsStore,
  getScratchpadStore,
  getDeliverablesStore,
  getPresetsStore,
  focusRole,
  switchWorkspaceAction,
  getCurrentProjectName,
} from "./controller.js";

export function executeCommandPaletteAction(cmd, view, overlayId) {
  if (!cmd) return;
  view.recentPaletteCommands = recordRecentCommand(view.recentPaletteCommands ?? [], cmd.id);
  const close = () => {
    if (overlayId) closeOverlay(overlayId);
  };

  switch (cmd.actionType) {
    case "navigate":
      setShared("itcc.nav", cmd.payload?.nav ?? "overview");
      setShared("itcc.notice", null);
      close();
      break;
    case "open-create-task":
      close();
      view.openCreateTask?.();
      break;
    case "create-scratchpad-note":
      setShared("itcc.nav", "scratchpad");
      setShared("itcc.scratchpadNewTrigger", Date.now());
      close();
      break;
    case "open-scratchpad-note":
      setShared("itcc.nav", "scratchpad");
      if (cmd.payload?.noteId) setShared("itcc.selectedNoteId", cmd.payload.noteId);
      close();
      break;
    case "open-deliverable":
      setShared("itcc.nav", "deliverables");
      if (cmd.payload?.deliverableId) {
        setShared("itcc.selectedDeliverableId", cmd.payload.deliverableId);
      }
      close();
      break;
    case "open-approval-filter":
      setShared("itcc.nav", "approvals");
      if (cmd.payload?.filter) setShared("itcc.approvalFilterType", cmd.payload.filter);
      if (cmd.payload?.agentId) setShared("itcc.approvalFilterAgent", cmd.payload.agentId);
      close();
      break;
    case "open-team-mgmt":
      close();
      view.openTeamManagement?.();
      break;
    case "open-presets":
      close();
      view.openAgentPresets?.(cmd.payload?.presetId ?? null);
      break;
    case "open-workspaces":
      close();
      view.openWorkspaceManager?.("workspaces");
      break;
    case "open-notifications":
      close();
      view.openNotifications?.("list");
      break;
    case "open-watchdog":
      close();
      view.openWatchdog?.();
      break;
    case "focus-agent":
      if (cmd.payload?.roleId) {
        setShared("itcc.agent", cmd.payload.roleId);
        focusRole(cmd.payload.roleId);
      }
      close();
      break;
    case "open-agent-detail":
      close();
      view.openDetail?.(cmd.payload?.roleId ?? "tech-leader", cmd.payload?.tab ?? "overview");
      break;
    case "filter-agent-tasks":
      if (cmd.payload?.roleId) setShared("itcc.kanbanAgentFilter", cmd.payload.roleId);
      setShared("itcc.nav", "kanban");
      close();
      break;
    case "open-consultation":
      close();
      view.openConsultationModal?.(cmd.payload?.targetRoleId ?? null);
      break;
    case "open-task-detail":
      close();
      view.openTaskDetail?.(cmd.payload?.taskId);
      break;
    case "switch-workspace":
      if (cmd.payload?.workspaceId) {
        switchWorkspaceAction(cmd.payload.workspaceId);
      }
      close();
      break;
    default:
      close();
      break;
  }
}

export function renderCommandPaletteModal(view, overlayId) {
  const activeWs = getActiveWorkspace();
  const currentProject = getCurrentProjectName();
  const registry = buildCommandRegistry({
    currentProject,
    activeWorkspace: activeWs,
    workspaces: getWorkspacesStore().workspaces ?? [],
    roles: getActiveProjectRoles({ onlyEnabled: false }),
    tasks: getTasksStore().tasks ?? [],
    approvals: getApprovalsStore().approvals ?? [],
    notes: getScratchpadStore().notes ?? [],
    deliverables: getDeliverablesStore().deliverables ?? [],
    presets: getPresetsStore().presets ?? [],
  });

  const query = view.paletteInput?.value?.() ?? "";
  const results = searchCommands(registry, query, {
    recentIds: view.recentPaletteCommands ?? [],
    limit: 30,
  });

  if (typeof view.paletteSelectedIdx !== "number" || view.paletteSelectedIdx >= results.length) {
    view.paletteSelectedIdx = 0;
  }
  if (view.paletteSelectedIdx < 0) view.paletteSelectedIdx = 0;

  return v_flex()
    .id("itcc-command-palette-modal")
    .size_full()
    .bg(C.bg)
    .border_1()
    .border_color(C.sage)
    .p(12)
    .gap(8)
    .on_key_down((ev, cx) => {
      const k = String(ev?.key ?? "").toLowerCase();
      if (k === "escape") {
        if (overlayId) closeOverlay(overlayId);
        return;
      }
      if (k === "down" || k === "arrowdown") {
        if (results.length > 0) {
          view.paletteSelectedIdx = (view.paletteSelectedIdx + 1) % results.length;
          cx.notify();
        }
        return;
      }
      if (k === "up" || k === "arrowup") {
        if (results.length > 0) {
          view.paletteSelectedIdx = (view.paletteSelectedIdx - 1 + results.length) % results.length;
          cx.notify();
        }
        return;
      }
      if (k === "enter" || k === "return") {
        const selected = results[view.paletteSelectedIdx];
        if (selected) {
          executeCommandPaletteAction(selected, view, overlayId);
          cx.notify();
        }
      }
    })
    .child(
      h_flex()
        .w_full()
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .items_center()
            .gap(8)
            .child(sectionBadge("COMMAND PALETTE"))
            .child(
              div()
                .text_size(uiTextSize(11))
                .text_color(C.muted)
                .child(`Workspace: ${activeWs?.name ?? currentProject}`),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              div()
                .text_size(uiTextSize(10.5))
                .text_color(C.dim)
                .child("Up/Down: Navigate • Enter: Run • Esc: Close"),
            )
            .child(
              retroButton("cp-close", "[ ESC ]", () => {
                if (overlayId) closeOverlay(overlayId);
              }),
            ),
        ),
    )
    .child(
      div()
        .w_full()
        .child(
          Input.new(view.paletteInput)
            .w_full()
            .px(10)
            .py(7)
            .bg(C.card)
            .border_1()
            .border_color(C.border)
            .text_size(uiTextSize(12.5))
            .text_color(C.text),
        ),
    )
    .child(
      v_flex()
        .id("cp-results-list")
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(3)
        .overflow_y_scrollbar()
        .when(results.length === 0, (el) =>
          el.child(
            div()
              .w_full()
              .p(16)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .text_size(uiTextSize(12))
              .text_color(C.muted)
              .child(`No commands matching "${query}". Try searching for an agent, task, page, note, or preset.`),
          ),
        )
        .children(
          results.map((cmd, idx) => {
            const selected = idx === view.paletteSelectedIdx;
            return h_flex()
              .id(`cp-row-${idx}-${cmd.id}`)
              .w_full()
              .px(8)
              .py(6)
              .items_center()
              .justify_between()
              .gap(8)
              .bg(selected ? C.activeNav : C.card)
              .border_1()
              .border_color(selected ? C.sage : C.borderInner)
              .cursor_pointer()
              .hover((s) => s.bg(C.hover))
              .on_click((_e, cx) => {
                executeCommandPaletteAction(cmd, view, overlayId);
                cx.notify();
              })
              .child(
                h_flex()
                  .flex_1()
                  .min_w(0)
                  .items_center()
                  .gap(8)
                  .child(
                    div()
                      .px(5)
                      .py(2)
                      .bg(C.panel)
                      .border_1()
                      .border_color(C.border)
                      .text_size(uiTextSize(10))
                      .text_color(C.sage)
                      .child(cmd.categoryLabel.toUpperCase()),
                  )
                  .child(
                    v_flex()
                      .flex_1()
                      .min_w(0)
                      .gap(1)
                      .child(
                        div()
                          .truncate()
                          .text_size(uiTextSize(12))
                          .font_semibold()
                          .text_color(C.text)
                          .child(cmd.title),
                      )
                      .when(Boolean(cmd.subtitle), (el) =>
                        el.child(
                          div()
                            .truncate()
                            .text_size(uiTextSize(10.5))
                            .text_color(C.muted)
                            .child(cmd.subtitle),
                        ),
                      ),
                  ),
              )
              .child(
                h_flex()
                  .items_center()
                  .gap(5)
                  .when(cmd.isRecent, (el) =>
                    el.child(
                      div()
                        .px(4)
                        .py(1)
                        .bg(C.panel)
                        .text_size(uiTextSize(9.5))
                        .text_color(C.amber)
                        .child("RECENT"),
                    ),
                  )
                  .when(cmd.isCrossWorkspace, (el) =>
                    el.child(
                      div()
                        .px(4)
                        .py(1)
                        .bg(C.panel)
                        .border_1()
                        .border_color(C.border)
                        .text_size(uiTextSize(9.5))
                        .text_color(C.muted)
                        .child(`WS: ${cmd.workspaceName}`),
                    ),
                  )
                  .when(cmd.requiresConfirmation, (el) =>
                    el.child(
                      div()
                        .px(4)
                        .py(1)
                        .bg(C.panel)
                        .text_size(uiTextSize(9.5))
                        .text_color(C.sage)
                        .child("CONFIRM"),
                    ),
                  ),
              );
          }),
        ),
    );
}
