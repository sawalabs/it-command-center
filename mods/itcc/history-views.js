// Reusable 4-category retro history views: Work History, Conversation History,
// Execution History, and Runtime Log (used in both Overview and Agent Detail View).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  C,
  STATUS_COLORS,
  retroButton,
  pixelAvatar,
  evidenceBadge,
  uiTextSize,
} from "./ui.js";
import {
  HISTORY_VIEWS,
  formatDuration,
  computeWorkDurationMs,
} from "./work-history.js";
import { formatActivityTime } from "./activity.js";

function detailLine(label, value, color = C.text) {
  return h_flex()
    .w_full()
    .items_start()
    .gap(8)
    .child(div().w(118).flex_none().text_size(uiTextSize(11)).text_color(C.dim).child(label))
    .child(div().flex_1().min_w(0).text_size(uiTextSize(11.5)).text_color(color).child(String(value ?? "—")));
}

export function renderHistoryViewTabs(activeView, onSelect, idPrefix = "hv") {
  return h_flex()
    .items_center()
    .gap(6)
    .children(
      HISTORY_VIEWS.map((v) =>
        retroButton(
          `${idPrefix}-${v.id}`,
          `[ ${v.label} ]`,
          (_e, cx) => {
            onSelect(v.id);
            cx.notify();
          },
          { active: activeView === v.id, size: 10.5, px: 7, py: 2 },
        ),
      ),
    );
}

/**
 * Renders grouped, expandable Work History cards (primary view).
 */
export function renderWorkHistoryList({
  items,
  roleById,
  liveSessionIds,
  expandedId,
  onToggleExpand,
  onOpenConversations,
  onOpenExecution,
  onOpenAgentDetail,
  onFocusAgent,
  idPrefix = "wh",
}) {
  if (!items || items.length === 0) {
    return div()
      .w_full()
      .p(14)
      .bg(C.panel)
      .border_1()
      .border_color(C.borderInner)
      .text_size(uiTextSize(11.5))
      .text_color(C.dim)
      .child(
        "No task work history recorded yet. Delegate a task to capture work objectives, actions, file changes, and results.",
      );
  }

  const now = Date.now();

  return v_flex()
    .w_full()
    .gap(6)
    .children(
      items.map((w) => {
        const expanded = expandedId === w.work_id;
        const role = roleById.get(w.agent_id);
        const avatar = role?.avatar ?? "tech-leader";
        const agentName = role?.name ?? w.agent_id;
        const durationText = formatDuration(computeWorkDurationMs(w, now));
        const sessionAlive = w.session_id && liveSessionIds.has(w.session_id);
        const stColor = STATUS_COLORS[w.status] ?? C.slate;

        return v_flex()
          .id(`${idPrefix}-${w.work_id}`)
          .w_full()
          .bg(C.panel)
          .border_1()
          .border_color(expanded ? C.sage : C.borderInner)
          .child(
            // Compact summary header (click to expand/collapse)
            h_flex()
              .id(`${idPrefix}-hdr-${w.work_id}`)
              .w_full()
              .p(8)
              .gap(8)
              .items_center()
              .justify_between()
              .cursor_pointer()
              .hover((s) => s.bg(C.hover))
              .on_click((_e, cx) => {
                onToggleExpand(expanded ? null : w.work_id);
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
                      .flex_none()
                      .text_size(uiTextSize(11))
                      .text_color(C.muted)
                      .child(expanded ? "v" : ">"),
                  )
                  .child(pixelAvatar(avatar, 18, 18))
                  .child(
                    v_flex()
                      .flex_1()
                      .min_w(0)
                      .gap(1)
                      .child(
                        h_flex()
                          .items_center()
                          .gap(8)
                          .child(
                            div()
                              .truncate()
                              .text_size(uiTextSize(12))
                              .font_semibold()
                              .text_color(C.text)
                              .child(w.title),
                          )
                          .child(
                            div()
                              .flex_none()
                              .text_size(uiTextSize(10.5))
                              .text_color(C.dim)
                              .child(`[${w.task_id}]`),
                          ),
                      )
                      .child(
                        div()
                          .truncate()
                          .text_size(uiTextSize(11))
                          .text_color(C.muted)
                          .child(
                            `${agentName}  |  by ${w.assigned_by}  |  ${w.files_changed.length} file(s)  |  ${w.actions.length} action(s)`,
                          ),
                      ),
                  ),
              )
              .child(
                h_flex()
                  .flex_none()
                  .items_center()
                  .gap(8)
                  .child(
                    div()
                      .text_size(uiTextSize(11))
                      .font_semibold()
                      .text_color(stColor)
                      .child(w.status),
                  )
                  .child(
                    div()
                      .text_size(uiTextSize(10.5))
                      .text_color(C.dim)
                      .child(durationText),
                  ),
              ),
          )
          .when(expanded, (el) =>
            el.child(
              v_flex()
                .w_full()
                .p(10)
                .gap(5)
                .bg(C.card)
                .border_t_1()
                .border_color(C.borderInner)
                .child(detailLine("Objective:", w.objective))
                .child(detailLine("Instruction:", w.instruction, C.muted))
                .child(
                  detailLine(
                    "Assigned:",
                    `${w.agent_id} (by ${w.assigned_by})  |  session: ${w.session_id ?? "none"}`,
                    C.muted,
                  ),
                )
                .child(
                  detailLine(
                    "Timeline:",
                    `start ${formatActivityTime(w.started_at)}  ->  end ${w.completed_at ? formatActivityTime(w.completed_at) : "in progress"}  (${durationText})`,
                    C.muted,
                  ),
                )
                .child(
                  detailLine(
                    "Work Summary:",
                    w.summary ?? "No final summary reported yet.",
                    w.summary ? C.text : C.dim,
                  ),
                )
                .child(
                  detailLine(
                    "Files Changed:",
                    w.files_changed.length > 0
                      ? w.files_changed
                          .map((f) => `${f.path} (${f.change_type}, ${f.evidence_type === "verified_runtime" ? "VERIFIED" : "REPORTED"})`)
                          .join(", ")
                      : "None recorded",
                    w.files_changed.length > 0 ? C.green : C.dim,
                  ),
                )
                .child(
                  detailLine(
                    "Tests / Review:",
                    w.test_review_results.length > 0
                      ? w.test_review_results.map((t) => `[${t.status}] ${t.summary}`).join("; ")
                      : "None recorded",
                    w.test_review_results.length > 0 ? C.purple : C.dim,
                  ),
                )
                .child(
                  detailLine(
                    "Decisions:",
                    w.decisions.length > 0
                      ? w.decisions.map((d) => `${d.decision} (${d.by})`).join("; ")
                      : "None recorded",
                    C.muted,
                  ),
                )
                .child(
                  detailLine(
                    "Blockers:",
                    w.blockers.length > 0
                      ? w.blockers.map((b) => b.description).join("; ")
                      : "None",
                    w.blockers.length > 0 ? C.amber : C.dim,
                  ),
                )
                .child(
                  detailLine(
                    "Final Result:",
                    w.final_result ?? "Pending completion",
                    w.final_result ? C.green : C.dim,
                  ),
                )
                .when(w.actions.length > 0, (aEl) =>
                  aEl.child(
                    v_flex()
                      .w_full()
                      .pt(4)
                      .gap(3)
                      .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("SIGNIFICANT ACTIONS"))
                      .children(
                        w.actions.map((act) =>
                          h_flex()
                            .w_full()
                            .items_center()
                            .gap(6)
                            .child(div().text_size(uiTextSize(10)).text_color(C.dim).child(formatActivityTime(act.timestamp)))
                            .child(evidenceBadge(act.evidence_type))
                            .child(div().flex_1().min_w(0).truncate().text_size(uiTextSize(11)).text_color(C.muted).child(act.description)),
                        ),
                      ),
                  ),
                )
                .child(
                  h_flex()
                    .w_full()
                    .pt(6)
                    .gap(6)
                    .justify_end()
                    .when(Boolean(onOpenConversations), (b) =>
                      b.child(
                        retroButton(
                          `${idPrefix}-conv-${w.work_id}`,
                          "[ CONVERSATION ]",
                          (_e, cx) => {
                            onOpenConversations(w.task_id);
                            cx.notify();
                          },
                          { size: 10, px: 6, py: 2 },
                        ),
                      ),
                    )
                    .when(Boolean(onOpenExecution), (b) =>
                      b.child(
                        retroButton(
                          `${idPrefix}-exec-${w.work_id}`,
                          "[ EXECUTION ]",
                          (_e, cx) => {
                            onOpenExecution(w.task_id);
                            cx.notify();
                          },
                          { size: 10, px: 6, py: 2 },
                        ),
                      ),
                    )
                    .when(Boolean(onOpenAgentDetail) && Boolean(role), (b) =>
                      b.child(
                        retroButton(
                          `${idPrefix}-agent-${w.work_id}`,
                          "[ AGENT DETAILS ]",
                          () => onOpenAgentDetail(role.id),
                          { size: 10, px: 6, py: 2 },
                        ),
                      ),
                    )
                    .child(
                      sessionAlive && onFocusAgent
                        ? retroButton(
                            `${idPrefix}-term-${w.work_id}`,
                            `[ TERM ${w.session_id} ]`,
                            () => onFocusAgent(w.agent_id),
                            { size: 10, px: 6, py: 2 },
                          )
                        : div()
                            .px(6)
                            .py(2)
                            .text_size(uiTextSize(10))
                            .text_color(C.dim)
                            .child(w.session_id ? `${w.session_id} ended` : "offline"),
                    ),
                ),
            ),
          );
      }),
    );
}

/**
 * Renders chronological Conversation History records.
 */
export function renderConversationHistoryList({ items, roleById, idPrefix = "ch" }) {
  if (!items || items.length === 0) {
    return div()
      .w_full()
      .p(14)
      .bg(C.panel)
      .border_1()
      .border_color(C.borderInner)
      .text_size(uiTextSize(11.5))
      .text_color(C.dim)
      .child("No conversation records captured yet for these filters.");
  }

  return v_flex()
    .w_full()
    .gap(6)
    .children(
      items.map((c) => {
        const role = roleById.get(c.agent_id);
        return v_flex()
          .id(`${idPrefix}-${c.conv_id}`)
          .w_full()
          .p(8)
          .gap(4)
          .bg(C.panel)
          .border_1()
          .border_color(C.borderInner)
          .child(
            h_flex()
              .w_full()
              .items_center()
              .justify_between()
              .gap(8)
              .child(
                h_flex()
                  .items_center()
                  .gap(7)
                  .child(pixelAvatar(role?.avatar ?? "tech-leader", 16, 16))
                  .child(
                    div()
                      .text_size(uiTextSize(11.5))
                      .font_semibold()
                      .text_color(C.text)
                      .child(`${c.sender} -> ${c.recipient}`),
                  )
                  .child(div().text_size(uiTextSize(10.5)).text_color(C.amber).child(`[${c.kind}]`))
                  .child(evidenceBadge(c.evidence_type)),
              )
              .child(
                div()
                  .text_size(uiTextSize(10.5))
                  .text_color(C.dim)
                  .child(
                    [c.task_id ? `task:${c.task_id}` : null, formatActivityTime(c.timestamp)]
                      .filter(Boolean)
                      .join("  |  "),
                  ),
              ),
          )
          .child(div().text_size(uiTextSize(11.5)).text_color(C.muted).child(c.content));
      }),
    );
}

/**
 * Renders chronological Execution History records (commands, files, tests, errors, approvals).
 */
export function renderExecutionHistoryList({ items, roleById, idPrefix = "eh" }) {
  if (!items || items.length === 0) {
    return div()
      .w_full()
      .p(14)
      .bg(C.panel)
      .border_1()
      .border_color(C.borderInner)
      .text_size(uiTextSize(11.5))
      .text_color(C.dim)
      .child("No execution evidence recorded yet. Click [ SYNC EVIDENCE ] on a live agent to inspect commands & file changes.");
  }

  return v_flex()
    .w_full()
    .gap(6)
    .children(
      items.map((e) => {
        const role = roleById.get(e.agent_id);
        return h_flex()
          .id(`${idPrefix}-${e.exec_id}`)
          .w_full()
          .p(8)
          .gap(10)
          .items_center()
          .justify_between()
          .bg(C.panel)
          .border_1()
          .border_color(C.borderInner)
          .child(
            h_flex()
              .flex_1()
              .min_w(0)
              .items_center()
              .gap(8)
              .child(pixelAvatar(role?.avatar ?? "tech-leader", 16, 16))
              .child(
                v_flex()
                  .flex_1()
                  .min_w(0)
                  .gap(2)
                  .child(
                    h_flex()
                      .items_center()
                      .gap(6)
                      .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(e.kind))
                      .child(evidenceBadge(e.evidence_type))
                      .when(Boolean(e.task_id), (t) =>
                        t.child(div().text_size(uiTextSize(10)).text_color(C.dim).child(`[${e.task_id}]`)),
                      )
                      .when(Boolean(e.source_reference), (r) =>
                        r.child(div().text_size(uiTextSize(10)).text_color(C.dim).child(`ref:${e.source_reference}`)),
                      ),
                  )
                  .child(div().truncate().text_size(uiTextSize(11.5)).text_color(C.muted).child(e.summary)),
              ),
          )
          .child(
            h_flex()
              .flex_none()
              .items_center()
              .gap(8)
              .child(
                div()
                  .text_size(uiTextSize(11))
                  .font_semibold()
                  .text_color(STATUS_COLORS[e.status] ?? C.slate)
                  .child(e.status),
              )
              .child(div().text_size(uiTextSize(10.5)).text_color(C.dim).child(formatActivityTime(e.timestamp))),
          );
      }),
    );
}
