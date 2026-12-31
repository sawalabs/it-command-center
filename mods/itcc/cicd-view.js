// MVP 5 — Real CI/CD & DevOps Monitoring UI (Soft Retro Terminal).
// Never substitutes fake passing pipelines: displays live GitHub Actions runs when connected,
// or an explicit disconnected / auth-required state alongside real local workflow/Docker readiness.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { C, STATUS_COLORS, sectionBadge, retroButton, panelBox, mockTag,
  uiTextSize,
} from "./ui.js";
import { formatActivityTime } from "./activity.js";
import {
  getLiveCicdSnapshot,
  getLiveInfraReadiness,
  getTasksStore,
  getApprovalsStore,
  refreshGitAndCicdAction,
  createApprovalRequestAction,
} from "./controller.js";
import { GOVERNANCE_TYPES } from "./approval-service.js";

export function renderCicdView(host, project) {
  const cicd = getLiveCicdSnapshot(project);
  const infra = getLiveInfraReadiness(project);
  const devopsTasks = getTasksStore().tasks.filter(
    (t) =>
      t.project_id === project &&
      !t.archived &&
      (t.assigned_agent === "devops" || t.assigned_agent === "cicd-engineer" || t.task_type === "ops"),
  );
  const deployApprovals = getApprovalsStore().approvals.filter(
    (a) => a.project_id === project && (a.category === "deployment_request" || a.category === "git_operation"),
  );

  return panelBox("itcc-cicd")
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
            .child(sectionBadge("CI/CD & DEVOPS"))
            .child(
              div()
                .text_size(uiTextSize(12))
                .text_color(cicd?.connected ? C.green : C.amber)
                .child(cicd?.connected ? "— GitHub Actions connected" : `— ${cicd?.status ?? "disconnected"}`),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton(
                "cicd-refresh",
                "[ REFRESH ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    await refreshGitAndCicdAction(project);
                    host.cicdBanner = { ok: true, text: "Refreshed CI/CD and local DevOps readiness." };
                    cx.notify();
                  });
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(
              retroButton(
                "cicd-req-deploy",
                "[ REQUEST DEPLOY APPROVAL ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    const res = await createApprovalRequestAction({
                      project_id: project,
                      requesting_agent_id: "devops",
                      category: "deployment_request",
                      governance_type: GOVERNANCE_TYPES.PLATFORM_WORKFLOW,
                      title: `Deployment readiness request (${project})`,
                      description: `Local readiness: ${infra?.readinessSummary ?? "not inspected"}. Production deploy requires explicit Product Owner approval.`,
                      requested_action: `Authorize deployment preparation for ${project}`,
                      requested_scope: project,
                      risk_level: "high",
                      source_evidence: `cicd:${project}`,
                    });
                    host.cicdBanner = {
                      ok: res.ok,
                      text: res.ok
                        ? `Submitted deployment approval ${res.approval.approval_id} to Approval Center. No deployment executed.`
                        : "Could not create deployment approval.",
                    };
                    cx.notify();
                  });
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(mockTag(cicd?.connected ? "LIVE CI/CD" : "LOCAL READY")),
        ),
    )
    .when(Boolean(host.cicdBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.bg)
          .border_1()
          .border_color(host.cicdBanner.ok ? C.green : C.amber)
          .text_size(uiTextSize(11))
          .text_color(host.cicdBanner.ok ? C.green : C.amber)
          .child(host.cicdBanner.text),
      ),
    )
    .child(
      v_flex()
        .id("cicd-main-scroll")
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(8)
        .overflow_y_scrollbar()
        .child(
          // Local DevOps & Infrastructure Readiness card (always real filesystem evidence)
          v_flex()
            .w_full()
            .p(9)
            .gap(4)
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child("LOCAL INFRASTRUCTURE & WORKFLOW READINESS"))
            .child(
              div()
                .text_size(uiTextSize(11))
                .text_color(C.muted)
                .child(infra?.readinessSummary || "Click [ REFRESH ] after linking a repository in Pull Requests."),
            )
            .when((infra?.workflows?.length ?? 0) > 0, (wEl) =>
              wEl.child(div().text_size(uiTextSize(10.5)).text_color(C.green).child(`Workflows: ${infra.workflows.join(", ")}`)),
            )
            .when((infra?.dockerFiles?.length ?? 0) > 0, (dEl) =>
              dEl.child(div().text_size(uiTextSize(10.5)).text_color(C.purple).child(`Docker: ${infra.dockerFiles.join(", ")}`)),
            ),
        )
        .when(!cicd?.connected, (dEl) =>
          dEl.child(
            v_flex()
              .w_full()
              .p(10)
              .gap(4)
              .bg(C.card)
              .border_1()
              .border_color(C.amber)
              .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.amber).child(`REMOTE CI/CD PROVIDER: ${(cicd?.status ?? "disconnected").toUpperCase()}`))
              .child(
                div()
                  .text_size(uiTextSize(11.5))
                  .text_color(C.muted)
                  .child(
                    cicd?.reason ||
                      "No authenticated CI/CD provider connected. ITCC does not substitute fake pipeline results.",
                  ),
              ),
          ),
        )
        .when(Boolean(cicd?.connected) && (cicd?.runs?.length ?? 0) === 0, (eEl) =>
          eEl.child(
            div()
              .w_full()
              .p(10)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .text_size(uiTextSize(11.5))
              .text_color(C.muted)
              .child("Connected to GitHub Actions — no workflow runs recorded yet."),
          ),
        )
        .children(
          (cicd?.runs ?? []).map((run) => {
            const label = run.conclusion || run.status || "unknown";
            const color =
              label === "success"
                ? C.green
                : label === "failure"
                  ? C.red
                  : STATUS_COLORS[label] ?? C.amber;
            return h_flex()
              .id(`gh-run-${run.run_id}`)
              .w_full()
              .p(9)
              .items_center()
              .justify_between()
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .child(
                v_flex()
                  .gap(2)
                  .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.text).child(run.name))
                  .child(
                    div()
                      .text_size(uiTextSize(10.5))
                      .text_color(C.muted)
                      .child(`#${run.run_id} • ${run.branch} (${run.commit_sha}) • ${run.event}`),
                  ),
              )
              .child(
                h_flex()
                  .items_center()
                  .gap(10)
                  .child(div().text_size(uiTextSize(10.5)).text_color(C.dim).child(formatActivityTime(run.updated_at || run.created_at)))
                  .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(color).child(label.toUpperCase())),
              );
          }),
        )
        .when(devopsTasks.length > 0 || deployApprovals.length > 0, (opEl) =>
          opEl.child(
            v_flex()
              .w_full()
              .p(9)
              .gap(4)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .child(
                div()
                  .text_size(uiTextSize(11))
                  .font_semibold()
                  .text_color(C.text)
                  .child(`DEVOPS TASKS (${devopsTasks.length}) & GIT/DEPLOY APPROVALS (${deployApprovals.length})`),
              )
              .children(
                devopsTasks.slice(0, 5).map((t) =>
                  div()
                    .text_size(uiTextSize(11))
                    .text_color(C.muted)
                    .child(`[${t.status.toUpperCase()}] ${t.task_id}: ${t.title} (${t.assigned_agent})`),
                ),
              )
              .children(
                deployApprovals.slice(0, 5).map((a) =>
                  div()
                    .text_size(uiTextSize(11))
                    .text_color(a.status === "pending" ? C.amber : C.muted)
                    .child(`[APR:${a.status.toUpperCase()}] ${a.approval_id}: ${a.title}`),
                ),
              ),
          ),
        ),
    );
}
