// MVP 5 — Git Repository, Branch, Diff & Pull Request Management UI (Soft Retro Terminal).
// Displays real local Git status, changed files, unified diff preview, commit history,
// worktrees, local PR drafts, and live GitHub PRs (or honest disconnected state).
// Consequential external operations (push, PR publish, merge) route through Approval Center.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { pickFolder } from "herdr";
import { C, sectionBadge, retroButton, panelBox, mockTag,
  uiTextSize,
} from "./ui.js";
import { formatActivityTime } from "./activity.js";
import {
  getGitStore,
  getLiveGitSnapshot,
  getLivePrList,
  getTasksStore,
  setProjectRepoPathAction,
  refreshGitAndCicdAction,
  createLocalBranchAction,
  switchLocalBranchAction,
  createPrDraftAction,
  requestPrPublishApprovalAction,
  readRepoDiffAction,
} from "./controller.js";

export function renderPullRequestsView(host, project) {
  const gitStore = getGitStore();
  const snap = getLiveGitSnapshot(project);
  const prList = getLivePrList(project);
  const activeSub = host.prSubTab ?? "repo";
  const projectDrafts = (gitStore.prDrafts ?? []).filter((d) => d.project_id === project);
  const projectTasks = getTasksStore().tasks.filter((t) => t.project_id === project && !t.archived);

  return panelBox("itcc-prs")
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
            .child(sectionBadge("GIT & PULL REQUESTS"))
            .child(
              div()
                .text_size(uiTextSize(12))
                .text_color(snap?.isRepo ? C.green : C.amber)
                .child(
                  snap?.isRepo
                    ? `— ${snap.branch} (${snap.status.dirty ? `${snap.status.totalChanged} changed` : "clean"})`
                    : "— no repo linked",
                ),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton(
                "pr-pick-repo",
                "[ LINK REPO ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    const folder = await pickFolder({ prompt: "Select Git Repository" });
                    if (folder) {
                      await setProjectRepoPathAction(project, folder);
                      await refreshGitAndCicdAction(project);
                      host.gitBanner = { ok: true, text: `Linked repository: ${folder}` };
                      cx.notify();
                    }
                  });
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(
              retroButton(
                "pr-refresh",
                "[ REFRESH ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    await refreshGitAndCicdAction(project);
                    host.gitBanner = { ok: true, text: "Refreshed live Git & PR status." };
                    cx.notify();
                  });
                },
                { size: 10.5, px: 7, py: 2 },
              ),
            )
            .child(mockTag(snap?.isRepo ? "LIVE GIT" : "UNLINKED")),
        ),
    )
    .when(Boolean(host.gitBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.bg)
          .border_1()
          .border_color(host.gitBanner.ok ? C.green : C.amber)
          .text_size(uiTextSize(11))
          .text_color(host.gitBanner.ok ? C.green : C.amber)
          .child(host.gitBanner.text),
      ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .gap(6)
        .children(
          [
            { id: "repo", label: "[ REPO & DIFF ]" },
            { id: "branches", label: `[ BRANCHES (${snap?.branches?.length ?? 0}) ]` },
            { id: "drafts", label: `[ PR DRAFTS (${projectDrafts.length}) ]` },
            { id: "remote", label: `[ GITHUB PRs (${prList?.prs?.length ?? 0}) ]` },
          ].map((tab) =>
            retroButton(
              `pr-sub-${tab.id}`,
              tab.label,
              (_e, cx) => {
                host.prSubTab = tab.id;
                host.gitBanner = null;
                cx.notify();
              },
              { active: activeSub === tab.id, size: 10.5, px: 7, py: 2 },
            ),
          ),
        ),
    )
    .when(!snap?.isRepo, (el) =>
      el.child(
        v_flex()
          .w_full()
          .p(12)
          .gap(6)
          .bg(C.card)
          .border_1()
          .border_color(C.amber)
          .child(div().text_size(uiTextSize(12.5)).font_semibold().text_color(C.amber).child("No Git Repository Detected"))
          .child(
            div()
              .text_size(uiTextSize(11.5))
              .text_color(C.muted)
              .child(snap?.error || "Click [ LINK REPO ] above to select a local Git repository for this project."),
          ),
      ),
    )
    .when(Boolean(snap?.isRepo) && activeSub === "repo", (el) =>
      el.child(
        h_flex()
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(8)
          .child(
            v_flex()
              .id("git-status-scroll")
              .w(320)
              .flex_none()
              .h_full()
              .p(9)
              .gap(6)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .overflow_y_scrollbar()
              .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.text).child(`REPO: ${snap.repoPath}`))
              .child(
                div()
                  .text_size(uiTextSize(10.5))
                  .text_color(C.muted)
                  .child(
                    `Branch: ${snap.branch} • Staged: ${snap.status.staged.length} • Unstaged: ${snap.status.unstaged.length} • Untracked: ${snap.status.untracked.length} • Worktrees: ${snap.worktrees.length}`,
                  ),
              )
              .child(div().pt(4).text_size(uiTextSize(10.5)).font_semibold().text_color(C.amber).child("CHANGED FILES"))
              .when(!snap.status.dirty, (cEl) =>
                cEl.child(div().text_size(uiTextSize(11)).text_color(C.green).child("Working tree is clean.")),
              )
              .children(
                [
                  ...snap.status.conflicted.map((f) => ({ ...f, kind: "CONFLICT", color: C.red })),
                  ...snap.status.staged.map((f) => ({ ...f, kind: "STAGED", color: C.green })),
                  ...snap.status.unstaged.map((f) => ({ ...f, kind: "MOD", color: C.amber })),
                  ...snap.status.untracked.map((f) => ({ ...f, kind: "NEW", color: C.purple })),
                ].map((f, idx) =>
                  h_flex()
                    .id(`gf-${idx}`)
                    .w_full()
                    .justify_between()
                    .px(4)
                    .py(2)
                    .bg(C.bg)
                    .cursor_pointer()
                    .hover((s) => s.bg(C.hover))
                    .on_click((_e, cx) => {
                      cx.spawn(async (cx) => {
                        const d = await readRepoDiffAction(project, {
                          staged: f.kind === "STAGED",
                          file: f.path,
                        });
                        host.activeDiffText = d.diff || "(No unified diff — untracked or binary file)";
                        host.activeDiffLabel = f.path;
                        cx.notify();
                      });
                    })
                    .child(div().text_size(uiTextSize(10.5)).text_color(f.color).child(`[${f.kind}]`))
                    .child(div().flex_1().pl(6).text_size(uiTextSize(10.5)).text_color(C.text).child(f.path)),
                ),
              )
              .child(div().pt(6).text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("RECENT COMMITS"))
              .children(
                snap.commits.slice(0, 8).map((c) =>
                  v_flex()
                    .w_full()
                    .p(5)
                    .gap(1)
                    .bg(C.bg)
                    .border_1()
                    .border_color(C.borderInner)
                    .child(
                      h_flex()
                        .justify_between()
                        .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.green).child(c.short_hash))
                        .child(div().text_size(uiTextSize(10)).text_color(C.dim).child(formatActivityTime(c.date))),
                    )
                    .child(div().text_size(uiTextSize(10.5)).text_color(C.text).child(c.subject)),
                ),
              ),
          )
          .child(
            v_flex()
              .id("git-diff-scroll")
              .flex_1()
              .min_w(0)
              .h_full()
              .p(9)
              .gap(6)
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .overflow_y_scrollbar()
              .child(
                h_flex()
                  .w_full()
                  .items_center()
                  .justify_between()
                  .child(
                    div()
                      .text_size(uiTextSize(11))
                      .font_semibold()
                      .text_color(C.text)
                      .child(host.activeDiffLabel ? `DIFF: ${host.activeDiffLabel}` : "DIFF SUMMARY (git diff --stat)"),
                  )
                  .child(
                    retroButton(
                      "git-full-diff",
                      "[ FULL DIFF ]",
                      (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const d = await readRepoDiffAction(project, {});
                          host.activeDiffText = d.diff || "No unstaged diff.";
                          host.activeDiffLabel = "All unstaged changes";
                          cx.notify();
                        });
                      },
                      { size: 10, px: 6, py: 2 },
                    ),
                  ),
              )
              .child(
                div()
                  .w_full()
                  .p(8)
                  .bg(C.bg)
                  .border_1()
                  .border_color(C.borderInner)
                  .text_size(uiTextSize(11))
                  .text_color(C.muted)
                  .child(host.activeDiffText || snap.diffPreview || "Clean working tree — no pending diff."),
              ),
          ),
      ),
    )
    .when(Boolean(snap?.isRepo) && activeSub === "branches", (el) =>
      el.child(
        v_flex()
          .id("git-branches-scroll")
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(8)
          .overflow_y_scrollbar()
          .child(
            h_flex()
              .w_full()
              .p(8)
              .gap(8)
              .items_center()
              .bg(C.card)
              .border_1()
              .border_color(C.borderInner)
              .child(div().text_size(uiTextSize(11)).text_color(C.muted).child("NEW BRANCH:"))
              .child(
                div()
                  .flex_1()
                  .bg(C.bg)
                  .border_1()
                  .border_color(C.borderInner)
                  .px(6)
                  .py(2)
                  .child(Input.new(host.newBranchInput)),
              )
              .child(
                retroButton(
                  "git-create-branch",
                  "[ CREATE ]",
                  (_e, cx) => {
                    const name = host.newBranchInput?.value?.() ?? "";
                    cx.spawn(async (cx) => {
                      const res = await createLocalBranchAction(project, name);
                      host.gitBanner = {
                        ok: res.ok,
                        text: res.ok ? `Created and switched to branch "${res.branch}".` : res.error,
                      };
                      if (res.ok) host.newBranchInput?.set_value?.("");
                      cx.notify();
                    });
                  },
                  { active: true, size: 10.5, px: 8, py: 3 },
                ),
              ),
          )
          .children(
            snap.branches.map((b) =>
              h_flex()
                .id(`br-${b.name}`)
                .w_full()
                .p(8)
                .items_center()
                .justify_between()
                .bg(b.current ? C.hover : C.card)
                .border_1()
                .border_color(b.current ? C.sage : C.borderInner)
                .child(
                  h_flex()
                    .items_center()
                    .gap(8)
                    .child(div().text_size(uiTextSize(12)).font_semibold().text_color(b.current ? C.green : C.text).child(b.current ? `* ${b.name}` : b.name))
                    .when(Boolean(b.upstream), (uEl) =>
                      uEl.child(div().text_size(uiTextSize(10.5)).text_color(C.dim).child(`-> ${b.upstream}`)),
                    ),
                )
                .when(!b.current, (sEl) =>
                  sEl.child(
                    retroButton(
                      `sw-${b.name}`,
                      "[ CHECKOUT ]",
                      (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const res = await switchLocalBranchAction(project, b.name);
                          host.gitBanner = {
                            ok: res.ok,
                            text: res.ok ? `Switched to "${b.name}".` : res.error,
                          };
                          cx.notify();
                        });
                      },
                      { size: 10, px: 7, py: 2 },
                    ),
                  ),
                ),
            ),
          )
          .child(div().pt(4).text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child(`WORKTREES (${snap.worktrees.length})`))
          .children(
            snap.worktrees.map((w, idx) =>
              div()
                .id(`wt-${idx}`)
                .w_full()
                .p(7)
                .bg(C.card)
                .border_1()
                .border_color(C.borderInner)
                .text_size(uiTextSize(11))
                .text_color(C.muted)
                .child(`${w.path}  [${w.branch || (w.detached ? "detached" : "bare")}]`),
            ),
          ),
      ),
    )
    .when(Boolean(snap?.isRepo) && activeSub === "drafts", (el) =>
      el.child(
        v_flex()
          .id("git-drafts-scroll")
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(8)
          .overflow_y_scrollbar()
          .child(
            v_flex()
              .w_full()
              .p(9)
              .gap(6)
              .bg(C.card)
              .border_1()
              .border_color(C.sage)
              .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(`PREPARE LOCAL PR DRAFT (${snap.branch} -> ${host.prTargetBranch ?? "main"})`))
              .child(
                h_flex()
                  .w_full()
                  .gap(8)
                  .child(
                    div()
                      .flex_1()
                      .bg(C.bg)
                      .border_1()
                      .border_color(C.borderInner)
                      .px(6)
                      .py(2)
                      .child(Input.new(host.prTitleInput)),
                  )
                  .child(
                    retroButton(
                      "pr-save-draft",
                      "[ PREPARE DRAFT ]",
                      (_e, cx) => {
                        const title = host.prTitleInput?.value?.() ?? "";
                        cx.spawn(async (cx) => {
                          const linkedTask = projectTasks[0] ?? null;
                          const res = await createPrDraftAction(project, {
                            title: title || `PR: ${snap.branch}`,
                            source_branch: snap.branch,
                            target_branch: host.prTargetBranch ?? "main",
                            task_id: linkedTask?.task_id ?? null,
                            qa_status: linkedTask?.review_status ?? "not_reviewed",
                          });
                          host.gitBanner = {
                            ok: res.ok,
                            text: res.ok
                              ? `Prepared local PR draft ${res.draft.draft_id}. Publishing requires Approval Center sign-off.`
                              : res.error,
                          };
                          if (res.ok) host.prTitleInput?.set_value?.("");
                          cx.notify();
                        });
                      },
                      { active: true, size: 10.5, px: 8, py: 3 },
                    ),
                  ),
              ),
          )
          .when(projectDrafts.length === 0, (eEl) =>
            eEl.child(
              div()
                .w_full()
                .p(10)
                .bg(C.card)
                .border_1()
                .border_color(C.borderInner)
                .text_size(uiTextSize(11.5))
                .text_color(C.muted)
                .child("No local PR drafts prepared yet."),
            ),
          )
          .children(
            projectDrafts.map((d) =>
              v_flex()
                .id(`prd-${d.draft_id}`)
                .w_full()
                .p(9)
                .gap(4)
                .bg(C.card)
                .border_1()
                .border_color(C.borderInner)
                .child(
                  h_flex()
                    .w_full()
                    .items_center()
                    .justify_between()
                    .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.text).child(`${d.draft_id} — ${d.title}`))
                    .child(div().text_size(uiTextSize(10.5)).text_color(C.amber).child(d.status.toUpperCase())),
                )
                .child(
                  div()
                    .text_size(uiTextSize(11))
                    .text_color(C.muted)
                    .child(`${d.source_branch} -> ${d.target_branch} • QA: ${d.qa_status} • Files: ${d.changed_files.length}`),
                )
                .child(
                  h_flex()
                    .w_full()
                    .justify_end()
                    .pt(2)
                    .child(
                      retroButton(
                        `req-pr-${d.draft_id}`,
                        "[ REQUEST PR APPROVAL ]",
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            const res = await requestPrPublishApprovalAction(project, d.draft_id);
                            host.gitBanner = {
                              ok: res.ok,
                              text: res.ok
                                ? `Created approval request ${res.approval.approval_id} in Approval Center. External push/PR remains blocked until approved.`
                                : res.error,
                            };
                            cx.notify();
                          });
                        },
                        { size: 10.5, px: 8, py: 2 },
                      ),
                    ),
                ),
            ),
          ),
      ),
    )
    .when(Boolean(snap?.isRepo) && activeSub === "remote", (el) =>
      el.child(
        v_flex()
          .id("git-remote-prs-scroll")
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(8)
          .overflow_y_scrollbar()
          .when(!prList?.connected, (dEl) =>
            dEl.child(
              v_flex()
                .w_full()
                .p(10)
                .gap(4)
                .bg(C.card)
                .border_1()
                .border_color(C.amber)
                .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.amber).child(`GITHUB PR ADAPTER: ${(prList?.status ?? "disconnected").toUpperCase()}`))
                .child(
                  div()
                    .text_size(uiTextSize(11.5))
                    .text_color(C.muted)
                    .child(prList?.reason || "No authenticated GitHub remote detected. Click [ REFRESH ] after connecting `gh auth login`."),
                ),
            ),
          )
          .when(Boolean(prList?.connected) && prList.prs.length === 0, (eEl) =>
            eEl.child(
              div()
                .w_full()
                .p(10)
                .bg(C.card)
                .border_1()
                .border_color(C.borderInner)
                .text_size(uiTextSize(11.5))
                .text_color(C.muted)
                .child("Connected to GitHub — no open pull requests found."),
            ),
          )
          .children(
            (prList?.prs ?? []).map((pr) =>
              v_flex()
                .id(`gh-pr-${pr.number}`)
                .w_full()
                .p(9)
                .gap(4)
                .bg(C.card)
                .border_1()
                .border_color(C.borderInner)
                .child(
                  h_flex()
                    .w_full()
                    .justify_between()
                    .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.text).child(`#${pr.number} — ${pr.title}`))
                    .child(div().text_size(uiTextSize(10.5)).text_color(C.green).child(pr.reviewDecision || pr.state || "OPEN")),
                )
                .child(div().text_size(uiTextSize(11)).text_color(C.muted).child(`${pr.headRefName} -> ${pr.baseRefName}`)),
            ),
          ),
      ),
    );
}
