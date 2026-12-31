// MVP 7 — Skill Detail/Edit Dialog & Memory Detail/Edit Dialog (Soft Retro Terminal).
// Opens as Herdr dialog overlays so users can inspect full instructions/metadata,
// edit fields cleanly with compact 11.5px inputs, save new immutable versions,
// rollback versions, and promote or archive records.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea } from "gpui-base";
import { closeOverlay } from "herdr";
import { C, sectionBadge, retroButton, panelBox,
  uiTextSize,
} from "./ui.js";
import { formatActivityTime } from "./activity.js";
import { MEMORY_CATEGORIES, MEMORY_EVIDENCE_TYPES } from "./memory-service.js";
import { SKILL_OWNERSHIP_SCOPES } from "./skill-service.js";
import {
  getActiveWorkspace,
  getSkillsStore,
  getMemoryStore,
  createSkillAction,
  updateSkillAction,
  rollbackSkillAction,
  transitionSkillStatusAction,
  promoteSkillAction,
  createMemoryAction,
  editMemoryAction,
  archiveMemoryAction,
  promoteMemoryAction,
} from "./controller.js";

function compactInput(state, extra = {}) {
  return Input.new(state)
    .w_full()
    .h(extra.h ?? 26)
    .px(7)
    .bg(C.bg)
    .border_1()
    .border_color(C.borderInner)
    .text_size(uiTextSize(11.5))
    .text_color(C.text);
}

function compactTextarea(state, extra = {}) {
  return Textarea.new(state)
    .w_full()
    .h(extra.h ?? 130)
    .px(7)
    .py(6)
    .bg(C.bg)
    .border_1()
    .border_color(C.borderInner)
    .text_size(uiTextSize(11.5))
    .text_color(C.text);
}

export function renderSkillDetailModal(host, skillId, overlayId) {
  const store = getSkillsStore();
  const skill = (store.skills ?? []).find((s) => s.skill_id === skillId);

  if (!skill) {
    return panelBox("sk-detail-missing")
      .size_full()
      .p(14)
      .gap(10)
      .child(div().text_size(uiTextSize(12.5)).text_color(C.amber).child(`Skill "${skillId}" not found.`))
      .child(retroButton("sk-miss-close", "[ CLOSE ]", () => overlayId && closeOverlay(overlayId)));
  }

  return panelBox("itcc-skill-detail")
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
            .gap(8)
            .child(sectionBadge("SKILL DETAIL & EDIT"))
            .child(div().text_size(uiTextSize(11.5)).text_color(C.purple).child(`[${skill.ownership_scope.toUpperCase()}]`))
            .child(div().text_size(uiTextSize(11.5)).font_semibold().text_color(C.green).child(`v${skill.version} • ${skill.status.toUpperCase()}`)),
        )
        .child(
          retroButton(
            "sk-dlg-close",
            "[ X ]",
            () => overlayId && closeOverlay(overlayId),
            { size: 10.5, px: 7, py: 2 },
          ),
        ),
    )
    .when(Boolean(host.modalBanner), (el) =>
      el.child(
        div()
          .w_full()
          .min_w(0)
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.bg)
          .border_1()
          .border_color(host.modalBanner.ok ? C.green : C.amber)
          .text_size(uiTextSize(11))
          .text_color(host.modalBanner.ok ? C.green : C.amber)
          .child(host.modalBanner.text),
      ),
    )
    .child(
      v_flex()
        .id("sk-dlg-scroll")
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(8)
        .overflow_y_scrollbar()
        .child(
          div()
            .w_full()
            .p(7)
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .text_size(uiTextSize(10.5))
            .text_color(C.muted)
            .child(
              `ID: ${skill.skill_id} • Slug: ${skill.slug} • Loaded: ${skill.usage_stats?.times_loaded ?? 0}x${skill.is_template ? " • PREDEFINED TEMPLATE" : ""}${skill.source_task_id ? ` • Source: ${skill.source_task_id}` : ""}`,
            ),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("SKILL NAME"))
            .child(compactInput(host.skEditNameInput)),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("DESCRIPTION"))
            .child(compactInput(host.skEditDescInput)),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("ASSIGNED ROLES (comma-separated)"))
            .child(compactInput(host.skEditRolesInput)),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("INSTRUCTIONS (Step-by-step reusable procedure — Enter for new line)"))
            .child(compactTextarea(host.skEditInstInput, { h: 130 })),
        )
        .child(
          h_flex()
            .w_full()
            .gap(8)
            .child(
              v_flex()
                .flex_1()
                .gap(3)
                .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("EXPECTED OUTPUTS"))
                .child(compactInput(host.skEditOutInput)),
            )
            .child(
              v_flex()
                .flex_1()
                .gap(3)
                .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("VALIDATION CRITERIA"))
                .child(compactInput(host.skEditValInput)),
            ),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("CHANGE REASON (for new version)"))
            .child(compactInput(host.skEditReasonInput)),
        )
        .child(
          v_flex()
            .w_full()
            .p(8)
            .gap(4)
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.text).child(`VERSION HISTORY (${(skill.versions ?? []).length})`))
            .children(
              [...(skill.versions ?? [])].reverse().slice(0, 6).map((v) =>
                h_flex()
                  .id(`sk-ver-${v.version}`)
                  .w_full()
                  .items_center()
                  .justify_between()
                  .px(4)
                  .py(2)
                  .bg(C.bg)
                  .child(
                    div()
                      .text_size(uiTextSize(10.5))
                      .text_color(v.version === skill.version ? C.green : C.muted)
                      .child(`v${v.version} • ${v.change_reason} (${v.author}, ${formatActivityTime(v.created_at)})`),
                  )
                  .when(v.version !== skill.version, (b) =>
                    b.child(
                      retroButton(
                        `sk-rb-${v.version}`,
                        `[ ROLLBACK v${v.version} ]`,
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            const r = await rollbackSkillAction(skill.skill_id, v.version);
                            if (r.ok && r.skill) {
                              host.skEditInstInput?.set_value?.(r.skill.instructions ?? "");
                            }
                            host.modalBanner = {
                              ok: r.ok,
                              text: r.ok ? `Rolled back to v${v.version} (now v${r.skill.version}).` : r.error,
                            };
                            cx.notify();
                          });
                        },
                        { size: 9.5, px: 5, py: 1 },
                      ),
                    ),
                  ),
              ),
            ),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .pt(6)
        .border_t_1()
        .border_color(C.borderInner)
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .gap(6)
            .child(
              retroButton(
                "sk-dlg-toggle",
                skill.status === "active" ? "[ DISABLE ]" : "[ ACTIVATE ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    const next = skill.status === "active" ? "disabled" : "active";
                    const r = await transitionSkillStatusAction(skill.skill_id, next);
                    host.modalBanner = {
                      ok: r.ok,
                      text: r.ok ? `Skill status changed to ${next}.` : r.error,
                    };
                    cx.notify();
                  });
                },
                { size: 10.5, px: 7, py: 3 },
              ),
            )
            .when(skill.ownership_scope === "workspace", (b) =>
              b.child(
                retroButton(
                  "sk-dlg-prom",
                  "[ PROMOTE -> GLOBAL ]",
                  (_e, cx) => {
                    cx.spawn(async (cx) => {
                      const r = await promoteSkillAction(skill.skill_id, "global", true);
                      host.modalBanner = {
                        ok: r.ok,
                        text: r.ok ? "Promoted copy to Global (pending_review)." : r.error,
                      };
                      cx.notify();
                    });
                  },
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
                "sk-dlg-save",
                "[ SAVE NEW VERSION ]",
                (_e, cx) => {
                  const roles = (host.skEditRolesInput?.value?.() ?? "")
                    .split(",")
                    .map((r) => r.trim())
                    .filter(Boolean);
                  cx.spawn(async (cx) => {
                    const r = await updateSkillAction(skill.skill_id, {
                      name: host.skEditNameInput?.value?.() ?? skill.name,
                      description: host.skEditDescInput?.value?.() ?? skill.description,
                      role_assignments: roles,
                      instructions: host.skEditInstInput?.value?.() ?? skill.instructions,
                      expected_outputs: host.skEditOutInput?.value?.() ?? skill.expected_outputs,
                      validation_criteria: host.skEditValInput?.value?.() ?? skill.validation_criteria,
                      change_reason: host.skEditReasonInput?.value?.() ?? "Updated in Skill Detail dialog",
                    });
                    host.modalBanner = {
                      ok: r.ok,
                      text: r.ok ? `Saved v${r.skill.version} of "${r.skill.name}".` : r.error,
                    };
                    if (r.ok) host.skEditReasonInput?.set_value?.("");
                    cx.notify();
                  });
                },
                { active: true, size: 10.5, px: 9, py: 3 },
              ),
            ),
        ),
    );
}

export function renderMemoryDetailModal(host, memoryId, overlayId) {
  const store = getMemoryStore();
  const mem = (store.records ?? []).find((m) => m.memory_id === memoryId);

  if (!mem) {
    return panelBox("mem-detail-missing")
      .size_full()
      .p(14)
      .gap(10)
      .child(div().text_size(uiTextSize(12.5)).text_color(C.amber).child(`Memory "${memoryId}" not found.`))
      .child(retroButton("mem-miss-close", "[ CLOSE ]", () => overlayId && closeOverlay(overlayId)));
  }

  const activeCat = host.memEditCategory ?? mem.category;

  return panelBox("itcc-memory-detail")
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
            .gap(8)
            .child(sectionBadge("MEMORY DETAIL & EDIT"))
            .child(div().text_size(uiTextSize(11.5)).text_color(C.amber).child(`[${mem.scope.toUpperCase()}]`))
            .child(div().text_size(uiTextSize(11.5)).text_color(C.green).child(`v${mem.version} • ${mem.evidence_type}`)),
        )
        .child(
          retroButton(
            "mem-dlg-close",
            "[ X ]",
            () => overlayId && closeOverlay(overlayId),
            { size: 10.5, px: 7, py: 2 },
          ),
        ),
    )
    .when(Boolean(host.modalBanner), (el) =>
      el.child(
        div()
          .w_full()
          .min_w(0)
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.bg)
          .border_1()
          .border_color(host.modalBanner.ok ? C.green : C.amber)
          .text_size(uiTextSize(11))
          .text_color(host.modalBanner.ok ? C.green : C.amber)
          .child(host.modalBanner.text),
      ),
    )
    .child(
      v_flex()
        .id("mem-dlg-scroll")
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(8)
        .overflow_y_scrollbar()
        .child(
          div()
            .w_full()
            .p(7)
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .text_size(uiTextSize(10.5))
            .text_color(C.muted)
            .child(
              `ID: ${mem.memory_id} • Workspace: ${mem.workspace_id ?? "global"} • Updated: ${formatActivityTime(mem.updated_at)}${mem.archived ? " • ARCHIVED" : ""}`,
            ),
        )
        .child(
          h_flex()
            .w_full()
            .gap(8)
            .items_end()
            .child(
              v_flex()
                .flex_1()
                .gap(3)
                .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("TITLE"))
                .child(compactInput(host.memEditTitleInput)),
            )
            .child(
              v_flex()
                .gap(3)
                .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("CATEGORY"))
                .child(
                  retroButton(
                    "mem-dlg-cat",
                    activeCat,
                    (_e, cx) => {
                      host.memEditCategory =
                        MEMORY_CATEGORIES[(MEMORY_CATEGORIES.indexOf(activeCat) + 1) % MEMORY_CATEGORIES.length];
                      cx.notify();
                    },
                    { size: 11, px: 8, py: 4 },
                  ),
                ),
            ),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("CONTENT (Enter for new line)"))
            .child(compactTextarea(host.memEditContentInput, { h: 130 })),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("SOURCE REFERENCE"))
            .child(compactInput(host.memEditSourceInput)),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .pt(6)
        .border_t_1()
        .border_color(C.borderInner)
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .gap(6)
            .child(
              retroButton(
                "mem-dlg-arch",
                mem.archived ? "[ RESTORE ]" : "[ ARCHIVE ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    await archiveMemoryAction(mem.memory_id, !mem.archived);
                    host.modalBanner = { ok: true, text: mem.archived ? "Restored memory." : "Archived memory." };
                    cx.notify();
                  });
                },
                { size: 10.5, px: 7, py: 3 },
              ),
            )
            .when(mem.scope !== "global", (b) =>
              b.child(
                retroButton(
                  "mem-dlg-prom-g",
                  "[ PROMOTE -> GLOBAL ]",
                  (_e, cx) => {
                    cx.spawn(async (cx) => {
                      const r = await promoteMemoryAction(mem.memory_id, "global", { explicitUserApproval: true });
                      host.modalBanner = {
                        ok: r.ok,
                        text: r.ok ? "Promoted copy to Global Memory." : r.error,
                      };
                      cx.notify();
                    });
                  },
                  { size: 10.5, px: 7, py: 3 },
                ),
              ),
            ),
        )
        .child(
          retroButton(
            "mem-dlg-save",
            "[ SAVE MEMORY ]",
            (_e, cx) => {
              cx.spawn(async (cx) => {
                const r = await editMemoryAction(mem.memory_id, {
                  title: host.memEditTitleInput?.value?.() ?? mem.title,
                  content: host.memEditContentInput?.value?.() ?? mem.content,
                  category: host.memEditCategory ?? mem.category,
                  source_reference: host.memEditSourceInput?.value?.() ?? mem.source_reference,
                });
                host.modalBanner = {
                  ok: r.ok,
                  text: r.ok ? `Saved v${r.record.version} of "${r.record.title}".` : r.error,
                };
                cx.notify();
              });
            },
            { active: true, size: 10.5, px: 9, py: 3 },
          ),
        ),
    );
}

export function renderSkillCreateModal(host, overlayId) {
  const ws = getActiveWorkspace();
  const scope = host.skCreateScope ?? "workspace";

  return panelBox("itcc-skill-create")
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
            .gap(8)
            .child(sectionBadge("CREATE SKILL"))
            .child(div().text_size(uiTextSize(11.5)).text_color(C.muted).child(`Workspace: ${ws?.name ?? "Herdr Core"}`)),
        )
        .child(
          retroButton(
            "sk-cr-close",
            "[ X ]",
            () => overlayId && closeOverlay(overlayId),
            { size: 10.5, px: 7, py: 2 },
          ),
        ),
    )
    .when(Boolean(host.modalBanner), (el) =>
      el.child(
        div()
          .w_full()
          .min_w(0)
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.bg)
          .border_1()
          .border_color(host.modalBanner.ok ? C.green : C.amber)
          .text_size(uiTextSize(11))
          .text_color(host.modalBanner.ok ? C.green : C.amber)
          .child(host.modalBanner.text),
      ),
    )
    .child(
      v_flex()
        .id("sk-cr-scroll")
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(8)
        .overflow_y_scrollbar()
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("OWNERSHIP SCOPE"))
            .child(
              h_flex()
                .w_full()
                .gap(5)
                .children(
                  SKILL_OWNERSHIP_SCOPES.map((sc) =>
                    retroButton(
                      `sk-cr-sc-${sc}`,
                      sc.toUpperCase(),
                      (_e, cx) => {
                        host.skCreateScope = sc;
                        cx.notify();
                      },
                      { active: scope === sc, size: 10, px: 7, py: 2 },
                    ),
                  ),
                ),
            ),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("SKILL NAME"))
            .child(compactInput(host.skCreateNameInput)),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("DESCRIPTION"))
            .child(compactInput(host.skCreateDescInput)),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("ASSIGNED ROLES (comma-separated)"))
            .child(compactInput(host.skCreateRolesInput)),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("INSTRUCTIONS (Step-by-step reusable procedure — Enter for new line)"))
            .child(compactTextarea(host.skCreateInstInput, { h: 150 })),
        )
        .child(
          h_flex()
            .w_full()
            .gap(8)
            .child(
              v_flex()
                .flex_1()
                .gap(3)
                .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("EXPECTED OUTPUTS"))
                .child(compactInput(host.skCreateOutInput)),
            )
            .child(
              v_flex()
                .flex_1()
                .gap(3)
                .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("VALIDATION CRITERIA"))
                .child(compactInput(host.skCreateValInput)),
            ),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .pt(6)
        .border_t_1()
        .border_color(C.borderInner)
        .items_center()
        .justify_end()
        .gap(8)
        .child(
          retroButton(
            "sk-cr-cancel",
            "[ CANCEL ]",
            () => overlayId && closeOverlay(overlayId),
            { size: 10.5, px: 8, py: 3 },
          ),
        )
        .child(
          retroButton(
            "sk-cr-save",
            "[ CREATE SKILL ]",
            (_e, cx) => {
              const name = host.skCreateNameInput?.value?.() ?? "";
              const description =
                (host.skCreateDescInput?.value?.() ?? "").trim() ||
                `Workspace procedure for ${ws?.name ?? "Herdr Core"}`;
              const instructions = host.skCreateInstInput?.value?.() ?? "";
              const roles = (host.skCreateRolesInput?.value?.() ?? "")
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);
              const expected_outputs = host.skCreateOutInput?.value?.() ?? "";
              const validation_criteria = host.skCreateValInput?.value?.() ?? "";
              cx.spawn(async (cx) => {
                const r = await createSkillAction({
                  name,
                  description,
                  ownership_scope: scope,
                  workspace_id: scope === "global" ? null : ws?.workspace_id ?? "ws-herdr-core",
                  component_id: scope === "component" ? ws?.components?.[0]?.component_id ?? null : null,
                  role_assignments: roles,
                  instructions,
                  expected_outputs,
                  validation_criteria,
                  status: "pending_review",
                });
                if (r.ok && !r.duplicate) {
                  if (overlayId) closeOverlay(overlayId);
                  return;
                }
                host.modalBanner = {
                  ok: r.ok,
                  text: r.ok
                    ? `Equivalent skill "${r.skill.name}" already exists.`
                    : r.error,
                };
                cx.notify();
              });
            },
            { active: true, size: 10.5, px: 9, py: 3 },
          ),
        ),
    );
}

export function renderMemoryCreateModal(host, overlayId) {
  const ws = getActiveWorkspace();
  const scope = host.memCreateScope ?? "workspace";
  const category = host.memCreateCategory ?? "architecture";

  return panelBox("itcc-memory-create")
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
            .gap(8)
            .child(sectionBadge("CREATE MEMORY"))
            .child(div().text_size(uiTextSize(11.5)).text_color(C.muted).child(`Workspace: ${ws?.name ?? "Herdr Core"}`)),
        )
        .child(
          retroButton(
            "mem-cr-close",
            "[ X ]",
            () => overlayId && closeOverlay(overlayId),
            { size: 10.5, px: 7, py: 2 },
          ),
        ),
    )
    .when(Boolean(host.modalBanner), (el) =>
      el.child(
        div()
          .w_full()
          .min_w(0)
          .flex_none()
          .px(8)
          .py(4)
          .bg(C.bg)
          .border_1()
          .border_color(host.modalBanner.ok ? C.green : C.amber)
          .text_size(uiTextSize(11))
          .text_color(host.modalBanner.ok ? C.green : C.amber)
          .child(host.modalBanner.text),
      ),
    )
    .child(
      v_flex()
        .id("mem-cr-scroll")
        .flex_1()
        .min_h(0)
        .w_full()
        .gap(8)
        .overflow_y_scrollbar()
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("MEMORY SCOPE"))
            .child(
              h_flex()
                .w_full()
                .gap(5)
                .children(
                  ["workspace", "global", "component"].map((sc) =>
                    retroButton(
                      `mem-cr-sc-${sc}`,
                      sc.toUpperCase(),
                      (_e, cx) => {
                        host.memCreateScope = sc;
                        cx.notify();
                      },
                      { active: scope === sc, size: 10, px: 7, py: 2 },
                    ),
                  ),
                ),
            ),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("CATEGORY"))
            .child(
              h_flex()
                .w_full()
                .flex_wrap()
                .gap(5)
                .children(
                  MEMORY_CATEGORIES.map((cat) =>
                    retroButton(
                      `mem-cr-cat-${cat}`,
                      cat,
                      (_e, cx) => {
                        host.memCreateCategory = cat;
                        cx.notify();
                      },
                      { active: category === cat, size: 10, px: 6, py: 2 },
                    ),
                  ),
                ),
            ),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("TITLE"))
            .child(compactInput(host.memCreateTitleInput)),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("CONTENT (Structured fact / convention — Enter for new line)"))
            .child(compactTextarea(host.memCreateContentInput, { h: 150 })),
        )
        .child(
          v_flex()
            .w_full()
            .gap(3)
            .child(div().text_size(uiTextSize(10.5)).font_semibold().text_color(C.muted).child("SOURCE REFERENCE"))
            .child(compactInput(host.memCreateSourceInput)),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .pt(6)
        .border_t_1()
        .border_color(C.borderInner)
        .items_center()
        .justify_end()
        .gap(8)
        .child(
          retroButton(
            "mem-cr-cancel",
            "[ CANCEL ]",
            () => overlayId && closeOverlay(overlayId),
            { size: 10.5, px: 8, py: 3 },
          ),
        )
        .child(
          retroButton(
            "mem-cr-save",
            "[ SAVE MEMORY ]",
            (_e, cx) => {
              const title = host.memCreateTitleInput?.value?.() ?? "";
              const content = host.memCreateContentInput?.value?.() ?? "";
              const source_reference = (host.memCreateSourceInput?.value?.() ?? "").trim() || "user:manual";
              cx.spawn(async (cx) => {
                const res = await createMemoryAction({
                  scope,
                  workspace_id: scope === "global" ? null : ws?.workspace_id,
                  component_id: scope === "component" ? ws?.components?.[0]?.component_id ?? null : null,
                  title,
                  content,
                  category,
                  evidence_type: MEMORY_EVIDENCE_TYPES.USER_PROVIDED,
                  source_reference,
                });
                if (res.ok) {
                  if (overlayId) closeOverlay(overlayId);
                  return;
                }
                host.modalBanner = { ok: false, text: res.error };
                cx.notify();
              });
            },
            { active: true, size: 10.5, px: 9, py: 3 },
          ),
        ),
    );
}
