// MVP 3 — Persistent Soft Retro Terminal Kanban Board UI.
// Preserves approved 0px square corners, charcoal/olive/sage palette, and 13px monospace typography.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { shared, setShared } from "herdr";
import {
  C,
  PRIORITY_COLORS,
  STATUS_COLORS,
  sectionBadge,
  columnHeader,
  retroButton,
  pixelAvatar,
  panelBox,
  mockTag,
} from "./ui.js";
import { BOARD_COLUMNS, TASK_PRIORITIES, TASK_TYPES } from "./workflow.js";
import { filterKanbanTasks, getSubtasks, detectExistingDuplicateReviewTasks } from "./task-service.js";
import { getActiveProjectRoles, getTasksStore, refreshExternalTasks } from "./controller.js";

export function renderKanbanBoard(view, project, notice) {
  const roles = getActiveProjectRoles({ projectId: project, includeArchived: true });
  const activeRoles = roles.filter((r) => !r.archived);
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const allTasks = getTasksStore().tasks;
  const selectedTask = shared("itcc.task");
  const kf = view.kanbanFilters ?? {
    assigned_agent: "all",
    priority: "all",
    task_type: "all",
    includeArchived: false,
  };
  const searchQuery = view.kanbanSearchInput?.value?.() ?? "";

  const filtered = filterKanbanTasks(allTasks, {
    project_id: project,
    assigned_agent: kf.assigned_agent,
    priority: kf.priority,
    task_type: kf.task_type,
    includeArchived: kf.includeArchived,
    search: searchQuery,
  });

  const exceptionalTasks = filtered.filter(
    (t) => t.status === "blocked" || t.status === "cancelled",
  );
  const duplicateReviews = detectExistingDuplicateReviewTasks(allTasks, project);

  const cycleFilter = (key, values) => {
    const idx = values.indexOf(kf[key]);
    view.kanbanFilters = { ...kf, [key]: values[(idx + 1) % values.length] };
  };

  const renderCard = (task) => {
    const isSelected = task.task_id === selectedTask;
    const role = task.assigned_agent ? roleById.get(task.assigned_agent) : null;
    const subtasks = getSubtasks(allTasks, task.task_id);
    const pColor = PRIORITY_COLORS[task.priority] ?? C.slate;
    const sColor = STATUS_COLORS[task.status] ?? C.slate;
    const hasBlocker = Boolean(task.blocker) || task.status === "blocked";

    return v_flex()
      .id(`task-${task.task_id}`)
      .w_full()
      .p(8)
      .gap(6)
      .bg(C.panel)
      .border_1()
      .border_color(hasBlocker ? C.amber : isSelected ? C.sage : C.borderInner)
      .cursor_pointer()
      .hover((s) => s.bg(C.hover))
      .on_click(() => {
        setShared("itcc.task", task.task_id);
        view.openTaskDetail(task.task_id);
      })
      .child(
        h_flex()
          .w_full()
          .items_center()
          .justify_between()
          .gap(4)
          .child(
            div()
              .text_size(10)
              .text_color(C.dim)
              .child(task.task_id),
          )
          .child(
            h_flex()
              .items_center()
              .gap(4)
              .when(Boolean(task.archived), (a) =>
                a.child(
                  div()
                    .px(4)
                    .bg(C.card)
                    .border_1()
                    .border_color(C.dim)
                    .text_size(9.5)
                    .text_color(C.dim)
                    .child("ARCHIVED"),
                ),
              )
              .when(hasBlocker, (b) =>
                b.child(
                  div()
                    .px(4)
                    .bg(C.card)
                    .border_1()
                    .border_color(C.amber)
                    .text_size(9.5)
                    .font_semibold()
                    .text_color(C.amber)
                    .child("BLOCKED"),
                ),
              )
              .child(
                div()
                  .text_size(10.5)
                  .font_semibold()
                  .text_color(pColor)
                  .child(`[${task.priority}]`),
              ),
          ),
      )
      .child(
        div()
          .w_full()
          .text_size(12)
          .text_color(C.text)
          .child(task.title),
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
              .gap(6)
              .when(Boolean(role), (r) => r.child(pixelAvatar(role.avatar, 18, 18)))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(11)
                  .text_color(C.muted)
                  .child(role?.name ?? "Unassigned"),
              ),
          )
          .when(subtasks.length > 0, (s) =>
            s.child(
              div()
                .flex_none()
                .text_size(10)
                .text_color(C.dim)
                .child(`${subtasks.length} sub`),
            ),
          ),
      )
      .child(
        h_flex()
          .w_full()
          .items_center()
          .justify_between()
          .gap(6)
          .child(
            div()
              .text_size(10.5)
              .text_color(sColor)
              .child(task.task_type),
          )
          .when(Boolean(task.execution_result || task.blocker), (m) =>
            m.child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(10)
                .text_color(hasBlocker ? C.amber : C.dim)
                .child(task.blocker ?? task.execution_result),
            ),
          ),
      );
  };

  return panelBox("itcc-kanban")
    .size_full()
    .p(12)
    .gap(8)
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          h_flex()
            .items_center()
            .gap(10)
            .child(sectionBadge("KANBAN"))
            .child(
              div()
                .text_size(12.5)
                .text_color(C.muted)
                .child(`— Project: ${project}`),
            )
            .child(mockTag(`${filtered.length} PERSISTED`)),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton(
                "kb-sync",
                "[ SYNC ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    await refreshExternalTasks();
                    cx.notify();
                  });
                },
                { size: 11, px: 7, py: 3 },
              ),
            )
            .child(
              retroButton(
                "kb-new-task",
                "[ + NEW TASK ]",
                () => view.openCreateTask(),
                { active: true, size: 11, px: 8, py: 3 },
              ),
            ),
        ),
    )
    .child(
      // Compact filter & search bar
      h_flex()
        .w_full()
        .flex_none()
        .items_center()
        .gap(6)
        .child(
          Input.new(view.kanbanSearchInput)
            .w(210)
            .h(26)
            .px(7)
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .text_size(11.5)
            .text_color(C.text),
        )
        .child(
          retroButton(
            "kf-agent",
            `Agent: ${kf.assigned_agent}`,
            (_e, cx) => {
              cycleFilter("assigned_agent", ["all", ...activeRoles.map((r) => r.id)]);
              cx.notify();
            },
            { size: 10.5, px: 7, py: 2 },
          ),
        )
        .child(
          retroButton(
            "kf-prio",
            `Prio: ${kf.priority}`,
            (_e, cx) => {
              cycleFilter("priority", ["all", ...TASK_PRIORITIES]);
              cx.notify();
            },
            { size: 10.5, px: 7, py: 2 },
          ),
        )
        .child(
          retroButton(
            "kf-type",
            `Type: ${kf.task_type}`,
            (_e, cx) => {
              cycleFilter("task_type", ["all", ...TASK_TYPES]);
              cx.notify();
            },
            { size: 10.5, px: 7, py: 2 },
          ),
        )
        .child(
          retroButton(
            "kf-arch",
            kf.includeArchived ? "Archived: ON" : "Archived: OFF",
            (_e, cx) => {
              view.kanbanFilters = { ...kf, includeArchived: !kf.includeArchived };
              cx.notify();
            },
            { size: 10.5, px: 7, py: 2, active: kf.includeArchived },
          ),
        ),
    )
    .when(Boolean(notice), (el) =>
      el.child(
        h_flex()
          .w_full()
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.card)
          .border_1()
          .border_color(C.amber)
          .items_center()
          .justify_between()
          .child(div().text_size(11.5).text_color(C.amber).child(notice))
          .child(
            div()
              .id("btn-dismiss-notice")
              .text_size(11)
              .text_color(C.muted)
              .cursor_pointer()
              .on_click(() => setShared("itcc.notice", null))
              .child("[x]"),
          ),
      ),
    )
    .when(duplicateReviews.length > 0, (el) =>
      el.child(
        h_flex()
          .w_full()
          .flex_none()
          .px(8)
          .py(4)
          .gap(8)
          .bg(C.card)
          .border_1()
          .border_color(C.purple)
          .items_center()
          .child(
            div()
              .text_size(10.5)
              .font_semibold()
              .text_color(C.purple)
              .child(`REDUNDANT REVIEW CARD(S) (${duplicateReviews.length}):`),
          )
          .children(
            duplicateReviews.slice(0, 3).map((d) =>
              retroButton(
                `dup-rev-${d.duplicateTask.task_id}`,
                `${d.duplicateTask.task_id} -> ${d.originalTask.task_id}`,
                () => view.openTaskDetail(d.duplicateTask.task_id),
                { size: 10, px: 6, py: 2 },
              ),
            ),
          ),
      ),
    )
    .when(exceptionalTasks.length > 0, (el) =>
      el.child(
        h_flex()
          .w_full()
          .flex_none()
          .px(8)
          .py(4)
          .gap(8)
          .bg(C.card)
          .border_1()
          .border_color(C.amber)
          .items_center()
          .child(
            div()
              .text_size(10.5)
              .font_semibold()
              .text_color(C.amber)
              .child(`BLOCKED / CANCELLED (${exceptionalTasks.length}):`),
          )
          .children(
            exceptionalTasks.slice(0, 4).map((t) =>
              retroButton(
                `exc-${t.task_id}`,
                `${t.task_id} [${t.status}]`,
                () => view.openTaskDetail(t.task_id),
                { size: 10, px: 6, py: 2, danger: t.status === "blocked" },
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
        .gap(6)
        .children(
          BOARD_COLUMNS.map((col) => {
            const colTasks = filtered.filter((t) => t.status === col.id);
            return v_flex()
              .id(`col-${col.id}`)
              .flex_1()
              .min_w(0)
              .h_full()
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .p(5)
              .gap(6)
              .child(columnHeader(`${col.label} (${colTasks.length})`))
              .child(
                v_flex()
                  .id(`col-list-${col.id}`)
                  .flex_1()
                  .min_h(0)
                  .w_full()
                  .gap(6)
                  .overflow_y_scrollbar()
                  .when(colTasks.length === 0, (empty) =>
                    empty.child(
                      div()
                        .w_full()
                        .py(18)
                        .flex()
                        .items_center()
                        .justify_center()
                        .text_size(10.5)
                        .text_color(C.dim)
                        .child("empty"),
                    ),
                  )
                  .when(colTasks.length > 0, (list) =>
                    list.children(colTasks.map((t) => renderCard(t))),
                  ),
              );
          }),
        ),
    );
}
