// MVP 13 — Agent Performance & Usage Analytics Modal (`part: "analytics"`).
// Preserves Soft Retro Terminal aesthetic (13px monospace, 0px corners, muted palette).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay } from "herdr";
import { C, sectionBadge, retroButton,
  uiTextSize,
  chalkBorderOr,
} from "./ui.js";
import {
  matchesWorkspaceScope,
  computeAgentPerformance,
  computeTaskAnalytics,
  computeKnowledgeEffectiveness,
  computeDetailedOrchestrationMetrics,
  generateAdvisoryRecommendations,
  exportAnalyticsJson,
} from "./analytics-service.js";
import { summarizeSecurityStore } from "./security-center-service.js";
import {
  getActiveWorkspace,
  getActiveProjectRoles,
  getTasksStore,
  getHealthStore,
  getApprovalsStore,
  getMessagesStore,
  getSchedulerStore,
  getLearningStore,
  getSkillsStore,
  getSecurityStore,
  getAnalyticsStore,
} from "./controller.js";

export function renderAnalyticsModal(host, overlayId) {
  const ws = getActiveWorkspace();
  const project = ws?.name ?? "default";
  const wsId = ws?.workspace_id ?? project;
  const roles = getActiveProjectRoles({ projectId: project }).filter((r) => r.enabled && !r.archived);
  const tasks = getTasksStore().tasks ?? [];
  const incidents = getHealthStore().incidents ?? [];
  const approvals = getApprovalsStore().approvals ?? [];
  const learning = getLearningStore();
  const skills = getSkillsStore().skills ?? [];
  const secSummary = summarizeSecurityStore(getSecurityStore(), wsId);
  const anaStore = getAnalyticsStore();

  const agentPerf = computeAgentPerformance({ roles, tasks, incidents, approvals, workspaceId: wsId, projectId: project });
  const taskStats = computeTaskAnalytics({ tasks, rejections: learning.rejections, workspaceId: wsId, projectId: project });
  const knEff = computeKnowledgeEffectiveness({ skills, manifests: learning.manifests, workspaceId: wsId, projectId: project });
  const orchMetrics = computeDetailedOrchestrationMetrics({
    tasks,
    approvals,
    messages: getMessagesStore().messages ?? [],
    queueEntries: getSchedulerStore().queue ?? [],
    workspaceId: wsId,
    projectId: project,
  });
  const scopedUsageEvents = (anaStore.providerUsageEvents ?? []).filter((ev) =>
    matchesWorkspaceScope(ev, wsId, project),
  );
  const recs = generateAdvisoryRecommendations({ agentPerf, taskStats, securitySummary: secSummary });
  const tab = host.anaTab ?? "agents";

  return v_flex()
    .id("itcc-analytics")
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
        .child(sectionBadge(`ANALYTICS — ${ws?.name ?? project}`))
        .child(
          h_flex()
            .gap(6)
            .child(
              retroButton(
                "ana-export",
                "[ EXPORT JSON ]",
                (_e, cx) => {
                  const json = exportAnalyticsJson({ agentPerf, taskStats, knEff });
                  host.anaBanner = `Exported analytics snapshot (${json.length} chars) to memory buffer.`;
                  cx.notify();
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .when(Boolean(overlayId), (el) =>
              el.child(retroButton("ana-close", "[ ESC / CLOSE ]", () => closeOverlay(overlayId), { size: 10.5 })),
            ),
        ),
    )
    .when(Boolean(host.anaBanner), (el) =>
      el.child(div().p(6).bg(C.card).border_1().border_color(C.sage).text_size(uiTextSize(11)).text_color(C.green).child(host.anaBanner)),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .gap(6)
        .children(
          [
            { id: "agents", label: "[ AGENT PERFORMANCE ]" },
            { id: "tasks", label: "[ TASK & KNOWLEDGE ]" },
            { id: "providers", label: "[ PROVIDER USAGE ]" },
          ].map((t) =>
            retroButton(
              `anatab-${t.id}`,
              t.label,
              (_e, cx) => {
                host.anaTab = t.id;
                cx.notify();
              },
              { active: tab === t.id, size: 10.5, px: 7, py: 2 },
            ),
          ),
        ),
    )
    .when(tab === "agents", (el) =>
      el.child(
        v_flex()
          .id("ana-agents-scroll")
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(6)
          .overflow_y_scrollbar()
          .children(
            agentPerf.map((a) =>
              v_flex()
                .id(`anap-${a.agent_id}`)
                .w_full()
                .p(8)
                .gap(3)
                .bg(C.card)
                .when(true, chalkBorderOr(C.borderInner))
                .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.text).child(a.name))
                .child(
                  div()
                    .text_size(uiTextSize(10.5))
                    .text_color(C.muted)
                    .child(
                      `Assigned: ${a.assigned} | Done: ${a.completed} | Blocked: ${a.blocked} | Revs: ${a.revisions} | Incidents: ${a.recovery_incidents} | Work: ${Math.round(a.active_working_ms / 1000)}s | PO Wait: ${Math.round(a.approval_waiting_ms / 1000)}s`,
                    ),
                ),
            ),
          ),
      ),
    )
    .when(tab === "tasks", (el) =>
      el
        .child(
          h_flex()
            .w_full()
            .gap(8)
            .children(
              [
                { label: "COMPLETION", value: `${taskStats.completion_rate}%` },
                { label: "1ST-PASS QA", value: `${taskStats.first_pass_qa_rate}%` },
                { label: "AVG REVS", value: String(taskStats.avg_revisions) },
                { label: "SKILL DELIVERIES", value: String(knEff.skill_deliveries) },
              ].map((st) =>
                v_flex()
                  .flex_1()
                  .p(8)
                  .gap(2)
                  .bg(C.card)
                  .when(true, chalkBorderOr(C.borderInner))
                  .child(div().text_size(uiTextSize(10)).text_color(C.muted).child(st.label))
                  .child(div().text_size(uiTextSize(16)).font_semibold().text_color(C.green).child(st.value)),
              ),
            ),
        )
        .child(
          v_flex()
            .w_full()
            .p(8)
            .gap(4)
            .bg(C.card)
            .when(true, chalkBorderOr(C.borderInner))
            .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.sage).child("ORCHESTRATION EFFICIENCY BREAKDOWN"))
            .children(
              [
                ["Total Task Duration", orchMetrics.total_task_duration],
                ["Implementation Duration", orchMetrics.implementation_duration],
                ["AI Coordination Overhead", orchMetrics.coordination_overhead],
                ["Queue Waiting", orchMetrics.queue_waiting],
                ["QA Duration", orchMetrics.qa_duration],
                ["Provider Permission Wait", orchMetrics.provider_permission_waiting],
                ["PO Approval Wait", orchMetrics.po_approval_waiting],
                ["Inter-Agent Messages", orchMetrics.inter_agent_message_count],
              ].map(([label, m]) => {
                const valText =
                  m?.value !== undefined
                    ? `${m.value} (${m.source})`
                    : m?.value_ms !== null && m?.value_ms !== undefined
                      ? `${Math.round(m.value_ms / 1000)}s (${m.source})`
                      : "Unavailable";
                return h_flex()
                  .w_full()
                  .justify_between()
                  .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child(label))
                  .child(div().text_size(uiTextSize(10.5)).text_color(valText === "Unavailable" ? C.dim : C.text).child(valText));
              }),
            ),
        )
        .child(
          v_flex()
            .flex_1()
            .p(10)
            .gap(6)
            .bg(C.card)
            .when(true, chalkBorderOr(C.borderInner))
            .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.amber).child("ADVISORY RECOMMENDATIONS"))
            .when(recs.length === 0, (eEl) => eEl.child(div().text_size(uiTextSize(11)).text_color(C.muted).child("No bottleneck or failure advisories.")))
            .children(recs.map((r) => div().text_size(uiTextSize(11)).text_color(C.text).child(`• ${r.message}`))),
        ),
    )
    .when(tab === "providers", (el) =>
      el.child(
        v_flex()
          .flex_1()
          .p(10)
          .gap(6)
          .bg(C.card)
          .when(true, chalkBorderOr(C.borderInner))
          .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child("PROVIDER USAGE & TOKEN TELEMETRY"))
          .child(
            div()
              .text_size(uiTextSize(11))
              .text_color(C.muted)
              .child(
                scopedUsageEvents.length > 0
                  ? `Recorded ${scopedUsageEvents.length} usage event(s).`
                  : "Unavailable — connected provider CLI runtimes do not expose token/billing telemetry to Herdr.",
              ),
          ),
      ),
    );
}
