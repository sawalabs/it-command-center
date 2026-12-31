// MVP 6.1 — Changes & Code Review UI (Soft Retro Terminal).
// Replaces remote Pull Requests with local-first Git/non-Git change tracking,
// evidence-based attribution, readable color-coded unified diff viewer, structured
// review findings, and local checkpoints / safe selective revert workflow.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { pickFolder } from "herdr";
import { C, sectionBadge, retroButton, panelBox, mockTag,
  uiTextSize,
} from "./ui.js";
import { formatActivityTime } from "./activity.js";
import {
  ATTRIBUTION_STATES,
  parseUnifiedDiff,
  filterChanges,
} from "./changes-service.js";
import {
  getActiveWorkspace,
  getLiveGitSnapshot,
  getChangesStore,
  getTasksStore,
  setProjectRepoPathAction,
  refreshGitAndCicdAction,
  readRepoDiffAction,
  createReviewFindingAction,
  resolveReviewFindingAction,
  createLocalCheckpointAction,
} from "./controller.js";

function attributionBadge(attr) {
  const map = {
    [ATTRIBUTION_STATES.ATTRIBUTED]: { label: "AGENT", color: C.green },
    [ATTRIBUTION_STATES.PRE_EXISTING]: { label: "PRE-EXISTING", color: C.amber },
    [ATTRIBUTION_STATES.SHARED_UNCERTAIN]: { label: "SHARED/UNCERTAIN", color: C.purple },
    [ATTRIBUTION_STATES.UNATTRIBUTED]: { label: "UNATTRIBUTED", color: C.slate },
  };
  const info = map[attr] ?? { label: "LOCAL", color: C.slate };
  return div()
    .px(4)
    .py(1)
    .bg(C.bg)
    .border_1()
    .border_color(info.color)
    .text_size(uiTextSize(9))
    .font_semibold()
    .text_color(info.color)
    .child(info.label);
}

function diffLineStyle(kind) {
  if (kind === "added") return { bg: C.bgSecondary, fg: C.green, bold: false };
  if (kind === "removed") return { bg: C.bgSecondary, fg: C.red, bold: false };
  if (kind === "hunk") return { bg: C.card, fg: C.purple, bold: true };
  if (kind === "meta") return { bg: C.card, fg: C.amber, bold: true };
  return { bg: C.bg, fg: C.muted, bold: false };
}

export function renderChangesView(host, project) {
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? project;
  const snap = getLiveGitSnapshot(project);
  const chgStore = getChangesStore();
  const activeTab = host.changesTab ?? "all";
  const diffSearch = host.diffSearchInput?.value?.() ?? "";

  const liveGitFiles = snap?.isRepo
    ? [
        ...snap.status.conflicted.map((f) => ({ path: f.path, kind: "CONFLICT", color: C.red, staged: false })),
        ...snap.status.staged.map((f) => ({ path: f.path, kind: "STAGED", color: C.green, staged: true })),
        ...snap.status.unstaged.map((f) => ({ path: f.path, kind: "MOD", color: C.amber, staged: false })),
        ...snap.status.untracked.map((f) => ({ path: f.path, kind: "NEW", color: C.purple, staged: false })),
      ]
    : [];

  const persistedChanges = filterChanges(chgStore.changes, { workspace_id: wsId });
  const wsFindings = (chgStore.findings ?? []).filter((f) => f.workspace_id === wsId);
  const wsCheckpoints = (chgStore.checkpoints ?? []).filter((c) => c.workspace_id === wsId);
  const wsTasks = getTasksStore().tasks.filter((t) => t.project_id === project && !t.archived);

  const effectiveRawDiff =
    host.activeDiffText || snap?.initialUnifiedDiff || snap?.diffPreview || "";
  const parsedDiff = parseUnifiedDiff(effectiveRawDiff, {
    search: diffSearch,
  });
  const fileStats = snap?.fileStats ?? {};

  return panelBox("itcc-changes")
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
            .child(sectionBadge("CHANGES & CODE REVIEW"))
            .child(
              div()
                .text_size(uiTextSize(12))
                .text_color(snap?.isRepo ? C.green : C.amber)
                .child(
                  snap?.isRepo
                    ? `— ${snap.branch} • ${liveGitFiles.length} file(s) changed`
                    : "— non-Git / unlinked directory",
                ),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton(
                "chg-link-repo",
                "[ LINK DIR ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    const folder = await pickFolder({ prompt: "Select Workspace / Repository Directory" });
                    if (folder) {
                      await setProjectRepoPathAction(project, folder);
                      await refreshGitAndCicdAction(project);
                      host.changesBanner = { ok: true, text: `Linked local directory: ${folder}` };
                      cx.notify();
                    }
                  });
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(
              retroButton(
                "chg-refresh",
                "[ REFRESH ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    await refreshGitAndCicdAction(project);
                    host.changesBanner = { ok: true, text: "Refreshed local working tree & diff status." };
                    cx.notify();
                  });
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(mockTag("LOCAL FIRST")),
        ),
    )
    .when(Boolean(host.changesBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.bg)
          .border_1()
          .border_color(host.changesBanner.ok ? C.green : C.amber)
          .text_size(uiTextSize(11))
          .text_color(host.changesBanner.ok ? C.green : C.amber)
          .child(host.changesBanner.text),
      ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .gap(6)
        .children(
          [
            { id: "all", label: `[ WORKING TREE (${liveGitFiles.length}) ]` },
            { id: "attributed", label: `[ ATTRIBUTED (${persistedChanges.length}) ]` },
            { id: "findings", label: `[ FINDINGS (${wsFindings.filter((f) => f.status === "open").length}) ]` },
            { id: "checkpoints", label: `[ CHECKPOINTS (${wsCheckpoints.length}) ]` },
          ].map((tab) =>
            retroButton(
              `chg-tab-${tab.id}`,
              tab.label,
              (_e, cx) => {
                host.changesTab = tab.id;
                host.changesBanner = null;
                cx.notify();
              },
              { active: activeTab === tab.id, size: 10.5, px: 7, py: 2 },
            ),
          ),
        ),
    )
    .when(activeTab === "all" || activeTab === "attributed", (el) =>
      el.child(
        h_flex()
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(8)
          .child(
            v_flex()
              .id("chg-files-scroll")
              .w(310)
              .flex_none()
              .h_full()
              .p(9)
              .gap(5)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .overflow_y_scrollbar()
              .when(activeTab === "all" && !snap?.isRepo, (nEl) =>
                nEl.child(
                  div()
                    .text_size(uiTextSize(11))
                    .text_color(C.amber)
                    .child("No Git repository detected. Git diff features are unavailable; local checkpoints remain active."),
                ),
              )
              .when(activeTab === "all" && Boolean(snap?.isRepo) && liveGitFiles.length === 0, (cEl) =>
                cEl.child(div().text_size(uiTextSize(11.5)).text_color(C.green).child("Working tree is clean — no uncommitted changes.")),
              )
              .when(activeTab === "all", (lEl) =>
                lEl.children(
                  liveGitFiles.map((f, idx) => {
                    const st = fileStats[f.path] ?? null;
                    return h_flex()
                      .id(`chg-f-${idx}`)
                      .w_full()
                      .px(5)
                      .py(3)
                      .gap(5)
                      .items_center()
                      .bg(host.activeDiffLabel === f.path ? C.hover : C.bg)
                      .border_1()
                      .border_color(host.activeDiffLabel === f.path ? C.sage : C.borderInner)
                      .cursor_pointer()
                      .hover((s) => s.bg(C.hover))
                      .on_click((_e, cx) => {
                        cx.spawn(async (cx) => {
                          const d = await readRepoDiffAction(project, {
                            staged: f.staged,
                            untracked: f.kind === "NEW",
                            file: f.path,
                          });
                          host.activeDiffText = d.diff || "(No unified diff — binary or empty file)";
                          host.activeDiffLabel = f.path;
                          cx.notify();
                        });
                      })
                      .child(div().text_size(uiTextSize(10)).font_semibold().text_color(f.color).child(`[${f.kind}]`))
                      .child(div().flex_1().text_size(uiTextSize(10.5)).text_color(C.text).child(f.path))
                      .when(Boolean(st) && !st.binary, (sEl) =>
                        sEl.child(
                          h_flex()
                            .gap(3)
                            .child(div().text_size(uiTextSize(9.5)).text_color("#96c98b").child(`+${st.additions}`))
                            .child(div().text_size(uiTextSize(9.5)).text_color("#e08282").child(`-${st.deletions}`)),
                        ),
                      );
                  }),
                ),
              )
              .when(activeTab === "attributed" && persistedChanges.length === 0, (eEl) =>
                eEl.child(
                  div()
                    .text_size(uiTextSize(11))
                    .text_color(C.muted)
                    .child("No execution-attributed change records yet. Unattributed working tree changes appear under [ WORKING TREE ]."),
                ),
              )
              .when(activeTab === "attributed", (aEl) =>
                aEl.children(
                  persistedChanges.map((c) =>
                    v_flex()
                      .id(`attr-${c.change_id}`)
                      .w_full()
                      .p(6)
                      .gap(3)
                      .bg(C.bg)
                      .border_1()
                      .border_color(C.borderInner)
                      .child(
                        h_flex()
                          .w_full()
                          .justify_between()
                          .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.text).child(c.file_path))
                          .child(attributionBadge(c.attribution)),
                      )
                      .child(
                        div()
                          .text_size(uiTextSize(10))
                          .text_color(C.dim)
                          .child(
                            `${c.change_type}${c.task_id ? ` • ${c.task_id}` : ""}${c.agent_id ? ` • ${c.agent_id}` : ""}${c.additions !== null ? ` • +${c.additions}/-${c.deletions}` : ""}`,
                          ),
                      ),
                  ),
                ),
              ),
          )
          .child(
            // Right: Readable unified diff viewer with search & muted green/red lines
            v_flex()
              .flex_1()
              .min_w(0)
              .h_full()
              .p(9)
              .gap(6)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .child(
                h_flex()
                  .w_full()
                  .flex_none()
                  .items_center()
                  .justify_between()
                  .gap(6)
                  .child(
                    h_flex()
                      .items_center()
                      .gap(8)
                      .child(
                        div()
                          .text_size(uiTextSize(11))
                          .font_semibold()
                          .text_color(C.text)
                          .child(
                            host.activeDiffLabel
                              ? `DIFF: ${host.activeDiffLabel}`
                              : snap?.initialDiffSource === "last_commit"
                                ? "LAST COMMIT DIFF (HEAD)"
                                : "UNIFIED CODE DIFF",
                          ),
                      )
                      .child(div().px(4).bg("#202e22").text_size(uiTextSize(9.5)).text_color("#96c98b").child("+ added"))
                      .child(div().px(4).bg("#332022").text_size(uiTextSize(9.5)).text_color("#e08282").child("- removed")),
                  )
                  .child(
                    h_flex()
                      .items_center()
                      .gap(6)
                      .child(
                        Input.new(host.diffSearchInput)
                          .w(150)
                          .h(24)
                          .px(6)
                          .bg(C.bg)
                          .border_1()
                          .border_color(C.borderInner)
                          .text_size(uiTextSize(11))
                          .text_color(C.text),
                      )
                      .child(
                        retroButton(
                          "chg-full-diff",
                          "[ FULL DIFF ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              const d = await readRepoDiffAction(project, {});
                              host.activeDiffText = d.diff || "No diff available in this repository.";
                              host.activeDiffLabel =
                                d.source === "last_commit"
                                  ? "Last commit (HEAD — working tree clean)"
                                  : "All working tree changes";
                              cx.notify();
                            });
                          },
                          { size: 10, px: 6, py: 2 },
                        ),
                      ),
                  ),
              )
              .child(
                v_flex()
                  .id("chg-diff-lines")
                  .flex_1()
                  .min_h(0)
                  .w_full()
                  .p(8)
                  .gap(1)
                  .bg(C.bg)
                  .border_1()
                  .border_color(C.borderInner)
                  .overflow_y_scrollbar()
                  .when(parsedDiff.lines.length === 0, (eEl) =>
                    eEl.child(div().text_size(uiTextSize(11)).text_color(C.muted).child("Select a changed file on the left or click [ FULL DIFF ] to inspect changes.")),
                  )
                  .children(
                    parsedDiff.lines.slice(0, 220).map((ln, i) => {
                      const st = diffLineStyle(ln.kind);
                      const row = div()
                        .id(`dl-${i}`)
                        .w_full()
                        .px(6)
                        .py(1)
                        .bg(st.bg)
                        .text_size(uiTextSize(11))
                        .text_color(st.fg);
                      return (st.bold ? row.font_semibold() : row).child(ln.text || " ");
                    }),
                  ),
              ),
          ),
      ),
    )
    .when(activeTab === "findings", (el) =>
      el
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .p(7)
            .gap(6)
            .items_center()
            .bg(C.card)
            .border_1()
            .border_color(C.sage)
            .child(
              Input.new(host.findingFileInput)
                .w(150)
                .h(26)
                .px(6)
                .bg(C.bg)
                .border_1()
                .border_color(C.borderInner)
                .text_size(uiTextSize(11))
                .text_color(C.text),
            )
            .child(
              Input.new(host.findingDescInput)
                .flex_1()
                .h(26)
                .px(6)
                .bg(C.bg)
                .border_1()
                .border_color(C.borderInner)
                .text_size(uiTextSize(11))
                .text_color(C.text),
            )
            .child(
              retroButton(
                "chg-add-finding",
                "[ + RECORD FINDING ]",
                (_e, cx) => {
                  const file = host.findingFileInput?.value?.() ?? host.activeDiffLabel ?? "";
                  const desc = host.findingDescInput?.value?.() ?? "";
                  const taskId = wsTasks[0]?.task_id ?? "unassigned-task";
                  cx.spawn(async (cx) => {
                    const r = await createReviewFindingAction({
                      workspace_id: wsId,
                      task_id: taskId,
                      reviewer_id: "qa-reviewer",
                      file_path: file,
                      severity: "medium",
                      description: desc,
                    });
                    host.changesBanner = {
                      ok: r.ok,
                      text: r.ok ? `Recorded review finding ${r.finding.finding_id} on ${taskId}.` : r.error,
                    };
                    if (r.ok) {
                      host.findingFileInput?.set_value?.("");
                      host.findingDescInput?.set_value?.("");
                    }
                    cx.notify();
                  });
                },
                { active: true, size: 10, px: 7, py: 2 },
              ),
            ),
        )
        .child(
          v_flex()
            .id("chg-findings-scroll")
            .flex_1()
            .min_h(0)
            .w_full()
            .gap(6)
            .overflow_y_scrollbar()
            .when(wsFindings.length === 0, (eEl) =>
              eEl.child(
                div()
                  .w_full()
                  .p(10)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.borderInner)
                  .text_size(uiTextSize(11.5))
                  .text_color(C.muted)
                  .child("No review findings recorded in this workspace."),
              ),
            )
            .children(
              wsFindings.map((f) =>
                v_flex()
                  .id(`fnd-${f.finding_id}`)
                  .w_full()
                  .p(8)
                  .gap(4)
                  .bg(C.card)
                  .border_1()
                  .border_color(f.status === "open" ? C.amber : C.borderInner)
                  .child(
                    h_flex()
                      .w_full()
                      .justify_between()
                      .child(
                        div()
                          .text_size(uiTextSize(11.5))
                          .font_semibold()
                          .text_color(C.text)
                          .child(`[${f.severity.toUpperCase()}] ${f.file_path || "(general)"} • task:${f.task_id}`),
                      )
                      .child(
                        retroButton(
                          `fnd-res-${f.finding_id}`,
                          f.status === "open" ? "[ MARK RESOLVED ]" : "[ REOPEN ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              await resolveReviewFindingAction(f.finding_id, f.status === "open");
                              cx.notify();
                            });
                          },
                          { size: 9.5, px: 6, py: 1 },
                        ),
                      ),
                  )
                  .child(div().text_size(uiTextSize(11.5)).text_color(C.muted).child(f.description)),
              ),
            ),
        ),
    )
    .when(activeTab === "checkpoints", (el) =>
      el
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .p(7)
            .gap(6)
            .items_center()
            .justify_between()
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .child(
              div()
                .text_size(uiTextSize(11))
                .text_color(C.muted)
                .child("Local checkpoints capture recoverable snapshots without creating unexpected Git commits or stashes."),
            )
            .child(
              retroButton(
                "chg-create-chk",
                "[ + CREATE CHECKPOINT ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    const r = await createLocalCheckpointAction({
                      workspace_id: wsId,
                      task_id: wsTasks[0]?.task_id ?? null,
                      description: `Manual checkpoint (${liveGitFiles.length} active file(s))`,
                      files: [],
                    });
                    host.changesBanner = {
                      ok: r.ok,
                      text: r.ok ? `Created checkpoint ${r.checkpoint.checkpoint_id}.` : "Checkpoint creation failed.",
                    };
                    cx.notify();
                  });
                },
                { active: true, size: 10, px: 7, py: 2 },
              ),
            ),
        )
        .child(
          v_flex()
            .id("chg-chk-scroll")
            .flex_1()
            .min_h(0)
            .w_full()
            .gap(6)
            .overflow_y_scrollbar()
            .when(wsCheckpoints.length === 0, (eEl) =>
              eEl.child(
                div()
                  .w_full()
                  .p(10)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.borderInner)
                  .text_size(uiTextSize(11.5))
                  .text_color(C.muted)
                  .child("No local checkpoints created yet."),
              ),
            )
            .children(
              wsCheckpoints.map((chk) =>
                h_flex()
                  .id(`chk-${chk.checkpoint_id}`)
                  .w_full()
                  .p(8)
                  .items_center()
                  .justify_between()
                  .bg(C.card)
                  .border_1()
                  .border_color(C.borderInner)
                  .child(
                    v_flex()
                      .gap(2)
                      .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(`${chk.checkpoint_id} — ${chk.description}`))
                      .child(
                        div()
                          .text_size(uiTextSize(10.5))
                          .text_color(C.muted)
                          .child(`Files: ${chk.file_count} • Owner: ${chk.owner_id} • ${formatActivityTime(chk.created_at)}`),
                      ),
                  ),
              ),
            ),
        ),
    );
}
