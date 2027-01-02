// MVP 11 — Security & Risk Center View (Soft Retro Terminal).
// Sub-tabs: Overview, Findings, Command Audit, System Resources, Policies, Risk History.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { C, sectionBadge, retroButton, panelBox, mockTag,
  uiTextSize,
  chalkBorderOr,
} from "./ui.js";
import { formatActivityTime } from "./activity.js";
import {
  FINDING_SEVERITIES,
  FINDING_STATUSES,
  summarizeSecurityStore,
  resolveEffectiveSecurityPolicy,
} from "./security-center-service.js";
import {
  getActiveWorkspace,
  getSecurityStore,
  getResourceSnapshot,
  runSecurityScanAction,
  transitionFindingStatusAction,
  acceptFindingRiskAction,
  sampleSystemResourcesAction,
  toggleSecurityPolicyFlagAction,
  focusRole,
} from "./controller.js";

function sevColor(sev) {
  if (sev === "critical") return C.red;
  if (sev === "high" || sev === "medium") return C.amber;
  return C.slate;
}

export function renderSecurityView(host, project) {
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? project;
  const secStore = getSecurityStore();
  const resSnap = getResourceSnapshot();
  const tab = host.secTab ?? "overview";
  const sevFilter = host.secSevFilter ?? "all";
  const statusFilter = host.secStatusFilter ?? "all";

  const summary = summarizeSecurityStore(secStore, wsId);
  const policy = resolveEffectiveSecurityPolicy(secStore, { workspaceId: wsId });

  const wsFindings = (secStore.findings ?? []).filter((f) => {
    if (f.workspace_id !== wsId) return false;
    if (sevFilter !== "all" && f.severity !== sevFilter) return false;
    if (statusFilter !== "all" && f.status !== statusFilter) return false;
    return true;
  });

  const wsAudit = (secStore.commandAudit ?? []).filter((a) => a.workspace_id === wsId);
  const wsHistory = (secStore.riskHistory ?? []).filter((h) => h.workspace_id === wsId);

  return panelBox("itcc-security")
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
            .child(sectionBadge("SECURITY & RISK CENTER"))
            .child(div().text_size(uiTextSize(12)).text_color(C.muted).child(`— ${ws?.name ?? project}`)),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton(
                "sec-run-scan",
                host.secScanning ? "[ SCANNING... ]" : "[ RUN WORKSPACE SCAN ]",
                (_e, cx) => {
                  host.secScanning = true;
                  cx.notify();
                  cx.spawn(async (cx) => {
                    try {
                      const r = await runSecurityScanAction();
                      host.secBanner = {
                        ok: r.ok,
                        text: r.ok
                          ? `Scanned ${r.scannedFiles ?? 0} file(s): ${r.addedCount} new, ${r.reopenedCount} reopened.`
                          : r.error || "Scan failed.",
                      };
                    } catch (err) {
                      host.secBanner = { ok: false, text: err?.message || "Scan failed." };
                    } finally {
                      host.secScanning = false;
                      cx.notify();
                    }
                  });
                },
                { active: true, size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(mockTag("REAL RUNTIME & SCANS")),
        ),
    )
    .when(Boolean(host.secBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.bg)
          .when(true, chalkBorderOr(host.secBanner.ok ? C.green : C.amber))
          .text_size(uiTextSize(11))
          .text_color(host.secBanner.ok ? C.green : C.amber)
          .child(host.secBanner.text),
      ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .gap(6)
        .children(
          [
            { id: "overview", label: "[ OVERVIEW ]" },
            { id: "findings", label: `[ FINDINGS (${wsFindings.length}) ]` },
            { id: "audit", label: `[ COMMAND AUDIT (${wsAudit.length}) ]` },
            { id: "resources", label: "[ RESOURCES ]" },
            { id: "policies", label: "[ POLICIES ]" },
            { id: "history", label: `[ RISK HISTORY (${wsHistory.length}) ]` },
          ].map((t) =>
            retroButton(
              `sectab-${t.id}`,
              t.label,
              (_e, cx) => {
                host.secTab = t.id;
                cx.notify();
              },
              { active: tab === t.id, size: 10, px: 7, py: 2 },
            ),
          ),
        ),
    )
    .when(tab === "overview", (el) =>
      el
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .gap(8)
            .children(
              [
                { label: "CRITICAL", value: summary.critical, color: summary.critical > 0 ? C.red : C.muted },
                { label: "HIGH", value: summary.high, color: summary.high > 0 ? C.amber : C.muted },
                { label: "MEDIUM", value: summary.medium, color: summary.medium > 0 ? C.amber : C.muted },
                { label: "LOW", value: summary.low, color: C.slate },
                { label: "RESOLVED", value: summary.resolved, color: C.green },
              ].map((stat) =>
                v_flex()
                  .flex_1()
                  .p(9)
                  .gap(3)
                  .bg(C.card)
                  .when(true, chalkBorderOr(C.borderInner))
                  .child(div().text_size(uiTextSize(10)).text_color(C.muted).child(stat.label))
                  .child(div().text_size(uiTextSize(18)).font_semibold().text_color(stat.color).child(String(stat.value))),
              ),
            ),
        )
        .child(
          v_flex()
            .flex_1()
            .min_h(0)
            .w_full()
            .p(10)
            .gap(6)
            .bg(C.card)
            .when(true, chalkBorderOr(C.borderInner))
            .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child("RECENT SCANS & COVERAGE"))
            .when((secStore.scans ?? []).length === 0, (eEl) =>
              eEl.child(div().text_size(uiTextSize(11)).text_color(C.muted).child("No scans recorded yet. Click [ RUN WORKSPACE SCAN ] to inspect repository files.")),
            )
            .children(
              (secStore.scans ?? []).slice(0, 6).map((sc) =>
                div()
                  .text_size(uiTextSize(11))
                  .text_color(C.muted)
                  .child(`[${formatActivityTime(sc.timestamp)}] ${sc.tool_used || "static"} • ${sc.coverage || ""} • findings: ${sc.finding_count ?? 0}`),
              ),
            ),
        ),
    )
    .when(tab === "findings", (el) =>
      el
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .gap(6)
            .child(
              retroButton(
                "sec-f-sev",
                `Severity: ${sevFilter}`,
                (_e, cx) => {
                  const opts = ["all", ...FINDING_SEVERITIES];
                  host.secSevFilter = opts[(opts.indexOf(sevFilter) + 1) % opts.length];
                  cx.notify();
                },
                { size: 10, px: 6, py: 2 },
              ),
            )
            .child(
              retroButton(
                "sec-f-st",
                `Status: ${statusFilter}`,
                (_e, cx) => {
                  const opts = ["all", ...FINDING_STATUSES];
                  host.secStatusFilter = opts[(opts.indexOf(statusFilter) + 1) % opts.length];
                  cx.notify();
                },
                { size: 10, px: 6, py: 2 },
              ),
            ),
        )
        .child(
          v_flex()
            .id("sec-find-scroll")
            .flex_1()
            .min_h(0)
            .w_full()
            .gap(6)
            .overflow_y_scrollbar()
            .when(wsFindings.length === 0, (eEl) =>
              eEl.child(div().p(10).bg(C.card).text_size(uiTextSize(11.5)).text_color(C.muted).child("No findings matching current filters.")),
            )
            .children(
              wsFindings.map((f) =>
                v_flex()
                  .id(`secf-${f.finding_id}`)
                  .w_full()
                  .p(8)
                  .gap(4)
                  .bg(C.card)
                  .when(true, chalkBorderOr(f.severity === "critical" ? C.red : C.borderInner))
                  .child(
                    h_flex()
                      .justify_between()
                      .items_center()
                      .child(
                        h_flex()
                          .gap(6)
                          .items_center()
                          .child(div().text_size(uiTextSize(10)).font_semibold().text_color(sevColor(f.severity)).child(`[${f.severity.toUpperCase()}]`))
                          .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(f.title))
                          .child(div().text_size(uiTextSize(10)).text_color(C.dim).child(`(${f.confidence} • ${f.status})`)),
                      )
                      .child(
                        h_flex()
                          .gap(4)
                          .when(f.agent_id, (aEl) =>
                            aEl.child(retroButton(`sf-foc-${f.finding_id}`, "[ FOCUS ]", () => focusRole(f.agent_id), { size: 9.5, px: 5, py: 1 })),
                          )
                          .when(f.status !== "false_positive" && f.status !== "resolved", (bEl) =>
                            bEl
                              .child(
                                retroButton(
                                  `sf-fp-${f.finding_id}`,
                                  "[ FALSE POS ]",
                                  (_e, cx) => {
                                    cx.spawn(async (cx) => {
                                      await transitionFindingStatusAction(f.finding_id, "false_positive", { reason: "Marked false positive by Product Owner" });
                                      cx.notify();
                                    });
                                  },
                                  { size: 9.5, px: 5, py: 1 },
                                ),
                              )
                              .child(
                                retroButton(
                                  `sf-acc-${f.finding_id}`,
                                  "[ ACCEPT RISK ]",
                                  (_e, cx) => {
                                    cx.spawn(async (cx) => {
                                      await acceptFindingRiskAction(f.finding_id, "Explicitly accepted by Product Owner");
                                      cx.notify();
                                    });
                                  },
                                  { size: 9.5, px: 5, py: 1 },
                                ),
                              )
                              .child(
                                retroButton(
                                  `sf-res-${f.finding_id}`,
                                  "[ VERIFY & RESOLVE ]",
                                  (_e, cx) => {
                                    cx.spawn(async (cx) => {
                                      const r = await transitionFindingStatusAction(f.finding_id, "resolved", {
                                        verificationEvidence: "Verified remediation in workspace scan",
                                      });
                                      host.secBanner = { ok: r.ok, text: r.ok ? `Resolved ${f.finding_id}.` : r.error };
                                      cx.notify();
                                    });
                                  },
                                  { active: true, size: 9.5, px: 5, py: 1 },
                                ),
                              ),
                          ),
                      ),
                  )
                  .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child(`${f.file ?? "repo"}:${f.line ?? 0}  |  ${f.evidence}`))
                  .child(div().text_size(uiTextSize(10)).text_color(C.dim).child(`Remediation: ${f.remediation}`)),
              ),
            ),
        ),
    )
    .when(tab === "audit", (el) =>
      el.child(
        v_flex()
          .id("sec-aud-scroll")
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(6)
          .overflow_y_scrollbar()
          .when(wsAudit.length === 0, (eEl) =>
            eEl.child(div().p(10).bg(C.card).text_size(uiTextSize(11.5)).text_color(C.muted).child("No audited agent commands recorded in this workspace.")),
          )
          .children(
            wsAudit.map((a) =>
              v_flex()
                .id(`aud-${a.audit_id}`)
                .w_full()
                .p(8)
                .gap(2)
                .bg(C.card)
                .when(true, chalkBorderOr(a.risk_level === "critical" ? C.red : C.borderInner))
                .child(
                  h_flex()
                    .justify_between()
                    .child(div().text_size(uiTextSize(11)).font_semibold().text_color(sevColor(a.risk_level)).child(`[${a.risk_level.toUpperCase()}] ${a.command}`))
                    .child(div().text_size(uiTextSize(10)).text_color(C.dim).child(`${a.enforcement_scope} • ${formatActivityTime(a.timestamp)}`)),
                )
                .child(div().text_size(uiTextSize(10)).text_color(C.muted).child(a.reasons.join(" "))),
            ),
          ),
      ),
    )
    .when(tab === "resources", (el) =>
      el
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .justify_between()
            .items_center()
            .child(div().text_size(uiTextSize(11)).text_color(C.muted).child(`Last sampled: ${resSnap?.sampled_at ? formatActivityTime(resSnap.sampled_at) : "Never"}`))
            .child(
              retroButton(
                "sec-res-sample",
                "[ SAMPLE METRICS ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    await sampleSystemResourcesAction();
                    cx.notify();
                  });
                },
                { active: true, size: 10.5, px: 7, py: 2 },
              ),
            ),
        )
        .child(
          v_flex()
            .flex_1()
            .w_full()
            .gap(6)
            .children(
              [resSnap?.cpu, resSnap?.ram, resSnap?.disk, resSnap?.diskIo, resSnap?.gpu, resSnap?.temperature]
                .filter(Boolean)
                .map((m) =>
                  h_flex()
                    .w_full()
                    .p(8)
                    .justify_between()
                    .items_center()
                    .bg(C.card)
                    .when(true, chalkBorderOr(C.borderInner))
                    .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(m.name))
                    .child(
                      h_flex()
                        .gap(12)
                        .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(m.available ? C.green : C.dim).child(m.display))
                        .child(div().text_size(uiTextSize(10)).text_color(C.muted).child(`source: ${m.source}`)),
                    ),
                ),
            ),
        ),
    )
    .when(tab === "policies", (el) =>
      el.child(
        v_flex()
          .w_full()
          .p(10)
          .gap(8)
          .bg(C.card)
          .when(true, chalkBorderOr(C.borderInner))
          .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child("EFFECTIVE WORKSPACE SECURITY POLICY"))
          .child(
            h_flex()
              .gap(8)
              .child(
                retroButton(
                  "pol-req-rev",
                  `Required Security Review: ${policy.required_security_review ? "ON" : "OFF"}`,
                  (_e, cx) => {
                    cx.spawn(async (cx) => {
                      await toggleSecurityPolicyFlagAction("required_security_review");
                      cx.notify();
                    });
                  },
                  { active: policy.required_security_review, size: 10.5, px: 7, py: 2 },
                ),
              )
              .child(
                retroButton(
                  "pol-dep-aud",
                  `Dependency Audit: ${policy.dependency_audit_required ? "ON" : "OFF"}`,
                  (_e, cx) => {
                    cx.spawn(async (cx) => {
                      await toggleSecurityPolicyFlagAction("dependency_audit_required");
                      cx.notify();
                    });
                  },
                  { active: policy.dependency_audit_required, size: 10.5, px: 7, py: 2 },
                ),
              ),
          )
          .child(
            div()
              .text_size(uiTextSize(10.5))
              .text_color(C.muted)
              .child(`Gates: Critical=${policy.severity_gates.critical} | High=${policy.severity_gates.high} | Medium=${policy.severity_gates.medium}`),
          )
          .child(
            div()
              .text_size(uiTextSize(10.5))
              .text_color(C.muted)
              .child(`Resource Thresholds: CPU >= ${policy.resource_thresholds.cpu_pct}%, RAM >= ${policy.resource_thresholds.ram_pct}%, Disk >= ${policy.resource_thresholds.disk_pct}%`),
          ),
      ),
    )
    .when(tab === "history", (el) =>
      el.child(
        v_flex()
          .id("sec-hist-scroll")
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(6)
          .overflow_y_scrollbar()
          .when(wsHistory.length === 0, (eEl) =>
            eEl.child(div().p(10).bg(C.card).text_size(uiTextSize(11.5)).text_color(C.muted).child("No risk history recorded yet.")),
          )
          .children(
            wsHistory.map((h) =>
              div()
                .p(6)
                .bg(C.card)
                .when(true, chalkBorderOr(C.borderInner))
                .text_size(uiTextSize(10.5))
                .text_color(C.muted)
                .child(`[${formatActivityTime(h.timestamp)}] ${h.action} (${h.actor}) — ${h.detail}`),
            ),
          ),
      ),
    );
}
