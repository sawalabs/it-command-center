// Deliverable Center View (QoL-1 Feature 4).
// Accessible from WORKSPACE navigation. Displays verified agent-produced artifacts
// with real file checks, version history, QA/PO status gates, and non-destructive actions.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { shared, setShared } from "herdr";
import { C, sectionBadge, retroButton,
  uiTextSize,
  chalkBorderOr,
} from "./ui.js";
import {
  DELIVERABLE_CATEGORIES,
  DELIVERABLE_STATUSES,
} from "./deliverable-service.js";
import {
  isExecutableDeliverable,
  buildDeliverableRunnerSpec,
} from "./project-runner-service.js";
import {
  getDeliverablesStore,
  getActiveWorkspace,
  getTasksStore,
  registerDeliverableAction,
  verifyDeliverablesWorkspaceAction,
  acceptDeliverableAction,
  removeDeliverableRegistrationAction,
  openDeliverableFileAction,
  openDeliverableFolderAction,
  previewDeliverableAction,
  exportDeliverableCopyAction,
  runExecutableDeliverableAction,
  getCurrentProjectName,
} from "./controller.js";

function statusColor(status) {
  if (status === DELIVERABLE_STATUSES.PO_ACCEPTED || status === DELIVERABLE_STATUSES.QA_VERIFIED) return C.green;
  if (status === DELIVERABLE_STATUSES.MISSING_FILE || status === DELIVERABLE_STATUSES.VERIFICATION_STALE) return C.red;
  if (status === DELIVERABLE_STATUSES.UNDER_REVIEW) return C.amber;
  return C.muted;
}

export function renderDeliverablesView(view, cx = null) {
  if (cx) view._cx = cx;
  const activeWs = getActiveWorkspace();
  const project = getCurrentProjectName();

  // Lightweight auto-verification when opening Deliverables view (10s cooldown, non-looping)
  const nowMs = Date.now();
  if (
    !view._delVerifying &&
    (view._delAutoVerifiedProject !== project || nowMs - (view._delLastVerifyMs ?? 0) > 10_000)
  ) {
    view._delVerifying = true;
    view._delAutoVerifiedProject = project;
    view._delLastVerifyMs = nowMs;
    Promise.resolve()
      .then(() => verifyDeliverablesWorkspaceAction())
      .catch(() => {})
      .finally(() => {
        view._delVerifying = false;
        (cx ?? view._cx)?.notify?.();
      });
  }

  const store = getDeliverablesStore();
  const tasks = (getTasksStore().tasks ?? []).filter(
    (t) => !t.archived && (t.project_id === project || t.workspace_id === activeWs?.workspace_id),
  );

  const catFilter = view.delCategoryFilter ?? "All";
  const searchQ = (view.delSearchInput?.value?.() ?? "").trim().toLowerCase();

  const items = (store.deliverables ?? [])
    .filter((d) =>
      activeWs?.workspace_id
        ? d.workspace_id === activeWs.workspace_id || d.project_id === project
        : d.project_id === project,
    )
    .filter((d) => (catFilter === "All" ? true : d.category === catFilter))
    .filter((d) => {
      if (!searchQ) return true;
      return (
        d.file_name.toLowerCase().includes(searchQ) ||
        (d.description ?? "").toLowerCase().includes(searchQ) ||
        (d.related_task_id ?? "").toLowerCase().includes(searchQ) ||
        (d.producing_agent ?? "").toLowerCase().includes(searchQ)
      );
    });

  const requestedId = shared("itcc.selectedDeliverableId");
  if (requestedId && items.some((d) => d.deliverable_id === requestedId)) {
    view.selectedDeliverableId = requestedId;
    setShared("itcc.selectedDeliverableId", null);
  }
  if (!view.selectedDeliverableId || !items.some((d) => d.deliverable_id === view.selectedDeliverableId)) {
    view.selectedDeliverableId = items[0]?.deliverable_id ?? null;
  }
  const selected = items.find((d) => d.deliverable_id === view.selectedDeliverableId) ?? null;

  return v_flex()
    .id("itcc-deliverables-view")
    .size_full()
    .p(10)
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
            .child(sectionBadge("DELIVERABLE CENTER"))
            .child(
              div()
                .text_size(uiTextSize(11))
                .text_color(C.muted)
                .child(`Workspace: ${activeWs?.name ?? project} • ${items.length} artifacts`),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton("del-verify-all", "[ VERIFY FILES ]", (_e, cx) => {
                cx.spawn(async (cx) => {
                  const res = await verifyDeliverablesWorkspaceAction();
                  view.delBanner = {
                    msg: `Verified ${res.checked} deliverable(s).`,
                    isErr: false,
                  };
                  cx.notify();
                });
              }),
            )
            .child(
              retroButton(
                "del-toggle-reg",
                view.delShowRegisterForm ? "[ HIDE REGISTER ]" : "[ + REGISTER FILE ]",
                (_e, cx) => {
                  view.delShowRegisterForm = !view.delShowRegisterForm;
                  cx.notify();
                },
                { active: true },
              ),
            ),
        ),
    )
    .when(Boolean(view.delBanner), (el) =>
      el.child(
        div()
          .w_full()
          .px(8)
          .py(4)
          .bg(C.card)
          .when(true, chalkBorderOr(view.delBanner.isErr ? C.red : C.green))
          .text_size(uiTextSize(11))
          .text_color(view.delBanner.isErr ? C.red : C.green)
          .child(view.delBanner.msg),
      ),
    )
    .when(Boolean(view.delShowRegisterForm), (el) =>
      el.child(
        v_flex()
          .w_full()
          .p(8)
          .bg(C.panel)
          .when(true, chalkBorderOr(C.sage))
          .gap(6)
          .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.sage).child("REGISTER EXISTING WORKSPACE FILE"))
          .child(
            Input.new(view.delPathInput)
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
            h_flex()
              .w_full()
              .gap(6)
              .child(
                div()
                  .flex_1()
                  .child(
                    Input.new(view.delDescInput)
                      .w_full()
                      .px(8)
                      .py(5)
                      .bg(C.card)
                      .border_1()
                      .border_color(C.border)
                      .text_size(uiTextSize(11.5))
                      .text_color(C.text),
                  ),
              )
              .when(tasks.length > 0, (b) =>
                b.child(
                  retroButton("del-reg-task", `Task: ${view.delRegTaskId || "none"}`, (_e, cx) => {
                    const idx = tasks.findIndex((t) => t.task_id === view.delRegTaskId);
                    view.delRegTaskId = idx < 0 ? tasks[0].task_id : idx + 1 < tasks.length ? tasks[idx + 1].task_id : null;
                    cx.notify();
                  }),
                ),
              )
              .child(
                retroButton(
                  "del-do-register",
                  "[ REGISTER ]",
                  (_e, cx) => {
                    const file_path = (view.delPathInput?.value?.() ?? "").trim();
                    const description = (view.delDescInput?.value?.() ?? "").trim();
                    cx.spawn(async (cx) => {
                      const res = await registerDeliverableAction({
                        file_path,
                        description,
                        related_task_id: view.delRegTaskId ?? null,
                      });
                      if (res.ok) {
                        view.delPathInput?.set_value?.("");
                        view.delDescInput?.set_value?.("");
                        view.delShowRegisterForm = false;
                        view.selectedDeliverableId = res.deliverable.deliverable_id;
                        view.delBanner = { msg: `Registered ${res.deliverable.file_name} (v${res.deliverable.version}).`, isErr: false };
                      } else {
                        view.delBanner = { msg: res.error ?? "Registration failed.", isErr: true };
                      }
                      cx.notify();
                    });
                  },
                  { active: true },
                ),
              ),
          ),
      ),
    )
    .child(
      h_flex()
        .w_full()
        .gap(6)
        .child(
          div()
            .flex_1()
            .child(
              Input.new(view.delSearchInput)
                .w_full()
                .px(8)
                .py(5)
                .bg(C.card)
                .border_1()
                .border_color(C.border)
                .text_size(uiTextSize(11.5))
                .text_color(C.text),
            ),
        )
        .child(
          retroButton("del-cat-cycle", `Category: ${catFilter}`, (_e, cx) => {
            const opts = ["All", ...DELIVERABLE_CATEGORIES];
            view.delCategoryFilter = opts[(opts.indexOf(catFilter) + 1) % opts.length];
            cx.notify();
          }),
        ),
    )
    .child(
      h_flex()
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(10)
        .child(
          v_flex()
            .w(300)
            .h_full()
            .bg(C.panel)
            .when(true, chalkBorderOr(C.borderInner))
            .p(8)
            .gap(4)
            .overflow_y_scrollbar()
            .when(items.length === 0, (el) =>
              el.child(div().p(12).text_size(uiTextSize(11.5)).text_color(C.muted).child("No deliverables registered yet.")),
            )
            .children(
              items.map((d) => {
                const active = d.deliverable_id === selected?.deliverable_id;
                return div()
                  .id(`del-row-${d.deliverable_id}`)
                  .w_full()
                  .p(7)
                  .bg(active ? C.activeNav : C.card)
                  .when(true, chalkBorderOr(active ? C.sage : C.borderInner))
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    view.selectedDeliverableId = d.deliverable_id;
                    view.delPreviewText = null;
                    cx.notify();
                  })
                  .child(
                    h_flex()
                      .w_full()
                      .items_center()
                      .justify_between()
                      .child(div().truncate().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(`${d.file_name} (v${d.version})`))
                      .child(div().text_size(uiTextSize(9.5)).text_color(statusColor(d.status)).child(d.status)),
                  )
                  .child(
                    div()
                      .truncate()
                      .text_size(uiTextSize(10))
                      .text_color(C.muted)
                      .child(`${d.category} • ${d.file_size} B • ${d.related_task_id || "no task"}`),
                  );
              }),
            ),
        )
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .h_full()
            .bg(C.panel)
            .when(true, chalkBorderOr(C.borderInner))
            .p(10)
            .gap(6)
            .overflow_y_scrollbar()
            .when(!selected, (el) =>
              el.child(div().p(16).text_size(uiTextSize(12)).text_color(C.muted).child("Select a deliverable to inspect or verify.")),
            )
            .when(Boolean(selected), (el) =>
              el
                .child(
                  h_flex()
                    .w_full()
                    .items_center()
                    .justify_between()
                    .child(div().text_size(uiTextSize(13)).font_semibold().text_color(C.text).child(`${selected.file_name} (v${selected.version})`))
                    .child(div().text_size(uiTextSize(11)).font_semibold().text_color(statusColor(selected.status)).child(selected.status)),
                )
                .child(div().text_size(uiTextSize(11)).text_color(C.muted).child(`Path: ${selected.file_path}`))
                .child(
                  div()
                    .text_size(uiTextSize(11))
                    .text_color(C.muted)
                    .child(
                      `Category: ${selected.category} • Size: ${selected.file_size} bytes • Agent: ${selected.producing_agent} • Task: ${selected.related_task_id || "none"}${selected.component_id ? ` • Component: ${selected.component_id}` : ""}${selected.revision_round ? ` • Rev: #${selected.revision_round}` : ""}`,
                    ),
                )
                .when(Boolean(selected.qa_verified_by || selected.po_accepted_by), (gEl) =>
                  gEl.child(
                    div()
                      .text_size(uiTextSize(10.5))
                      .text_color(C.green)
                      .child(
                        [
                          selected.qa_verified_by ? `QA Verified by: ${selected.qa_verified_by}` : null,
                          selected.po_accepted_by ? `PO Accepted by: ${selected.po_accepted_by}` : null,
                        ]
                          .filter(Boolean)
                          .join(" • "),
                      ),
                  ),
                )
                .when(Boolean(selected.description), (d) =>
                  d.child(div().text_size(uiTextSize(11.5)).text_color(C.text).child(selected.description)),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(5)
                    .overflow_x_hidden()
                    .when(isExecutableDeliverable(selected), (rEl) =>
                      rEl.child(
                        retroButton(
                          "del-run-exec",
                          "[ RUN ]",
                          (_e, cx) => {
                            view.delRunConfirmId = selected.deliverable_id;
                            view.delRunConfirmVersion = selected.version;
                            cx.notify();
                          },
                          { active: true },
                        ),
                      ),
                    )
                    .child(
                      retroButton("del-open-file", "[ OPEN FILE ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const res = await openDeliverableFileAction(selected.deliverable_id);
                          view.delBanner = { msg: res.ok ? "Opened file." : res.error, isErr: !res.ok };
                          cx.notify();
                        });
                      }),
                    )
                    .child(
                      retroButton("del-open-folder", "[ OPEN FOLDER ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const res = await openDeliverableFolderAction(selected.deliverable_id);
                          view.delBanner = { msg: res.ok ? "Opened containing folder." : res.error, isErr: !res.ok };
                          cx.notify();
                        });
                      }),
                    )
                    .child(
                      retroButton("del-preview", "[ PREVIEW ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const res = await previewDeliverableAction(selected.deliverable_id);
                          if (res.ok) {
                            view.delPreviewText = res.preview;
                          } else {
                            view.delBanner = { msg: res.error, isErr: true };
                          }
                          cx.notify();
                        });
                      }),
                    )
                    .child(
                      retroButton("del-copy-path", "[ COPY PATH ]", (_e, cx) => {
                        view.delBanner = { msg: `Path: ${selected.file_path}`, isErr: false };
                        cx.notify();
                      }),
                    )
                    .child(
                      retroButton("del-export-copy", "[ EXPORT COPY ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const res = await exportDeliverableCopyAction(selected.deliverable_id);
                          view.delBanner = {
                            msg: res.ok ? `Exported copy to ${res.exportPath}` : res.error,
                            isErr: !res.ok,
                          };
                          cx.notify();
                        });
                      }),
                    )
                    .when(Boolean(selected.related_task_id), (b) =>
                      b.child(
                        retroButton("del-view-task", "[ VIEW TASK ]", () => {
                          view.openTaskDetail?.(selected.related_task_id);
                        }),
                      ),
                    )
                    .when(Boolean(selected.producing_agent && selected.producing_agent !== "unknown"), (b) =>
                      b.child(
                        retroButton("del-view-agent", "[ VIEW AGENT ]", () => {
                          view.openDetail?.(selected.producing_agent, "overview");
                        }),
                      ),
                    )
                    .when(selected.status === DELIVERABLE_STATUSES.QA_VERIFIED, (b) =>
                      b.child(
                        retroButton(
                          "del-accept",
                          "[ ACCEPT DELIVERABLE ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              const res = await acceptDeliverableAction(selected.deliverable_id);
                              view.delBanner = {
                                msg: res.ok
                                  ? `Accepted deliverable ${selected.file_name}.`
                                  : res.error ?? "Acceptance failed.",
                                isErr: !res.ok,
                              };
                              cx.notify();
                            });
                          },
                          { active: true },
                        ),
                      ),
                    )
                    .child(
                      retroButton("del-remove-reg", "[ REMOVE REGISTRATION ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          await removeDeliverableRegistrationAction(selected.deliverable_id);
                          view.selectedDeliverableId = null;
                          view.delRunConfirmId = null;
                          view.delBanner = { msg: "Registration removed (actual file on disk preserved).", isErr: false };
                          cx.notify();
                        });
                      }),
                    ),
                )
                .when(
                  isExecutableDeliverable(selected) &&
                    view.delRunConfirmId === selected.deliverable_id &&
                    view.delRunConfirmVersion === selected.version,
                  (confEl) => {
                    const built = buildDeliverableRunnerSpec(selected, activeWs);
                    const spec = built.ok ? built.runnerSpec : null;
                    const cmdText = spec
                      ? `${spec.executable} ${(spec.args ?? []).join(" ")}`.trim()
                      : selected.file_path;
                    return confEl.child(
                      v_flex()
                        .w_full()
                        .p(8)
                        .gap(6)
                        .bg(C.card)
                        .border_1()
                        .border_color(C.amber)
                        .child(
                          div()
                            .text_size(uiTextSize(11))
                            .font_semibold()
                            .text_color(C.amber)
                            .child(`CONFIRM EXECUTABLE RUN: ${selected.file_name} (v${selected.version})`),
                        )
                        .child(div().text_size(uiTextSize(10.5)).text_color(C.text).child(`Executable: ${spec?.executable || selected.file_path}`))
                        .child(div().text_size(uiTextSize(10.5)).text_color(C.text).child(`Args: ${(spec?.args ?? []).join(" ") || "(none)"}`))
                        .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child(`Working Dir: ${spec?.working_dir || activeWs?.root_dir || "."}`))
                        .child(
                          h_flex()
                            .gap(6)
                            .child(
                              retroButton(
                                "del-run-confirm",
                                "[ CONFIRM RUN ]",
                                (_e, cx) => {
                                  cx.spawn(async (cx) => {
                                    const res = await runExecutableDeliverableAction(selected.deliverable_id, { confirmed: true });
                                    view.delRunConfirmId = null;
                                    view.delBanner = {
                                      msg: res.ok
                                        ? `Started executable deliverable "${selected.file_name}".`
                                        : res.error ?? "Execution failed.",
                                      isErr: !res.ok,
                                    };
                                    cx.notify();
                                  });
                                },
                                { active: true },
                              ),
                            )
                            .child(
                              retroButton("del-run-cancel", "[ CANCEL ]", (_e, cx) => {
                                view.delRunConfirmId = null;
                                cx.notify();
                              }),
                            ),
                        ),
                    );
                  },
                )
                .when(Boolean(view.delPreviewText), (pv) =>
                  pv.child(
                    div()
                      .w_full()
                      .flex_1()
                      .min_h(120)
                      .p(8)
                      .bg(C.card)
                      .when(true, chalkBorderOr(C.borderInner))
                      .overflow_y_scrollbar()
                      .text_size(uiTextSize(11))
                      .text_color(C.text)
                      .child(view.delPreviewText),
                  ),
                ),
            ),
        ),
    );
}
