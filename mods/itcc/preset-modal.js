// Agent Presets Management Modal UI (`part: "agent-presets"`, QoL-1 Feature 5).
// Accessible from Agents view, Team Management, and Command Palette.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea } from "gpui-base";
import { closeOverlay } from "herdr";
import { C, sectionBadge, retroButton, pixelAvatar,
  uiTextSize,
} from "./ui.js";
import {
  getPresetsStore,
  getActiveWorkspace,
  getWorkspacesStore,
  getActiveProjectTeam,
  getProviderProbes,
  getSkillsStore,
  savePresetAction,
  saveCurrentTeamAsPresetAction,
  duplicatePresetAction,
  deletePresetAction,
  importPresetAction,
  applyPresetToActiveWorkspaceAction,
  getCurrentProjectName,
} from "./controller.js";
import { previewPresetApplication, exportPresetJson } from "./preset-service.js";

export function renderAgentPresetsModal(view, overlayId) {
  const store = getPresetsStore();
  const presets = store.presets ?? [];
  const activeWs = getActiveWorkspace();
  const targetName = activeWs?.name ?? getCurrentProjectName();
  const targetTeam = getActiveProjectTeam(targetName);
  const workspaces = (getWorkspacesStore().workspaces ?? []).map((w) => w.name);
  const probes = getProviderProbes();
  const availableProviders = Object.entries(probes)
    .filter(([, p]) => p?.available)
    .map(([id]) => id);
  const availableSkills = (getSkillsStore().skills ?? []).map((s) => s.slug || s.name);

  if (!view.selectedPresetId || !presets.some((p) => p.preset_id === view.selectedPresetId)) {
    view.selectedPresetId = presets[0]?.preset_id ?? null;
  }
  const selected = presets.find((p) => p.preset_id === view.selectedPresetId) ?? null;
  const preview = selected
    ? previewPresetApplication({
        preset: selected,
        targetTeam,
        targetWorkspaceName: targetName,
        knownWorkspaceNames: workspaces,
        availableProviders: availableProviders.length > 0 ? availableProviders : null,
        availableSkills,
      })
    : null;

  const setBanner = (msg, isErr = false) => {
    view.presetBanner = { msg, isErr };
  };

  return v_flex()
    .id("itcc-agent-presets-modal")
    .size_full()
    .bg(C.bg)
    .border_1()
    .border_color(C.border)
    .p(12)
    .gap(8)
    .child(
      h_flex()
        .w_full()
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .items_center()
            .gap(8)
            .child(sectionBadge("AGENT PRESETS"))
            .child(
              div()
                .text_size(uiTextSize(11.5))
                .text_color(C.muted)
                .child(`Target Workspace: ${targetName}`),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton("preset-save-team", "[ SAVE CURRENT TEAM ]", (_e, cx) => {
                const nameVal = (view.presetNameInput?.value?.() ?? "").trim() || `${targetName} Team`;
                const descVal = (view.presetDescInput?.value?.() ?? "").trim();
                cx.spawn(async (cx) => {
                  const res = await saveCurrentTeamAsPresetAction(nameVal, descVal);
                  if (res.ok) {
                    view.selectedPresetId = res.preset.preset_id;
                    setBanner(`Saved team preset "${res.preset.name}".`);
                  } else {
                    setBanner(res.error ?? "Failed to save team preset.", true);
                  }
                  cx.notify();
                });
              }),
            )
            .child(
              retroButton("preset-close", "[ CLOSE ]", () => {
                if (overlayId) closeOverlay(overlayId);
              }),
            ),
        ),
    )
    .when(Boolean(view.presetBanner), (el) =>
      el.child(
        div()
          .w_full()
          .px(8)
          .py(5)
          .bg(C.card)
          .border_1()
          .border_color(view.presetBanner.isErr ? C.red : C.green)
          .text_size(uiTextSize(11.5))
          .text_color(view.presetBanner.isErr ? C.red : C.green)
          .child(view.presetBanner.msg),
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
            .w(240)
            .h_full()
            .bg(C.panel)
            .border_1()
            .border_color(C.borderInner)
            .p(8)
            .gap(6)
            .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.muted).child("PRESETS"))
            .child(
              v_flex()
                .flex_1()
                .min_h(0)
                .gap(4)
                .overflow_y_scrollbar()
                .children(
                  presets.map((p) => {
                    const active = p.preset_id === selected?.preset_id;
                    return div()
                      .id(`preset-item-${p.preset_id}`)
                      .w_full()
                      .p(7)
                      .bg(active ? C.activeNav : C.card)
                      .border_1()
                      .border_color(active ? C.sage : C.borderInner)
                      .cursor_pointer()
                      .on_click((_e, cx) => {
                        view.selectedPresetId = p.preset_id;
                        view.presetMode = "preview";
                        cx.notify();
                      })
                      .child(
                        div()
                          .text_size(uiTextSize(11.5))
                          .font_semibold()
                          .text_color(C.text)
                          .child(p.name),
                      )
                      .child(
                        div()
                          .text_size(uiTextSize(10))
                          .text_color(C.muted)
                          .child(`${(p.roles ?? []).length} roles${p.isStarter ? " • starter" : ""}`),
                      );
                  }),
                ),
            )
            .child(
              h_flex()
                .w_full()
                .gap(4)
                .child(
                  retroButton("preset-new-btn", "[ + NEW ]", (_e, cx) => {
                    view.presetMode = "create";
                    cx.notify();
                  }),
                )
                .child(
                  retroButton("preset-import-btn", "[ IMPORT ]", (_e, cx) => {
                    view.presetMode = "import";
                    cx.notify();
                  }),
                ),
            ),
        )
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .h_full()
            .bg(C.panel)
            .border_1()
            .border_color(C.borderInner)
            .p(10)
            .gap(8)
            .overflow_y_scrollbar()
            .when(view.presetMode === "create" || view.presetMode === "edit", (el) =>
              el
                .child(sectionBadge(view.presetMode === "edit" ? "EDIT PRESET" : "CREATE PRESET"))
                .child(
                  Input.new(view.presetNameInput)
                    .w_full()
                    .px(8)
                    .py(5)
                    .bg(C.card)
                    .border_1()
                    .border_color(C.border)
                    .text_size(uiTextSize(12))
                    .text_color(C.text),
                )
                .child(
                  Textarea.new(view.presetDescInput)
                    .w_full()
                    .h(60)
                    .px(8)
                    .py(5)
                    .bg(C.card)
                    .border_1()
                    .border_color(C.border)
                    .text_size(uiTextSize(11.5))
                    .text_color(C.text),
                )
                .child(
                  h_flex()
                    .gap(6)
                    .child(
                      retroButton(
                        "preset-save-form",
                        "[ SAVE PRESET ]",
                        (_e, cx) => {
                          const name = (view.presetNameInput?.value?.() ?? "").trim();
                          const description = (view.presetDescInput?.value?.() ?? "").trim();
                          cx.spawn(async (cx) => {
                            const res = await savePresetAction(
                              view.presetMode === "edit" ? selected?.preset_id : null,
                              {
                                name,
                                description,
                                roles: view.presetMode === "edit" ? selected?.roles ?? [] : selected?.roles ?? [],
                              },
                            );
                            if (res.ok) {
                              view.selectedPresetId = res.preset.preset_id;
                              view.presetMode = "preview";
                              setBanner(`Saved preset "${res.preset.name}".`);
                            } else {
                              setBanner(res.error ?? "Failed to save preset.", true);
                            }
                            cx.notify();
                          });
                        },
                        { active: true },
                      ),
                    )
                    .child(
                      retroButton("preset-cancel-form", "[ CANCEL ]", (_e, cx) => {
                        view.presetMode = "preview";
                        cx.notify();
                      }),
                    ),
                ),
            )
            .when(view.presetMode === "import", (el) =>
              el
                .child(sectionBadge("IMPORT PRESET JSON"))
                .child(
                  Textarea.new(view.presetImportInput)
                    .w_full()
                    .h(180)
                    .px(8)
                    .py(6)
                    .bg(C.card)
                    .border_1()
                    .border_color(C.border)
                    .text_size(uiTextSize(11))
                    .text_color(C.text),
                )
                .child(
                  h_flex()
                    .gap(6)
                    .child(
                      retroButton(
                        "preset-do-import",
                        "[ IMPORT JSON ]",
                        (_e, cx) => {
                          const jsonText = view.presetImportInput?.value?.() ?? "";
                          cx.spawn(async (cx) => {
                            const res = await importPresetAction(jsonText);
                            if (res.ok) {
                              view.selectedPresetId = res.preset.preset_id;
                              view.presetMode = "preview";
                              setBanner(`Imported preset "${res.preset.name}".`);
                            } else {
                              setBanner(res.error ?? "Import failed.", true);
                            }
                            cx.notify();
                          });
                        },
                        { active: true },
                      ),
                    )
                    .child(
                      retroButton("preset-cancel-import", "[ CANCEL ]", (_e, cx) => {
                        view.presetMode = "preview";
                        cx.notify();
                      }),
                    ),
                ),
            )
            .when(view.presetMode !== "create" && view.presetMode !== "edit" && view.presetMode !== "import" && Boolean(selected), (el) =>
              el
                .child(
                  h_flex()
                    .w_full()
                    .items_center()
                    .justify_between()
                    .child(
                      v_flex()
                        .gap(2)
                        .child(div().text_size(uiTextSize(13)).font_semibold().text_color(C.text).child(selected.name))
                        .child(div().text_size(uiTextSize(11)).text_color(C.muted).child(selected.description || "No description")),
                    )
                    .child(
                      h_flex()
                        .gap(4)
                        .child(
                          retroButton("preset-edit", "[ EDIT ]", (_e, cx) => {
                            view.presetNameInput?.set_value?.(selected.name);
                            view.presetDescInput?.set_value?.(selected.description ?? "");
                            view.presetMode = "edit";
                            cx.notify();
                          }),
                        )
                        .child(
                          retroButton("preset-dup", "[ DUPLICATE ]", (_e, cx) => {
                            cx.spawn(async (cx) => {
                              const res = await duplicatePresetAction(selected.preset_id);
                              if (res.ok) {
                                view.selectedPresetId = res.preset.preset_id;
                                setBanner(`Duplicated as "${res.preset.name}".`);
                              }
                              cx.notify();
                            });
                          }),
                        )
                        .child(
                          retroButton("preset-export", "[ EXPORT JSON ]", (_e, cx) => {
                            view.presetExportPreview = exportPresetJson(selected);
                            setBanner(`Exported JSON for "${selected.name}" below.`);
                            cx.notify();
                          }),
                        )
                        .when(!selected.isStarter, (b) =>
                          b.child(
                            retroButton("preset-del", "[ DELETE ]", (_e, cx) => {
                              cx.spawn(async (cx) => {
                                const res = await deletePresetAction(selected.preset_id);
                                if (res.ok) {
                                  view.selectedPresetId = null;
                                  setBanner(`Deleted preset "${selected.name}".`);
                                }
                                cx.notify();
                              });
                            }),
                          ),
                        ),
                    ),
                )
                .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.muted).child("ROLES IN PRESET"))
                .child(
                  v_flex()
                    .w_full()
                    .gap(4)
                    .children(
                      (selected.roles ?? []).map((r) =>
                        h_flex()
                          .w_full()
                          .p(6)
                          .bg(C.card)
                          .border_1()
                          .border_color(C.borderInner)
                          .items_center()
                          .gap(8)
                          .child(pixelAvatar(r.avatar, 20, 20))
                          .child(
                            div()
                              .flex_1()
                              .text_size(uiTextSize(11.5))
                              .text_color(C.text)
                              .child(`${r.name} (${r.roleKey}) • ${r.provider}/${r.model}`),
                          ),
                      ),
                    ),
                )
                .when(Boolean(preview?.ok), (pel) =>
                  pel
                    .child(div().text_size(uiTextSize(11)).font_semibold().text_color(C.sage).child(`APPLICATION PREVIEW -> ${targetName}`))
                    .child(
                      v_flex()
                        .w_full()
                        .p(8)
                        .bg(C.card)
                        .border_1()
                        .border_color(C.border)
                        .gap(4)
                        .child(
                          div()
                            .text_size(uiTextSize(11))
                            .text_color(C.green)
                            .child(`+ Add (${preview.toAdd.length}): ${preview.toAdd.map((x) => x.targetId).join(", ") || "none"}`),
                        )
                        .child(
                          div()
                            .text_size(uiTextSize(11))
                            .text_color(C.amber)
                            .child(`~ Existing/Update (${preview.toUpdate.length}): ${preview.toUpdate.map((x) => x.targetId).join(", ") || "none"}`),
                        )
                        .child(
                          div()
                            .text_size(uiTextSize(11))
                            .text_color(C.muted)
                            .child(`= Retain (${preview.toRetain.length}): ${preview.toRetain.map((r) => r.id).join(", ") || "none"}`),
                        )
                        .when(preview.conflicts.length > 0, (c) =>
                          c.child(div().text_size(uiTextSize(10.5)).text_color(C.red).child(`Conflicts: ${preview.conflicts.join(" | ")}`)),
                        )
                        .when(preview.missingProviders.length > 0, (c) =>
                          c.child(div().text_size(uiTextSize(10.5)).text_color(C.amber).child(`Missing providers: ${preview.missingProviders.join(", ")}`)),
                        )
                        .when(preview.unavailableSkills.length > 0, (c) =>
                          c.child(div().text_size(uiTextSize(10.5)).text_color(C.amber).child(`Unavailable skills: ${preview.unavailableSkills.join(", ")}`)),
                        )
                        .child(
                          h_flex()
                            .pt(4)
                            .gap(6)
                            .child(
                              retroButton(
                                "preset-apply-merge",
                                "[ APPLY (NON-DESTRUCTIVE MERGE) ]",
                                (_e, cx) => {
                                  cx.spawn(async (cx) => {
                                    const res = await applyPresetToActiveWorkspaceAction(selected.preset_id, {
                                      overwriteExisting: false,
                                    });
                                    if (res.ok) {
                                      setBanner(
                                        `Applied "${selected.name}" to ${targetName}: added ${res.added.length}, retained ${res.skipped.length}.`,
                                      );
                                    } else {
                                      setBanner(res.error ?? "Apply failed.", true);
                                    }
                                    cx.notify();
                                  });
                                },
                                { active: true },
                              ),
                            )
                            .when(preview.toUpdate.length > 0, (b) =>
                              b.child(
                                retroButton("preset-apply-overwrite", "[ AUTHORIZE OVERWRITE EXISTING ]", (_e, cx) => {
                                  cx.spawn(async (cx) => {
                                    const res = await applyPresetToActiveWorkspaceAction(selected.preset_id, {
                                      overwriteExisting: true,
                                    });
                                    if (res.ok) {
                                      setBanner(
                                        `Applied "${selected.name}" (overwrite): added ${res.added.length}, updated ${res.updated.length}.`,
                                      );
                                    } else {
                                      setBanner(res.error ?? "Apply failed.", true);
                                    }
                                    cx.notify();
                                  });
                                }),
                              ),
                            ),
                        ),
                    ),
                )
                .when(Boolean(view.presetExportPreview), (ex) =>
                  ex.child(
                    div()
                      .w_full()
                      .p(8)
                      .bg(C.card)
                      .border_1()
                      .border_color(C.borderInner)
                      .text_size(uiTextSize(10.5))
                      .text_color(C.muted)
                      .child(view.presetExportPreview),
                  ),
                ),
            ),
        ),
    );
}
