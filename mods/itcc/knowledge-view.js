// MVP 7 — Unified Knowledge Management UI (Soft Retro Terminal).
// Four integrated tabs: [ MEMORY ], [ SKILLS ], [ LEARNING HISTORY ], [ PENDING REVIEWS ].

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { C, sectionBadge, retroButton, panelBox, mockTag,
  uiTextSize,
  chalkBorderOr,
} from "./ui.js";
import { formatActivityTime } from "./activity.js";
import {
  SKILL_OWNERSHIP_SCOPES,
  SKILL_STATUSES,
} from "./skill-service.js";
import {
  LEARNING_MODES,
  LEARNING_OUTCOMES,
} from "./learning-service.js";
import { renderWorkspaceManagerModal } from "./workspace-modal.js";
import {
  getActiveWorkspace,
  getSkillsStore,
  getLearningStore,
  createSkillAction,
  transitionSkillStatusAction,
  promoteSkillAction,
  setLearningModeAction,
  loadStarterSkillsAction,
  scanLocalGlobalSkillsAction,
  searchGitHubSkillReposAction,
  fetchGitRepoSkillsAction,
  importDiscoveredSkillAction,
} from "./controller.js";

function skillStatusColor(status) {
  if (status === "active" || status === "validated") return C.green;
  if (status === "pending_review" || status === "draft" || status === "candidate" || status === "experimental") return C.amber;
  if (status === "rejected" || status === "quarantined") return C.red;
  return C.slate;
}

function outcomeColor(outcome) {
  if (outcome === LEARNING_OUTCOMES.NO_LEARNING_REQUIRED) return C.slate;
  if (outcome === LEARNING_OUTCOMES.CONFLICT_REQUIRES_REVIEW) return C.red;
  return C.green;
}

export function renderKnowledgeView(host, project, opts = {}) {
  const ws = getActiveWorkspace();
  const wsId = ws?.workspace_id ?? project;
  const skillsStore = getSkillsStore();
  const learningStore = getLearningStore();
  const viewMode = opts.mode === "skills" ? "skills" : opts.mode === "memory" ? "memory" : null;
  const tab = viewMode === "memory"
    ? "memory"
    : viewMode === "skills"
      ? (host.knowledgeTab && host.knowledgeTab !== "memory" ? host.knowledgeTab : "skills")
      : (host.knowledgeTab ?? "memory");

  const scopeFilter = host.skillScopeFilter ?? "all";
  const statusFilter = host.skillStatusFilter ?? "all";
  const skillSearch = (host.skillSearchInput?.value?.() ?? "").trim().toLowerCase();

  // Strictly workspace-isolated skill visibility (global + active workspace only)
  const visibleSkills = (skillsStore.skills ?? []).filter((s) => {
    if (s.ownership_scope !== "global" && s.workspace_id !== wsId) return false;
    if (scopeFilter !== "all" && s.ownership_scope !== scopeFilter) return false;
    if (statusFilter !== "all" && s.status !== statusFilter) return false;
    if (skillSearch) {
      const hay = `${s.name} ${s.slug} ${s.description} ${(s.tags ?? []).join(" ")}`.toLowerCase();
      if (!hay.includes(skillSearch)) return false;
    }
    return true;
  });

  const pendingSkills = (skillsStore.skills ?? []).filter(
    (s) =>
      (s.ownership_scope === "global" || s.workspace_id === wsId) &&
      (s.status === "pending_review" || s.status === "draft" || s.status === "candidate" || s.revalidation_required),
  );

  const wsEvals = (learningStore.evaluations ?? []).filter((e) => e.workspace_id === wsId);
  const mode = learningStore.policy?.mode ?? "automatic";

  return panelBox("itcc-knowledge")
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
            .child(sectionBadge(viewMode === "memory" ? "MEMORY" : viewMode === "skills" ? "SKILLS & LEARNING" : "KNOWLEDGE & SKILLS"))
            .child(
              div()
                .text_size(uiTextSize(12))
                .text_color(C.muted)
                .child(viewMode === "memory" ? `— ${ws?.name ?? project}` : `— ${ws?.name ?? project} • Policy: ${mode}`),
            ),
        )
        .when(viewMode !== "memory", (el) =>
          el.child(
            h_flex()
              .items_center()
              .gap(6)
              .child(
                retroButton(
                  "kn-mode",
                  `Mode: ${mode}`,
                  (_e, cx) => {
                    const next = LEARNING_MODES[(LEARNING_MODES.indexOf(mode) + 1) % LEARNING_MODES.length];
                    cx.spawn(async (cx) => {
                      await setLearningModeAction(next);
                      cx.notify();
                    });
                  },
                  { size: 10.5, px: 7, py: 2 },
                ),
              )
              .child(mockTag("PO-GATED LEARNING")),
          ),
        ),
    )
    .when(Boolean(host.knBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.bg)
          .when(true, chalkBorderOr(host.knBanner.ok ? C.green : C.amber))
          .text_size(uiTextSize(11))
          .text_color(host.knBanner.ok ? C.green : C.amber)
          .child(host.knBanner.text),
      ),
    )
    .when(viewMode !== "memory", (el) =>
      el.child(
        h_flex()
          .w_full()
          .flex_none()
          .gap(6)
          .children(
            [
              ...(viewMode === "skills" ? [] : [{ id: "memory", label: "[ MEMORY ]" }]),
              { id: "skills", label: `[ SKILLS (${visibleSkills.length}) ]` },
              { id: "discover", label: "[ DISCOVER / IMPORT ]" },
              { id: "history", label: `[ LEARNING HISTORY (${wsEvals.length}) ]` },
              { id: "pending", label: `[ PENDING REVIEWS (${pendingSkills.length}) ]` },
            ].map((t) =>
              retroButton(
                `kn-tab-${t.id}`,
                t.label,
                (_e, cx) => {
                  host.knowledgeTab = t.id;
                  if (t.id === "memory") host.wsTab = "memory";
                  host.knBanner = null;
                  cx.notify();
                },
                { active: tab === t.id, size: 10.5, px: 7, py: 2 },
              ),
            ),
          ),
      ),
    )
    .when(tab === "memory", (el) => {
      host.wsTab = "memory";
      return el.child(
        v_flex()
          .flex_1()
          .min_h(0)
          .w_full()
          .child(renderWorkspaceManagerModal(host, null)),
      );
    })
    .when(tab === "skills", (el) =>
      el
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .gap(6)
            .items_center()
            .child(
              Input.new(host.skillSearchInput)
                .w(170)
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
                "sk-f-scope",
                `Scope: ${scopeFilter}`,
                (_e, cx) => {
                  const opts = ["all", ...SKILL_OWNERSHIP_SCOPES];
                  host.skillScopeFilter = opts[(opts.indexOf(scopeFilter) + 1) % opts.length];
                  cx.notify();
                },
                { size: 10, px: 6, py: 2 },
              ),
            )
            .child(
              retroButton(
                "sk-f-status",
                `Status: ${statusFilter}`,
                (_e, cx) => {
                  const opts = ["all", ...SKILL_STATUSES];
                  host.skillStatusFilter = opts[(opts.indexOf(statusFilter) + 1) % opts.length];
                  cx.notify();
                },
                { size: 10, px: 6, py: 2 },
              ),
            )
            .child(div().flex_1())
            .child(
              retroButton(
                "sk-open-discover-btn",
                "[ DISCOVER / IMPORT ]",
                (_e, cx) => {
                  host.knowledgeTab = "discover";
                  host.knBanner = null;
                  cx.notify();
                },
                { size: 10, px: 7, py: 2 },
              ),
            )
            .child(
              retroButton(
                "sk-open-create-btn",
                "[ + CREATE SKILL ]",
                () => host.openSkillCreate?.(),
                { active: true, size: 10, px: 8, py: 2 },
              ),
            ),
        )
        .when(visibleSkills.length === 0, (emptyEl) =>
          emptyEl.child(
            h_flex()
              .w_full()
              .p(10)
              .gap(8)
              .items_center()
              .bg(C.card)
              .when(true, chalkBorderOr(C.borderInner))
              .child(
                div()
                  .flex_1()
                  .text_size(uiTextSize(11))
                  .text_color(C.muted)
                  .child("No skills in registry yet. Load starter global templates, scan local CLI skills, or search GitHub."),
              )
              .child(
                retroButton(
                  "sk-empty-starter",
                  "[ + LOAD STARTER GLOBAL ]",
                  (_e, cx) => {
                    cx.spawn(async (cx) => {
                      const r = await loadStarterSkillsAction();
                      host.knBanner = {
                        ok: true,
                        text: `Loaded ${r.added} starter global skill(s) (total: ${r.total}).`,
                      };
                      cx.notify();
                    });
                  },
                  { active: true, size: 10, px: 7, py: 2 },
                ),
              )
              .child(
                retroButton(
                  "sk-empty-discover",
                  "[ DISCOVER / GIT ]",
                  (_e, cx) => {
                    host.knowledgeTab = "discover";
                    cx.notify();
                  },
                  { size: 10, px: 7, py: 2 },
                ),
              ),
          ),
        )
        .child(
          v_flex()
            .id("sk-list-scroll")
            .flex_1()
            .min_h(0)
            .w_full()
            .gap(6)
            .overflow_y_scrollbar()
            .children(
              visibleSkills.map((s) =>
                v_flex()
                  .id(`sk-row-${s.skill_id}`)
                  .w_full()
                  .p(8)
                  .gap(4)
                  .bg(C.card)
                  .when(true, chalkBorderOr(s.revalidation_required ? C.amber : C.borderInner))
                  .cursor_pointer()
                  .hover((st) => st.bg(C.hover))
                  .on_click(() => host.openSkillDetail(s.skill_id))
                  .child(
                    h_flex()
                      .w_full()
                      .items_center()
                      .justify_between()
                      .child(
                        h_flex()
                          .items_center()
                          .gap(6)
                          .child(div().text_size(uiTextSize(10)).font_semibold().text_color(C.purple).child(`[${s.ownership_scope.toUpperCase()}]`))
                          .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(`${s.name} (v${s.version})`))
                          .when(s.is_template, (b) =>
                            b.child(div().text_size(uiTextSize(9.5)).text_color(C.dim).child("[PREDEFINED TEMPLATE]")),
                          )
                          .when(s.revalidation_required, (b) =>
                            b.child(div().text_size(uiTextSize(9.5)).font_semibold().text_color(C.amber).child("[REVALIDATE]")),
                          ),
                      )
                      .child(
                        h_flex()
                          .items_center()
                          .gap(5)
                          .child(div().text_size(uiTextSize(10)).font_semibold().text_color(skillStatusColor(s.status)).child(s.status.toUpperCase()))
                          .child(
                            retroButton(
                              `sk-edit-${s.skill_id}`,
                              "[ VIEW / EDIT ]",
                              () => host.openSkillDetail(s.skill_id),
                              { size: 9.5, px: 5, py: 1 },
                            ),
                          )
                          .when(s.status === "active", (b) =>
                            b.child(
                              retroButton(
                                `sk-dis-${s.skill_id}`,
                                "[ DISABLE ]",
                                (_e, cx) => {
                                  cx.spawn(async (cx) => {
                                    await transitionSkillStatusAction(s.skill_id, "disabled");
                                    cx.notify();
                                  });
                                },
                                { size: 9.5, px: 5, py: 1 },
                              ),
                            ),
                          )
                          .when(
                            s.status === "disabled" ||
                              s.status === "pending_review" ||
                              s.status === "draft" ||
                              s.status === "candidate" ||
                              s.status === "validated",
                            (b) =>
                            b.child(
                              retroButton(
                                `sk-act-${s.skill_id}`,
                                "[ ACTIVATE ]",
                                (_e, cx) => {
                                  cx.spawn(async (cx) => {
                                    const r = await transitionSkillStatusAction(s.skill_id, "active");
                                    host.knBanner = {
                                      ok: r.ok,
                                      text: r.ok ? `Activated "${s.name}" v${s.version}.` : r.error,
                                    };
                                    cx.notify();
                                  });
                                },
                                { active: true, size: 9.5, px: 5, py: 1 },
                              ),
                            ),
                          )
                          .when(s.ownership_scope === "workspace", (b) =>
                            b.child(
                              retroButton(
                                `sk-prom-${s.skill_id}`,
                                "[ PROMOTE->GLOBAL ]",
                                (_e, cx) => {
                                  cx.spawn(async (cx) => {
                                    const r = await promoteSkillAction(s.skill_id, "global", true);
                                    host.knBanner = {
                                      ok: r.ok,
                                      text: r.ok ? `Promoted "${s.name}" to Global (pending_review).` : r.error,
                                    };
                                    cx.notify();
                                  });
                                },
                                { size: 9.5, px: 5, py: 1 },
                              ),
                            ),
                          ),
                      ),
                  )
                  .child(div().text_size(uiTextSize(11)).text_color(C.muted).child(s.description))
                  .child(
                    div()
                      .text_size(uiTextSize(10))
                      .text_color(C.dim)
                      .child(
                        `Roles: ${(s.role_assignments ?? []).join(", ") || "all"} • Loaded: ${s.usage_stats?.times_loaded ?? 0}x${s.source_task_id ? ` • Source: ${s.source_task_id}` : ""}`,
                      ),
                  ),
              ),
            ),
        ),
    )
    .when(tab === "history", (el) =>
      el.child(
        v_flex()
          .id("lrn-hist-scroll")
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(6)
          .overflow_y_scrollbar()
          .when(wsEvals.length === 0, (eEl) =>
            eEl.child(
              div()
                .w_full()
                .p(10)
                .bg(C.card)
                .when(true, chalkBorderOr(C.borderInner))
                .text_size(uiTextSize(11.5))
                .text_color(C.muted)
                .child("No learning evaluations recorded yet. Learning runs automatically only after explicit Product Owner task acceptance."),
            ),
          )
          .children(
            wsEvals.map((ev) =>
              v_flex()
                .id(`ev-${ev.learning_id}`)
                .w_full()
                .p(8)
                .gap(3)
                .bg(C.card)
                .when(true, chalkBorderOr(C.borderInner))
                .child(
                  h_flex()
                    .w_full()
                    .justify_between()
                    .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(outcomeColor(ev.outcome)).child(`${ev.outcome.toUpperCase()} — task:${ev.task_id} (rev ${ev.implementation_revision})`))
                    .child(div().text_size(uiTextSize(10)).text_color(C.dim).child(formatActivityTime(ev.timestamp))),
                )
                .child(div().text_size(uiTextSize(11)).text_color(C.text).child(ev.reason))
                .child(
                  div()
                    .text_size(uiTextSize(10))
                    .text_color(C.muted)
                    .child(
                      `Acceptance: ${ev.acceptance_ref} • Memories: ${ev.generated_memory_ids.length} • Skill Drafts: ${ev.generated_skill_ids.length}`,
                    ),
                ),
            ),
          ),
      ),
    )
    .when(tab === "pending", (el) =>
      el.child(
        v_flex()
          .id("sk-pend-scroll")
          .flex_1()
          .min_h(0)
          .w_full()
          .gap(6)
          .overflow_y_scrollbar()
          .when(pendingSkills.length === 0, (eEl) =>
            eEl.child(
              div()
                .w_full()
                .p(10)
                .bg(C.card)
                .when(true, chalkBorderOr(C.borderInner))
                .text_size(uiTextSize(11.5))
                .text_color(C.muted)
                .child("No pending skill drafts or revalidations."),
            ),
          )
          .children(
            pendingSkills.map((s) =>
              v_flex()
                .id(`pend-${s.skill_id}`)
                .w_full()
                .p(9)
                .gap(4)
                .bg(C.card)
                .when(true, chalkBorderOr(C.amber))
                .child(
                  h_flex()
                    .w_full()
                    .justify_between()
                    .child(div().text_size(uiTextSize(12)).font_semibold().text_color(C.text).child(`${s.name} (${s.ownership_scope} v${s.version})`))
                    .child(
                      h_flex()
                        .gap(5)
                        .child(
                          retroButton(
                            `p-edit-${s.skill_id}`,
                            "[ VIEW / EDIT ]",
                            () => host.openSkillDetail(s.skill_id),
                            { size: 10, px: 6, py: 2 },
                          ),
                        )
                        .child(
                          retroButton(
                            `p-ok-${s.skill_id}`,
                            "[ APPROVE & ACTIVATE ]",
                            (_e, cx) => {
                              cx.spawn(async (cx) => {
                                const r = await transitionSkillStatusAction(s.skill_id, "active");
                                host.knBanner = {
                                  ok: r.ok,
                                  text: r.ok ? `Approved & activated "${s.name}".` : r.error,
                                };
                                cx.notify();
                              });
                            },
                            { active: true, size: 10, px: 6, py: 2 },
                          ),
                        )
                        .child(
                          retroButton(
                            `p-rej-${s.skill_id}`,
                            "[ REJECT ]",
                            (_e, cx) => {
                              cx.spawn(async (cx) => {
                                await transitionSkillStatusAction(s.skill_id, "rejected");
                                host.knBanner = { ok: true, text: `Rejected skill draft "${s.name}".` };
                                cx.notify();
                              });
                            },
                            { size: 10, px: 6, py: 2 },
                          ),
                        ),
                    ),
                )
                .child(div().text_size(uiTextSize(11)).text_color(C.muted).child(s.instructions.slice(0, 260))),
            ),
          ),
      ),
    )
    .when(tab === "discover", (el) => {
      const ds = host.skillDiscoverState ?? {
        loading: false,
        mode: "local",
        localItems: [],
        repos: [],
        repoFiles: [],
        selectedRepo: null,
      };
      const importItem = (item, scope, cx) => {
        cx.spawn(async (cx) => {
          const r = await importDiscoveredSkillAction({
            markdown: item.markdown ?? null,
            rawUrl: item.rawUrl ?? null,
            localPath: item.source === "local" ? item.path : null,
            scope,
            sourceReference: item.path || item.rawUrl || null,
            activate: true,
          });
          host.knBanner = {
            ok: r.ok,
            text: r.ok
              ? r.duplicate
                ? `Skill "${r.skill?.name}" already exists in ${scope}.`
                : `Imported "${r.skill?.name}" (${scope}, active).`
              : r.error || "Import failed.",
          };
          cx.notify();
        });
      };

      return el
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .gap(6)
            .items_center()
            .child(
              retroButton(
                "disc-starter-btn",
                "[ + STARTER GLOBAL ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    const r = await loadStarterSkillsAction();
                    host.knBanner = {
                      ok: true,
                      text: `Loaded ${r.added} starter global skill(s) (total: ${r.total}).`,
                    };
                    cx.notify();
                  });
                },
                { size: 10, px: 7, py: 2 },
              ),
            )
            .child(
              retroButton(
                "disc-local-btn",
                ds.loading && ds.mode === "local" ? "[ SCANNING... ]" : "[ SCAN LOCAL CLI SKILLS ]",
                (_e, cx) => {
                  host.skillDiscoverState = { ...ds, loading: true, mode: "local" };
                  cx.notify();
                  cx.spawn(async (cx) => {
                    try {
                      const r = await scanLocalGlobalSkillsAction();
                      host.skillDiscoverState = {
                        ...host.skillDiscoverState,
                        mode: "local",
                        localItems: r.items ?? [],
                      };
                      host.knBanner = {
                        ok: r.ok,
                        text: r.ok
                          ? `Found ${(r.items ?? []).length} local SKILL.md file(s).`
                          : r.error,
                      };
                    } catch (err) {
                      host.knBanner = { ok: false, text: err?.message || "Local scan failed." };
                    } finally {
                      host.skillDiscoverState = { ...host.skillDiscoverState, loading: false };
                      cx.notify();
                    }
                  });
                },
                { active: ds.mode === "local", size: 10, px: 7, py: 2 },
              ),
            ),
        )
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .gap(6)
            .items_center()
            .child(
              Input.new(host.skillDiscoverQueryInput)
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
                "disc-gh-search",
                ds.loading && ds.mode === "repos" ? "[ SEARCHING... ]" : "[ SEARCH GITHUB ]",
                (_e, cx) => {
                  const q = (host.skillDiscoverQueryInput?.value?.() ?? "").trim();
                  host.skillDiscoverState = { ...ds, loading: true, mode: "repos" };
                  cx.notify();
                  cx.spawn(async (cx) => {
                    try {
                      const r = await searchGitHubSkillReposAction(q);
                      host.skillDiscoverState = {
                        ...host.skillDiscoverState,
                        mode: "repos",
                        repos: r.repos ?? [],
                      };
                      host.knBanner = {
                        ok: r.ok,
                        text: r.ok
                          ? `Found ${(r.repos ?? []).length} GitHub repo(s). Click [ BROWSE SKILL.md ] to inspect.`
                          : r.error,
                      };
                    } catch (err) {
                      host.knBanner = { ok: false, text: err?.message || "GitHub search failed." };
                    } finally {
                      host.skillDiscoverState = { ...host.skillDiscoverState, loading: false };
                      cx.notify();
                    }
                  });
                },
                { active: ds.mode === "repos", size: 10, px: 7, py: 2 },
              ),
            )
            .child(
              retroButton(
                "disc-git-fetch",
                ds.loading && ds.mode === "files" ? "[ FETCHING... ]" : "[ FETCH GIT REPO ]",
                (_e, cx) => {
                  const target = (host.skillDiscoverQueryInput?.value?.() ?? "").trim();
                  host.skillDiscoverState = { ...ds, loading: true, mode: "files", selectedRepo: target };
                  cx.notify();
                  cx.spawn(async (cx) => {
                    try {
                      const r = await fetchGitRepoSkillsAction(target);
                      host.skillDiscoverState = {
                        ...host.skillDiscoverState,
                        mode: "files",
                        selectedRepo: r.repo ?? target,
                        repoFiles: r.files ?? [],
                      };
                      host.knBanner = {
                        ok: r.ok,
                        text: r.ok
                          ? `Found ${(r.files ?? []).length} SKILL.md file(s) in ${r.repo ?? target}.`
                          : r.error,
                      };
                    } catch (err) {
                      host.knBanner = { ok: false, text: err?.message || "Repo fetch failed." };
                    } finally {
                      host.skillDiscoverState = { ...host.skillDiscoverState, loading: false };
                      cx.notify();
                    }
                  });
                },
                { active: ds.mode === "files", size: 10, px: 7, py: 2 },
              ),
            ),
        )
        .child(
          v_flex()
            .id("disc-results-scroll")
            .flex_1()
            .min_h(0)
            .w_full()
            .gap(6)
            .overflow_y_scrollbar()
            .when(ds.mode === "repos", (rEl) =>
              rEl.children(
                (ds.repos ?? []).map((repo) =>
                  h_flex()
                    .id(`disc-repo-${repo.full_name}`)
                    .w_full()
                    .p(8)
                    .gap(8)
                    .items_center()
                    .justify_between()
                    .bg(C.card)
                    .when(true, chalkBorderOr(C.borderInner))
                    .child(
                      v_flex()
                        .flex_1()
                        .min_w(0)
                        .gap(2)
                        .child(
                          div()
                            .text_size(uiTextSize(11.5))
                            .font_semibold()
                            .text_color(C.text)
                            .child(`${repo.full_name}  ★ ${repo.stars}`),
                        )
                        .child(
                          div()
                            .text_size(uiTextSize(10.5))
                            .text_color(C.muted)
                            .child(repo.description || repo.html_url),
                        ),
                    )
                    .child(
                      retroButton(
                        `disc-browse-${repo.full_name}`,
                        "[ BROWSE SKILL.md ]",
                        (_e, cx) => {
                          host.skillDiscoverState = {
                            ...host.skillDiscoverState,
                            loading: true,
                            mode: "files",
                            selectedRepo: repo.full_name,
                          };
                          cx.notify();
                          cx.spawn(async (cx) => {
                            try {
                              const r = await fetchGitRepoSkillsAction(repo.full_name);
                              host.skillDiscoverState = {
                                ...host.skillDiscoverState,
                                mode: "files",
                                selectedRepo: repo.full_name,
                                repoFiles: r.files ?? [],
                              };
                              host.knBanner = {
                                ok: r.ok,
                                text: r.ok
                                  ? `Found ${(r.files ?? []).length} SKILL.md file(s) in ${repo.full_name}.`
                                  : r.error,
                              };
                            } catch (err) {
                              host.knBanner = { ok: false, text: err?.message || "Browse failed." };
                            } finally {
                              host.skillDiscoverState = { ...host.skillDiscoverState, loading: false };
                              cx.notify();
                            }
                          });
                        },
                        { active: true, size: 9.5, px: 6, py: 2 },
                      ),
                    ),
                ),
              ),
            )
            .when(ds.mode === "files", (fEl) =>
              fEl
                .when((ds.repos ?? []).length > 0, (bEl) =>
                  bEl.child(
                    h_flex()
                      .w_full()
                      .pb(4)
                      .child(
                        retroButton(
                          "disc-back-repos",
                          "<- BACK TO GITHUB REPOS",
                          (_e, cx) => {
                            host.skillDiscoverState = { ...host.skillDiscoverState, mode: "repos" };
                            cx.notify();
                          },
                          { size: 9.5, px: 6, py: 2 },
                        ),
                      ),
                  ),
                )
                .children(
                  (ds.repoFiles ?? []).map((f) =>
                    h_flex()
                      .id(`disc-file-${f.path}`)
                      .w_full()
                      .p(8)
                      .gap(8)
                      .items_center()
                      .justify_between()
                      .bg(C.card)
                      .when(true, chalkBorderOr(C.borderInner))
                      .child(
                        v_flex()
                          .flex_1()
                          .min_w(0)
                          .gap(2)
                          .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(f.name))
                          .child(div().text_size(uiTextSize(10)).text_color(C.muted).child(`${f.repo} • ${f.path}`)),
                      )
                      .child(
                        h_flex()
                          .gap(4)
                          .child(
                            retroButton(
                              `disc-imp-ws-${f.path}`,
                              "[ + WORKSPACE ]",
                              (_e, cx) => importItem(f, "workspace", cx),
                              { size: 9.5, px: 6, py: 2 },
                            ),
                          )
                          .child(
                            retroButton(
                              `disc-imp-gl-${f.path}`,
                              "[ + GLOBAL ]",
                              (_e, cx) => importItem(f, "global", cx),
                              { active: true, size: 9.5, px: 6, py: 2 },
                            ),
                          ),
                      ),
                  ),
                ),
            )
            .when(ds.mode === "local", (lEl) =>
              lEl.children(
                (ds.localItems ?? []).map((it) =>
                  h_flex()
                    .id(`disc-loc-${it.path}`)
                    .w_full()
                    .p(8)
                    .gap(8)
                    .items_center()
                    .justify_between()
                    .bg(C.card)
                    .when(true, chalkBorderOr(C.borderInner))
                    .child(
                      v_flex()
                        .flex_1()
                        .min_w(0)
                        .gap(2)
                        .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.text).child(it.name))
                        .child(div().text_size(uiTextSize(10)).text_color(C.muted).child(it.description || it.path)),
                    )
                    .child(
                      h_flex()
                        .gap(4)
                        .child(
                          retroButton(
                            `disc-loc-ws-${it.path}`,
                            "[ + WORKSPACE ]",
                            (_e, cx) => importItem(it, "workspace", cx),
                            { size: 9.5, px: 6, py: 2 },
                          ),
                        )
                        .child(
                          retroButton(
                            `disc-loc-gl-${it.path}`,
                            "[ + GLOBAL ]",
                            (_e, cx) => importItem(it, "global", cx),
                            { active: true, size: 9.5, px: 6, py: 2 },
                          ),
                        ),
                    ),
                ),
              ),
            ),
        );
    });
}
