// MVP 10 — Dynamic Workflow Builder & Execution Queue Modal (`part: "workflow-mgr"`).
// Preserves Soft Retro Terminal aesthetic (13px monospace, 0px corners, muted palette).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay } from "herdr";
import { C, sectionBadge, retroButton,
  uiTextSize,
} from "./ui.js";
import { STAGE_TYPES } from "./workflow-service.js";
import { QUEUE_STATES, SCHEDULER_MODES, summarizeScheduler } from "./scheduler-service.js";
import {
  getWorkflowsStore,
  getSchedulerStore,
  getActiveWorkspace,
  getActiveProjectRoles,
  duplicateWorkflowToWorkspaceAction,
  toggleWorkflowEnabledAction,
  reorderWorkflowStageAction,
  addWorkflowStageAction,
  toggleSchedulerPausedAction,
  setSchedulerModeAction,
  updateQueueEntryStateAction,
  setQueueEntryPriorityAction,
  dispatchSchedulerTickAction,
} from "./controller.js";

function qColor(state) {
  if (state === QUEUE_STATES.RUNNING || state === QUEUE_STATES.COMPLETED) return C.green;
  if (state === QUEUE_STATES.BLOCKED || state === QUEUE_STATES.FAILED) return C.red;
  if (state === QUEUE_STATES.RECOVERING || state === QUEUE_STATES.PAUSED || state === QUEUE_STATES.WAITING_DEPENDENCY) {
    return C.amber;
  }
  return C.slate;
}

export function renderWorkflowManagerModal(host, overlayId) {
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? "default";
  const wfStore = getWorkflowsStore();
  const schStore = getSchedulerStore();
  const roles = getActiveProjectRoles().filter((r) => r.enabled && !r.archived);
  const tab = host.wfTab ?? "workflows";
  const selectedWfId = host.selectedWorkflowId ?? wfStore.workflows[0]?.workflow_id ?? null;
  const selectedWf = (wfStore.workflows ?? []).find((w) => w.workflow_id === selectedWfId) ?? null;
  const sum = summarizeScheduler(schStore, null);

  return v_flex()
    .id("itcc-workflow-mgr")
    .size_full()
    .p(14)
    .gap(10)
    .bg(C.panel)
    .border_1()
    .border_color(C.border)
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .items_center()
        .justify_between()
        .border_b_1()
        .border_color(C.borderInner)
        .pb(8)
        .child(
          h_flex()
            .items_center()
            .gap(8)
            .child(sectionBadge(`WORKFLOWS & SCHEDULER — ${ws?.name ?? wsId}`))
            .child(
              div()
                .text_size(uiTextSize(11))
                .text_color(sum.paused ? C.amber : C.green)
                .child(
                  `[${sum.paused ? "PAUSED" : sum.mode.toUpperCase()} • RUN:${sum.running} • QUEUED:${sum.queued} • CAP:${sum.availableCapacity}]`,
                ),
            ),
        )
        .when(Boolean(overlayId), (el) =>
          el.child(retroButton("wf-close", "[ ESC / CLOSE ]", () => closeOverlay(overlayId), { size: 11 })),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .gap(6)
            .child(
              retroButton(
                "wftab-wf",
                `[ WORKFLOWS (${(wfStore.workflows ?? []).length}) ]`,
                (_e, cx) => {
                  host.wfTab = "workflows";
                  cx.notify();
                },
                { active: tab === "workflows", size: 10.5, px: 8, py: 2 },
              ),
            )
            .child(
              retroButton(
                "wftab-q",
                `[ EXECUTION QUEUE (${(schStore.queue ?? []).length}) ]`,
                (_e, cx) => {
                  host.wfTab = "queue";
                  cx.notify();
                },
                { active: tab === "queue", size: 10.5, px: 8, py: 2 },
              ),
            ),
        )
        .child(
          h_flex()
            .gap(6)
            .child(
              retroButton(
                "sch-mode",
                `Mode: ${sum.mode}`,
                (_e, cx) => {
                  const modes = [SCHEDULER_MODES.AUTOMATIC, SCHEDULER_MODES.MANUAL, SCHEDULER_MODES.SCHEDULED];
                  const next = modes[(modes.indexOf(sum.mode) + 1) % modes.length];
                  cx.spawn(async (cx) => {
                    await setSchedulerModeAction(next);
                    cx.notify();
                  });
                },
                { size: 10, px: 6, py: 2 },
              ),
            )
            .child(
              retroButton(
                "sch-pause",
                sum.paused ? "[ RESUME SCHEDULER ]" : "[ PAUSE SCHEDULER ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    await toggleSchedulerPausedAction();
                    cx.notify();
                  });
                },
                { active: !sum.paused, size: 10, px: 6, py: 2 },
              ),
            )
            .child(
              retroButton(
                "sch-tick",
                "[ DISPATCH NEXT ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    const r = await dispatchSchedulerTickAction();
                    host.wfBanner = { ok: r.ok, text: r.ok ? `Dispatched ${r.entry.stage_id} to ${r.agent.name}.` : r.reason };
                    cx.notify();
                  });
                },
                { size: 10, px: 6, py: 2 },
              ),
            ),
        ),
    )
    .when(Boolean(host.wfBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .p(6)
          .bg(C.card)
          .border_1()
          .border_color(host.wfBanner.ok ? C.sage : C.amber)
          .text_size(uiTextSize(11))
          .text_color(host.wfBanner.ok ? C.green : C.amber)
          .child(host.wfBanner.text),
      ),
    )
    .when(tab === "workflows", (el) =>
      el.child(
        h_flex()
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(10)
          .child(
            v_flex()
              .id("wf-list-scroll")
              .w(280)
              .flex_none()
              .h_full()
              .gap(6)
              .overflow_y_scrollbar()
              .children(
                (wfStore.workflows ?? []).map((wf) =>
                  v_flex()
                    .id(`wf-row-${wf.workflow_id}`)
                    .w_full()
                    .p(8)
                    .gap(3)
                    .bg(wf.workflow_id === selectedWf?.workflow_id ? C.hover : C.card)
                    .border_1()
                    .border_color(wf.workflow_id === selectedWf?.workflow_id ? C.sage : C.borderInner)
                    .cursor_pointer()
                    .on_click((_e, cx) => {
                      host.selectedWorkflowId = wf.workflow_id;
                      cx.notify();
                    })
                    .child(
                      h_flex()
                        .justify_between()
                        .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(wf.enabled ? C.text : C.dim).child(wf.name))
                        .child(div().text_size(uiTextSize(9.5)).text_color(C.purple).child(`v${wf.version}`)),
                    )
                    .child(
                      div()
                        .text_size(uiTextSize(10))
                        .text_color(C.muted)
                        .child(`${wf.ownership_scope} • ${wf.stages.length} stages • ${wf.applicable_task_types.join(",")}`),
                    ),
                ),
              ),
          )
          .child(
            v_flex()
              .id("wf-detail-scroll")
              .flex_1()
              .min_w(0)
              .h_full()
              .p(10)
              .gap(8)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .overflow_y_scrollbar()
              .when(Boolean(selectedWf), (dEl) =>
                dEl
                  .child(
                    h_flex()
                      .justify_between()
                      .items_center()
                      .child(div().text_size(uiTextSize(12.5)).font_semibold().text_color(C.text).child(`${selectedWf.name} (${selectedWf.workflow_id})`))
                      .child(
                        h_flex()
                          .gap(6)
                          .child(
                            retroButton(
                              "wf-dup-ws",
                              "[ CLONE TO WORKSPACE ]",
                              (_e, cx) => {
                                cx.spawn(async (cx) => {
                                  const r = await duplicateWorkflowToWorkspaceAction(selectedWf.workflow_id);
                                  if (r.ok) host.selectedWorkflowId = r.workflow.workflow_id;
                                  host.wfBanner = { ok: r.ok, text: r.ok ? `Cloned to workspace as ${r.workflow.name}.` : r.error };
                                  cx.notify();
                                });
                              },
                              { size: 10, px: 6, py: 2 },
                            ),
                          )
                          .child(
                            retroButton(
                              "wf-en",
                              selectedWf.enabled ? "[ ENABLED ]" : "[ DISABLED ]",
                              (_e, cx) => {
                                cx.spawn(async (cx) => {
                                  await toggleWorkflowEnabledAction(selectedWf.workflow_id);
                                  cx.notify();
                                });
                              },
                              { active: selectedWf.enabled, size: 10, px: 6, py: 2 },
                            ),
                          ),
                      ),
                  )
                  .child(div().text_size(uiTextSize(11)).text_color(C.muted).child(selectedWf.description || "No description."))
                  .child(
                    h_flex()
                      .justify_between()
                      .items_center()
                      .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.amber).child("EXECUTION STAGES"))
                      .when(selectedWf.ownership_scope !== "global_template", (aEl) =>
                        aEl.child(
                          retroButton(
                            "wf-add-stg",
                            "[ + ADD STAGE ]",
                            (_e, cx) => {
                              cx.spawn(async (cx) => {
                                const r = await addWorkflowStageAction(selectedWf.workflow_id, {
                                  name: "Custom Review",
                                  stage_type: STAGE_TYPES[0],
                                  assigned_role: roles[0]?.id ?? null,
                                });
                                host.wfBanner = { ok: r.ok, text: r.ok ? "Added stage." : (r.errors ?? [r.error]).join(" ") };
                                cx.notify();
                              });
                            },
                            { size: 10, px: 6, py: 2 },
                          ),
                        ),
                      ),
                  )
                  .children(
                    (selectedWf.stages ?? []).map((s, idx) =>
                      h_flex()
                        .id(`stg-${s.stage_id}`)
                        .w_full()
                        .p(6)
                        .gap(8)
                        .items_center()
                        .justify_between()
                        .bg(C.bg)
                        .border_1()
                        .border_color(C.borderInner)
                        .child(
                          v_flex()
                            .flex_1()
                            .min_w(0)
                            .gap(2)
                            .child(
                              div()
                                .text_size(uiTextSize(11.5))
                                .font_semibold()
                                .text_color(C.text)
                                .child(`${idx + 1}. ${s.name} [${s.stage_type}]`),
                            )
                            .child(
                              div()
                                .text_size(uiTextSize(10))
                                .text_color(C.muted)
                                .child(
                                  `role: ${s.assigned_role || s.required_capabilities.join(",") || "any"} | deps: ${s.dependencies.join(",") || "none"} | mode: ${s.execution_mode}${s.condition ? " | conditional" : ""}`,
                                ),
                            ),
                        )
                        .when(selectedWf.ownership_scope !== "global_template", (bEl) =>
                          bEl.child(
                            h_flex()
                              .gap(4)
                              .child(
                                retroButton(
                                  `stg-up-${s.stage_id}`,
                                  "^",
                                  (_e, cx) => {
                                    cx.spawn(async (cx) => {
                                      await reorderWorkflowStageAction(selectedWf.workflow_id, s.stage_id, "up");
                                      cx.notify();
                                    });
                                  },
                                  { size: 9.5, px: 5, py: 1, disabled: idx === 0 },
                                ),
                              )
                              .child(
                                retroButton(
                                  `stg-dn-${s.stage_id}`,
                                  "v",
                                  (_e, cx) => {
                                    cx.spawn(async (cx) => {
                                      await reorderWorkflowStageAction(selectedWf.workflow_id, s.stage_id, "down");
                                      cx.notify();
                                    });
                                  },
                                  { size: 9.5, px: 5, py: 1, disabled: idx === selectedWf.stages.length - 1 },
                                ),
                              ),
                          ),
                        ),
                    ),
                  ),
              ),
          ),
      ),
    )
    .when(tab === "queue", (el) =>
      el.child(
        v_flex()
          .id("sch-queue-scroll")
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(6)
          .overflow_y_scrollbar()
          .when((schStore.queue ?? []).length === 0, (eEl) =>
            eEl.child(div().p(10).bg(C.card).text_size(uiTextSize(11.5)).text_color(C.muted).child("Execution queue is empty.")),
          )
          .children(
            (schStore.queue ?? []).map((q) =>
              h_flex()
                .id(`q-row-${q.queue_entry_id}`)
                .w_full()
                .p(8)
                .gap(8)
                .items_center()
                .justify_between()
                .bg(C.card)
                .border_1()
                .border_color(C.borderInner)
                .child(
                  v_flex()
                    .flex_1()
                    .min_w(0)
                    .gap(2)
                    .child(
                      h_flex()
                        .gap(6)
                        .items_center()
                        .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.amber).child(`[${q.priority}]`))
                        .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(qColor(q.state)).child(q.state.toUpperCase()))
                        .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(`${q.task_id} • ${q.stage_id}`)),
                    )
                    .child(
                      div()
                        .text_size(uiTextSize(10))
                        .text_color(C.muted)
                        .child(`agent: ${q.assigned_agent ?? q.assigned_role ?? "unassigned"} | attempts: ${q.attempt_count}${q.block_reason ? ` | ${q.block_reason}` : ""}`),
                    ),
                )
                .child(
                  h_flex()
                    .gap(4)
                    .child(
                      retroButton(
                        `q-pri-${q.queue_entry_id}`,
                        q.priority,
                        (_e, cx) => {
                          const pList = ["P0", "P1", "P2", "P3"];
                          const next = pList[(pList.indexOf(q.priority) + 1) % pList.length];
                          cx.spawn(async (cx) => {
                            await setQueueEntryPriorityAction(q.queue_entry_id, next);
                            cx.notify();
                          });
                        },
                        { size: 9.5, px: 5, py: 2 },
                      ),
                    )
                    .when(q.state === QUEUE_STATES.READY || q.state === QUEUE_STATES.PAUSED, (bEl) =>
                      bEl.child(
                        retroButton(
                          `q-pr-${q.queue_entry_id}`,
                          q.state === QUEUE_STATES.PAUSED ? "[ RESUME ]" : "[ PAUSE ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              await updateQueueEntryStateAction(
                                q.queue_entry_id,
                                q.state === QUEUE_STATES.PAUSED ? QUEUE_STATES.READY : QUEUE_STATES.PAUSED,
                              );
                              cx.notify();
                            });
                          },
                          { size: 9.5, px: 5, py: 2 },
                        ),
                      ),
                    )
                    .when(q.state !== QUEUE_STATES.COMPLETED && q.state !== QUEUE_STATES.CANCELLED, (cEl) =>
                      cEl.child(
                        retroButton(
                          `q-can-${q.queue_entry_id}`,
                          "[ CANCEL ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              await updateQueueEntryStateAction(q.queue_entry_id, QUEUE_STATES.CANCELLED, "Cancelled by Product Owner");
                              cx.notify();
                            });
                          },
                          { size: 9.5, px: 5, py: 2, danger: true },
                        ),
                      ),
                    ),
                ),
            ),
          ),
      ),
    );
}
