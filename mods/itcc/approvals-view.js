// MVP 4 — Central Approval Center UI (Soft Retro Terminal + Pixel Comic).
// Displays pending approvals prominently, distinguishes Platform Workflow vs Provider
// Permission vs Task Result approvals, provides Approve / Reject / Request Changes /
// Open Task / Open Agent / Focus Terminal actions, and preserves full approval history.

import { div } from "gpui-kit";
import { v_flex, h_flex, Textarea } from "gpui-base";
import { shared, setShared } from "herdr";
import { C, sectionBadge, retroButton, pixelAvatar, panelBox, mockTag } from "./ui.js";
import { formatActivityTime } from "./activity.js";
import {
  APPROVAL_CATEGORIES,
  APPROVAL_STATES,
  GOVERNANCE_TYPES,
  filterApprovals,
  getPendingApprovalCount,
} from "./approval-service.js";
import {
  getApprovalsStore,
  getTasksStore,
  getWorklogStore,
  getChangesStore,
  getBuildTestStore,
  getActiveProjectTeam,
  getLiveRuntime,
  decideCentralApprovalAction,
  focusRole,
} from "./controller.js";

function governanceBadge(govType) {
  const map = {
    [GOVERNANCE_TYPES.PLATFORM_WORKFLOW]: { label: "PLATFORM WORKFLOW", color: C.purple },
    [GOVERNANCE_TYPES.PROVIDER_PERMISSION]: { label: "PROVIDER PERMISSION", color: C.amber },
    [GOVERNANCE_TYPES.TASK_RESULT]: { label: "TASK RESULT", color: C.green },
  };
  const info = map[govType] ?? { label: "APPROVAL", color: C.slate };
  return div()
    .px(5)
    .py(1)
    .bg(C.bg)
    .border_1()
    .border_color(info.color)
    .text_size(9.5)
    .font_semibold()
    .text_color(info.color)
    .child(info.label);
}

function riskBadge(risk) {
  const colors = {
    critical: C.red,
    high: C.red,
    medium: C.amber,
    low: C.green,
  };
  const color = colors[risk] ?? C.slate;
  return div()
    .text_size(10)
    .font_semibold()
    .text_color(color)
    .child(`RISK:${String(risk ?? "low").toUpperCase()}`);
}

function approvalStatusColor(status) {
  if (status === APPROVAL_STATES.PENDING) return C.amber;
  if (status === APPROVAL_STATES.APPROVED || status === APPROVAL_STATES.EXECUTED) return C.green;
  if (status === APPROVAL_STATES.REJECTED || status === APPROVAL_STATES.FAILED) return C.red;
  return C.slate;
}

export function renderApprovalsView(host, project) {
  const aprStore = getApprovalsStore();
  const team = getActiveProjectTeam(project);
  const roles = team.roles ?? [];
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const runtime = getLiveRuntime();

  // Honor deep-link from Right Sidebar [ REVIEW ] or Notification Center [ APPROVAL ].
  const deepAprId = shared("itcc.selectedApprovalId");
  if (deepAprId) {
    host.selectedApprovalId = deepAprId;
    host.confirmRejectId = null;
    setShared("itcc.selectedApprovalId", null);
  }

  const f = host.approvalFilters ?? {
    project_id: "all",
    agent_id: "all",
    category: "all",
    status: "all",
    date: "all",
  };

  const filtered = filterApprovals(aprStore.approvals, f);
  const pendingList = filtered.filter((a) => a.status === APPROVAL_STATES.PENDING);
  const historyList = filtered.filter((a) => a.status !== APPROVAL_STATES.PENDING);
  const pendingCount = getPendingApprovalCount(aprStore);

  const selected =
    filtered.find((a) => a.approval_id === host.selectedApprovalId) ??
    pendingList[0] ??
    historyList[0] ??
    null;

  const projectOpts = [
    "all",
    project,
    ...new Set(aprStore.approvals.map((a) => a.project_id).filter((p) => p && p !== project)),
  ];
  const agentOpts = ["all", ...roles.map((r) => r.id)];
  const catOpts = ["all", ...APPROVAL_CATEGORIES];
  const statusOpts = ["all", ...Object.values(APPROVAL_STATES)];

  const cycleFilter = (key, values) => {
    const idx = values.indexOf(f[key]);
    host.approvalFilters = { ...f, [key]: values[(idx + 1) % values.length] };
  };

  const renderCard = (apr) => {
    const role = roleById.get(apr.requesting_agent_id);
    const isSel = selected?.approval_id === apr.approval_id;
    return v_flex()
      .id(`apr-card-${apr.approval_id}`)
      .w_full()
      .p(8)
      .gap(4)
      .bg(isSel ? C.hover : C.card)
      .border_1()
      .border_color(
        isSel
          ? C.sage
          : apr.status === APPROVAL_STATES.PENDING
            ? C.amber
            : C.borderInner,
      )
      .cursor_pointer()
      .hover((s) => s.bg(C.hover))
      .on_click((_e, cx) => {
        host.selectedApprovalId = apr.approval_id;
        host.approvalBanner = null;
        cx.notify();
      })
      .child(
        h_flex()
          .w_full()
          .items_center()
          .justify_between()
          .child(
            h_flex()
              .items_center()
              .gap(6)
              .child(pixelAvatar(role?.avatar ?? "tech-leader", 18, 18))
              .child(
                div()
                  .text_size(11.5)
                  .font_semibold()
                  .text_color(C.text)
                  .child(apr.title.length > 26 ? `${apr.title.slice(0, 25)}…` : apr.title),
              ),
          )
          .child(
            div()
              .text_size(10)
              .font_semibold()
              .text_color(approvalStatusColor(apr.status))
              .child(apr.status.toUpperCase()),
          ),
      )
      .child(
        h_flex()
          .w_full()
          .items_center()
          .justify_between()
          .child(governanceBadge(apr.governance_type))
          .child(riskBadge(apr.risk_level)),
      )
      .child(
        div()
          .text_size(10.5)
          .text_color(C.dim)
          .child(
            `${role?.name ?? apr.requesting_agent_id}${apr.task_id ? ` • ${apr.task_id}` : ""} • ${formatActivityTime(apr.created_at)}`,
          ),
      );
  };

  return panelBox("itcc-approvals")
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
            .child(sectionBadge("APPROVAL CENTER"))
            .child(div().text_size(12).text_color(C.amber).child(`— ${pendingCount} pending`)),
        )
        .child(mockTag("HUMAN AUTHORITY")),
    )
    .when(Boolean(host.approvalBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .px(8)
          .py(5)
          .bg(C.bg)
          .border_1()
          .border_color(host.approvalBanner.ok ? C.green : C.red)
          .text_size(11.5)
          .text_color(host.approvalBanner.ok ? C.green : C.red)
          .child(host.approvalBanner.text),
      ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .items_center()
        .gap(6)
        .child(
          retroButton(
            "apf-proj",
            `Proj: ${f.project_id}`,
            (_e, cx) => {
              cycleFilter("project_id", projectOpts);
              cx.notify();
            },
            { size: 10.5, px: 7, py: 2 },
          ),
        )
        .child(
          retroButton(
            "apf-agent",
            `Agent: ${f.agent_id}`,
            (_e, cx) => {
              cycleFilter("agent_id", agentOpts);
              cx.notify();
            },
            { size: 10.5, px: 7, py: 2 },
          ),
        )
        .child(
          retroButton(
            "apf-cat",
            `Cat: ${f.category}`,
            (_e, cx) => {
              cycleFilter("category", catOpts);
              cx.notify();
            },
            { size: 10.5, px: 7, py: 2 },
          ),
        )
        .child(
          retroButton(
            "apf-status",
            `Status: ${f.status}`,
            (_e, cx) => {
              cycleFilter("status", statusOpts);
              cx.notify();
            },
            { size: 10.5, px: 7, py: 2 },
          ),
        )
        .child(
          retroButton(
            "apf-date",
            `Date: ${f.date}`,
            (_e, cx) => {
              cycleFilter("date", ["all", "today"]);
              cx.notify();
            },
            { size: 10.5, px: 7, py: 2 },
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
          // Left: Pending + History list
          v_flex()
            .id("apr-list-scroll")
            .w(290)
            .flex_none()
            .h_full()
            .gap(6)
            .overflow_y_scrollbar()
            .child(
              div()
                .text_size(10.5)
                .font_semibold()
                .text_color(C.amber)
                .child(`PENDING (${pendingList.length})`),
            )
            .when(pendingList.length === 0, (el) =>
              el.child(
                div()
                  .w_full()
                  .p(8)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.borderInner)
                  .text_size(11)
                  .text_color(C.muted)
                  .child("No pending approval requests."),
              ),
            )
            .children(pendingList.map(renderCard))
            .child(
              div()
                .pt(6)
                .text_size(10.5)
                .font_semibold()
                .text_color(C.muted)
                .child(`HISTORY (${historyList.length})`),
            )
            .children(historyList.map(renderCard)),
        )
        .child(
          // Right: Selected approval detail & decision controls
          v_flex()
            .id("apr-detail-scroll")
            .flex_1()
            .min_w(0)
            .h_full()
            .p(10)
            .gap(8)
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .overflow_y_scrollbar()
            .when(!selected, (el) =>
              el.child(
                div()
                  .text_size(12)
                  .text_color(C.muted)
                  .child("Select an approval request to inspect scope, evidence, and decision controls."),
              ),
            )
            .when(Boolean(selected), (el) => {
              const role = roleById.get(selected.requesting_agent_id);
              const rt = runtime[selected.requesting_agent_id] ?? null;
              const isPending = selected.status === APPROVAL_STATES.PENDING;
              const linkedTask = selected.task_id
                ? (getTasksStore().tasks ?? []).find((t) => t.task_id === selected.task_id) ?? null
                : null;
              const linkedWork = selected.task_id
                ? (getWorklogStore().workItems ?? []).find((w) => w.task_id === selected.task_id) ?? null
                : null;
              const linkedChanges = selected.task_id
                ? (getChangesStore().changes ?? []).filter((c) => c.task_id === selected.task_id)
                : [];
              const linkedExecs = selected.task_id
                ? (getBuildTestStore().executions ?? []).filter((e) => e.task_id === selected.task_id)
                : [];
              const revisionNum =
                selected.implementation_revision ??
                (linkedTask ? (linkedTask.revision_history?.length ?? 0) + 1 : null);
              return el
                .child(
                  h_flex()
                    .w_full()
                    .items_center()
                    .justify_between()
                    .child(
                      h_flex()
                        .items_center()
                        .gap(8)
                        .child(pixelAvatar(role?.avatar ?? "tech-leader", 24, 24))
                        .child(
                          v_flex()
                            .gap(2)
                            .child(div().text_size(13).font_semibold().text_color(C.text).child(selected.title))
                            .child(
                              h_flex()
                                .items_center()
                                .gap(6)
                                .child(governanceBadge(selected.governance_type))
                                .child(riskBadge(selected.risk_level))
                                .child(
                                  div()
                                    .text_size(10)
                                    .font_semibold()
                                    .text_color(approvalStatusColor(selected.status))
                                    .child(selected.status.toUpperCase()),
                                ),
                            ),
                        ),
                    ),
                )
                .child(
                  v_flex()
                    .w_full()
                    .p(8)
                    .gap(4)
                    .bg(C.bg)
                    .border_1()
                    .border_color(C.borderInner)
                    .child(
                      div()
                        .text_size(11)
                        .text_color(C.muted)
                        .child(
                          `ID: ${selected.approval_id} • Project: ${selected.project_id} • Category: ${selected.category}`,
                        ),
                    )
                    .child(
                      div()
                        .text_size(11)
                        .text_color(C.muted)
                        .child(
                          `Agent: ${role?.name ?? selected.requesting_agent_id} • Session: ${selected.session_id ?? "none"} • Task: ${selected.task_id ?? "none"}`,
                        ),
                    )
                    .child(
                      div()
                        .text_size(11)
                        .text_color(C.muted)
                        .child(
                          `Scope: ${selected.requested_scope} • Requested: ${formatActivityTime(selected.created_at)} • Fingerprint: ${selected.action_fingerprint}`,
                        ),
                    )
                    .when(Boolean(selected.input_kind), (kEl) =>
                      kEl.child(
                        div()
                          .text_size(11)
                          .text_color(C.amber)
                          .child(`Input Classification: ${selected.input_kind}`),
                      ),
                    ),
                )
                .child(
                  v_flex()
                    .w_full()
                    .gap(3)
                    .child(div().text_size(10.5).font_semibold().text_color(C.muted).child("REQUESTED ACTION"))
                    .child(div().text_size(12).text_color(C.text).child(selected.requested_action || selected.description || "—")),
                )
                .when(Boolean(linkedTask), (tEl) =>
                  tEl.child(
                    v_flex()
                      .w_full()
                      .p(8)
                      .gap(4)
                      .bg(C.bg)
                      .border_1()
                      .border_color(C.borderInner)
                      .child(
                        h_flex()
                          .w_full()
                          .items_center()
                          .justify_between()
                          .child(
                            div()
                              .text_size(10.5)
                              .font_semibold()
                              .text_color(C.green)
                              .child(
                                `TASK CONTEXT: ${linkedTask.task_id}${revisionNum ? ` • Revision #${revisionNum}` : ""} • Status: ${linkedTask.status}`,
                              ),
                          )
                          .child(
                            div()
                              .text_size(10)
                              .text_color(C.muted)
                              .child(`QA: ${linkedTask.review_status ?? "none"}`),
                          ),
                      )
                      .when(Boolean(linkedTask.description), (dEl) =>
                        dEl.child(
                          div()
                            .text_size(11)
                            .text_color(C.text)
                            .child(`Requirement: ${linkedTask.description.slice(0, 260)}`),
                        ),
                      )
                      .when((linkedTask.acceptance_criteria ?? []).length > 0, (acEl) =>
                        acEl.child(
                          div()
                            .text_size(10.5)
                            .text_color(C.muted)
                            .child(
                              `Acceptance Criteria: ${linkedTask.acceptance_criteria.join(" | ").slice(0, 240)}`,
                            ),
                        ),
                      )
                      .when(Boolean(linkedTask.execution_result), (exEl) =>
                        exEl.child(
                          div()
                            .text_size(10.5)
                            .text_color(C.green)
                            .child(`Implementation: ${linkedTask.execution_result.slice(0, 220)}`),
                        ),
                      )
                      .when(Boolean(linkedTask.review_result), (rvEl) =>
                        rvEl.child(
                          div()
                            .text_size(10.5)
                            .text_color(C.purple)
                            .child(`QA Review: ${linkedTask.review_result.slice(0, 220)}`),
                        ),
                      )
                      .child(
                        div()
                          .text_size(10)
                          .text_color(C.dim)
                          .child(
                            `Changes: ${linkedChanges.length} file(s) • Build/Test runs: ${linkedExecs.length}${linkedWork ? ` • Work History: ${linkedWork.status} (${(linkedWork.actions ?? []).length} actions)` : ""}`,
                          ),
                      ),
                  ),
                )
                .when(Boolean(selected.command_details), (cEl) =>
                  cEl.child(
                    v_flex()
                      .w_full()
                      .gap(3)
                      .child(div().text_size(10.5).font_semibold().text_color(C.muted).child("COMMAND / OPERATION DETAILS"))
                      .child(
                        div()
                          .p(6)
                          .bg(C.bg)
                          .border_1()
                          .border_color(C.borderInner)
                          .text_size(11.5)
                          .text_color(C.amber)
                          .child(selected.command_details),
                      ),
                  ),
                )
                .when(selected.affected_resources.length > 0, (rEl) =>
                  rEl.child(
                    div()
                      .text_size(11)
                      .text_color(C.muted)
                      .child(`Affected resources: ${selected.affected_resources.join(", ")}`),
                  ),
                )
                .when(Boolean(selected.source_evidence), (eEl) =>
                  eEl.child(
                    div()
                      .text_size(11)
                      .text_color(C.dim)
                      .child(`Evidence: ${selected.source_evidence}`),
                  ),
                )
                .when(selected.native_handoff_required && isPending, (hEl) =>
                  hEl.child(
                    div()
                      .p(8)
                      .bg(C.bg)
                      .border_1()
                      .border_color(C.amber)
                      .text_size(11)
                      .text_color(C.amber)
                      .child(
                        "Provider-managed permission prompt: ITCC will NOT inject Enter/Yes into the terminal. Click [ FOCUS TERMINAL ] to respond safely inside the native provider UI, or record your decision below.",
                      ),
                  ),
                )
                .when(!isPending, (dEl) =>
                  dEl.child(
                    v_flex()
                      .w_full()
                      .p(8)
                      .gap(3)
                      .bg(C.bg)
                      .border_1()
                      .border_color(C.borderInner)
                      .child(
                        div()
                          .text_size(11.5)
                          .font_semibold()
                          .text_color(approvalStatusColor(selected.status))
                          .child(
                            `Decision: ${selected.decision ?? selected.status} by ${selected.decision_maker ?? "system"} (${formatActivityTime(selected.decision_at)})`,
                          ),
                      )
                      .child(
                        div()
                          .text_size(11)
                          .text_color(C.muted)
                          .child(`Execution outcome: ${selected.execution_outcome}${selected.execution_notes ? ` — ${selected.execution_notes}` : ""}`),
                      )
                      .when(Boolean(selected.decision_feedback), (fEl) =>
                        fEl.child(
                          div()
                            .text_size(11)
                            .text_color(C.text)
                            .child(`Feedback: ${selected.decision_feedback}`),
                        ),
                      ),
                  ),
                )
                .when(isPending, (pEl) =>
                  pEl
                    .child(
                      Textarea.new(host.approvalFeedbackInput)
                        .w_full()
                        .h(68)
                        .px(7)
                        .py(5)
                        .bg(C.bg)
                        .border_1()
                        .border_color(C.borderInner)
                        .text_size(11.5)
                        .text_color(C.text),
                    )
                    .child(
                      h_flex()
                        .w_full()
                        .gap(6)
                        .child(
                          retroButton(
                            `apr-ok-${selected.approval_id}`,
                            "[ APPROVE ]",
                            (_e, cx) => {
                              const fb = host.approvalFeedbackInput?.value?.() ?? "";
                              cx.spawn(async (cx) => {
                                const res = await decideCentralApprovalAction(selected.approval_id, {
                                  decision: APPROVAL_STATES.APPROVED,
                                  feedback: fb,
                                });
                                host.approvalBanner = {
                                  ok: res.ok,
                                  text: res.ok
                                    ? `Approved ${selected.approval_id} (outcome: ${res.approval.execution_outcome}).`
                                    : res.error,
                                };
                                if (res.ok) host.approvalFeedbackInput?.set_value?.("");
                                cx.notify();
                              });
                            },
                            { active: true, size: 11, px: 9, py: 4 },
                          ),
                        )
                        .child(
                          retroButton(
                            `apr-rej-${selected.approval_id}`,
                            host.confirmRejectId === selected.approval_id ? "[ CONFIRM REJECT ]" : "[ REJECT ]",
                            (_e, cx) => {
                              if (host.confirmRejectId !== selected.approval_id) {
                                host.confirmRejectId = selected.approval_id;
                                host.approvalBanner = {
                                  ok: true,
                                  text: `Confirm rejection of ${selected.task_id || selected.approval_id}? Rejection reason above is optional (leave blank if none).`,
                                };
                                cx.notify();
                                return;
                              }
                              const fb = host.approvalFeedbackInput?.value?.() ?? "";
                              cx.spawn(async (cx) => {
                                const res = await decideCentralApprovalAction(selected.approval_id, {
                                  decision: APPROVAL_STATES.REJECTED,
                                  feedback: fb,
                                });
                                host.confirmRejectId = null;
                                host.approvalBanner = {
                                  ok: res.ok,
                                  text: res.ok
                                    ? `Rejected ${selected.approval_id}${fb.trim() ? "" : " (no reason supplied)"}. Action prevented.`
                                    : res.error,
                                };
                                if (res.ok) host.approvalFeedbackInput?.set_value?.("");
                                cx.notify();
                              });
                            },
                            { size: 11, px: 9, py: 4 },
                          ),
                        )
                        .when(host.confirmRejectId === selected.approval_id, (cEl) =>
                          cEl.child(
                            retroButton(
                              `apr-rej-cancel-${selected.approval_id}`,
                              "[ CANCEL ]",
                              (_e, cx) => {
                                host.confirmRejectId = null;
                                host.approvalBanner = null;
                                cx.notify();
                              },
                              { size: 11, px: 7, py: 4 },
                            ),
                          ),
                        )
                        .child(
                          retroButton(
                            `apr-chg-${selected.approval_id}`,
                            "[ REQ CHANGES ]",
                            (_e, cx) => {
                              const fb = host.approvalFeedbackInput?.value?.() ?? "";
                              cx.spawn(async (cx) => {
                                const res = await decideCentralApprovalAction(selected.approval_id, {
                                  decision: APPROVAL_STATES.CHANGES_REQUESTED,
                                  feedback: fb,
                                });
                                host.approvalBanner = {
                                  ok: res.ok,
                                  text: res.ok
                                    ? `Requested changes on ${selected.approval_id}.`
                                    : res.error,
                                };
                                if (res.ok) host.approvalFeedbackInput?.set_value?.("");
                                cx.notify();
                              });
                            },
                            { size: 11, px: 9, py: 4 },
                          ),
                        ),
                    ),
                )
                .child(
                  h_flex()
                    .w_full()
                    .pt(4)
                    .border_t_1()
                    .border_color(C.borderInner)
                    .gap(6)
                    .when(Boolean(selected.task_id), (b) =>
                      b
                        .child(
                          retroButton(
                            "apr-open-task",
                            "[ OPEN TASK ]",
                            () => host.openTaskDetail(selected.task_id),
                            { size: 10.5, px: 7, py: 3 },
                          ),
                        )
                        .child(
                          retroButton(
                            "apr-view-changes",
                            "[ VIEW CHANGES ]",
                            () => setShared("itcc.nav", "changes"),
                            { size: 10.5, px: 7, py: 3 },
                          ),
                        )
                        .child(
                          retroButton(
                            "apr-view-tests",
                            "[ VIEW TESTS ]",
                            () => setShared("itcc.nav", "build-test"),
                            { size: 10.5, px: 7, py: 3 },
                          ),
                        ),
                    )
                    .child(
                      retroButton(
                        "apr-open-agent",
                        "[ OPEN AGENT ]",
                        () => host.openDetail(selected.requesting_agent_id, "overview"),
                        { size: 10.5, px: 7, py: 3 },
                      ),
                    )
                    .when(Boolean(rt?.sessionId), (b) =>
                      b.child(
                        retroButton(
                          "apr-focus-term",
                          "[ FOCUS TERMINAL ]",
                          () => focusRole(selected.requesting_agent_id),
                          { active: Boolean(selected.native_handoff_required && isPending), size: 10.5, px: 7, py: 3 },
                        ),
                      ),
                    ),
                );
            }),
        ),
    );
}
