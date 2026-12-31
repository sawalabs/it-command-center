// MVP 4 — Notification Center & Preferences Overlay UI (Soft Retro Terminal).
// Displays real persisted notifications with severity badges, read state, deep-links,
// and configurable per-project / per-agent / per-type / severity / sound preferences.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, setShared } from "herdr";
import { C, sectionBadge, retroButton, panelBox,
  uiTextSize,
} from "./ui.js";
import { formatActivityTime } from "./activity.js";
import {
  NOTIFICATION_TYPES,
  NOTIFICATION_SEVERITIES,
  filterNotifications,
  getUnreadNotificationCount,
} from "./notification-service.js";
import {
  getNotificationsStore,
  getActiveProjectRoles,
  markNotificationReadAction,
  markAllNotificationsReadAction,
  updateNotificationPreferencesAction,
  switchWorkspaceByProjectNameAction,
  focusRole,
} from "./controller.js";

function severityBadge(severity) {
  const map = {
    critical: { label: "CRIT", color: C.red },
    warning: { label: "WARN", color: C.amber },
    info: { label: "INFO", color: C.green },
  };
  const info = map[severity] ?? { label: "INFO", color: C.slate };
  return div()
    .px(5)
    .py(1)
    .bg(C.bg)
    .border_1()
    .border_color(info.color)
    .text_size(uiTextSize(9.5))
    .font_semibold()
    .text_color(info.color)
    .child(info.label);
}

export function renderNotificationsModal(host, project, overlayId) {
  const store = getNotificationsStore();
  const prefs = store.preferences;
  const activeTab = host.notifTab ?? "list";
  const roles = getActiveProjectRoles({ projectId: project });
  const f = host.notifFilters ?? {
    project_id: "all",
    severity: "all",
    unreadOnly: false,
  };

  const items = filterNotifications(store.notifications, f);
  const unreadTotal = getUnreadNotificationCount(store);

  const togglePrefList = (key, value, cx) => {
    const list = prefs[key] ?? [];
    const next = list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
    cx.spawn(async (cx) => {
      await updateNotificationPreferencesAction({ [key]: next });
      cx.notify();
    });
  };

  return panelBox("itcc-notif-modal")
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
            .child(sectionBadge("NOTIFICATIONS"))
            .child(div().text_size(uiTextSize(12)).text_color(C.muted).child(`— ${unreadTotal} unread`)),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton(
                "ntf-tab-list",
                "[ ALERTS ]",
                (_e, cx) => {
                  host.notifTab = "list";
                  cx.notify();
                },
                { active: activeTab === "list", size: 11, px: 8, py: 3 },
              ),
            )
            .child(
              retroButton(
                "ntf-tab-prefs",
                "[ PREFERENCES ]",
                (_e, cx) => {
                  host.notifTab = "prefs";
                  cx.notify();
                },
                { active: activeTab === "prefs", size: 11, px: 8, py: 3 },
              ),
            )
            .child(
              retroButton(
                "ntf-close",
                "[ X ]",
                () => overlayId && closeOverlay(overlayId),
                { size: 11, px: 8, py: 3 },
              ),
            ),
        ),
    )
    .when(activeTab === "list", (el) =>
      el
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .items_center()
            .justify_between()
            .child(
              h_flex()
                .items_center()
                .gap(6)
                .child(
                  retroButton(
                    "ntf-f-proj",
                    `Proj: ${f.project_id}`,
                    (_e, cx) => {
                      host.notifFilters = {
                        ...f,
                        project_id: f.project_id === "all" ? project : "all",
                      };
                      cx.notify();
                    },
                    { size: 10.5, px: 7, py: 2 },
                  ),
                )
                .child(
                  retroButton(
                    "ntf-f-sev",
                    `Sev: ${f.severity}`,
                    (_e, cx) => {
                      const opts = ["all", ...NOTIFICATION_SEVERITIES];
                      const idx = opts.indexOf(f.severity);
                      host.notifFilters = { ...f, severity: opts[(idx + 1) % opts.length] };
                      cx.notify();
                    },
                    { size: 10.5, px: 7, py: 2 },
                  ),
                )
                .child(
                  retroButton(
                    "ntf-f-unread",
                    f.unreadOnly ? "[ UNREAD ONLY ]" : "[ ALL ]",
                    (_e, cx) => {
                      host.notifFilters = { ...f, unreadOnly: !f.unreadOnly };
                      cx.notify();
                    },
                    { active: Boolean(f.unreadOnly), size: 10.5, px: 7, py: 2 },
                  ),
                ),
            )
            .child(
              retroButton(
                "ntf-mark-all",
                "[ MARK ALL READ ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    await markAllNotificationsReadAction(f.project_id === "all" ? null : f.project_id);
                    cx.notify();
                  });
                },
                { size: 10.5, px: 8, py: 2 },
              ),
            ),
        )
        .child(
          v_flex()
            .id("ntf-list-scroll")
            .flex_1()
            .min_h(0)
            .w_full()
            .gap(6)
            .overflow_y_scrollbar()
            .when(items.length === 0, (emptyEl) =>
              emptyEl.child(
                div()
                  .w_full()
                  .p(12)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.borderInner)
                  .text_size(uiTextSize(12))
                  .text_color(C.muted)
                  .child("No notifications matching current filters."),
              ),
            )
            .children(
              items.map((n) =>
                v_flex()
                  .id(`ntf-item-${n.notification_id}`)
                  .w_full()
                  .p(9)
                  .gap(4)
                  .bg(n.read ? C.card : C.hover)
                  .border_1()
                  .border_color(n.read ? C.borderInner : C.sage)
                  .child(
                    h_flex()
                      .w_full()
                      .items_center()
                      .justify_between()
                      .child(
                        h_flex()
                          .items_center()
                          .gap(6)
                          .child(severityBadge(n.severity))
                          .child(
                            div()
                              .text_size(uiTextSize(12))
                              .font_semibold()
                              .text_color(n.read ? C.muted : C.text)
                              .child(n.title),
                          ),
                      )
                      .child(
                        div()
                          .text_size(uiTextSize(10.5))
                          .text_color(C.dim)
                          .child(formatActivityTime(n.timestamp)),
                      ),
                  )
                  .child(div().text_size(uiTextSize(11.5)).text_color(C.muted).child(n.description))
                  .child(
                    h_flex()
                      .w_full()
                      .items_center()
                      .justify_between()
                      .pt(2)
                      .child(
                        div()
                          .text_size(uiTextSize(10.5))
                          .text_color(C.dim)
                          .child(
                            `${n.project_id} • ${n.source_agent_id}${n.task_id ? ` • task:${n.task_id}` : ""} • ${n.event_type}`,
                          ),
                      )
                      .child(
                        h_flex()
                          .items_center()
                          .gap(5)
                          .when(!n.read, (b) =>
                            b.child(
                              retroButton(
                                `ntf-read-${n.notification_id}`,
                                "[ READ ]",
                                (_e, cx) => {
                                  cx.spawn(async (cx) => {
                                    await markNotificationReadAction(n.notification_id, true);
                                    cx.notify();
                                  });
                                },
                                { size: 10, px: 6, py: 2 },
                              ),
                            ),
                          )
                          .when(Boolean(n.approval_id), (b) =>
                            b.child(
                              retroButton(
                                `ntf-open-apr-${n.notification_id}`,
                                "[ APPROVAL ]",
                                (_e, cx) => {
                                  cx.spawn(async () => {
                                    await markNotificationReadAction(n.notification_id, true);
                                    if (n.project_id && n.project_id !== project) {
                                      await switchWorkspaceByProjectNameAction(n.project_id);
                                    }
                                  });
                                  setShared("itcc.selectedApprovalId", n.approval_id);
                                  setShared("itcc.nav", "approvals");
                                  if (overlayId) closeOverlay(overlayId);
                                },
                                { active: true, size: 10, px: 6, py: 2 },
                              ),
                            ),
                          )
                          .when(Boolean(n.message_id), (b) =>
                            b.child(
                              retroButton(
                                `ntf-open-msg-${n.notification_id}`,
                                "[ INBOX ]",
                                (_e, cx) => {
                                  cx.spawn(async () => {
                                    await markNotificationReadAction(n.notification_id, true);
                                    if (n.project_id && n.project_id !== project) {
                                      await switchWorkspaceByProjectNameAction(n.project_id);
                                    }
                                  });
                                  setShared("itcc.selectedMessageId", n.message_id);
                                  setShared("itcc.nav", "inbox");
                                  if (overlayId) closeOverlay(overlayId);
                                },
                                { size: 10, px: 6, py: 2 },
                              ),
                            ),
                          )
                          .when(
                            (n.event_type === "agent_requires_input" || n.event_type === "agent_failed") &&
                              Boolean(n.source_agent_id) &&
                              n.source_agent_id !== "system",
                            (b) =>
                              b.child(
                                retroButton(
                                  `ntf-open-agent-${n.notification_id}`,
                                  "[ AGENT ]",
                                  (_e, cx) => {
                                    cx.spawn(async () => {
                                      await markNotificationReadAction(n.notification_id, true);
                                      if (n.project_id && n.project_id !== project) {
                                        await switchWorkspaceByProjectNameAction(n.project_id);
                                      }
                                    });
                                    focusRole(n.source_agent_id);
                                    if (overlayId) closeOverlay(overlayId);
                                    host.openDetail?.(n.source_agent_id, "overview");
                                  },
                                  { size: 10, px: 6, py: 2 },
                                ),
                              ),
                          )
                          .when(n.event_type === "task_completed", (b) =>
                            b.child(
                              retroButton(
                                `ntf-open-wh-${n.notification_id}`,
                                "[ WORK HISTORY ]",
                                (_e, cx) => {
                                  cx.spawn(async () => {
                                    await markNotificationReadAction(n.notification_id, true);
                                    if (n.project_id && n.project_id !== project) {
                                      await switchWorkspaceByProjectNameAction(n.project_id);
                                    }
                                  });
                                  setShared("itcc.nav", "overview");
                                  if (overlayId) closeOverlay(overlayId);
                                },
                                { size: 10, px: 6, py: 2 },
                              ),
                            ),
                          )
                          .when(Boolean(n.task_id) && !n.approval_id, (b) =>
                            b.child(
                              retroButton(
                                `ntf-open-task-${n.notification_id}`,
                                "[ TASK ]",
                                (_e, cx) => {
                                  cx.spawn(async () => {
                                    await markNotificationReadAction(n.notification_id, true);
                                    if (n.project_id && n.project_id !== project) {
                                      await switchWorkspaceByProjectNameAction(n.project_id);
                                    }
                                  });
                                  setShared("itcc.nav", "kanban");
                                  if (overlayId) closeOverlay(overlayId);
                                  host.openTaskDetail(n.task_id);
                                },
                                { size: 10, px: 6, py: 2 },
                              ),
                            ),
                          ),
                      ),
                  ),
              ),
            ),
        ),
    )
    .when(activeTab === "prefs", (el) =>
      el.child(
        v_flex()
          .id("ntf-prefs-scroll")
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(10)
          .overflow_y_scrollbar()
          .child(
            v_flex()
              .w_full()
              .p(10)
              .gap(8)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.text).child("DELIVERY & SEVERITY"))
              .child(
                h_flex()
                  .gap(8)
                  .child(
                    retroButton(
                      "pref-inapp",
                      `In-App Toasts: ${prefs.in_app_alerts ? "ON" : "OFF"}`,
                      (_e, cx) => {
                        cx.spawn(async (cx) => {
                          await updateNotificationPreferencesAction({ in_app_alerts: !prefs.in_app_alerts });
                          cx.notify();
                        });
                      },
                      { active: prefs.in_app_alerts, size: 11, px: 8, py: 3 },
                    ),
                  )
                  .child(
                    retroButton(
                      "pref-sound",
                      `Sound: ${prefs.sound_enabled ? "ON" : "OFF"}`,
                      (_e, cx) => {
                        cx.spawn(async (cx) => {
                          await updateNotificationPreferencesAction({ sound_enabled: !prefs.sound_enabled });
                          cx.notify();
                        });
                      },
                      { active: prefs.sound_enabled, size: 11, px: 8, py: 3 },
                    ),
                  )
                  .child(
                    retroButton(
                      "pref-sev",
                      `Min Severity: ${prefs.min_severity}`,
                      (_e, cx) => {
                        const idx = NOTIFICATION_SEVERITIES.indexOf(prefs.min_severity);
                        const next = NOTIFICATION_SEVERITIES[(idx + 1) % NOTIFICATION_SEVERITIES.length];
                        cx.spawn(async (cx) => {
                          await updateNotificationPreferencesAction({ min_severity: next });
                          cx.notify();
                        });
                      },
                      { size: 11, px: 8, py: 3 },
                    ),
                  ),
              )
              .child(
                div()
                  .text_size(uiTextSize(10.5))
                  .text_color(C.muted)
                  .child(
                    "Note: Herdr delivers mod alerts via its native in-app toast & sound APIs (OS desktop notifications are not exposed to mods). Disabling alerts never hides pending approvals or auto-approves operations.",
                  ),
              ),
          )
          .child(
            v_flex()
              .w_full()
              .p(10)
              .gap(6)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.text).child("MUTE BY AGENT"))
              .child(
                h_flex()
                  .flex_wrap()
                  .gap(6)
                  .children(
                    roles.map((r) => {
                      const muted = prefs.disabled_agents.includes(r.id);
                      return retroButton(
                        `pref-ag-${r.id}`,
                        `${r.shortName}: ${muted ? "MUTED" : "ON"}`,
                        (_e, cx) => togglePrefList("disabled_agents", r.id, cx),
                        { active: !muted, size: 10.5, px: 7, py: 2 },
                      );
                    }),
                  ),
              ),
          )
          .child(
            v_flex()
              .w_full()
              .p(10)
              .gap(6)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.text).child("MUTE BY EVENT TYPE"))
              .child(
                h_flex()
                  .flex_wrap()
                  .gap(6)
                  .children(
                    NOTIFICATION_TYPES.map((t) => {
                      const muted = prefs.disabled_types.includes(t);
                      return retroButton(
                        `pref-type-${t}`,
                        `${t}: ${muted ? "OFF" : "ON"}`,
                        (_e, cx) => togglePrefList("disabled_types", t, cx),
                        { active: !muted, size: 10, px: 6, py: 2 },
                      );
                    }),
                  ),
              ),
          ),
      ),
    );
}
