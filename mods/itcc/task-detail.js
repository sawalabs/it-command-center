// MVP 3 — Task Detail View & Create Task Overlay Dialogs.
// Supports workflow transitions, assignment, QA review, Product Owner approval,
// subtasks/dependencies, and integrated MVP 2.1 Work History.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea } from "gpui-base";
import { closeOverlay, terminals, setShared } from "herdr";
import {
  C,
  STATUS_COLORS,
  PRIORITY_COLORS,
  sectionBadge,
  retroButton,
  pixelAvatar,
  uiTextSize,
} from "./ui.js";
import { TASK_STATUSES, TASK_PRIORITIES, TASK_TYPES, getUnmetDependencies, canCompleteTask } from "./workflow.js";
import { getSubtasks, detectExistingDuplicateReviewTasks } from "./task-service.js";
import { filterRecords } from "./work-history.js";
import {
  renderWorkHistoryList,
  renderConversationHistoryList,
  renderExecutionHistoryList,
} from "./history-views.js";
import { formatActivityTime } from "./activity.js";
import { APPROVAL_STATES } from "./approval-service.js";
import {
  getActiveProjectRoles,
  getApprovalsStore,
  getTasksStore,
  getWorklogStore,
  createTaskAction,
  editTaskAction,
  assignTaskAction,
  moveTaskStatusAction,
  startKanbanTaskAction,
  submitKanbanTaskForReviewAction,
  recordKanbanReviewAction,
  recordKanbanApprovalAction,
  deleteKanbanTaskAction,
  consolidateDuplicateReviewTaskAction,
  focusRole,
} from "./controller.js";

function row(label, value, color = C.text) {
  return h_flex()
    .w_full()
    .items_start()
    .gap(8)
    .child(div().w(120).flex_none().text_size(uiTextSize(11)).text_color(C.dim).child(label))
    .child(div().flex_1().min_w(0).text_size(uiTextSize(11.5)).text_color(color).child(String(value ?? "—")));
}

/**
 * Renders the Create Task modal (`part: "task-create"`).
 */
export function renderCreateTaskModal(view, project, overlayId) {
  const enabledRoles = getActiveProjectRoles({ projectId: project, onlyEnabled: true });
  const draft = view.newTaskDraft ?? {
    priority: "P2",
    task_type: "feature",
    assigned_agent: enabledRoles[0]?.id ?? null,
    reviewer: enabledRoles.find((r) => (r.capabilities ?? []).includes("review"))?.id ?? null,
    status: "todo",
  };

  const cycle = (key, values) => {
    const idx = values.indexOf(draft[key]);
    view.newTaskDraft = { ...draft, [key]: values[(idx + 1) % values.length] };
  };

  return v_flex()
    .id("itcc-create-task")
    .size_full()
    .p(14)
    .gap(10)
    .bg(C.panel)
    .border_1()
    .border_color(C.border)
    .child(
      h_flex()
        .w_full()
        .items_center()
        .justify_between()
        .border_b_1()
        .border_color(C.borderInner)
        .pb(8)
        .child(sectionBadge(`NEW TASK — ${project}`))
        .child(retroButton("ct-close", "[ ESC / CLOSE ]", () => closeOverlay(overlayId), { size: 11 })),
    )
    .when(Boolean(view.taskBanner), (el) =>
      el.child(
        div()
          .w_full()
          .p(6)
          .bg(C.card)
          .border_1()
          .border_color(view.taskBanner.isErr ? C.red : C.sage)
          .text_size(uiTextSize(11.5))
          .text_color(view.taskBanner.isErr ? C.red : C.green)
          .child(view.taskBanner.msg),
      ),
    )
    .child(
      v_flex()
        .flex_1()
        .w_full()
        .gap(8)
        .overflow_y_scrollbar()
        .child(div().text_size(uiTextSize(11)).text_color(C.muted).child("Title *"))
        .child(
          Input.new(view.ctTitleInput)
            .h(30)
            .px(8)
            .bg(C.card)
            .border_1()
            .border_color(C.border)
            .text_size(uiTextSize(12))
            .text_color(C.text),
        )
        .child(div().text_size(uiTextSize(11)).text_color(C.muted).child("Requirement / Description (Enter for new line)"))
        .child(
          Textarea.new(view.ctDescInput)
            .w_full()
            .h(84)
            .px(8)
            .py(6)
            .bg(C.card)
            .border_1()
            .border_color(C.border)
            .text_size(uiTextSize(11.5))
            .text_color(C.text),
        )
        .child(div().text_size(uiTextSize(11)).text_color(C.muted).child("Acceptance Criteria (semicolon-separated)"))
        .child(
          Input.new(view.ctCriteriaInput)
            .h(30)
            .px(8)
            .bg(C.card)
            .border_1()
            .border_color(C.border)
            .text_size(uiTextSize(12))
            .text_color(C.text),
        )
        .child(
          h_flex()
            .w_full()
            .gap(8)
            .child(
              retroButton(
                "ct-prio",
                `Priority: ${draft.priority}`,
                (_e, cx) => {
                  cycle("priority", TASK_PRIORITIES);
                  cx.notify();
                },
                { size: 11 },
              ),
            )
            .child(
              retroButton(
                "ct-type",
                `Type: ${draft.task_type}`,
                (_e, cx) => {
                  cycle("task_type", TASK_TYPES);
                  cx.notify();
                },
                { size: 11 },
              ),
            )
            .child(
              retroButton(
                "ct-status",
                `Initial: ${draft.status}`,
                (_e, cx) => {
                  cycle("status", ["backlog", "todo"]);
                  cx.notify();
                },
                { size: 11 },
              ),
            ),
        )
        .child(
          h_flex()
            .w_full()
            .gap(8)
            .child(
              retroButton(
                "ct-agent",
                `Assignee: ${draft.assigned_agent ?? "none"}`,
                (_e, cx) => {
                  cycle("assigned_agent", [null, ...enabledRoles.map((r) => r.id)]);
                  cx.notify();
                },
                { size: 11 },
              ),
            )
            .child(
              retroButton(
                "ct-reviewer",
                `Reviewer: ${draft.reviewer ?? "none"}`,
                (_e, cx) => {
                  cycle("reviewer", [null, ...enabledRoles.map((r) => r.id)]);
                  cx.notify();
                },
                { size: 11 },
              ),
            ),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .justify_end()
        .gap(8)
        .child(retroButton("ct-cancel", "[ CANCEL ]", () => closeOverlay(overlayId)))
        .child(
          retroButton(
            "ct-submit",
            "[ CREATE TASK ]",
            (_e, cx) => {
              const title = (view.ctTitleInput.value() ?? "").trim();
              const desc = (view.ctDescInput.value() ?? "").trim();
              const critRaw = (view.ctCriteriaInput.value() ?? "").trim();
              const criteria = critRaw ? critRaw.split(";").map((s) => s.trim()).filter(Boolean) : [];
              cx.spawn(async (cx) => {
                const res = await createTaskAction({
                  project_id: project,
                  title,
                  description: desc,
                  acceptance_criteria: criteria,
                  priority: draft.priority,
                  task_type: draft.task_type,
                  status: draft.status,
                  assigned_agent: draft.assigned_agent,
                  reviewer: draft.reviewer,
                  created_by: "product-owner",
                });
                if (res.ok) {
                  closeOverlay(overlayId);
                } else {
                  view.taskBanner = { msg: res.error, isErr: true };
                  cx.notify();
                }
              });
            },
            { active: true },
          ),
        ),
    );
}

/**
 * Renders the Task Detail View dialog (`part: "task-detail"`).
 */
export function renderTaskDetailModal(view, taskId, overlayId) {
  const allTasks = getTasksStore().tasks;
  const task = allTasks.find((t) => t.task_id === taskId);
  const allProjectRoles = getActiveProjectRoles({ projectId: task?.project_id ?? null, includeArchived: true });
  const enabledRoles = allProjectRoles.filter((r) => r.enabled && !r.archived);
  const roleById = new Map(allProjectRoles.map((r) => [r.id, r]));

  if (!task) {
    return v_flex()
      .size_full()
      .p(16)
      .gap(10)
      .bg(C.panel)
      .border_1()
      .border_color(C.border)
      .child(div().text_size(uiTextSize(13)).text_color(C.amber).child(`Task ${taskId} not found.`))
      .child(retroButton("td-missing-close", "[ CLOSE ]", () => closeOverlay(overlayId)));
  }

  const wl = getWorklogStore();
  const liveIds = new Set(terminals().filter((t) => t.state === "live").map((t) => t.address));
  const subtasks = getSubtasks(allTasks, task.task_id);
  const unmetDeps = getUnmetDependencies(allTasks, task);
  const doneGate = canCompleteTask(task);
  const tab = view.taskDetailTab ?? "details";

  const setBanner = (msg, isErr = false) => {
    view.taskBanner = { msg, isErr };
  };

  const taskWorkItems = filterRecords(wl.workItems, { task_id: task.task_id });
  const taskConvs = filterRecords(wl.conversations, { task_id: task.task_id });
  const taskExecs = filterRecords(wl.executions, { task_id: task.task_id });

  const renderDetailsTab = () => {
    const assignee = task.assigned_agent ? roleById.get(task.assigned_agent) : null;
    const reviewer = task.reviewer ? roleById.get(task.reviewer) : null;
    const currentExec = task.current_executing_agent
      ? roleById.get(task.current_executing_agent)
      : null;
    const dupMatch = detectExistingDuplicateReviewTasks(allTasks, task.project_id).find(
      (d) => d.duplicateTask.task_id === task.task_id,
    );
    const execRecords = task.execution_records ?? [];
    const revHistory = task.revision_history ?? [];
    const taskPendingAprs = (getApprovalsStore()?.approvals ?? []).filter(
      (a) => a.status === APPROVAL_STATES.PENDING && a.task_id === task.task_id,
    );

    return v_flex()
      .flex_1()
      .min_h(0)
      .w_full()
      .gap(10)
      .overflow_y_scrollbar()
      .when(taskPendingAprs.length > 0, (el) =>
        el.child(
          h_flex()
            .w_full()
            .p(8)
            .gap(8)
            .bg(C.card)
            .border_1()
            .border_color(C.amber)
            .items_center()
            .justify_between()
            .child(
              div()
                .flex_1()
                .text_size(uiTextSize(11.5))
                .font_semibold()
                .text_color(C.amber)
                .child(`!${taskPendingAprs.length} Pending Approval Request (${taskPendingAprs[0].requested_operation ?? taskPendingAprs[0].title})`),
            )
            .child(
              retroButton(
                "td-open-apr",
                "[ REVIEW ]",
                () => {
                  setShared("itcc.selectedApprovalId", taskPendingAprs[0].approval_id);
                  setShared("itcc.nav", "approvals");
                  closeOverlay(overlayId);
                },
                { active: true, size: 10.5, px: 7, py: 2 },
              ),
            ),
        ),
      )
      .when(Boolean(dupMatch), (el) =>
        el.child(
          h_flex()
            .w_full()
            .p(8)
            .gap(8)
            .bg(C.card)
            .border_1()
            .border_color(C.purple)
            .items_center()
            .justify_between()
            .child(div().flex_1().text_size(uiTextSize(11)).text_color(C.purple).child(dupMatch.reason))
            .child(
              retroButton(
                "td-consolidate",
                view.confirmConsolidate
                  ? `[ CONFIRM CONSOLIDATE -> ${dupMatch.originalTask.task_id} ]`
                  : `[ CONSOLIDATE -> ${dupMatch.originalTask.task_id} ]`,
                (_e, cx) => {
                  if (!view.confirmConsolidate) {
                    view.confirmConsolidate = true;
                    setBanner(
                      `Click again to link this review record into ${dupMatch.originalTask.task_id} and archive ${task.task_id}.`,
                      true,
                    );
                    cx.notify();
                    return;
                  }
                  view.confirmConsolidate = false;
                  cx.spawn(async () => {
                    const res = await consolidateDuplicateReviewTaskAction(
                      task.task_id,
                      dupMatch.originalTask.task_id,
                      true,
                    );
                    if (res.ok) closeOverlay(overlayId);
                  });
                },
                { size: 10.5, danger: Boolean(view.confirmConsolidate) },
              ),
            ),
        ),
      )
      .child(
        v_flex()
          .w_full()
          .p(10)
          .gap(5)
          .bg(C.card)
          .border_1()
          .border_color(C.borderInner)
          .child(sectionBadge("TASK INFORMATION"))
          .child(row("Requirement:", task.description || "(none)"))
          .child(
            row(
              "Acceptance:",
              task.acceptance_criteria.length > 0
                ? task.acceptance_criteria.map((c, i) => `${i + 1}. ${c}`).join("  |  ")
                : "None defined",
              C.muted,
            ),
          )
          .child(row("Implementer:", assignee?.name ?? "Unassigned"))
          .child(row("Reviewer:", reviewer?.name ?? "None"))
          .child(row("Executing Agent:", currentExec?.name ?? "None", C.green))
          .child(row("Current Stage:", task.current_stage ?? "planning", C.amber))
          .child(row("Review Status:", task.review_status, STATUS_COLORS[task.review_status] ?? C.muted))
          .child(row("Approval:", task.approval_status, STATUS_COLORS[task.approval_status] ?? C.muted))
          .child(row("Session Ref:", task.session_id ?? "none"))
          .child(
            row(
              "Timestamps:",
              `created ${formatActivityTime(task.created_at)} | started ${task.started_at ? formatActivityTime(task.started_at) : "—"} | completed ${task.completed_at ? formatActivityTime(task.completed_at) : "—"}`,
              C.dim,
            ),
          )
          .when(Boolean(task.blocker), (b) => b.child(row("Blocker:", task.blocker, C.amber)))
          .when(Boolean(task.execution_result), (r) => r.child(row("Impl Result:", task.execution_result, C.green)))
          .when(Boolean(task.review_result), (r) => r.child(row("Review Result:", task.review_result, C.purple))),
      )
      .child(
        // Explicit Manual Status Selector (Bug 2 fix: does not start/stop agents or bypass gates)
        v_flex()
          .w_full()
          .p(10)
          .gap(6)
          .bg(C.card)
          .border_1()
          .border_color(C.borderInner)
          .child(sectionBadge("MANUAL STATUS SELECTOR"))
          .child(
            h_flex()
              .w_full()
              .gap(5)
              .children(
                TASK_STATUSES.map((st) =>
                  retroButton(
                    `td-st-${st}`,
                    st,
                    (_e, cx) => {
                      if (st === task.status) return;
                      cx.spawn(async (cx) => {
                        const res = await moveTaskStatusAction(task.task_id, st);
                        setBanner(
                          res.ok ? `Status changed: ${task.status} -> ${st}.` : res.error,
                          !res.ok,
                        );
                        cx.notify();
                      });
                    },
                    { active: st === task.status, size: 10, px: 6, py: 2, disabled: Boolean(task.archived) },
                  ),
                ),
              ),
          )
          .child(
            div()
              .text_size(uiTextSize(10))
              .text_color(C.dim)
              .child("Manual status changes persist immediately without starting/stopping agents or bypassing review/approval gates."),
          ),
      )
      .child(
        v_flex()
          .w_full()
          .p(10)
          .gap(8)
          .bg(C.card)
          .border_1()
          .border_color(C.borderInner)
          .child(sectionBadge("WORKFLOW CONTROLS"))
          .child(
            h_flex()
              .w_full()
              .gap(6)
              .when(!task.archived, (activeBtns) =>
                activeBtns
                  .child(
                    retroButton(
                      "td-assign",
                      "[ REASSIGN ]",
                      (_e, cx) => {
                        const ids = enabledRoles.map((r) => r.id);
                        if (ids.length === 0) return;
                        const nextId = ids[(ids.indexOf(task.assigned_agent) + 1) % ids.length];
                        cx.spawn(async (cx) => {
                          const res = await assignTaskAction(task.task_id, nextId);
                          setBanner(res.ok ? `Implementer assigned: ${nextId}.` : res.error, !res.ok);
                          cx.notify();
                        });
                      },
                      { size: 11 },
                    ),
                  )
                  .when(task.status === "todo" || task.status === "blocked", (el) =>
                    el.child(
                      retroButton(
                        "td-start",
                        "[ START AGENT ]",
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            const res = await startKanbanTaskAction(task.task_id);
                            setBanner(
                              res.ok
                                ? `Started execution on session ${res.sessionId}.`
                                : res.error,
                              !res.ok,
                            );
                            cx.notify();
                          });
                        },
                        { active: true, size: 11, disabled: unmetDeps.length > 0 },
                      ),
                    ),
                  )
                  .when(task.status === "in_progress", (el) =>
                    el.child(
                      retroButton(
                        "td-submit-qa",
                        "[ SUBMIT FOR QA ]",
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            const res = await submitKanbanTaskForReviewAction(task.task_id);
                            setBanner(
                              res.ok
                                ? res.idempotent
                                  ? res.note
                                  : "Submitted to QA Reviewer (In Review on same task)."
                                : res.error,
                              !res.ok,
                            );
                            cx.notify();
                          });
                        },
                        { active: true, size: 11 },
                      ),
                    ),
                  )
                  .when(task.status === "in_review", (el) =>
                    el
                      .child(
                        retroButton(
                          "td-qa-pass",
                          "[ QA: PASS ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              const res = await recordKanbanReviewAction(task.task_id, "passed", "Acceptance criteria verified.");
                              setBanner(res.ok ? "QA Passed -> Awaiting Approval." : res.error, !res.ok);
                              cx.notify();
                            });
                          },
                          { active: true, size: 11 },
                        ),
                      )
                      .child(
                        retroButton(
                          "td-qa-changes",
                          "[ QA: CHANGES REQ ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              const res = await recordKanbanReviewAction(task.task_id, "changes_requested", "Revisions needed.");
                              setBanner(res.ok ? "Changes Requested -> Returned to implementer." : res.error, !res.ok);
                              cx.notify();
                            });
                          },
                          { size: 11, danger: true },
                        ),
                      ),
                  )
                  .when(task.status === "awaiting_approval", (el) =>
                    el
                      .child(
                        retroButton(
                          "td-approve",
                          "[ APPROVE RESULT ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              const res = await recordKanbanApprovalAction(task.task_id, "approved", "Approved by Product Owner.");
                              setBanner(
                                res.ok
                                  ? res.completed
                                    ? "Approved -> Task marked Done."
                                    : `Approved (${res.note})`
                                  : res.error,
                                !res.ok,
                              );
                              cx.notify();
                            });
                          },
                          { active: true, size: 11 },
                        ),
                      )
                      .child(
                        retroButton(
                          "td-reject",
                          "[ REJECT ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              const res = await recordKanbanApprovalAction(task.task_id, "rejected", "Needs revision.");
                              setBanner(res.ok ? "Rejected -> Returned to In Progress." : res.error, !res.ok);
                              cx.notify();
                            });
                          },
                          { size: 11, danger: true },
                        ),
                      ),
                  )
                  .when(task.status === "done" || task.status === "cancelled", (el) =>
                    el.child(
                      retroButton(
                        "td-reopen",
                        "[ REOPEN ]",
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            const res = await moveTaskStatusAction(task.task_id, "todo");
                            setBanner(res.ok ? "Reopened to To Do." : res.error, !res.ok);
                            cx.notify();
                          });
                        },
                        { size: 11 },
                      ),
                    ),
                  )
                  .child(
                    retroButton(
                      "td-delete",
                      view.confirmArchive ? "[ CONFIRM DEL ]" : "[ DELETE ]",
                      (_e, cx) => {
                        if (!view.confirmArchive) {
                          view.confirmArchive = true;
                          setBanner("Click [ CONFIRM DEL ] to permanently delete this task.", true);
                          cx.notify();
                          return;
                        }
                        view.confirmArchive = false;
                        cx.spawn(async () => {
                          const res = await deleteKanbanTaskAction(task.task_id, true);
                          if (res.ok) closeOverlay(overlayId);
                        });
                      },
                      { size: 11, danger: true },
                    ),
                  ),
              ),
          )
          .when(!doneGate.ok && task.status !== "done", (g) =>
            g.child(div().text_size(uiTextSize(10.5)).text_color(C.dim).child(`Completion gate: ${doneGate.reason}`)),
          ),
      )
      .child(
        // Execution History & Revision History on this single task (Bug 3 fix)
        v_flex()
          .w_full()
          .p(10)
          .gap(6)
          .bg(C.card)
          .border_1()
          .border_color(C.borderInner)
          .child(sectionBadge(`EXECUTION & REVISION HISTORY (${execRecords.length} runs, ${revHistory.length} revisions)`))
          .when(execRecords.length === 0, (e) =>
            e.child(div().text_size(uiTextSize(11)).text_color(C.dim).child("No stage executions recorded yet.")),
          )
          .children(
            execRecords.map((er) =>
              h_flex()
                .w_full()
                .items_center()
                .justify_between()
                .gap(8)
                .child(
                  h_flex()
                    .flex_1()
                    .min_w(0)
                    .gap(6)
                    .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.amber).child(`[${er.stage}]`))
                    .child(div().text_size(uiTextSize(10.5)).text_color(C.text).child(er.agent_id))
                    .child(div().flex_1().min_w(0).truncate().text_size(uiTextSize(10.5)).text_color(C.muted).child(er.summary)),
                )
                .child(
                  div()
                    .flex_none()
                    .text_size(uiTextSize(10))
                    .text_color(STATUS_COLORS[er.status] ?? C.dim)
                    .child(`${er.status} | ${formatActivityTime(er.started_at)}`),
                ),
            ),
          )
          .when(revHistory.length > 0, (rv) =>
            rv.child(
              v_flex()
                .w_full()
                .pt(4)
                .gap(3)
                .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.purple).child("REVISION HISTORY"))
                .children(
                  revHistory.map((r) =>
                    div()
                      .text_size(uiTextSize(10.5))
                      .text_color(r.resolved ? C.dim : C.amber)
                      .child(`Round #${r.round} (${r.reviewer}): ${r.findings} [${r.resolved ? "resolved" : "open"}]`),
                  ),
                ),
            ),
          ),
      );
  };

  const renderSubtasksTab = () =>
    v_flex()
      .flex_1()
      .min_h(0)
      .w_full()
      .gap(8)
      .overflow_y_scrollbar()
      .child(
        v_flex()
          .w_full()
          .p(10)
          .gap(6)
          .bg(C.card)
          .border_1()
          .border_color(C.borderInner)
          .child(sectionBadge(`DEPENDENCIES (${task.dependencies.length})`))
          .when(task.dependencies.length === 0, (e) =>
            e.child(div().text_size(uiTextSize(11.5)).text_color(C.dim).child("No dependencies.")),
          )
          .children(
            task.dependencies.map((depId) => {
              const dep = allTasks.find((t) => t.task_id === depId);
              const met = dep?.status === "done";
              return h_flex()
                .w_full()
                .items_center()
                .justify_between()
                .p(6)
                .bg(C.panel)
                .border_1()
                .border_color(C.borderInner)
                .child(div().text_size(uiTextSize(11.5)).text_color(C.text).child(`${depId} — ${dep?.title ?? "Unknown"}`))
                .child(div().text_size(uiTextSize(11)).font_semibold().text_color(met ? C.green : C.amber).child(met ? "MET (done)" : `UNMET (${dep?.status ?? "missing"})`));
            }),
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
          .child(sectionBadge(`SUBTASKS (${subtasks.length})`))
          .when(subtasks.length === 0, (e) =>
            e.child(div().text_size(uiTextSize(11.5)).text_color(C.dim).child("No subtasks linked to this task.")),
          )
          .children(
            subtasks.map((sub) =>
              h_flex()
                .id(`sub-${sub.task_id}`)
                .w_full()
                .items_center()
                .justify_between()
                .p(6)
                .bg(C.panel)
                .border_1()
                .border_color(C.borderInner)
                .cursor_pointer()
                .hover((s) => s.bg(C.hover))
                .on_click(() => {
                  closeOverlay(overlayId);
                  view.openTaskDetail(sub.task_id);
                })
                .child(div().text_size(uiTextSize(11.5)).text_color(C.text).child(`${sub.task_id} — ${sub.title}`))
                .child(div().text_size(uiTextSize(11)).font_semibold().text_color(STATUS_COLORS[sub.status] ?? C.slate).child(sub.status)),
            ),
          ),
      );

  const renderHistoryTab = () =>
    v_flex()
      .flex_1()
      .min_h(0)
      .w_full()
      .gap(8)
      .overflow_y_scrollbar()
      .child(sectionBadge(`WORK SESSIONS (${taskWorkItems.length})`))
      .child(
        renderWorkHistoryList({
          items: taskWorkItems,
          roleById,
          liveSessionIds: liveIds,
          expandedId: taskWorkItems[0]?.work_id ?? null,
          onToggleExpand: () => {},
          onFocusAgent: (roleId) => {
            focusRole(roleId);
            closeOverlay(overlayId);
          },
          idPrefix: "tdw",
        }),
      )
      .child(sectionBadge(`CONVERSATIONS (${taskConvs.length})`))
      .child(renderConversationHistoryList({ items: taskConvs, roleById, idPrefix: "tdc" }))
      .child(sectionBadge(`EXECUTION EVIDENCE (${taskExecs.length})`))
      .child(renderExecutionHistoryList({ items: taskExecs, roleById, idPrefix: "tde" }));

  return v_flex()
    .id("itcc-task-detail")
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
            .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.dim).child(task.task_id))
            .child(div().text_size(uiTextSize(13.5)).font_semibold().text_color(C.text).child(task.title))
            .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(PRIORITY_COLORS[task.priority] ?? C.slate).child(`[${task.priority}]`))
            .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(STATUS_COLORS[task.status] ?? C.slate).child(task.status)),
        )
        .child(retroButton("td-close", "[ ESC / CLOSE ]", () => closeOverlay(overlayId), { size: 11 })),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .gap(8)
        .child(
          retroButton(
            "tdtab-details",
            "[ DETAILS & WORKFLOW ]",
            (_e, cx) => {
              view.taskDetailTab = "details";
              cx.notify();
            },
            { active: tab === "details", size: 11 },
          ),
        )
        .child(
          retroButton(
            "tdtab-subtasks",
            `[ SUBTASKS & DEPS (${subtasks.length + task.dependencies.length}) ]`,
            (_e, cx) => {
              view.taskDetailTab = "subtasks";
              cx.notify();
            },
            { active: tab === "subtasks", size: 11 },
          ),
        )
        .child(
          retroButton(
            "tdtab-history",
            `[ WORK HISTORY (${taskWorkItems.length}) ]`,
            (_e, cx) => {
              view.taskDetailTab = "history";
              cx.notify();
            },
            { active: tab === "history", size: 11 },
          ),
        ),
    )
    .when(Boolean(view.taskBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .p(6)
          .bg(C.card)
          .border_1()
          .border_color(view.taskBanner.isErr ? C.red : C.sage)
          .text_size(uiTextSize(11.5))
          .text_color(view.taskBanner.isErr ? C.red : C.green)
          .child(view.taskBanner.msg),
      ),
    )
    .child(
      tab === "subtasks"
        ? renderSubtasksTab()
        : tab === "history"
          ? renderHistoryTab()
          : renderDetailsTab(),
    );
}
