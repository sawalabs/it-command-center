// MVP 6 Extension — Workspace, Component & 5-Scope Memory Manager Overlay UI.
// Preserves the approved Soft Retro Terminal + Pixel Comic aesthetic (13px monospace, 0px corners).

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { closeOverlay, pickFolder, terminals } from "herdr";
import { C, sectionBadge, retroButton, panelBox,
  uiTextSize,
  chalkBorderOr,
} from "./ui.js";
import {
  searchWorkspaces,
  computeWorkspaceIndicators,
} from "./workspace-service.js";
import {
  MEMORY_SCOPES,
  MEMORY_CATEGORIES,
  MEMORY_EVIDENCE_TYPES,
  queryMemoryRecords,
} from "./memory-service.js";
import {
  getWorkspacesStore,
  getActiveWorkspace,
  getMemoryStore,
  getTasksStore,
  getMessagesStore,
  getNotificationsStore,
  getApprovalsStore,
  createWorkspaceAction,
  switchWorkspaceAction,
  deleteWorkspaceAction,
  addComponentAction,
  deleteComponentAction,
  createMemoryAction,
  deleteMemoryAction,
  promoteMemoryAction,
} from "./controller.js";

function evidenceColor(type) {
  if (type === MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION) return C.green;
  if (type === MEMORY_EVIDENCE_TYPES.USER_PROVIDED) return C.purple;
  if (type === MEMORY_EVIDENCE_TYPES.INFERRED) return C.red;
  return C.amber;
}

export function renderWorkspaceManagerModal(host, overlayId) {
  const wsStore = getWorkspacesStore();
  const activeWs = getActiveWorkspace();
  const memStore = getMemoryStore();
  const activeTab = host.wsTab ?? "workspaces";

  const tasks = getTasksStore().tasks ?? [];
  const msgStore = getMessagesStore();
  const notifs = getNotificationsStore().notifications ?? [];
  const approvals = getApprovalsStore().approvals ?? [];
  const liveTerms = terminals() ?? [];

  const wsSearch = host.wsSearchInput?.value?.() ?? "";
  const workspaces = searchWorkspaces(wsStore, {
    query: wsSearch,
    includeArchived: Boolean(host.showArchivedWs),
  });

  const memScopeFilter = host.memScopeFilter ?? "all";
  const memCatFilter = host.memCatFilter ?? "all";
  const memSearch = host.memSearchInput?.value?.() ?? "";
  const memoryItems = queryMemoryRecords(memStore, {
    workspaceId: activeWs?.workspace_id ?? null,
    scope: memScopeFilter,
    category: memCatFilter,
    query: memSearch,
    includeArchived: Boolean(host.showArchivedMem),
  });

  return panelBox("itcc-ws-modal")
    .size_full()
    .p(overlayId ? 12 : 0)
    .gap(8)
    .when(Boolean(overlayId), (hdrEl) =>
      hdrEl.child(
        h_flex()
          .w_full()
          .flex_none()
          .items_center()
          .justify_between()
          .gap(8)
          .child(
            h_flex()
              .flex_1()
              .min_w(0)
              .items_center()
              .gap(8)
              .child(div().flex_none().child(sectionBadge("WORKSPACES & MEMORY")))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(uiTextSize(12))
                  .text_color(C.green)
                  .child(`— Active: ${activeWs?.name ?? "None"}`),
              ),
          )
          .child(
            h_flex()
              .flex_none()
              .items_center()
              .gap(6)
              .child(
                retroButton(
                  "ws-tab-list",
                  "[ WORKSPACES ]",
                  (_e, cx) => {
                    host.wsTab = "workspaces";
                    host.wsBanner = null;
                    cx.notify();
                  },
                  { active: activeTab === "workspaces", size: 10.5, px: 7, py: 2 },
                ),
              )
              .child(
                retroButton(
                  "ws-tab-comps",
                  `[ COMPONENTS (${activeWs?.components?.length ?? 0}) ]`,
                  (_e, cx) => {
                    host.wsTab = "components";
                    host.wsBanner = null;
                    cx.notify();
                  },
                  { active: activeTab === "components", size: 10.5, px: 7, py: 2 },
                ),
              )
              .child(
                retroButton(
                  "ws-tab-mem",
                  `[ MEMORY (${memoryItems.length}) ]`,
                  (_e, cx) => {
                    host.wsTab = "memory";
                    host.wsBanner = null;
                    cx.notify();
                  },
                  { active: activeTab === "memory", size: 10.5, px: 7, py: 2 },
                ),
              )
              .child(
                retroButton(
                  "ws-close",
                  "[ X ]",
                  () => closeOverlay(overlayId),
                  { size: 10.5, px: 7, py: 2 },
                ),
              ),
          ),
      ),
    )
    .when(Boolean(host.wsBanner), (el) =>
      el.child(
        div()
          .w_full()
          .min_w(0)
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.bg)
          .when(true, chalkBorderOr(host.wsBanner.ok ? C.green : C.amber))
          .text_size(uiTextSize(11))
          .text_color(host.wsBanner.ok ? C.green : C.amber)
          .child(host.wsBanner.text),
      ),
    )
    .when(activeTab === "workspaces", (el) =>
      el
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .gap(6)
            .items_center()
            .child(
              Input.new(host.wsSearchInput)
                .w(180)
                .h(26)
                .px(6)
                .bg(C.bg)
                .border_1()
                .border_color(C.borderInner)
                .text_size(uiTextSize(11))
                .text_color(C.text),
            )
            .child(
              Input.new(host.wsNewNameInput)
                .flex_1()
                .h(26)
                .px(6)
                .bg(C.bg)
                .border_1()
                .border_color(C.borderInner)
                .text_size(uiTextSize(11))
                .text_color(C.text),
            )
            .child(
              retroButton(
                "ws-create-btn",
                "[ + CREATE WORKSPACE ]",
                (_e, cx) => {
                  const name = host.wsNewNameInput?.value?.() ?? "";
                  cx.spawn(async (cx) => {
                    try {
                      let folder = null;
                      try {
                        folder = await pickFolder({ prompt: "Select Workspace Root Directory (optional)" });
                      } catch {
                        folder = null;
                      }
                      const res = await createWorkspaceAction({
                        name: name.trim() || (folder ? folder.split(/[\\/]/).pop() : ""),
                        root_dir: folder ?? "",
                        repo_root: folder ?? null,
                      });
                      host.wsBanner = {
                        ok: res.ok,
                        text: res.ok
                          ? `Created and activated workspace "${res.workspace.name}" (${res.workspace.workspace_id}).`
                          : (res.error || "Failed to create workspace."),
                      };
                      if (res.ok) host.wsNewNameInput?.set_value?.("");
                    } catch (err) {
                      host.wsBanner = {
                        ok: false,
                        text: `Create workspace failed: ${err?.message ?? String(err)}`,
                      };
                    }
                    cx.notify();
                  });
                },
                { active: true, size: 10.5, px: 8, py: 3 },
              ),
            ),
        )
        .child(
          v_flex()
            .id("ws-list-scroll")
            .flex_1()
            .min_h(0)
            .w_full()
            .gap(6)
            .overflow_y_scrollbar()
            .when(workspaces.length === 0, (eEl) =>
              eEl.child(
                div()
                  .w_full()
                  .p(12)
                  .bg(C.card)
                  .when(true, chalkBorderOr(C.sage))
                  .text_size(uiTextSize(12))
                  .text_color(C.text)
                  .child("No workspaces configured yet. Enter a workspace name above and click [ + CREATE WORKSPACE ] to start."),
              ),
            )
            .children(
              workspaces.map((ws) => {
                const isActive = ws.workspace_id === activeWs?.workspace_id;
                const ind = computeWorkspaceIndicators(ws, {
                  tasks,
                  messages: msgStore.messages ?? [],
                  archivedThreads: msgStore.archivedThreads ?? [],
                  notifications: notifs,
                  approvals,
                  liveTerminals: liveTerms,
                });
                return v_flex()
                  .id(`ws-row-${ws.workspace_id}`)
                  .w_full()
                  .p(9)
                  .gap(4)
                  .bg(isActive ? C.hover : C.card)
                  .when(true, chalkBorderOr(isActive ? C.sage : C.borderInner))
                  .child(
                    h_flex()
                      .w_full()
                      .items_center()
                      .justify_between()
                      .child(
                        h_flex()
                          .items_center()
                          .gap(8)
                          .child(
                            div()
                              .text_size(uiTextSize(12.5))
                              .font_semibold()
                              .text_color(ws.archived ? C.dim : C.text)
                              .child(ws.name),
                          )
                          .child(div().text_size(uiTextSize(10.5)).text_color(C.dim).child(ws.workspace_id))
                          .when(isActive, (b) =>
                            b.child(div().text_size(uiTextSize(10)).font_semibold().text_color(C.green).child("[ACTIVE]")),
                          ),
                      )
                      .child(
                        h_flex()
                          .gap(5)
                          .when(!isActive && !ws.archived, (b) =>
                            b.child(
                              retroButton(
                                `ws-sw-${ws.workspace_id}`,
                                "[ SWITCH ]",
                                (_e, cx) => {
                                  cx.spawn(async (cx) => {
                                    const r = await switchWorkspaceAction(ws.workspace_id);
                                    host.wsBanner = {
                                      ok: r.ok,
                                      text: r.ok
                                        ? `Switched to "${ws.name}". Background agents in other workspaces remain untouched.`
                                        : r.error,
                                    };
                                    cx.notify();
                                  });
                                },
                                { active: true, size: 10, px: 7, py: 2 },
                              ),
                            ),
                          )
                          .child(
                            retroButton(
                              `ws-del-${ws.workspace_id}`,
                              host.confirmDelWsId === ws.workspace_id ? "[ CONFIRM DEL ]" : "[ DEL ]",
                              (_e, cx) => {
                                if (host.confirmDelWsId !== ws.workspace_id) {
                                  host.confirmDelWsId = ws.workspace_id;
                                  cx.notify();
                                  return;
                                }
                                host.confirmDelWsId = null;
                                cx.spawn(async (cx) => {
                                  const r = await deleteWorkspaceAction(ws.workspace_id);
                                  host.wsBanner = {
                                    ok: r.ok,
                                    text: r.ok
                                      ? `Deleted workspace "${ws.name}".`
                                      : r.error,
                                  };
                                  cx.notify();
                                });
                              },
                              { size: 10, px: 6, py: 2, danger: true },
                            ),
                          ),
                      ),
                  )
                  .child(
                    div()
                      .w_full()
                      .min_w(0)
                      .text_size(uiTextSize(10.5))
                      .text_color(C.muted)
                      .child(
                        `Root: ${ws.root_dir || "(unset)"} • Components: ${(ws.components ?? []).length} • Repos: ${(ws.repositories ?? []).length}`,
                      ),
                  )
                  .child(
                    div()
                      .w_full()
                      .min_w(0)
                      .text_size(uiTextSize(10.5))
                      .text_color(ind.pendingApprovals > 0 || ind.blockedAgents > 0 ? C.amber : C.dim)
                      .child(
                        `Agents: ${ind.activeAgents} • Running Tasks: ${ind.runningTasks} • Blocked: ${ind.blockedAgents} • Unread Msg: ${ind.unreadMessages} • Notifs: ${ind.unreadNotifications} • Approvals: ${ind.pendingApprovals}`,
                      ),
                  );
              }),
            ),
        ),
    )
    .when(activeTab === "components" && Boolean(activeWs), (el) =>
      el
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .gap(6)
            .items_center()
            .child(
              Input.new(host.cmpNameInput)
                .w(160)
                .h(26)
                .px(6)
                .bg(C.bg)
                .border_1()
                .border_color(C.borderInner)
                .text_size(uiTextSize(11))
                .text_color(C.text),
            )
            .child(
              Input.new(host.cmpTypeInput)
                .w(120)
                .h(26)
                .px(6)
                .bg(C.bg)
                .border_1()
                .border_color(C.borderInner)
                .text_size(uiTextSize(11))
                .text_color(C.text),
            )
            .child(
              Input.new(host.cmpStackInput)
                .flex_1()
                .h(26)
                .px(6)
                .bg(C.bg)
                .border_1()
                .border_color(C.borderInner)
                .text_size(uiTextSize(11))
                .text_color(C.text),
            )
            .child(
              retroButton(
                "cmp-add-btn",
                "[ + ADD COMPONENT ]",
                (_e, cx) => {
                  const name = host.cmpNameInput?.value?.() ?? "";
                  const type = host.cmpTypeInput?.value?.() ?? "application";
                  const stack = (host.cmpStackInput?.value?.() ?? "")
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean);
                  cx.spawn(async (cx) => {
                    const folder = await pickFolder({ prompt: "Select Component Directory" });
                    const res = await addComponentAction(activeWs.workspace_id, {
                      name: name.trim() || (folder ? folder.split(/[\\/]/).pop() : ""),
                      component_type: type.trim() || "application",
                      working_dir: folder ?? activeWs.root_dir ?? "",
                      repo_root: folder ?? null,
                      tech_stack: stack,
                    });
                    host.wsBanner = {
                      ok: res.ok,
                      text: res.ok
                        ? `Registered component "${res.component.name}" (${res.component.component_id}).`
                        : res.error,
                    };
                    if (res.ok) {
                      host.cmpNameInput?.set_value?.("");
                      host.cmpStackInput?.set_value?.("");
                    }
                    cx.notify();
                  });
                },
                { active: true, size: 10.5, px: 8, py: 3 },
              ),
            ),
        )
        .child(
          v_flex()
            .id("cmp-list-scroll")
            .flex_1()
            .min_h(0)
            .w_full()
            .gap(6)
            .overflow_y_scrollbar()
            .when((activeWs.components ?? []).length === 0, (eEl) =>
              eEl.child(
                div()
                  .w_full()
                  .p(10)
                  .bg(C.card)
                  .when(true, chalkBorderOr(C.borderInner))
                  .text_size(uiTextSize(11.5))
                  .text_color(C.muted)
                  .child("No components registered yet. Add one or more components above (supports single-component, monorepo, or external repo paths)."),
              ),
            )
            .children(
              (activeWs.components ?? []).map((c) =>
                v_flex()
                  .id(`cmp-row-${c.component_id}`)
                  .w_full()
                  .p(9)
                  .gap(4)
                  .bg(C.card)
                  .when(true, chalkBorderOr(c.archived ? C.dim : C.borderInner))
                  .child(
                    h_flex()
                      .w_full()
                      .items_center()
                      .justify_between()
                      .child(
                        h_flex()
                          .items_center()
                          .gap(8)
                          .child(div().text_size(uiTextSize(12)).font_semibold().text_color(c.archived ? C.dim : C.text).child(c.name))
                          .child(div().text_size(uiTextSize(10.5)).text_color(C.purple).child(`[${c.component_type}]`))
                          .child(div().text_size(uiTextSize(10)).text_color(C.dim).child(c.component_id)),
                      )
                      .child(
                        retroButton(
                          `cmp-del-${c.component_id}`,
                          host.confirmDelCmpId === c.component_id ? "[ CONFIRM DEL ]" : "[ DEL ]",
                          (_e, cx) => {
                            if (host.confirmDelCmpId !== c.component_id) {
                              host.confirmDelCmpId = c.component_id;
                              cx.notify();
                              return;
                            }
                            host.confirmDelCmpId = null;
                            cx.spawn(async (cx) => {
                              const r = await deleteComponentAction(activeWs.workspace_id, c.component_id);
                              host.wsBanner = {
                                ok: r.ok,
                                text: r.ok ? `Deleted component "${c.name}".` : r.error,
                              };
                              cx.notify();
                            });
                          },
                          { size: 10, px: 6, py: 2, danger: true },
                        ),
                      ),
                  )
                  .child(
                    div()
                      .text_size(uiTextSize(10.5))
                      .text_color(C.muted)
                      .child(`Dir: ${c.working_dir || "(workspace root)"} • Stack: ${c.tech_stack.join(", ") || "unspecified"} • Repo: ${c.repo_id ?? "none"}`),
                  ),
              ),
            ),
        ),
    )
    .when(activeTab === "memory", (el) =>
      el
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .gap(6)
            .items_center()
            .child(
              Input.new(host.memSearchInput)
                .w(150)
                .h(26)
                .px(6)
                .bg(C.bg)
                .border_1()
                .border_color(C.borderInner)
                .text_size(uiTextSize(11))
                .text_color(C.text),
            )
            .child(
              retroButton(
                "mem-f-scope",
                `Scope: ${memScopeFilter}`,
                (_e, cx) => {
                  const opts = ["all", ...MEMORY_SCOPES];
                  host.memScopeFilter = opts[(opts.indexOf(memScopeFilter) + 1) % opts.length];
                  cx.notify();
                },
                { size: 10, px: 6, py: 2 },
              ),
            )
            .child(
              retroButton(
                "mem-f-cat",
                `Cat: ${memCatFilter}`,
                (_e, cx) => {
                  const opts = ["all", ...MEMORY_CATEGORIES];
                  host.memCatFilter = opts[(opts.indexOf(memCatFilter) + 1) % opts.length];
                  cx.notify();
                },
                { size: 10, px: 6, py: 2 },
              ),
            )
            .child(div().flex_1())
            .child(
              retroButton(
                "mem-open-create-btn",
                "[ + CREATE MEMORY ]",
                () => host.openMemoryCreate?.(),
                { active: true, size: 10, px: 8, py: 2 },
              ),
            ),
        )
        .child(
          v_flex()
            .id("mem-list-scroll")
            .flex_1()
            .min_h(0)
            .w_full()
            .gap(6)
            .overflow_y_scrollbar()
            .when(memoryItems.length === 0, (eEl) =>
              eEl.child(
                div()
                  .w_full()
                  .p(10)
                  .bg(C.card)
                  .when(true, chalkBorderOr(C.borderInner))
                  .text_size(uiTextSize(11.5))
                  .text_color(C.muted)
                  .child("No memory records matching current filters in this workspace."),
              ),
            )
            .children(
              memoryItems.map((m) =>
                v_flex()
                  .id(`mem-row-${m.memory_id}`)
                  .w_full()
                  .p(8)
                  .gap(4)
                  .bg(C.card)
                  .when(true, chalkBorderOr(C.borderInner))
                  .cursor_pointer()
                  .hover((st) => st.bg(C.hover))
                  .on_click(() => host.openMemoryDetail(m.memory_id))
                  .child(
                    h_flex()
                      .w_full()
                      .items_center()
                      .justify_between()
                      .child(
                        h_flex()
                          .items_center()
                          .gap(6)
                          .child(div().text_size(uiTextSize(10)).font_semibold().text_color(C.amber).child(`[${m.scope.toUpperCase()}]`))
                          .child(div().text_size(uiTextSize(10)).text_color(evidenceColor(m.evidence_type)).child(`[${m.evidence_type}]`))
                          .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(m.title)),
                      )
                      .child(
                        h_flex()
                          .gap(4)
                          .child(
                            retroButton(
                              `mem-edit-${m.memory_id}`,
                              "[ VIEW / EDIT ]",
                              () => host.openMemoryDetail(m.memory_id),
                              { size: 9.5, px: 5, py: 1 },
                            ),
                          )
                          .when(m.scope === "component" || m.scope === "task", (b) =>
                            b.child(
                              retroButton(
                                `mem-prom-${m.memory_id}`,
                                "[ PROMOTE->WS ]",
                                (_e, cx) => {
                                  cx.spawn(async (cx) => {
                                    const r = await promoteMemoryAction(m.memory_id, "workspace");
                                    host.wsBanner = {
                                      ok: r.ok,
                                      text: r.ok ? `Promoted "${m.title}" to Workspace Memory.` : r.error,
                                    };
                                    cx.notify();
                                  });
                                },
                                { size: 9.5, px: 5, py: 1 },
                              ),
                            ),
                          )
                          .child(
                            retroButton(
                              `mem-del-${m.memory_id}`,
                              host.confirmDelMemId === m.memory_id ? "[ CONFIRM DEL ]" : "[ DEL ]",
                              (_e, cx) => {
                                if (host.confirmDelMemId !== m.memory_id) {
                                  host.confirmDelMemId = m.memory_id;
                                  cx.notify();
                                  return;
                                }
                                cx.spawn(async (cx) => {
                                  await deleteMemoryAction(m.memory_id, true);
                                  host.confirmDelMemId = null;
                                  cx.notify();
                                });
                              },
                              { size: 9.5, px: 5, py: 1 },
                            ),
                          ),
                      ),
                  )
                  .child(div().text_size(uiTextSize(11.5)).text_color(C.muted).child(m.content))
                  .child(
                    div()
                      .text_size(uiTextSize(10))
                      .text_color(C.dim)
                      .child(`v${m.version} • cat:${m.category}${m.source_reference ? ` • src:${m.source_reference}` : ""}`),
                  ),
              ),
            ),
        ),
    );
}
