// MVP 9 — Incident Detail, Evidence & Recovery Policy Modal (`part: "incident-detail"`).
// Preserves Soft Retro Terminal aesthetic (13px monospace, 0px corners, muted palette).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay } from "herdr";
import { C, sectionBadge, retroButton,
  uiTextSize,
} from "./ui.js";
import { formatActivityTime } from "./activity.js";
import { RECOVERY_MODES } from "./recovery-service.js";
import {
  getHealthStore,
  executeIncidentRecoveryAction,
  escalateIncidentAction,
  setRecoveryModeAction,
  focusRole,
} from "./controller.js";

function severityColor(sev) {
  if (sev === "critical" || sev === "high") return C.red;
  if (sev === "warning") return C.amber;
  return C.green;
}

export function renderIncidentDetailModal(host, incidentId, overlayId) {
  const hStore = getHealthStore();
  const inc = (hStore.incidents ?? []).find((i) => i.incident_id === incidentId) ?? null;
  const mode = hStore.policies?.globalMode ?? RECOVERY_MODES.AUTOMATIC_SAFE;
  const recLogs = (hStore.recoveryLog ?? []).filter((r) => r.incident_id === incidentId);

  if (!inc) {
    return v_flex()
      .id("itcc-incident-missing")
      .size_full()
      .p(16)
      .gap(10)
      .bg(C.panel)
      .border_1()
      .border_color(C.border)
      .child(sectionBadge("INCIDENT NOT FOUND"))
      .child(div().text_size(uiTextSize(12)).text_color(C.muted).child(`Incident ${incidentId ?? "(none)"} was not found.`))
      .child(retroButton("inc-close-miss", "[ CLOSE ]", () => closeOverlay(overlayId)));
  }

  return v_flex()
    .id("itcc-incident-detail")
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
            .child(sectionBadge(`INCIDENT ${inc.incident_id}`))
            .child(
              div()
                .text_size(uiTextSize(11.5))
                .font_semibold()
                .text_color(severityColor(inc.severity))
                .child(`[${inc.severity.toUpperCase()}] ${inc.category}`),
            )
            .child(
              div()
                .text_size(uiTextSize(10.5))
                .text_color(C.dim)
                .child(`(${inc.confidence.toUpperCase()} • ${inc.state.toUpperCase()})`),
            ),
        )
        .child(retroButton("inc-close", "[ ESC / CLOSE ]", () => closeOverlay(overlayId), { size: 11 })),
    )
    .when(Boolean(host.incBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .p(6)
          .bg(C.card)
          .border_1()
          .border_color(host.incBanner.ok ? C.sage : C.amber)
          .text_size(uiTextSize(11.5))
          .text_color(host.incBanner.ok ? C.green : C.amber)
          .child(host.incBanner.text),
      ),
    )
    .child(
      v_flex()
        .id("inc-scroll")
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(8)
        .overflow_y_scrollbar()
        .child(
          v_flex()
            .w_full()
            .p(10)
            .gap(4)
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.text).child(inc.description))
            .child(
              div()
                .text_size(uiTextSize(11))
                .text_color(C.muted)
                .child(
                  `Agent: ${inc.agent_id}  |  Task: ${inc.task_id ?? "none"}  |  Coordinator: ${inc.assigned_coordinator ?? "none"}  |  Occurrences: ${inc.occurrence_count ?? 1}`,
                ),
            )
            .child(
              div()
                .text_size(uiTextSize(10.5))
                .text_color(C.dim)
                .child(
                  `Detected: ${formatActivityTime(inc.detected_at)}  |  Last Observed: ${formatActivityTime(inc.last_observed_at)}  |  Attempts: ${inc.recovery_attempts ?? 0}`,
                ),
            ),
        )
        .child(
          v_flex()
            .w_full()
            .p(10)
            .gap(4)
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .child(
              div()
                .text_size(uiTextSize(11))
                .font_semibold()
                .text_color(C.amber)
                .child(inc.confidence === "confirmed" ? "VERIFIED CAUSE & EVIDENCE" : "SUSPECTED CAUSE (HYPOTHESIS) & EVIDENCE"),
            )
            .child(div().text_size(uiTextSize(11.5)).text_color(C.text).child(inc.probable_cause || "No probable cause recorded."))
            .children(
              (inc.supporting_evidence ?? []).map((ev) =>
                div().text_size(uiTextSize(10.5)).text_color(C.muted).child(`• ${ev}`),
              ),
            )
            .when(Boolean(inc.recovery_outcome), (rEl) =>
              rEl.child(
                div()
                  .pt(4)
                  .text_size(uiTextSize(11))
                  .text_color(C.green)
                  .child(`Last Recovery Outcome: ${inc.recovery_outcome}`),
              ),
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
            .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.text).child("RECOVERY POLICY & HISTORY"))
            .child(
              h_flex()
                .gap(6)
                .items_center()
                .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child("Global Mode:"))
                .children(
                  [
                    RECOVERY_MODES.DETECT_ONLY,
                    RECOVERY_MODES.ASSISTED,
                    RECOVERY_MODES.AUTOMATIC_SAFE,
                  ].map((m) =>
                    retroButton(
                      `inc-mode-${m}`,
                      m,
                      (_e, cx) => {
                        cx.spawn(async (cx) => {
                          await setRecoveryModeAction(m);
                          host.incBanner = { ok: true, text: `Recovery mode set to ${m}.` };
                          cx.notify();
                        });
                      },
                      { active: mode === m, size: 10, px: 6, py: 2 },
                    ),
                  ),
                ),
            )
            .when(recLogs.length === 0, (nEl) =>
              nEl.child(div().text_size(uiTextSize(10.5)).text_color(C.dim).child("No recovery attempts recorded yet.")),
            )
            .children(
              recLogs.slice(0, 8).map((l) =>
                div()
                  .text_size(uiTextSize(10.5))
                  .text_color(l.succeeded ? C.green : C.muted)
                  .child(`[${formatActivityTime(l.timestamp)}] ${l.action} -> ${l.outcome}`),
              ),
            ),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .justify_between()
        .items_center()
        .pt(4)
        .child(
          h_flex()
            .gap(6)
            .child(
              retroButton(
                "inc-focus-term",
                "[ FOCUS TERMINAL ]",
                () => focusRole(inc.agent_id),
                { size: 10.5, px: 7, py: 3 },
              ),
            )
            .when(Boolean(inc.task_id), (tEl) =>
              tEl.child(
                retroButton(
                  "inc-open-task",
                  `[ OPEN TASK ${inc.task_id} ]`,
                  () => host.openTaskDetail?.(inc.task_id),
                  { size: 10.5, px: 7, py: 3 },
                ),
              ),
            ),
        )
        .child(
          h_flex()
            .gap(6)
            .child(
              retroButton(
                "inc-escalate",
                "[ ESCALATE ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    const r = await escalateIncidentAction(inc.incident_id);
                    host.incBanner = {
                      ok: r.ok,
                      text: r.ok ? "Incident escalated to Product Owner." : r.error,
                    };
                    cx.notify();
                  });
                },
                { size: 10.5, px: 7, py: 3, danger: true },
              ),
            )
            .child(
              retroButton(
                "inc-recover",
                "[ RUN RECOVERY ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    const r = await executeIncidentRecoveryAction(inc.incident_id, { authorized: false });
                    host.incBanner = {
                      ok: Boolean(r.ok && r.succeeded),
                      text: r.pendingApproval
                        ? "Approval request created in Approval Center."
                        : r.outcome || r.error || "Recovery executed.",
                    };
                    cx.notify();
                  });
                },
                { active: true, size: 10.5, px: 7, py: 3 },
              ),
            ),
        ),
    );
}
