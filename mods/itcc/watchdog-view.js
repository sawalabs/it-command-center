// Task Watchdog Modal UI (`part: "watchdog"`, QoL-1 Feature 3).
// Accessible from Health Monitor, Work History, and Command Palette.
// Advisory-only: shows observed evidence and lets the user focus, remind, notify coordinator,
// request scope review, or dismiss as false positive.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, setShared } from "herdr";
import { C, sectionBadge, retroButton,
  uiTextSize,
} from "./ui.js";
import { WATCHDOG_CONFIDENCE, getWorkspaceWatchdogConfig } from "./watchdog-service.js";
import {
  getWatchdogStore,
  getActiveWorkspace,
  runWatchdogScanAction,
  dismissWatchdogFindingAction,
  sendWatchdogReminderAction,
  notifyCoordinatorWatchdogAction,
  toggleWatchdogEnabledAction,
  focusRole,
  getCurrentProjectName,
} from "./controller.js";

function confidenceColor(conf) {
  if (conf === WATCHDOG_CONFIDENCE.VERIFIED) return C.red;
  if (conf === WATCHDOG_CONFIDENCE.SUSPECTED) return C.amber;
  return C.muted;
}

export function renderWatchdogModal(view, overlayId) {
  const activeWs = getActiveWorkspace();
  const project = getCurrentProjectName();
  const store = getWatchdogStore();
  const wsId = activeWs?.workspace_id ?? project;
  const cfg = getWorkspaceWatchdogConfig(store, wsId);

  const findings = (store.findings ?? []).filter(
    (f) => f.status !== "dismissed" && (f.workspace_id === wsId || f.project_id === project),
  );

  return v_flex()
    .id("itcc-watchdog-modal")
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
            .child(sectionBadge("TASK WATCHDOG"))
            .child(
              div()
                .text_size(uiTextSize(11))
                .text_color(C.muted)
                .child(`Advisory Only • Cooldown: ${Math.round(cfg.cooldownMs / 1000)}s • ${findings.length} open finding(s)`),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton("wdg-toggle-en", cfg.enabled ? "[ WATCHDOG: ON ]" : "[ WATCHDOG: OFF ]", (_e, cx) => {
                cx.spawn(async (cx) => {
                  await toggleWatchdogEnabledAction();
                  cx.notify();
                });
              }),
            )
            .child(
              retroButton(
                "wdg-scan-now",
                "[ SCAN NOW ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    const res = await runWatchdogScanAction();
                    view.watchdogBanner = {
                      msg: `Scan complete: ${res.newlyAdded.length} new finding(s), ${res.totalFindings} total.`,
                      isErr: false,
                    };
                    cx.notify();
                  });
                },
                { active: true },
              ),
            )
            .child(
              retroButton("wdg-close", "[ CLOSE ]", () => {
                if (overlayId) closeOverlay(overlayId);
              }),
            ),
        ),
    )
    .when(Boolean(view.watchdogBanner), (el) =>
      el.child(
        div()
          .w_full()
          .px(8)
          .py(4)
          .bg(C.card)
          .border_1()
          .border_color(view.watchdogBanner.isErr ? C.red : C.green)
          .text_size(uiTextSize(11))
          .text_color(view.watchdogBanner.isErr ? C.red : C.green)
          .child(view.watchdogBanner.msg),
      ),
    )
    .child(
      v_flex()
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(6)
        .overflow_y_scrollbar()
        .when(findings.length === 0, (el) =>
          el.child(
            div()
              .p(16)
              .bg(C.panel)
              .border_1()
              .border_color(C.borderInner)
              .text_size(uiTextSize(12))
              .text_color(C.muted)
              .child("No active Task Watchdog deviations detected in this workspace."),
          ),
        )
        .children(
          findings.map((f) =>
            v_flex()
              .id(`wdg-card-${f.finding_id}`)
              .w_full()
              .p(10)
              .bg(C.panel)
              .border_1()
              .border_color(C.borderInner)
              .gap(5)
              .child(
                h_flex()
                  .w_full()
                  .items_center()
                  .justify_between()
                  .child(
                    div()
                      .text_size(uiTextSize(12))
                      .font_semibold()
                      .text_color(C.text)
                      .child(`${f.task_id} • ${f.agent_id} • ${f.signal_type}`),
                  )
                  .child(
                    div()
                      .px(5)
                      .py(2)
                      .bg(C.card)
                      .text_size(uiTextSize(10))
                      .text_color(confidenceColor(f.confidence))
                      .child(f.confidence.toUpperCase()),
                  ),
              )
              .child(div().text_size(uiTextSize(11.5)).text_color(C.text).child(f.summary))
              .when(Array.isArray(f.evidence) && f.evidence.length > 0, (ev) =>
                ev.child(
                  div()
                    .w_full()
                    .p(6)
                    .bg(C.card)
                    .border_1()
                    .border_color(C.borderInner)
                    .text_size(uiTextSize(10.5))
                    .text_color(C.muted)
                    .child(`Evidence: ${f.evidence.join(" | ")}`),
                ),
              )
              .child(
                h_flex()
                  .w_full()
                  .gap(5)
                  .overflow_x_hidden()
                  .child(
                    retroButton(`wdg-focus-${f.finding_id}`, "[ FOCUS AGENT ]", () => {
                      setShared("itcc.agent", f.agent_id);
                      focusRole(f.agent_id);
                    }),
                  )
                  .child(
                    retroButton(`wdg-remind-${f.finding_id}`, "[ SEND REMINDER ]", (_e, cx) => {
                      cx.spawn(async (cx) => {
                        const res = await sendWatchdogReminderAction(f.finding_id);
                        view.watchdogBanner = {
                          msg: res.ok ? `Sent corrective reminder to ${f.agent_id}.` : res.error,
                          isErr: !res.ok,
                        };
                        cx.notify();
                      });
                    }),
                  )
                  .child(
                    retroButton(`wdg-coord-${f.finding_id}`, "[ NOTIFY COORDINATOR ]", (_e, cx) => {
                      cx.spawn(async (cx) => {
                        const res = await notifyCoordinatorWatchdogAction(f.finding_id, false);
                        view.watchdogBanner = {
                          msg: res.ok ? "Notified Technical Coordinator." : res.error,
                          isErr: !res.ok,
                        };
                        cx.notify();
                      });
                    }),
                  )
                  .child(
                    retroButton(`wdg-scope-${f.finding_id}`, "[ REQUEST SCOPE REVIEW ]", (_e, cx) => {
                      cx.spawn(async (cx) => {
                        const res = await notifyCoordinatorWatchdogAction(f.finding_id, true);
                        view.watchdogBanner = {
                          msg: res.ok ? "Requested Scope Review from Technical Coordinator." : res.error,
                          isErr: !res.ok,
                        };
                        cx.notify();
                      });
                    }),
                  )
                  .child(
                    retroButton(`wdg-dismiss-${f.finding_id}`, "[ DISMISS FALSE POSITIVE ]", (_e, cx) => {
                      cx.spawn(async (cx) => {
                        await dismissWatchdogFindingAction(f.finding_id);
                        view.watchdogBanner = { msg: `Dismissed ${f.finding_id} as false positive.`, isErr: false };
                        cx.notify();
                      });
                    }),
                  ),
              ),
          ),
        ),
    );
}
