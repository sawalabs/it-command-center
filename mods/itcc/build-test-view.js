// MVP 6.1 — Local Build & Test Execution Manager UI (Soft Retro Terminal).
// Replaces remote CI/CD monitoring with real local command execution, exit code & output
// evidence, configurable validation policies, and failure investigation handoff.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { C, sectionBadge, retroButton, panelBox, mockTag } from "./ui.js";
import { formatActivityTime } from "./activity.js";
import {
  OPERATION_TYPES,
  EXECUTION_STATES,
  VALIDATION_POLICIES,
  filterExecutions,
} from "./build-test-service.js";
import {
  getActiveWorkspace,
  getBuildTestStore,
  addBuildCommandAction,
  toggleBuildCommandAction,
  setValidationPolicyAction,
  runBuildCommandAction,
  requestFailureInvestigationAction,
} from "./controller.js";

function execStatusColor(status) {
  if (status === EXECUTION_STATES.PASSED) return C.green;
  if (status === EXECUTION_STATES.FAILED || status === EXECUTION_STATES.TIMED_OUT) return C.red;
  if (status === EXECUTION_STATES.RUNNING || status === EXECUTION_STATES.QUEUED) return C.amber;
  return C.slate;
}

export function renderBuildTestView(host, project) {
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? project;
  const btStore = getBuildTestStore();
  const components = (ws?.components ?? []).filter((c) => !c.archived);
  const compFilter = host.btComponentFilter ?? "all";
  const statusFilter = host.btStatusFilter ?? "all";
  const policy = btStore.policiesByWorkspace?.[wsId] ?? "manual";

  const commands = (btStore.commands ?? []).filter(
    (c) =>
      c.workspace_id === wsId &&
      (compFilter === "all" || c.component_id === compFilter),
  );
  const executions = filterExecutions(btStore.executions, {
    workspace_id: wsId,
    component_id: compFilter,
    status: statusFilter,
  });
  const selectedExec =
    executions.find((e) => e.execution_id === host.selectedExecId) ?? executions[0] ?? null;

  return panelBox("itcc-build-test")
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
            .child(sectionBadge("BUILD & TEST"))
            .child(
              div()
                .text_size(12)
                .text_color(C.muted)
                .child(`— ${commands.length} command(s) • ${executions.length} run(s)`),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton(
                "bt-policy",
                `Policy: ${policy}`,
                (_e, cx) => {
                  const next = VALIDATION_POLICIES[(VALIDATION_POLICIES.indexOf(policy) + 1) % VALIDATION_POLICIES.length];
                  cx.spawn(async (cx) => {
                    await setValidationPolicyAction(wsId, next);
                    cx.notify();
                  });
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(
              retroButton(
                "bt-comp-filter",
                `Comp: ${compFilter === "all" ? "all" : components.find((c) => c.component_id === compFilter)?.name ?? compFilter}`,
                (_e, cx) => {
                  const opts = ["all", ...components.map((c) => c.component_id)];
                  host.btComponentFilter = opts[(opts.indexOf(compFilter) + 1) % opts.length];
                  cx.notify();
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(mockTag("LOCAL RUNNER")),
        ),
    )
    .when(Boolean(host.btBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.bg)
          .border_1()
          .border_color(host.btBanner.ok ? C.green : C.red)
          .text_size(11)
          .text_color(host.btBanner.ok ? C.green : C.red)
          .child(host.btBanner.text),
      ),
    )
    .child(
      // Add new local build/test command row
      h_flex()
        .w_full()
        .flex_none()
        .p(7)
        .gap(6)
        .items_center()
        .bg(C.card)
        .border_1()
        .border_color(C.borderInner)
        .child(
          retroButton(
            "bt-op-type",
            host.btNewOpType ?? "unit_test",
            (_e, cx) => {
              const cur = host.btNewOpType ?? "unit_test";
              host.btNewOpType = OPERATION_TYPES[(OPERATION_TYPES.indexOf(cur) + 1) % OPERATION_TYPES.length];
              cx.notify();
            },
            { size: 10, px: 6, py: 2 },
          ),
        )
        .child(
          Input.new(host.btNameInput)
            .w(140)
            .h(26)
            .px(6)
            .bg(C.bg)
            .border_1()
            .border_color(C.borderInner)
            .text_size(11)
            .text_color(C.text),
        )
        .child(
          Input.new(host.btExeInput)
            .w(100)
            .h(26)
            .px(6)
            .bg(C.bg)
            .border_1()
            .border_color(C.borderInner)
            .text_size(11)
            .text_color(C.text),
        )
        .child(
          Input.new(host.btArgsInput)
            .flex_1()
            .h(26)
            .px(6)
            .bg(C.bg)
            .border_1()
            .border_color(C.borderInner)
            .text_size(11)
            .text_color(C.text),
        )
        .child(
          retroButton(
            "bt-add-cmd",
            "[ + ADD CMD ]",
            (_e, cx) => {
              const name = host.btNameInput?.value?.() ?? "";
              const executable = host.btExeInput?.value?.() ?? "";
              const args = (host.btArgsInput?.value?.() ?? "")
                .trim()
                .split(/\s+/)
                .filter(Boolean);
              cx.spawn(async (cx) => {
                const res = await addBuildCommandAction({
                  workspace_id: wsId,
                  component_id: compFilter === "all" ? null : compFilter,
                  name,
                  operation_type: host.btNewOpType ?? "unit_test",
                  executable,
                  args,
                  working_dir: ws?.root_dir ?? "",
                });
                host.btBanner = {
                  ok: res.ok,
                  text: res.ok ? `Added command "${res.command.name}".` : res.error,
                };
                if (res.ok) {
                  host.btNameInput?.set_value?.("");
                  host.btExeInput?.set_value?.("");
                  host.btArgsInput?.set_value?.("");
                }
                cx.notify();
              });
            },
            { active: true, size: 10, px: 7, py: 2 },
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
          // Left: Configured commands + recent runs
          v_flex()
            .id("bt-left-scroll")
            .w(320)
            .flex_none()
            .h_full()
            .gap(6)
            .overflow_y_scrollbar()
            .child(div().text_size(10.5).font_semibold().text_color(C.text).child(`CONFIGURED COMMANDS (${commands.length})`))
            .when(commands.length === 0, (eEl) =>
              eEl.child(
                div()
                  .w_full()
                  .p(8)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.borderInner)
                  .text_size(11)
                  .text_color(C.muted)
                  .child("No local commands configured yet. Add build, lint, or test commands above."),
              ),
            )
            .children(
              commands.map((cmd) =>
                v_flex()
                  .id(`bt-cmd-${cmd.command_id}`)
                  .w_full()
                  .p(8)
                  .gap(4)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.borderInner)
                  .child(
                    h_flex()
                      .w_full()
                      .items_center()
                      .justify_between()
                      .child(div().text_size(11.5).font_semibold().text_color(cmd.enabled ? C.text : C.dim).child(cmd.name))
                      .child(
                        h_flex()
                          .gap(4)
                          .child(
                            retroButton(
                              `bt-run-${cmd.command_id}`,
                              "[ RUN ]",
                              (_e, cx) => {
                                host.btBanner = { ok: true, text: `Running "${cmd.name}"...` };
                                cx.notify();
                                cx.spawn(async (cx) => {
                                  const r = await runBuildCommandAction(cmd.command_id);
                                  if (r.execution) host.selectedExecId = r.execution.execution_id;
                                  host.btBanner = {
                                    ok: r.ok,
                                    text: r.execution
                                      ? `${cmd.name}: ${r.execution.status.toUpperCase()} (exit ${r.execution.exit_code}, ${r.execution.duration_ms}ms)`
                                      : r.error,
                                  };
                                  cx.notify();
                                });
                              },
                              { active: true, size: 9.5, px: 6, py: 1 },
                            ),
                          )
                          .child(
                            retroButton(
                              `bt-en-${cmd.command_id}`,
                              cmd.enabled ? "[ ON ]" : "[ OFF ]",
                              (_e, cx) => {
                                cx.spawn(async (cx) => {
                                  await toggleBuildCommandAction(cmd.command_id);
                                  cx.notify();
                                });
                              },
                              { size: 9.5, px: 5, py: 1 },
                            ),
                          ),
                      ),
                  )
                  .child(
                    div()
                      .text_size(10)
                      .text_color(C.muted)
                      .child(`[${cmd.operation_type}] ${cmd.executable} ${cmd.args.join(" ")}`),
                  ),
              ),
            )
            .child(div().pt(6).text_size(10.5).font_semibold().text_color(C.muted).child(`EXECUTION HISTORY (${executions.length})`))
            .children(
              executions.slice(0, 15).map((ex) =>
                v_flex()
                  .id(`bt-ex-${ex.execution_id}`)
                  .w_full()
                  .p(7)
                  .gap(2)
                  .bg(selectedExec?.execution_id === ex.execution_id ? C.hover : C.card)
                  .border_1()
                  .border_color(selectedExec?.execution_id === ex.execution_id ? C.sage : C.borderInner)
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    host.selectedExecId = ex.execution_id;
                    cx.notify();
                  })
                  .child(
                    h_flex()
                      .w_full()
                      .justify_between()
                      .child(div().text_size(11).font_semibold().text_color(C.text).child(ex.command_name))
                      .child(div().text_size(10).font_semibold().text_color(execStatusColor(ex.status)).child(ex.status.toUpperCase())),
                  )
                  .child(
                    div()
                      .text_size(10)
                      .text_color(C.dim)
                      .child(`exit:${ex.exit_code ?? "?"} • ${ex.duration_ms}ms • ${formatActivityTime(ex.started_at)}`),
                  ),
              ),
            ),
        )
        .child(
          // Right: Selected execution output log & failure investigation
          v_flex()
            .flex_1()
            .min_w(0)
            .h_full()
            .p(9)
            .gap(6)
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .when(!selectedExec, (eEl) =>
              eEl.child(div().text_size(11.5).text_color(C.muted).child("Run a configured command or select a past execution to inspect real process output.")),
            )
            .when(Boolean(selectedExec), (sEl) =>
              sEl
                .child(
                  h_flex()
                    .w_full()
                    .flex_none()
                    .items_center()
                    .justify_between()
                    .child(
                      v_flex()
                        .gap(1)
                        .child(
                          div()
                            .text_size(12)
                            .font_semibold()
                            .text_color(C.text)
                            .child(`${selectedExec.command_name} — ${selectedExec.status.toUpperCase()}`),
                        )
                        .child(
                          div()
                            .text_size(10.5)
                            .text_color(C.muted)
                            .child(`$ ${selectedExec.command_display}  (exit ${selectedExec.exit_code ?? "?"}, ${selectedExec.duration_ms}ms)`),
                        ),
                    )
                    .when(selectedExec.status === EXECUTION_STATES.FAILED || selectedExec.status === EXECUTION_STATES.TIMED_OUT, (fEl) =>
                      fEl.child(
                        retroButton(
                          `bt-inv-${selectedExec.execution_id}`,
                          "[ INVESTIGATE FAILURE ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              const r = await requestFailureInvestigationAction(selectedExec.execution_id);
                              host.btBanner = {
                                ok: r.ok,
                                text: r.ok
                                  ? `Sent failure investigation request for ${selectedExec.execution_id} to Tech Leader (Inbox).`
                                  : r.error,
                              };
                              cx.notify();
                            });
                          },
                          { active: true, size: 10, px: 7, py: 2 },
                        ),
                      ),
                    ),
                )
                .child(
                  v_flex()
                    .id("bt-out-scroll")
                    .flex_1()
                    .min_h(0)
                    .w_full()
                    .p(8)
                    .bg(C.bg)
                    .border_1()
                    .border_color(C.borderInner)
                    .overflow_y_scrollbar()
                    .child(
                      div()
                        .text_size(11)
                        .text_color(selectedExec.status === EXECUTION_STATES.PASSED ? C.green : C.muted)
                        .child(selectedExec.output || "(No stdout/stderr output)"),
                    ),
                ),
            ),
        ),
    );
}
