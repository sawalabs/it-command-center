// Agent Consultation Modal UI (`part: "consultation"`, QoL-1 Feature 2).
// Accessible from Agent Details, Conversations, and Command Palette.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea } from "gpui-base";
import { closeOverlay } from "herdr";
import { C, sectionBadge, retroButton,
  uiTextSize,
} from "./ui.js";
import { CONSULTATION_STATES } from "./consultation-service.js";
import {
  getConsultationsStore,
  getActiveWorkspace,
  getActiveProjectRoles,
  getTasksStore,
  getLiveRuntime,
  requestConsultationAction,
  transitionConsultationAction,
  getCurrentProjectName,
} from "./controller.js";

export function renderConsultationModal(view, targetRoleId, overlayId) {
  const activeWs = getActiveWorkspace();
  const project = getCurrentProjectName();
  const roles = getActiveProjectRoles({ onlyEnabled: true });
  const runtime = getLiveRuntime();
  const tasks = (getTasksStore().tasks ?? []).filter(
    (t) => !t.archived && (t.project_id === project || t.workspace_id === activeWs?.workspace_id),
  );
  const store = getConsultationsStore();
  const consultations = (store.consultations ?? []).filter((c) =>
    activeWs?.workspace_id ? c.workspace_id === activeWs.workspace_id || c.project_id === project : true,
  );

  if (!view.consultFromRole && roles.length > 0) {
    view.consultFromRole = roles[0].id;
  }
  if (targetRoleId && roles.some((r) => r.id === targetRoleId)) {
    view.consultTargetRole = targetRoleId;
  } else if (!view.consultTargetRole && roles.length > 1) {
    view.consultTargetRole = roles.find((r) => r.id !== view.consultFromRole)?.id ?? roles[0].id;
  }

  const targetRt = runtime[view.consultTargetRole];
  const targetAvailability = targetRt?.sessionId
    ? (targetRt.status === "working" ? "busy (will queue/deliver)" : "live")
    : "offline (will queue)";

  return v_flex()
    .id("itcc-consultation-modal")
    .size_full()
    .bg(C.bg)
    .border_1()
    .border_color(C.border)
    .p(12)
    .gap(8)
    .child(
      h_flex()
        .w_full()
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .items_center()
            .gap(8)
            .child(sectionBadge("AGENT CONSULTATION"))
            .child(
              div()
                .text_size(uiTextSize(11))
                .text_color(C.muted)
                .child("Advisory only • Does not create or transfer Kanban tasks"),
            ),
        )
        .child(
          retroButton("consult-close", "[ CLOSE ]", () => {
            if (overlayId) closeOverlay(overlayId);
          }),
        ),
    )
    .when(Boolean(view.consultBanner), (el) =>
      el.child(
        div()
          .w_full()
          .px(8)
          .py(4)
          .bg(C.card)
          .border_1()
          .border_color(view.consultBanner.isErr ? C.red : C.green)
          .text_size(uiTextSize(11))
          .text_color(view.consultBanner.isErr ? C.red : C.green)
          .child(view.consultBanner.msg),
      ),
    )
    .child(
      v_flex()
        .w_full()
        .p(8)
        .bg(C.panel)
        .border_1()
        .border_color(C.borderInner)
        .gap(6)
        .child(
          h_flex()
            .w_full()
            .gap(6)
            .overflow_x_hidden()
            .child(
              retroButton("consult-from-cycle", `From: ${view.consultFromRole || "none"}`, (_e, cx) => {
                if (roles.length === 0) return;
                const idx = roles.findIndex((r) => r.id === view.consultFromRole);
                view.consultFromRole = roles[(idx + 1) % roles.length].id;
                cx.notify();
              }),
            )
            .child(
              retroButton("consult-to-cycle", `To: ${view.consultTargetRole || "none"}`, (_e, cx) => {
                if (roles.length === 0) return;
                const idx = roles.findIndex((r) => r.id === view.consultTargetRole);
                view.consultTargetRole = roles[(idx + 1) % roles.length].id;
                cx.notify();
              }),
            )
            .child(
              retroButton(
                "consult-task-cycle",
                `Task: ${view.consultTaskId || "none"}`,
                (_e, cx) => {
                  if (tasks.length === 0) return;
                  const idx = tasks.findIndex((t) => t.task_id === view.consultTaskId);
                  view.consultTaskId = idx < 0 ? tasks[0].task_id : idx + 1 < tasks.length ? tasks[idx + 1].task_id : null;
                  cx.notify();
                },
              ),
            )
            .child(
              div()
                .px(6)
                .py(3)
                .bg(C.card)
                .text_size(uiTextSize(10.5))
                .text_color(targetRt?.sessionId ? C.green : C.amber)
                .child(`Target Status: ${targetAvailability}`),
            ),
        )
        .child(
          Input.new(view.consultQuestionInput)
            .w_full()
            .px(8)
            .py(5)
            .bg(C.card)
            .border_1()
            .border_color(C.border)
            .text_size(uiTextSize(11.5))
            .text_color(C.text),
        )
        .child(
          Textarea.new(view.consultContextInput)
            .w_full()
            .h(54)
            .px(8)
            .py(5)
            .bg(C.card)
            .border_1()
            .border_color(C.border)
            .text_size(uiTextSize(11))
            .text_color(C.text),
        )
        .child(
          h_flex()
            .w_full()
            .justify_end()
            .child(
              retroButton(
                "consult-send-btn",
                "[ SEND CONSULTATION ]",
                (_e, cx) => {
                  const question = (view.consultQuestionInput?.value?.() ?? "").trim();
                  const relevant_context = (view.consultContextInput?.value?.() ?? "").trim();
                  cx.spawn(async (cx) => {
                    const res = await requestConsultationAction({
                      requesting_agent: view.consultFromRole,
                      target_agent: view.consultTargetRole,
                      related_task_id: view.consultTaskId ?? null,
                      question,
                      relevant_context,
                    });
                    if (res.ok) {
                      view.consultQuestionInput?.set_value?.("");
                      view.consultContextInput?.set_value?.("");
                      view.consultBanner = {
                        msg: `Consultation ${res.consultation.consultation_id} sent (${res.dispatched ? "live hc send" : res.consultation.availability_state}).`,
                        isErr: false,
                      };
                    } else {
                      view.consultBanner = { msg: res.error ?? "Failed to send consultation.", isErr: true };
                    }
                    cx.notify();
                  });
                },
                { active: true },
              ),
            ),
        ),
    )
    .child(
      v_flex()
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(6)
        .overflow_y_scrollbar()
        .when(consultations.length === 0, (el) =>
          el.child(div().p(12).text_size(uiTextSize(11.5)).text_color(C.muted).child("No consultations recorded in this workspace yet.")),
        )
        .children(
          consultations.map((c) =>
            v_flex()
              .id(`consult-card-${c.consultation_id}`)
              .w_full()
              .p(8)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .gap(4)
              .child(
                h_flex()
                  .w_full()
                  .items_center()
                  .justify_between()
                  .child(
                    div()
                      .text_size(uiTextSize(11.5))
                      .font_semibold()
                      .text_color(C.text)
                      .child(`${c.consultation_id} • ${c.requesting_agent} -> ${c.target_agent}`),
                  )
                  .child(
                    div()
                      .px(5)
                      .py(2)
                      .bg(C.panel)
                      .text_size(uiTextSize(10))
                      .text_color(c.status === CONSULTATION_STATES.ANSWERED || c.status === CONSULTATION_STATES.CLOSED ? C.green : C.amber)
                      .child(c.status),
                  ),
              )
              .child(div().text_size(uiTextSize(11)).text_color(C.text).child(`Q: ${c.question}`))
              .when(Boolean(c.related_task_id), (el) =>
                el.child(div().text_size(uiTextSize(10)).text_color(C.muted).child(`Task: ${c.related_task_id}`)),
              )
              .when(Boolean(c.response), (el) =>
                el.child(div().text_size(uiTextSize(11)).text_color(C.sage).child(`Response: ${c.response}`)),
              )
              .child(
                h_flex()
                  .gap(4)
                  .when(c.status === CONSULTATION_STATES.REQUESTED, (b) =>
                    b.child(
                      retroButton(`cns-acc-${c.consultation_id}`, "[ ACCEPT ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          await transitionConsultationAction(c.consultation_id, CONSULTATION_STATES.ACCEPTED);
                          cx.notify();
                        });
                      }),
                    ),
                  )
                  .when(
                    c.status === CONSULTATION_STATES.REQUESTED ||
                      c.status === CONSULTATION_STATES.ACCEPTED ||
                      c.status === CONSULTATION_STATES.INVESTIGATING,
                    (b) =>
                      b
                        .child(
                          retroButton(`cns-ans-${c.consultation_id}`, "[ MARK ANSWERED ]", (_e, cx) => {
                            cx.spawn(async (cx) => {
                              await transitionConsultationAction(c.consultation_id, CONSULTATION_STATES.ANSWERED, {
                                response: c.response || "Advisory guidance provided.",
                              });
                              cx.notify();
                            });
                          }),
                        )
                        .child(
                          retroButton(`cns-can-${c.consultation_id}`, "[ CANCEL ]", (_e, cx) => {
                            cx.spawn(async (cx) => {
                              await transitionConsultationAction(c.consultation_id, CONSULTATION_STATES.CANCELLED);
                              cx.notify();
                            });
                          }),
                        ),
                  )
                  .when(c.status === CONSULTATION_STATES.ANSWERED, (b) =>
                    b.child(
                      retroButton(`cns-cls-${c.consultation_id}`, "[ CLOSE ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          await transitionConsultationAction(c.consultation_id, CONSULTATION_STATES.CLOSED);
                          cx.notify();
                        });
                      }),
                    ),
                  ),
              ),
          ),
        ),
    );
}
