// MVP 12 — Code Intelligence & Impact Analysis Modal (`part: "code-intel"`).
// Preserves Soft Retro Terminal aesthetic (13px monospace, 0px corners, muted palette).

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { closeOverlay } from "herdr";
import { C, sectionBadge, retroButton,
  uiTextSize,
} from "./ui.js";
import { formatActivityTime } from "./activity.js";
import { searchCodeIndex, analyzeChangeImpact } from "./code-intel-service.js";
import {
  getActiveWorkspace,
  getCodeIntelStore,
  getSecurityStore,
  reindexWorkspaceCodeAction,
} from "./controller.js";

export function renderCodeIntelModal(host, overlayId) {
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? "default";
  const ciStore = getCodeIntelStore();
  const idx = ciStore.indexesByWorkspace?.[wsId] ?? null;
  const query = (host.ciSearchInput?.value?.() ?? "").trim();
  const searchRes = searchCodeIndex(ciStore, wsId, query);
  const selectedFile = host.ciSelectedFile ?? searchRes.files[0] ?? Object.keys(idx?.files ?? {})[0] ?? null;
  const impact = selectedFile
    ? analyzeChangeImpact(ciStore, wsId, selectedFile, {
        securityFindings: (getSecurityStore().findings ?? []).filter((f) => f.workspace_id === wsId),
      })
    : null;

  return v_flex()
    .id("itcc-code-intel")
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
            .flex_1()
            .min_w(0)
            .gap(8)
            .items_center()
            .child(div().flex_none().child(sectionBadge(`CODE INTELLIGENCE — ${ws?.name ?? wsId}`)))
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(uiTextSize(11))
                .text_color(idx ? C.green : C.amber)
                .child(
                  idx
                    ? `[INDEXED: ${idx.fileCount} files • ${formatActivityTime(idx.lastIndexedAt)}]`
                    : "[NOT INDEXED]",
                ),
            ),
        )
        .child(
          h_flex()
            .flex_none()
            .gap(6)
            .child(
              retroButton(
                "ci-reindex",
                host.ciIndexing ? "[ INDEXING... ]" : "[ REINDEX WORKSPACE ]",
                (_e, cx) => {
                  host.ciIndexing = true;
                  cx.notify();
                  cx.spawn(async (cx) => {
                    const r = await reindexWorkspaceCodeAction();
                    host.ciIndexing = false;
                    host.ciBanner = {
                      ok: r.ok,
                      text: r.ok
                        ? `Indexed ${r.index?.fileCount ?? 0} file(s) (${r.updatedCount ?? 0} updated, ${r.index?.skippedSensitive ?? 0} excluded).`
                        : r.error,
                    };
                    cx.notify();
                  });
                },
                { active: true, size: 10.5, px: 7, py: 2 },
              ),
            )
            .when(Boolean(overlayId), (el) =>
              el.child(retroButton("ci-close", "[ ESC / CLOSE ]", () => closeOverlay(overlayId), { size: 10.5 })),
            ),
        ),
    )
    .when(Boolean(host.ciBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .p(6)
          .bg(C.card)
          .border_1()
          .border_color(host.ciBanner.ok ? C.sage : C.amber)
          .text_size(uiTextSize(11))
          .text_color(host.ciBanner.ok ? C.green : C.amber)
          .child(host.ciBanner.text),
      ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .gap(8)
        .child(
          Input.new(host.ciSearchInput)
            .flex_1()
            .h(26)
            .px(8)
            .bg(C.card)
            .border_1()
            .border_color(C.border)
            .text_size(uiTextSize(11.5))
            .text_color(C.text),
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
            .id("ci-files-scroll")
            .w(280)
            .flex_none()
            .h_full()
            .gap(4)
            .overflow_y_scrollbar()
            .children(
              (searchRes.files ?? []).slice(0, 40).map((f) =>
                div()
                  .id(`cif-${f}`)
                  .w_full()
                  .p(6)
                  .bg(f === selectedFile ? C.hover : C.card)
                  .border_1()
                  .border_color(f === selectedFile ? C.sage : C.borderInner)
                  .text_size(uiTextSize(11))
                  .text_color(C.text)
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    host.ciSelectedFile = f;
                    cx.notify();
                  })
                  .child(f),
              ),
            ),
        )
        .child(
          v_flex()
            .id("ci-impact-scroll")
            .flex_1()
            .min_w(0)
            .h_full()
            .p(10)
            .gap(8)
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .overflow_y_scrollbar()
            .when(Boolean(impact?.ok), (iEl) =>
              iEl
                .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.text).child(`IMPACT ANALYSIS: ${impact.target_file}`))
                .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child(`Parse mode: ${impact.analysis_mode} | Security findings: ${impact.related_security_findings}`))
                .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.amber).child(`Direct Dependents (${impact.direct_dependents.length}):`))
                .child(div().text_size(uiTextSize(10.5)).text_color(C.text).child(impact.direct_dependents.join(", ") || "None detected"))
                .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.amber).child(`Transitive Dependents (${impact.transitive_dependents.length}):`))
                .child(div().text_size(uiTextSize(10.5)).text_color(C.text).child(impact.transitive_dependents.join(", ") || "None detected"))
                .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.green).child(`Related Tests (${impact.related_tests.length}):`))
                .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child(impact.related_tests.join(", ") || "None detected")),
            )
            .when(searchRes.symbols.length > 0, (sEl) =>
              sEl
                .child(div().pt(6).text_size(uiTextSize(11)).font_semibold().text_color(C.purple).child(`SYMBOL MATCHES (${searchRes.symbols.length})`))
                .children(
                  searchRes.symbols.slice(0, 12).map((s) =>
                    div().text_size(uiTextSize(10.5)).text_color(C.muted).child(`${s.kind} ${s.name} — ${s.file}:${s.line}`),
                  ),
                ),
            ),
        ),
    );
}
