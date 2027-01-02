// MVP 4 — Inbox & Message Center UI (Soft Retro Terminal + Pixel Comic).
// Displays real persisted threaded messages, unread badges, source & delivery tags,
// search & multi-filter, reply/new-message composer, retry/cancel, archive/restore,
// and direct links to related tasks and live terminals.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { shared, setShared } from "herdr";
import { C, sectionBadge, retroButton, pixelAvatar, panelBox, mockTag,
  uiTextSize,
  chalkBorderOr,
} from "./ui.js";
import { formatActivityTime } from "./activity.js";
import {
  INBOX_MESSAGE_TYPES,
  DELIVERY_STATES,
  MESSAGE_SOURCE_KINDS,
  groupMessagesIntoThreads,
  getUnreadMessageCount,
} from "./message-service.js";
import {
  getActiveProjectTeam,
  getActiveProjectRoles,
  getMessagesStore,
  getLiveRuntime,
  sendInboxMessageAction,
  retryInboxMessageAction,
  cancelInboxMessageAction,
  markInboxThreadReadAction,
  deleteInboxThreadAction,
  focusRole,
} from "./controller.js";

function sourceTag(sourceKind) {
  const map = {
    [MESSAGE_SOURCE_KINDS.DIRECT_USER]: { label: "USER", color: C.green },
    [MESSAGE_SOURCE_KINDS.AGENT_REPORTED]: { label: "AGENT", color: C.purple },
    [MESSAGE_SOURCE_KINDS.SYSTEM_GENERATED]: { label: "SYSTEM", color: C.amber },
  };
  const info = map[sourceKind] ?? { label: "AGENT", color: C.slate };
  return div()
    .px(5)
    .py(1)
    .bg(C.bg)
    .when(true, chalkBorderOr(info.color))
    .text_size(uiTextSize(9.5))
    .font_semibold()
    .text_color(info.color)
    .child(info.label);
}

function deliveryBadge(status) {
  const map = {
    [DELIVERY_STATES.DELIVERED]: { label: "DELIVERED", color: C.green },
    [DELIVERY_STATES.PENDING]: { label: "PENDING", color: C.amber },
    [DELIVERY_STATES.FAILED]: { label: "FAILED", color: C.red },
    [DELIVERY_STATES.CANCELLED]: { label: "CANCELLED", color: C.dim },
  };
  const info = map[status] ?? { label: String(status ?? "pending").toUpperCase(), color: C.slate };
  return div()
    .text_size(uiTextSize(9.5))
    .font_semibold()
    .text_color(info.color)
    .child(`[${info.label}]`);
}

function resolveParticipant(id, roleById) {
  if (id === "product-owner" || id === "user") {
    return { name: "Product Owner", avatar: "tech-leader", available: true };
  }
  if (id === "system" || id === "itcc") {
    return { name: "ITCC System", avatar: "mascot-monitor", available: true };
  }
  const role = roleById.get(id);
  if (!role) {
    return { name: `${id} (unavailable)`, avatar: "programmer", available: false };
  }
  const suffix = role.archived ? " [archived]" : !role.enabled ? " [disabled]" : "";
  return {
    name: `${role.name}${suffix}`,
    avatar: role.avatar ?? "programmer",
    available: !role.archived && role.enabled,
  };
}

export function renderInboxView(host, project) {
  const msgStore = getMessagesStore();
  const team = getActiveProjectTeam(project);
  const allRoles = team.roles ?? [];
  const enabledRoles = getActiveProjectRoles({ projectId: project, onlyEnabled: true });
  const roleById = new Map(allRoles.map((r) => [r.id, r]));
  const runtime = getLiveRuntime();

  // Auto-sync project filter when user switches active workspace (unless explicitly viewing "all").
  if (host._lastInboxProject !== project) {
    if (!host.inboxFilters || host.inboxFilters.project_id !== "all") {
      host.inboxFilters = {
        ...(host.inboxFilters ?? { agent_id: "all", message_type: "all", includeArchived: false, onlyArchived: false }),
        project_id: project,
      };
    }
    host._lastInboxProject = project;
  }

  // Honor deep-link from Notification Center -> Inbox message/thread.
  const deepMsgId = shared("itcc.selectedMessageId");
  if (deepMsgId) {
    const deepMsg = (msgStore.messages ?? []).find((m) => m.message_id === deepMsgId);
    if (deepMsg?.thread_id) {
      host.selectedThreadId = deepMsg.thread_id;
    }
    setShared("itcc.selectedMessageId", null);
  }

  const f = host.inboxFilters ?? {
    project_id: project,
    agent_id: "all",
    message_type: "all",
    includeArchived: false,
    onlyArchived: false,
  };
  const searchQuery = host.inboxSearchInput?.value?.() ?? "";

  const threads = groupMessagesIntoThreads(msgStore, {
    project_id: f.project_id,
    agent_id: f.agent_id,
    message_type: f.message_type,
    search: searchQuery,
    includeArchived: Boolean(f.includeArchived),
    onlyArchived: Boolean(f.onlyArchived),
  });

  const selectedThread =
    threads.find((t) => t.thread_id === host.selectedThreadId) ?? threads[0] ?? null;

  const unreadProject = getUnreadMessageCount(msgStore, project);
  const recipientId =
    host.composeRecipientId && allRoles.some((r) => r.id === host.composeRecipientId)
      ? host.composeRecipientId
      : enabledRoles[0]?.id ?? team.primary_coordinator_id ?? "tech-leader";
  const composeType = host.composeMessageType ?? "general_message";

  const projectOpts = [
    project,
    "all",
    ...new Set(msgStore.messages.map((m) => m.project_id).filter((p) => p && p !== project)),
  ];
  const agentOpts = ["all", ...allRoles.map((r) => r.id)];
  const typeOpts = ["all", ...INBOX_MESSAGE_TYPES.slice(0, 9)];

  const cycleFilter = (key, values) => {
    const idx = values.indexOf(f[key]);
    host.inboxFilters = { ...f, [key]: values[(idx + 1) % values.length] };
  };

  return panelBox("itcc-inbox")
    .size_full()
    .p(12)
    .gap(8)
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
            .child(sectionBadge("INBOX"))
            .child(div().text_size(uiTextSize(12)).text_color(C.muted).child(`— ${unreadProject} unread (${project})`)),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton(
                "inbox-toggle-compose",
                host.showNewMsgComposer ? "[ CLOSE NEW ]" : "[ + NEW MSG ]",
                (_e, cx) => {
                  host.showNewMsgComposer = !host.showNewMsgComposer;
                  host.inboxBanner = null;
                  cx.notify();
                },
                { active: Boolean(host.showNewMsgComposer), size: 11, px: 8, py: 3 },
              ),
            )
            .child(
              retroButton(
                "inbox-consult-btn",
                "[ CONSULT AGENT ]",
                () => host.openConsultationModal?.(),
                { size: 11, px: 8, py: 3 },
              ),
            )
            .child(mockTag("LIVE MESSAGING")),
        ),
    )
    .when(Boolean(host.inboxBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .px(8)
          .py(5)
          .bg(C.bg)
          .when(true, chalkBorderOr(host.inboxBanner.ok ? C.green : C.amber))
          .text_size(uiTextSize(11.5))
          .text_color(host.inboxBanner.ok ? C.green : C.amber)
          .child(host.inboxBanner.text),
      ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .items_center()
        .justify_between()
        .gap(6)
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              Input.new(host.inboxSearchInput)
                .w(170)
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
                "inf-proj",
                `Proj: ${f.project_id}`,
                (_e, cx) => {
                  cycleFilter("project_id", projectOpts);
                  cx.notify();
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(
              retroButton(
                "inf-agent",
                `Agent: ${f.agent_id}`,
                (_e, cx) => {
                  cycleFilter("agent_id", agentOpts);
                  cx.notify();
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(
              retroButton(
                "inf-type",
                `Type: ${f.message_type}`,
                (_e, cx) => {
                  cycleFilter("message_type", typeOpts);
                  cx.notify();
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(
              retroButton(
                "inf-archived",
                `Archived: ${f.onlyArchived ? "only" : f.includeArchived ? "all" : "hide"}`,
                (_e, cx) => {
                  if (!f.includeArchived && !f.onlyArchived) {
                    host.inboxFilters = { ...f, includeArchived: true, onlyArchived: false };
                  } else if (f.includeArchived && !f.onlyArchived) {
                    host.inboxFilters = { ...f, includeArchived: true, onlyArchived: true };
                  } else {
                    host.inboxFilters = { ...f, includeArchived: false, onlyArchived: false };
                  }
                  cx.notify();
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            ),
        ),
    )
    .when(Boolean(host.showNewMsgComposer), (el) =>
      el.child(
        v_flex()
          .w_full()
          .flex_none()
          .p(8)
          .gap(6)
          .bg(C.card)
          .when(true, chalkBorderOr(C.sage))
          .child(
            h_flex()
              .w_full()
              .items_center()
              .gap(8)
              .child(div().text_size(uiTextSize(11)).text_color(C.muted).child("TO:"))
              .child(
                retroButton(
                  "comp-recip",
                  resolveParticipant(recipientId, roleById).name,
                  (_e, cx) => {
                    const ids = enabledRoles.length > 0 ? enabledRoles.map((r) => r.id) : allRoles.map((r) => r.id);
                    const idx = ids.indexOf(recipientId);
                    host.composeRecipientId = ids[(idx + 1) % Math.max(1, ids.length)];
                    cx.notify();
                  },
                  { size: 11, px: 7, py: 2 },
                ),
              )
              .child(div().text_size(uiTextSize(11)).text_color(C.muted).child("TYPE:"))
              .child(
                retroButton(
                  "comp-type",
                  composeType,
                  (_e, cx) => {
                    const opts = ["general_message", "requirement", "decision_request", "clarification_request"];
                    const idx = opts.indexOf(composeType);
                    host.composeMessageType = opts[(idx + 1) % opts.length];
                    cx.notify();
                  },
                  { size: 11, px: 7, py: 2 },
                ),
              )
              .child(
                div()
                  .text_size(uiTextSize(10.5))
                  .text_color(runtime[recipientId]?.sessionId ? C.green : C.amber)
                  .child(
                    runtime[recipientId]?.sessionId
                      ? `live: ${runtime[recipientId].sessionId}`
                      : "offline (will record failed)",
                  ),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .gap(8)
              .items_center()
              .child(
                Input.new(host.inboxComposeInput)
                  .flex_1()
                  .h(26)
                  .px(7)
                  .bg(C.bg)
                  .border_1()
                  .border_color(C.borderInner)
                  .text_size(uiTextSize(11.5))
                  .text_color(C.text),
              )
              .child(
                retroButton(
                  "comp-send",
                  "[ SEND ]",
                  (_e, cx) => {
                    const text = host.inboxComposeInput?.value?.() ?? "";
                    cx.spawn(async (cx) => {
                      const res = await sendInboxMessageAction({
                        projectId: project,
                        senderId: "product-owner",
                        recipientId,
                        messageType: composeType,
                        content: text,
                        deliverNow: true,
                      });
                      if (res.record) {
                        host.selectedThreadId = res.record.thread_id;
                        host.inboxComposeInput?.set_value?.("");
                        host.showNewMsgComposer = false;
                      }
                      host.inboxBanner = {
                        ok: res.ok,
                        text: res.ok
                          ? `Delivered to ${recipientId}.`
                          : res.error ?? "Delivery failed.",
                      };
                      cx.notify();
                    });
                  },
                  { active: true, size: 11, px: 10, py: 4 },
                ),
              ),
          ),
      ),
    )
    .child(
      h_flex()
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(8)
        .child(
          // Left: Thread list
          v_flex()
            .id("inbox-thread-list")
            .w(260)
            .flex_none()
            .h_full()
            .gap(6)
            .overflow_y_scrollbar()
            .when(threads.length === 0, (el) =>
              el.child(
                div()
                  .w_full()
                  .p(10)
                  .bg(C.card)
                  .when(true, chalkBorderOr(C.borderInner))
                  .text_size(uiTextSize(11.5))
                  .text_color(C.muted)
                  .child(
                    f.onlyArchived
                      ? "No archived conversations."
                      : "No conversations yet. Click [+ NEW MSG] to message an agent.",
                  ),
              ),
            )
            .children(
              threads.map((thr) => {
                const isSel = selectedThread?.thread_id === thr.thread_id;
                const p = resolveParticipant(thr.primary_agent_id, roleById);
                return v_flex()
                  .id(`thr-${thr.thread_id}`)
                  .w_full()
                  .p(8)
                  .gap(4)
                  .bg(isSel ? C.hover : C.card)
                  .when(true, chalkBorderOr(isSel ? C.sage : C.borderInner))
                  .cursor_pointer()
                  .hover((s) => s.bg(C.hover))
                  .on_click((_e, cx) => {
                    host.selectedThreadId = thr.thread_id;
                    host.inboxBanner = null;
                    if (thr.unread_count > 0) {
                      cx.spawn(async (cx) => {
                        await markInboxThreadReadAction(thr.thread_id, true);
                        cx.notify();
                      });
                    } else {
                      cx.notify();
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
                          .gap(6)
                          .child(pixelAvatar(p.avatar, 18, 18))
                          .child(
                            div()
                              .text_size(uiTextSize(11.5))
                              .font_semibold()
                              .text_color(p.available ? C.text : C.dim)
                              .child(p.name),
                          ),
                      )
                      .when(thr.unread_count > 0, (el) =>
                        el.child(
                          div()
                            .px(5)
                            .py(1)
                            .bg(C.olive)
                            .text_size(uiTextSize(10))
                            .font_semibold()
                            .text_color(C.text)
                            .child(String(thr.unread_count)),
                        ),
                      ),
                  )
                  .child(
                    h_flex()
                      .w_full()
                      .items_center()
                      .justify_between()
                      .child(
                        div()
                          .text_size(uiTextSize(10))
                          .text_color(C.amber)
                          .child(thr.task_id ? `task:${thr.task_id}` : thr.latest_message.message_type),
                      )
                      .child(
                        div()
                          .text_size(uiTextSize(10))
                          .text_color(C.dim)
                          .child(formatActivityTime(thr.last_message_at)),
                      ),
                  )
                  .child(
                    div()
                      .text_size(uiTextSize(11))
                      .text_color(C.muted)
                      .child(thr.latest_message.content.slice(0, 72)),
                  );
              }),
            ),
        )
        .child(
          // Right: Selected thread detail + reply composer
          v_flex()
            .flex_1()
            .min_w(0)
            .h_full()
            .p(10)
            .gap(8)
            .bg(C.card)
            .when(true, chalkBorderOr(C.borderInner))
            .when(!selectedThread, (el) =>
              el.child(
                div()
                  .text_size(uiTextSize(12))
                  .text_color(C.muted)
                  .child("Select a conversation thread on the left or start a new message."),
              ),
            )
            .when(Boolean(selectedThread), (el) => {
              const p = resolveParticipant(selectedThread.primary_agent_id, roleById);
              const targetRt = runtime[selectedThread.primary_agent_id] ?? null;
              return el
                .child(
                  h_flex()
                    .w_full()
                    .flex_none()
                    .items_center()
                    .justify_between()
                    .pb(6)
                    .border_b_1()
                    .border_color(C.borderInner)
                    .child(
                      h_flex()
                        .items_center()
                        .gap(8)
                        .child(pixelAvatar(p.avatar, 22, 22))
                        .child(
                          v_flex()
                            .gap(1)
                            .child(div().text_size(uiTextSize(12.5)).font_semibold().text_color(C.text).child(p.name))
                            .child(
                              div()
                                .text_size(uiTextSize(10.5))
                                .text_color(C.muted)
                                .child(
                                  `${selectedThread.project_id}${selectedThread.task_id ? ` • task:${selectedThread.task_id}` : ""}${selectedThread.session_id ? ` • ${selectedThread.session_id}` : ""}`,
                                ),
                            ),
                        ),
                    )
                    .child(
                      h_flex()
                        .items_center()
                        .gap(5)
                        .when(Boolean(selectedThread.task_id), (b) =>
                          b.child(
                            retroButton(
                              "thr-open-task",
                              "[ TASK ]",
                              () => host.openTaskDetail(selectedThread.task_id),
                              { size: 10.5, px: 6, py: 2 },
                            ),
                          ),
                        )
                        .when(Boolean(targetRt?.sessionId), (b) =>
                          b.child(
                            retroButton(
                              "thr-focus-term",
                              "[ TERMINAL ]",
                              () => focusRole(selectedThread.primary_agent_id),
                              { size: 10.5, px: 6, py: 2 },
                            ),
                          ),
                        )
                        .child(
                          retroButton(
                            "thr-mark-unread",
                            selectedThread.unread_count > 0 ? "[ READ ]" : "[ UNREAD ]",
                            (_e, cx) => {
                              cx.spawn(async (cx) => {
                                await markInboxThreadReadAction(
                                  selectedThread.thread_id,
                                  selectedThread.unread_count > 0,
                                );
                                cx.notify();
                              });
                            },
                            { size: 10.5, px: 6, py: 2 },
                          ),
                        )
                        .child(
                          retroButton(
                            "thr-delete",
                            host.confirmDelThreadId === selectedThread.thread_id
                              ? "[ CONFIRM DEL ]"
                              : "[ DELETE ]",
                            (_e, cx) => {
                              if (host.confirmDelThreadId !== selectedThread.thread_id) {
                                host.confirmDelThreadId = selectedThread.thread_id;
                                cx.notify();
                                return;
                              }
                              host.confirmDelThreadId = null;
                              cx.spawn(async (cx) => {
                                await deleteInboxThreadAction(selectedThread.thread_id);
                                host.selectedThreadId = null;
                                cx.notify();
                              });
                            },
                            { size: 10.5, px: 6, py: 2, danger: true },
                          ),
                        ),
                    ),
                )
                .child(
                  v_flex()
                    .id("inbox-msg-scroll")
                    .flex_1()
                    .min_h(0)
                    .w_full()
                    .gap(8)
                    .overflow_y_scrollbar()
                    .children(
                      selectedThread.messages.map((m) => {
                        const sender = resolveParticipant(m.sender_id, roleById);
                        return v_flex()
                          .id(`msg-row-${m.message_id}`)
                          .w_full()
                          .p(8)
                          .gap(4)
                          .bg(C.bg)
                          .border_1()
                          .border_color(
                            m.delivery_status === DELIVERY_STATES.FAILED
                              ? C.red
                              : m.delivery_status === DELIVERY_STATES.PENDING
                                ? C.amber
                                : C.borderInner,
                          )
                          .child(
                            h_flex()
                              .w_full()
                              .items_center()
                              .justify_between()
                              .child(
                                h_flex()
                                  .items_center()
                                  .gap(6)
                                  .child(pixelAvatar(sender.avatar, 16, 16))
                                  .child(
                                    div()
                                      .text_size(uiTextSize(11.5))
                                      .font_semibold()
                                      .text_color(C.text)
                                      .child(sender.name),
                                  )
                                  .child(sourceTag(m.source_kind))
                                  .child(
                                    div()
                                      .text_size(uiTextSize(10))
                                      .text_color(C.muted)
                                      .child(m.message_type),
                                  ),
                              )
                              .child(
                                h_flex()
                                  .items_center()
                                  .gap(6)
                                  .child(deliveryBadge(m.delivery_status))
                                  .child(
                                    div()
                                      .text_size(uiTextSize(10))
                                      .text_color(C.dim)
                                      .child(formatActivityTime(m.created_at)),
                                  ),
                              ),
                          )
                          .child(div().text_size(uiTextSize(12)).text_color(C.text).child(m.content))
                          .when(Boolean(m.delivery_error), (errEl) =>
                            errEl.child(
                              div()
                                .text_size(uiTextSize(10.5))
                                .text_color(C.amber)
                                .child(`Delivery note: ${m.delivery_error}`),
                            ),
                          )
                          .when(
                            m.delivery_status === DELIVERY_STATES.FAILED ||
                              m.delivery_status === DELIVERY_STATES.PENDING,
                            (actEl) =>
                              actEl.child(
                                h_flex()
                                  .gap(6)
                                  .pt(2)
                                  .child(
                                    retroButton(
                                      `retry-${m.message_id}`,
                                      "[ RETRY ]",
                                      (_e, cx) => {
                                        cx.spawn(async (cx) => {
                                          const r = await retryInboxMessageAction(m.message_id);
                                          host.inboxBanner = {
                                            ok: r.ok,
                                            text: r.ok ? "Retry delivered." : r.error ?? "Retry failed.",
                                          };
                                          cx.notify();
                                        });
                                      },
                                      { size: 10, px: 6, py: 2 },
                                    ),
                                  )
                                  .child(
                                    retroButton(
                                      `cancel-${m.message_id}`,
                                      "[ CANCEL ]",
                                      (_e, cx) => {
                                        cx.spawn(async (cx) => {
                                          const r = await cancelInboxMessageAction(m.message_id);
                                          host.inboxBanner = {
                                            ok: r.ok,
                                            text: r.ok ? "Message cancelled." : r.error ?? "Cancel failed.",
                                          };
                                          cx.notify();
                                        });
                                      },
                                      { size: 10, px: 6, py: 2 },
                                    ),
                                  ),
                              ),
                          );
                      }),
                    ),
                )
                .child(
                  h_flex()
                    .w_full()
                    .flex_none()
                    .pt(6)
                    .border_t_1()
                    .border_color(C.borderInner)
                    .gap(8)
                    .items_center()
                    .child(
                      Input.new(host.inboxReplyInput)
                        .flex_1()
                        .h(26)
                        .px(7)
                        .bg(C.bg)
                        .border_1()
                        .border_color(C.borderInner)
                        .text_size(uiTextSize(11.5))
                        .text_color(C.text),
                    )
                    .child(
                      retroButton(
                        "thr-send-reply",
                        "[ REPLY ]",
                        (_e, cx) => {
                          const text = host.inboxReplyInput?.value?.() ?? "";
                          const lastMsg = selectedThread.latest_message;
                          cx.spawn(async (cx) => {
                            const res = await sendInboxMessageAction({
                              projectId: selectedThread.project_id,
                              senderId: "product-owner",
                              recipientId: selectedThread.primary_agent_id,
                              taskId: selectedThread.task_id,
                              threadId: selectedThread.thread_id,
                              replyToId: lastMsg?.message_id ?? null,
                              messageType: "general_message",
                              content: text,
                              deliverNow: true,
                            });
                            if (res.record) {
                              host.inboxReplyInput?.set_value?.("");
                            }
                            host.inboxBanner = {
                              ok: res.ok,
                              text: res.ok
                                ? `Reply delivered to ${selectedThread.primary_agent_id}.`
                                : res.error ?? "Reply delivery failed.",
                            };
                            cx.notify();
                          });
                        },
                        { active: true, size: 11, px: 10, py: 4 },
                      ),
                    ),
                );
            }),
        ),
    );
}
