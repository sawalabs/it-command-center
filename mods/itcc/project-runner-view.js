// Project Runner View (ITCC-019).
// Accessible from ENGINEERING navigation. Manages auto-detected & manual runners,
// multi-component dependency startup, port/conflict status, editor form, and live logs.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea } from "gpui-base";
import {
  C,
  STATUS_COLORS,
  sectionBadge,
  retroButton,
  uiTextSize,
  chalkBorderOr,
} from "./ui.js";
import {
  PROJECT_TYPES,
  RUNNER_ORIGINS,
  RUNNER_SERVICE_KINDS,
  RUNNER_STATUSES,
} from "./project-runner-service.js";
import {
  getActiveWorkspace,
  getCurrentProjectName,
  getWorkspaceRunners,
  getRunnerRuntime,
  getRunnerLogs,
  scanWorkspaceRunnersAction,
  createManualRunnerAction,
  updateRunnerAction,
  duplicateRunnerAction,
  deleteRunnerAction,
  toggleRunnerEnabledAction,
  resetRunnerToDetectedAction,
  startRunnerAction,
  syncRunnerRuntimesAction,
  stopRunnerAction,
  restartRunnerAction,
  startMultipleRunnersAction,
  focusRunnerTerminalAction,
  openRunnerUrlAction,
} from "./controller.js";

const SENSITIVE_KEY_RX = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|PRIVATE)/i;

function runnerStatusColor(status) {
  if (status === RUNNER_STATUSES.RUNNING) return C.green;
  if (status === RUNNER_STATUSES.STARTING) return C.amber;
  if (status === RUNNER_STATUSES.FAILED) return C.red;
  if (status === RUNNER_STATUSES.EXITED) return STATUS_COLORS.completed ?? C.muted;
  return C.muted;
}

function originLabel(origin) {
  if (origin === RUNNER_ORIGINS.AUTO_DETECTED) return "AUTO";
  if (origin === RUNNER_ORIGINS.CUSTOMIZED) return "CUSTOM";
  return "MANUAL";
}

function formatEnvForEditor(envObj) {
  if (!envObj || typeof envObj !== "object") return "";
  return Object.entries(envObj)
    .map(([k, v]) => {
      const val = String(v ?? "");
      if (SENSITIVE_KEY_RX.test(k) && val && !val.startsWith("$")) {
        return `${k}=***`;
      }
      return `${k}=${val}`;
    })
    .join("\n");
}

function parseEnvFromEditor(text, prevEnv = {}) {
  const out = {};
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (val === "***" && prevEnv && key in prevEnv) {
      out[key] = prevEnv[key];
    } else {
      out[key] = val;
    }
  }
  return out;
}

function populateEditor(view, runner, defaultCwd) {
  view.runnerEditingId = runner?.runner_id ?? null;
  view.runnerShowForm = true;
  view.runnerFormKind = runner?.service_kind ?? RUNNER_SERVICE_KINDS.SERVICE;
  view.runnerFormType = runner?.project_type ?? "custom";
  view.runnerNameInput?.set_value?.(runner?.name ?? "");
  view.runnerExeInput?.set_value?.(runner?.executable ?? "");
  view.runnerArgsInput?.set_value?.((runner?.args ?? []).join(" "));
  view.runnerCwdInput?.set_value?.(runner?.working_dir ?? defaultCwd ?? "");
  view.runnerPortInput?.set_value?.(runner?.expected_port ? String(runner.expected_port) : "");
  view.runnerTimeoutInput?.set_value?.(String(runner?.startup_timeout_ms ?? 15000));
  view.runnerDepsInput?.set_value?.((runner?.depends_on ?? []).join(", "));
  view.runnerEnvInput?.set_value?.(formatEnvForEditor(runner?.env));
}

export function renderProjectRunnerView(view, cx = null) {
  if (cx) view._cx = cx;
  const activeWs = getActiveWorkspace();
  const project = getCurrentProjectName();
  const wsId = activeWs?.workspace_id ?? project;
  const runners = getWorkspaceRunners(wsId);

  // Guarded lightweight runtime sync (5s cooldown)
  const nowMs = Date.now();
  if (!view._runnerSyncing && nowMs - (view._runnerLastSyncMs ?? 0) > 5000) {
    view._runnerSyncing = true;
    view._runnerLastSyncMs = nowMs;
    Promise.resolve()
      .then(() => syncRunnerRuntimesAction())
      .catch(() => {})
      .finally(() => {
        view._runnerSyncing = false;
        (cx ?? view._cx)?.notify?.();
      });
  }

  if (!view.selectedRunnerId || !runners.some((r) => r.runner_id === view.selectedRunnerId)) {
    view.selectedRunnerId = runners[0]?.runner_id ?? null;
  }
  const selected = runners.find((r) => r.runner_id === view.selectedRunnerId) ?? null;
  const selectedSet = new Set(Array.isArray(view.runnerSelectedIds) ? view.runnerSelectedIds : []);

  const detectedRunners = runners.filter((r) => r.origin !== RUNNER_ORIGINS.MANUALLY_CREATED);
  const manualRunners = runners.filter((r) => r.origin === RUNNER_ORIGINS.MANUALLY_CREATED);

  const toggleSelectedId = (id) => {
    const next = new Set(selectedSet);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    view.runnerSelectedIds = [...next];
  };

  const renderRunnerRow = (r) => {
    const rt = getRunnerRuntime(r.runner_id);
    const isSel = selected?.runner_id === r.runner_id;
    const isChecked = selectedSet.has(r.runner_id);
    const activePort = rt.detected_port ?? r.expected_port;
    const hasConflict = Boolean(rt.port_conflict?.conflict || rt.port_status === "conflict");

    return v_flex()
      .id(`runner-row-${r.runner_id}`)
      .w_full()
      .p(7)
      .gap(3)
      .bg(isSel ? C.hover : C.card)
      .when(true, chalkBorderOr(isSel ? C.sage : C.borderInner))
      .cursor_pointer()
      .on_click((_e, cx) => {
        view.selectedRunnerId = r.runner_id;
        view.runnerShowForm = false;
        cx.notify();
      })
      .child(
        h_flex()
          .w_full()
          .items_center()
          .justify_between()
          .gap(4)
          .child(
            h_flex()
              .items_center()
              .gap(5)
              .flex_1()
              .min_w(0)
              .child(
                div()
                  .id(`runner-chk-${r.runner_id}`)
                  .px(4)
                  .py(1)
                  .bg(isChecked ? C.sage : C.panel)
                  .border_1()
                  .border_color(C.borderInner)
                  .text_size(uiTextSize(9.5))
                  .text_color(isChecked ? C.bg : C.muted)
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    toggleSelectedId(r.runner_id);
                    cx.notify();
                  })
                  .child(isChecked ? "[x]" : "[ ]"),
              )
              .child(
                div()
                  .truncate()
                  .text_size(uiTextSize(11.5))
                  .font_semibold()
                  .text_color(r.enabled ? C.text : C.dim)
                  .child(r.name),
              ),
          )
          .child(
            div()
              .text_size(uiTextSize(9.5))
              .font_semibold()
              .text_color(runnerStatusColor(rt.status))
              .child(rt.status.toUpperCase()),
          ),
      )
      .child(
        h_flex()
          .w_full()
          .items_center()
          .justify_between()
          .child(
            div()
              .text_size(uiTextSize(9.5))
              .text_color(C.muted)
              .child(
                `${originLabel(r.origin)} • ${r.project_type} • ${r.service_kind === RUNNER_SERVICE_KINDS.SERVICE ? "Service" : "One-Shot"}${!r.enabled ? " • DISABLED" : ""}`,
              ),
          )
          .when(Boolean(activePort), (pEl) =>
            pEl.child(
              div()
                .text_size(uiTextSize(9.5))
                .text_color(hasConflict ? C.red : C.sage)
                .child(hasConflict ? `PORT CONFLICT :${activePort}` : `:${activePort}`),
            ),
          ),
      );
  };

  return v_flex()
    .id("itcc-project-runner-view")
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
            .child(sectionBadge("PROJECT RUNNER"))
            .child(
              div()
                .text_size(uiTextSize(11))
                .text_color(C.muted)
                .child(
                  `${activeWs?.name ?? project} • ${(activeWs?.components ?? []).filter((c) => !c.archived).length} component(s) • ${runners.length} runner(s)`,
                ),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton("runner-scan", "[ SCAN ]", (_e, cx) => {
                cx.spawn(async (cx) => {
                  const res = await scanWorkspaceRunnersAction(wsId);
                  view.runnerBanner = {
                    msg: res.ok
                      ? `Scanned workspace: ${res.runners.length} runner(s) (${res.detectedCount} detected).`
                      : res.error ?? "Scan failed.",
                    isErr: !res.ok,
                  };
                  cx.notify();
                });
              }),
            )
            .child(
              retroButton(
                "runner-add",
                "[ + ADD RUNNER ]",
                (_e, cx) => {
                  populateEditor(view, null, activeWs?.root_dir ?? "");
                  cx.notify();
                },
                { active: true },
              ),
            )
            .when(selectedSet.size > 0, (b) =>
              b.child(
                retroButton(
                  "runner-start-selected",
                  `[ START SELECTED (${selectedSet.size}) ]`,
                  (_e, cx) => {
                    cx.spawn(async (cx) => {
                      const res = await startMultipleRunnersAction([...selectedSet], { workspaceId: wsId });
                      view.runnerBanner = {
                        msg: res.ok
                          ? `Started ${res.started.length} runner(s) in dependency order.`
                          : res.error ?? "Multi-start failed.",
                        isErr: !res.ok,
                      };
                      cx.notify();
                    });
                  },
                  { active: true },
                ),
              ),
            ),
        ),
    )
    .when(Boolean(view.runnerBanner), (bEl) =>
      bEl.child(
        div()
          .w_full()
          .px(8)
          .py(5)
          .bg(C.card)
          .when(true, chalkBorderOr(view.runnerBanner.isErr ? C.red : C.sage))
          .text_size(uiTextSize(11))
          .text_color(view.runnerBanner.isErr ? C.red : C.green)
          .child(view.runnerBanner.msg),
      ),
    )
    .child(
      h_flex()
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(8)
        .child(
          v_flex()
            .id("runner-list-scroll")
            .w(290)
            .h_full()
            .bg(C.panel)
            .when(true, chalkBorderOr(C.borderInner))
            .p(6)
            .gap(6)
            .overflow_y_scrollbar()
            .when(runners.length === 0, (eEl) =>
              eEl.child(
                div()
                  .p(10)
                  .text_size(uiTextSize(11))
                  .text_color(C.muted)
                  .child("No runners yet. Click [ SCAN ] to detect project scripts or [ + ADD RUNNER ]."),
              ),
            )
            .when(detectedRunners.length > 0, (dEl) =>
              dEl
                .child(div().text_size(uiTextSize(10)).font_semibold().text_color(C.sage).child(`DETECTED RUNNERS (${detectedRunners.length})`))
                .children(detectedRunners.map(renderRunnerRow)),
            )
            .when(manualRunners.length > 0, (mEl) =>
              mEl
                .child(div().pt(4).text_size(uiTextSize(10)).font_semibold().text_color(C.amber).child(`MANUAL RUNNERS (${manualRunners.length})`))
                .children(manualRunners.map(renderRunnerRow)),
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
            .gap(8)
            .overflow_y_scrollbar()
            .when(Boolean(view.runnerShowForm), (fEl) => {
              const editingRunner = runners.find((r) => r.runner_id === view.runnerEditingId) ?? null;
              return fEl
                .child(
                  div()
                    .text_size(uiTextSize(12.5))
                    .font_semibold()
                    .text_color(C.sage)
                    .child(editingRunner ? `EDIT RUNNER: ${editingRunner.name}` : "NEW MANUAL RUNNER"),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(6)
                    .items_center()
                    .child(div().w(120).text_size(uiTextSize(11)).text_color(C.muted).child("Display Name:"))
                    .child(div().flex_1().child(Input.new(view.runnerNameInput).w_full().px(6).py(3).bg(C.card).border_1().border_color(C.borderInner).text_size(uiTextSize(11)).text_color(C.text))),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(6)
                    .items_center()
                    .child(div().w(120).text_size(uiTextSize(11)).text_color(C.muted).child("Executable:"))
                    .child(div().flex_1().child(Input.new(view.runnerExeInput).w_full().px(6).py(3).bg(C.card).border_1().border_color(C.borderInner).text_size(uiTextSize(11)).text_color(C.text))),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(6)
                    .items_center()
                    .child(div().w(120).text_size(uiTextSize(11)).text_color(C.muted).child("Arguments:"))
                    .child(div().flex_1().child(Input.new(view.runnerArgsInput).w_full().px(6).py(3).bg(C.card).border_1().border_color(C.borderInner).text_size(uiTextSize(11)).text_color(C.text))),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(6)
                    .items_center()
                    .child(div().w(120).text_size(uiTextSize(11)).text_color(C.muted).child("Working Dir:"))
                    .child(div().flex_1().child(Input.new(view.runnerCwdInput).w_full().px(6).py(3).bg(C.card).border_1().border_color(C.borderInner).text_size(uiTextSize(11)).text_color(C.text))),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(8)
                    .items_center()
                    .child(div().w(120).text_size(uiTextSize(11)).text_color(C.muted).child("Port / Timeout:"))
                    .child(div().w(100).child(Input.new(view.runnerPortInput).w_full().px(6).py(3).bg(C.card).border_1().border_color(C.borderInner).text_size(uiTextSize(11)).text_color(C.text)))
                    .child(div().w(110).child(Input.new(view.runnerTimeoutInput).w_full().px(6).py(3).bg(C.card).border_1().border_color(C.borderInner).text_size(uiTextSize(11)).text_color(C.text)))
                    .child(
                      retroButton("rf-kind", `Kind: ${view.runnerFormKind ?? "service"}`, (_e, cx) => {
                        view.runnerFormKind =
                          view.runnerFormKind === RUNNER_SERVICE_KINDS.ONE_SHOT
                            ? RUNNER_SERVICE_KINDS.SERVICE
                            : RUNNER_SERVICE_KINDS.ONE_SHOT;
                        cx.notify();
                      }),
                    )
                    .child(
                      retroButton("rf-type", `Type: ${view.runnerFormType ?? "custom"}`, (_e, cx) => {
                        const idx = PROJECT_TYPES.indexOf(view.runnerFormType ?? "custom");
                        view.runnerFormType = PROJECT_TYPES[(idx + 1) % PROJECT_TYPES.length];
                        cx.notify();
                      }),
                    ),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(6)
                    .items_center()
                    .child(div().w(120).text_size(uiTextSize(11)).text_color(C.muted).child("Dependencies:"))
                    .child(div().flex_1().child(Input.new(view.runnerDepsInput).w_full().px(6).py(3).bg(C.card).border_1().border_color(C.borderInner).text_size(uiTextSize(11)).text_color(C.text))),
                )
                .child(
                  v_flex()
                    .w_full()
                    .gap(4)
                    .child(div().text_size(uiTextSize(11)).text_color(C.muted).child("Environment Variables (KEY=VALUE per line; sensitive values masked/dropped on persist):"))
                    .child(Textarea.new(view.runnerEnvInput).w_full().h(80).px(6).py(4).bg(C.card).border_1().border_color(C.borderInner).text_size(uiTextSize(11)).text_color(C.text)),
                )
                .child(
                  h_flex()
                    .gap(6)
                    .child(
                      retroButton(
                        "rf-save",
                        "[ SAVE RUNNER ]",
                        (_e, cx) => {
                          const argsStr = (view.runnerArgsInput?.value?.() ?? "").trim();
                          const args = argsStr ? argsStr.split(/\s+/) : [];
                          const portRaw = (view.runnerPortInput?.value?.() ?? "").trim();
                          const timeoutRaw = (view.runnerTimeoutInput?.value?.() ?? "").trim();
                          const deps = (view.runnerDepsInput?.value?.() ?? "")
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean);
                          const payload = {
                            name: (view.runnerNameInput?.value?.() ?? "").trim(),
                            executable: (view.runnerExeInput?.value?.() ?? "").trim(),
                            args,
                            working_dir: (view.runnerCwdInput?.value?.() ?? "").trim(),
                            expected_port: portRaw ? Number(portRaw) : null,
                            startup_timeout_ms: timeoutRaw ? Number(timeoutRaw) : 15000,
                            service_kind: view.runnerFormKind ?? RUNNER_SERVICE_KINDS.SERVICE,
                            project_type: view.runnerFormType ?? "custom",
                            depends_on: deps,
                            env: parseEnvFromEditor(view.runnerEnvInput?.value?.() ?? "", editingRunner?.env),
                          };
                          cx.spawn(async (cx) => {
                            const res = editingRunner
                              ? await updateRunnerAction(editingRunner.runner_id, payload)
                              : await createManualRunnerAction(payload);
                            if (res.ok) {
                              view.selectedRunnerId = res.runner.runner_id;
                              view.runnerShowForm = false;
                              view.runnerBanner = { msg: `Saved runner "${res.runner.name}".`, isErr: false };
                            } else {
                              view.runnerBanner = { msg: res.error ?? "Failed to save runner.", isErr: true };
                            }
                            cx.notify();
                          });
                        },
                        { active: true },
                      ),
                    )
                    .child(
                      retroButton("rf-cancel", "[ CANCEL ]", (_e, cx) => {
                        view.runnerShowForm = false;
                        cx.notify();
                      }),
                    ),
                );
            })
            .when(!view.runnerShowForm && !selected, (emptyEl) =>
              emptyEl.child(div().p(16).text_size(uiTextSize(12)).text_color(C.muted).child("Select a runner to inspect, run, or view logs.")),
            )
            .when(!view.runnerShowForm && Boolean(selected), (detEl) => {
              const rt = getRunnerRuntime(selected.runner_id);
              const logs = getRunnerLogs(selected.runner_id);
              const activePort = rt.detected_port ?? selected.expected_port;
              const hasConflict = Boolean(rt.port_conflict?.conflict || rt.port_status === "conflict");
              const cmdPreview = `${selected.executable} ${(selected.args ?? []).join(" ")}`.trim();

              return detEl
                .child(
                  h_flex()
                    .w_full()
                    .items_center()
                    .justify_between()
                    .child(
                      div()
                        .text_size(uiTextSize(13))
                        .font_semibold()
                        .text_color(C.text)
                        .child(`${selected.name} [${originLabel(selected.origin)}]`),
                    )
                    .child(
                      div()
                        .text_size(uiTextSize(11))
                        .font_semibold()
                        .text_color(runnerStatusColor(rt.status))
                        .child(rt.status.toUpperCase()),
                    ),
                )
                .child(div().text_size(uiTextSize(11)).text_color(C.sage).child(`Command: ${cmdPreview}`))
                .child(div().text_size(uiTextSize(11)).text_color(C.muted).child(`Working Dir: ${selected.working_dir || "."} • Kind: ${selected.service_kind} • Type: ${selected.project_type}`))
                .child(
                  div()
                    .text_size(uiTextSize(11))
                    .text_color(hasConflict ? C.red : C.muted)
                    .child(
                      `Port: ${activePort ?? "none"} (${rt.port_status ?? "unknown"})${activePort ? ` • URL: http://localhost:${activePort}` : ""}${selected.depends_on?.length ? ` • Deps: ${selected.depends_on.join(", ")}` : ""}${rt.exit_code !== null ? ` • Exit: ${rt.exit_code}` : ""}`,
                    ),
                )
                .when(hasConflict, (cEl) =>
                  cEl.child(
                    div()
                      .p(6)
                      .bg(C.card)
                      .border_1()
                      .border_color(C.red)
                      .text_size(uiTextSize(10.5))
                      .text_color(C.red)
                      .child(`Port conflict on :${activePort}${rt.port_conflict?.occupiedByPid ? ` (PID ${rt.port_conflict.occupiedByPid})` : ""}. Stop the conflicting process or edit the runner port.`),
                  ),
                )
                .when(Boolean(rt.error), (errEl) =>
                  errEl.child(
                    div()
                      .p(6)
                      .bg(C.card)
                      .border_1()
                      .border_color(C.red)
                      .text_size(uiTextSize(10.5))
                      .text_color(C.red)
                      .child(`Error: ${rt.error}`),
                  ),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(5)
                    .overflow_x_hidden()
                    .child(
                      retroButton(
                        "runner-run",
                        "[ RUN ]",
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            const res = await startRunnerAction(selected.runner_id);
                            view.runnerBanner = {
                              msg: res.ok
                                ? `Started "${selected.name}" (session ${res.terminal_address ?? "live"}).`
                                : res.error ?? "Failed to start runner.",
                              isErr: !res.ok,
                            };
                            cx.notify();
                          });
                        },
                        { active: true },
                      ),
                    )
                    .child(
                      retroButton("runner-stop", "[ STOP ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const res = await stopRunnerAction(selected.runner_id);
                          view.runnerBanner = {
                            msg: res.ok ? `Stopped "${selected.name}".` : res.error ?? "Stop failed.",
                            isErr: !res.ok,
                          };
                          cx.notify();
                        });
                      }),
                    )
                    .child(
                      retroButton("runner-restart", "[ RESTART ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const res = await restartRunnerAction(selected.runner_id);
                          view.runnerBanner = {
                            msg: res.ok ? `Restarted "${selected.name}".` : res.error ?? "Restart failed.",
                            isErr: !res.ok,
                          };
                          cx.notify();
                        });
                      }),
                    )
                    .child(
                      retroButton("runner-logs-toggle", view.runnerLogsOpen === false ? "[ SHOW LOGS ]" : "[ LOGS ]", (_e, cx) => {
                        view.runnerLogsOpen = view.runnerLogsOpen === false;
                        cx.notify();
                      }),
                    )
                    .when(Boolean(activePort), (uEl) =>
                      uEl.child(
                        retroButton("runner-open-url", "[ OPEN URL ]", (_e, cx) => {
                          cx.spawn(async (cx) => {
                            const res = await openRunnerUrlAction(selected.runner_id);
                            view.runnerBanner = {
                              msg: res.ok ? `Opened ${res.url}` : res.error ?? "Failed to open URL.",
                              isErr: !res.ok,
                            };
                            cx.notify();
                          });
                        }),
                      ),
                    )
                    .when(Boolean(rt.terminal_address), (tEl) =>
                      tEl.child(
                        retroButton("runner-focus-term", "[ FOCUS TERM ]", (_e, cx) => {
                          const res = focusRunnerTerminalAction(selected.runner_id);
                          if (!res.ok) {
                            view.runnerBanner = { msg: res.error ?? "No live terminal.", isErr: true };
                            cx.notify();
                          }
                        }),
                      ),
                    ),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(5)
                    .overflow_x_hidden()
                    .child(
                      retroButton("runner-edit", "[ EDIT ]", (_e, cx) => {
                        populateEditor(view, selected, activeWs?.root_dir ?? "");
                        cx.notify();
                      }),
                    )
                    .child(
                      retroButton("runner-dup", "[ DUPLICATE ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const res = await duplicateRunnerAction(selected.runner_id);
                          if (res.ok) {
                            view.selectedRunnerId = res.runner.runner_id;
                            view.runnerBanner = { msg: `Duplicated "${selected.name}".`, isErr: false };
                          }
                          cx.notify();
                        });
                      }),
                    )
                    .child(
                      retroButton("runner-toggle", selected.enabled ? "[ DISABLE ]" : "[ ENABLE ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          await toggleRunnerEnabledAction(selected.runner_id);
                          cx.notify();
                        });
                      }),
                    )
                    .when(selected.origin !== RUNNER_ORIGINS.MANUALLY_CREATED, (rEl) =>
                      rEl.child(
                        retroButton("runner-reset", "[ RESET TO DETECTED ]", (_e, cx) => {
                          cx.spawn(async (cx) => {
                            const res = await resetRunnerToDetectedAction(selected.runner_id);
                            view.runnerBanner = {
                              msg: res.ok ? `Reset "${selected.name}" to auto-detected spec.` : res.error ?? "Reset failed.",
                              isErr: !res.ok,
                            };
                            cx.notify();
                          });
                        }),
                      ),
                    )
                    .child(
                      retroButton("runner-del", "[ DELETE ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const res = await deleteRunnerAction(selected.runner_id);
                          if (res.ok) {
                            view.selectedRunnerId = null;
                            view.runnerBanner = { msg: `Deleted "${selected.name}".`, isErr: false };
                          }
                          cx.notify();
                        });
                      }),
                    ),
                )
                .when(view.runnerLogsOpen !== false, (logEl) =>
                  logEl.child(
                    v_flex()
                      .id("runner-logs-scroll")
                      .w_full()
                      .flex_1()
                      .min_h(140)
                      .p(8)
                      .bg(C.card)
                      .when(true, chalkBorderOr(C.borderInner))
                      .overflow_y_scrollbar()
                      .gap(2)
                      .when(logs.length === 0, (nl) =>
                        nl.child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child("No runner logs yet.")),
                      )
                      .children(
                        logs.slice(-100).map((entry) =>
                          div()
                            .text_size(uiTextSize(10.5))
                            .text_color(entry.stream === "stderr" ? C.red : C.text)
                            .child(`[${String(entry.timestamp ?? "").slice(11, 19)}] [${entry.stream}] ${entry.text}`),
                        ),
                      ),
                  ),
                );
            }),
        ),
    );
}
