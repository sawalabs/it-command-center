// MVP 14 — Recovery Center & Checkpoint Timeline Modal (`part: "recovery-center"`).
// Preserves Soft Retro Terminal aesthetic (13px monospace, 0px corners, muted palette).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay } from "herdr";
import { C, sectionBadge, retroButton,
  uiTextSize,
  chalkBorderOr,
} from "./ui.js";
import { formatActivityTime } from "./activity.js";
import { previewCheckpointRestoration } from "./checkpoint-service.js";
import { ACTIVE_INCIDENT_STATES } from "./health-service.js";
import {
  getActiveWorkspace,
  getCheckpointStore,
  getTasksStore,
  getHealthStore,
  getLiveGitSnapshot,
  createCheckpointForTaskAction,
  executeIncidentRecoveryAction,
} from "./controller.js";

export function renderRecoveryCenterModal(host, overlayId) {
  const ws = getActiveWorkspace();
  const project = ws?.name ?? "default";
  const wsId = ws?.workspace_id ?? project;
  const ckStore = getCheckpointStore();
  const tasks = (getTasksStore().tasks ?? []).filter((t) => t.project_id === project && !t.archived);
  const activeIncidents = (getHealthStore().incidents ?? []).filter(
    (i) => i.workspace_id === wsId && ACTIVE_INCIDENT_STATES.has(i.state),
  );
  const checkpoints = (ckStore.checkpoints ?? []).filter((c) => c.workspace_id === wsId);
  const gitSnap = getLiveGitSnapshot(project);
  const changedFiles = [
    ...(gitSnap?.status?.staged ?? []),
    ...(gitSnap?.status?.unstaged ?? []),
    ...(gitSnap?.status?.untracked ?? []),
  ]
    .map((f) => (typeof f === "string" ? f : f?.path ?? f?.file ?? ""))
    .filter(Boolean);
  const selectedCk = checkpoints.find((c) => c.checkpoint_id === host.selectedCheckpointId) ?? checkpoints[0] ?? null;
  const preview = selectedCk ? previewCheckpointRestoration(selectedCk, { currentChangedFiles: changedFiles }) : null;

  return v_flex()
    .id("itcc-recovery-center")
    .size_full()
    .p(14)
    .gap(10)
    .bg(C.panel)
    .when(true, chalkBorderOr(C.border))
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .items_center()
        .justify_between()
        .border_b_1()
        .border_color(C.borderInner)
        .pb(8)
        .child(sectionBadge(`RECOVERY & CHECKPOINTS — ${project}`))
        .child(
          h_flex()
            .gap(6)
            .when(tasks.length > 0, (bEl) =>
              bEl.child(
                retroButton(
                  "rc-snap-btn",
                  "[ + SNAPSHOT ACTIVE TASK ]",
                  (_e, cx) => {
                    const target = tasks.find((t) => t.status === "in_progress") ?? tasks[0];
                    cx.spawn(async (cx) => {
                      const r = await createCheckpointForTaskAction(target.task_id, "significant_work");
                      host.rcBanner = r.ok ? `Checkpoint ${r.checkpoint.checkpoint_id} saved for ${target.task_id}.` : r.error;
                      cx.notify();
                    });
                  },
                  { active: true, size: 10.5, px: 7, py: 2 },
                ),
              ),
            )
            .when(Boolean(overlayId), (el) =>
              el.child(retroButton("rc-close", "[ ESC / CLOSE ]", () => closeOverlay(overlayId), { size: 10.5 })),
            )
            .child(
              retroButton("rc-watchdog-btn", "[ TASK WATCHDOG ]", () => {
                host.openWatchdog?.();
              }, { size: 10.5, px: 7, py: 2 }),
            ),
        ),
    )
    .when(Boolean(host.rcBanner), (el) =>
      el.child(div().p(6).bg(C.card).border_1().border_color(C.sage).text_size(uiTextSize(11)).text_color(C.green).child(host.rcBanner)),
    )
    .child(
      h_flex()
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(10)
        .child(
          v_flex()
            .id("rc-ck-scroll")
            .w(320)
            .flex_none()
            .h_full()
            .gap(6)
            .overflow_y_scrollbar()
            .when(checkpoints.length === 0, (eEl) =>
              eEl.child(div().p(10).bg(C.card).text_size(uiTextSize(11)).text_color(C.muted).child("No checkpoints recorded yet.")),
            )
            .children(
              checkpoints.map((c) =>
                v_flex()
                  .id(`ck-${c.checkpoint_id}`)
                  .w_full()
                  .p(8)
                  .gap(2)
                  .bg(c.checkpoint_id === selectedCk?.checkpoint_id ? C.hover : C.card)
                  .when(true, chalkBorderOr(c.checkpoint_id === selectedCk?.checkpoint_id ? C.sage : C.borderInner))
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    host.selectedCheckpointId = c.checkpoint_id;
                    cx.notify();
                  })
                  .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.text).child(`${c.task_id} • ${c.event_type}`))
                  .child(div().text_size(uiTextSize(10)).text_color(C.muted).child(`agent: ${c.agent_id ?? "none"} | ${formatActivityTime(c.created_at)}`)),
              ),
            ),
        )
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .h_full()
            .p(10)
            .gap(8)
            .bg(C.card)
            .when(true, chalkBorderOr(C.borderInner))
            .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.amber).child(`INTERRUPTED / ACTIVE INCIDENTS (${activeIncidents.length})`))
            .children(
              activeIncidents.slice(0, 4).map((inc) =>
                h_flex()
                  .justify_between()
                  .items_center()
                  .p(6)
                  .bg(C.bg)
                  .when(true, chalkBorderOr(C.borderInner))
                  .child(div().text_size(uiTextSize(10.5)).text_color(C.text).child(`${inc.agent_id}: ${inc.category} (${inc.state})`))
                  .child(
                    retroButton(
                      `rc-rec-${inc.incident_id}`,
                      "[ RECOVER ]",
                      (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const r = await executeIncidentRecoveryAction(inc.incident_id, { authorized: false });
                          host.rcBanner = r.outcome || r.error || "Recovery evaluated.";
                          cx.notify();
                        });
                      },
                      { size: 9.5, px: 5, py: 1 },
                    ),
                  ),
              ),
            )
            .when(Boolean(preview?.ok), (pEl) =>
              pEl
                .child(div().pt(6).text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(`CHECKPOINT PREVIEW: ${preview.checkpoint_id}`))
                .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child(`Checkpoint files: ${preview.checkpoint_files.join(", ") || "none"}`))
                .child(div().text_size(uiTextSize(10.5)).text_color(C.amber).child(`Post-checkpoint uncommitted files (preserved): ${preview.post_checkpoint_files.join(", ") || "none"}`))
                .child(div().text_size(uiTextSize(10)).text_color(C.green).child("Non-destructive preview: user uncommitted changes are preserved.")),
            ),
        ),
    );
}
