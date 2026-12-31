// Dynamic IT Division Team Management Modal (`part: "team-mgmt"`).
// Supports adding custom roles, duplicating, reordering, enabling/disabling,
// setting primary coordinator, and archiving with active-task reassignment protection.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea } from "gpui-base";
import { closeOverlay } from "herdr";
import {
  C,
  sectionBadge,
  retroButton,
  pixelAvatar,
  uiTextSize,
} from "./ui.js";
import {
  AVAILABLE_AVATARS,
  ACTIVATION_POLICIES,
  DEFAULT_ROLE_TEMPLATES,
} from "./roles.js";
import { PROVIDERS } from "./providers.js";
import { getSortedRoles, buildWorkspaceScopedRoleId } from "./team-service.js";
import {
  getActiveWorkspace,
  getWorkspacesStore,
  getActiveProjectTeam,
  getTasksStore,
  addCustomRoleAction,
  saveRoleConfiguration,
  duplicateRoleAction,
  copyRoleFromWorkspaceAction,
  reorderRoleAction,
  toggleRoleEnabled,
  setPrimaryCoordinatorAction,
  deleteRolePermanentlyAction,
} from "./controller.js";

export function renderTeamManagementModal(view, project, overlayId) {
  const team = getActiveProjectTeam(project);
  const roles = getSortedRoles(team, { includeArchived: Boolean(view.showArchivedRoles) });
  const enabledRoles = getSortedRoles(team, { onlyEnabled: true });
  const activeTasks = getTasksStore().tasks.filter(
    (t) =>
      t.project_id === project &&
      !t.archived &&
      t.status !== "done" &&
      t.status !== "cancelled",
  );

  const tab = view.teamTab ?? "roster";
  const draft = view.roleDraft ?? {
    provider: "agy",
    avatar: "security-engineer",
    activation_policy: "on_demand",
    max_concurrent_instances: 1,
    reports_to: team.primary_coordinator_id ?? "product-owner",
  };

  const setBanner = (msg, isErr = false) => {
    view.teamBanner = { msg, isErr };
  };

  const roleTextarea = (state, h = 64) =>
    Textarea.new(state)
      .w_full()
      .h(h)
      .px(8)
      .py(6)
      .bg(C.card)
      .border_1()
      .border_color(C.border)
      .text_size(uiTextSize(11.5))
      .text_color(C.text);

  const cycleDraft = (key, values) => {
    const idx = values.indexOf(draft[key]);
    view.roleDraft = { ...draft, [key]: values[(idx + 1) % values.length] };
  };

  const resetRoleForm = () => {
    const defaultProv = PROVIDERS[0];
    view.editingRoleId = null;
    view.selectedRoleTemplate = null;
    view.roleDraft = {
      provider: defaultProv.id,
      avatar: "security-engineer",
      activation_policy: "on_demand",
      max_concurrent_instances: 1,
      reports_to: team.primary_coordinator_id ?? "product-owner",
    };
    view.rmNameInput.set_value("");
    view.rmIdInput.set_value("");
    view.rmDescInput.set_value("");
    view.rmCapsInput.set_value("");
    view.rmRespInput.set_value("");
    view.rmInstInput.set_value("");
    view.rmCmdInput?.set_value?.(defaultProv.defaultCommand || "agy");
    view.rmArgsInput?.set_value?.((defaultProv.defaultArgs ?? []).join(" "));
    view.rmModelInput?.set_value?.("default");
    view.rmCwdInput?.set_value?.("");
  };

  const loadRoleIntoForm = (role) => {
    view.editingRoleId = role.id;
    view.teamBanner = null;
    view.roleDraft = {
      provider: role.provider ?? "agy",
      avatar: role.avatar ?? "programmer",
      activation_policy: role.activation_policy ?? "on_demand",
      max_concurrent_instances: role.max_concurrent_instances ?? 1,
      reports_to: role.reports_to ?? "product-owner",
    };
    view.rmNameInput.set_value(role.name ?? "");
    view.rmIdInput.set_value(role.id ?? "");
    view.rmDescInput.set_value(role.description ?? "");
    view.rmCapsInput.set_value((role.capabilities ?? []).join(", "));
    view.rmRespInput.set_value((role.responsibilities ?? []).join("; "));
    view.rmInstInput.set_value(role.instructions ?? "");
    view.rmCmdInput?.set_value?.(role.command ?? "agy");
    view.rmArgsInput?.set_value?.((role.args ?? []).join(" "));
    view.rmModelInput?.set_value?.(role.model ?? "default");
    view.rmCwdInput?.set_value?.(role.cwd ?? "");
    view.teamTab = "edit";
  };

  const renderRosterTab = () =>
    v_flex()
      .flex_1()
      .min_h(0)
      .w_full()
      .gap(6)
      .overflow_y_scrollbar()
      .children(
        roles.map((r, idx) => {
          const isCoord = r.id === team.primary_coordinator_id;
          const activeCount = activeTasks.filter((t) => t.assigned_agent === r.id).length;
          const confirming = view.archiveConfirmRole === r.id;
          const confirmingDel = view.deleteConfirmRole === r.id;

          return v_flex()
            .id(`tm-role-${r.id}`)
            .w_full()
            .p(8)
            .gap(6)
            .bg(C.card)
            .border_1()
            .border_color(isCoord ? C.sage : C.borderInner)
            .child(
              h_flex()
                .w_full()
                .items_center()
                .justify_between()
                .gap(8)
                .child(
                  h_flex()
                    .flex_1()
                    .min_w(0)
                    .items_center()
                    .gap(8)
                    .child(pixelAvatar(r.avatar, 22, 22))
                    .child(
                      v_flex()
                        .flex_1()
                        .min_w(0)
                        .gap(1)
                        .child(
                          h_flex()
                            .w_full()
                            .min_w(0)
                            .flex_wrap()
                            .items_center()
                            .gap(6)
                            .child(
                              div()
                                .text_size(uiTextSize(12))
                                .font_semibold()
                                .text_color(r.enabled && !r.archived ? C.text : C.dim)
                                .child(r.name),
                            )
                            .child(div().text_size(uiTextSize(10)).text_color(C.dim).child(`(${r.id})`))
                            .when(isCoord, (c) =>
                              c.child(
                                div()
                                  .px(4)
                                  .bg(C.olive)
                                  .text_size(uiTextSize(9.5))
                                  .font_semibold()
                                  .text_color(C.green)
                                  .child("COORDINATOR"),
                              ),
                            )
                            .when(r.archived, (a) =>
                              a.child(div().text_size(uiTextSize(10)).text_color(C.red).child("[ARCHIVED]")),
                            )
                            .when(!r.enabled && !r.archived, (d) =>
                              d.child(div().text_size(uiTextSize(10)).text_color(C.amber).child("[DISABLED]")),
                            ),
                        )
                        .child(
                          div()
                            .w_full()
                            .min_w(0)
                            .text_size(uiTextSize(10.5))
                            .text_color(C.muted)
                            .child(
                              `caps: ${(r.capabilities ?? []).join(", ") || "none"}  |  reports_to: ${r.reports_to}  |  max: ${r.max_concurrent_instances}  |  tasks: ${activeCount}`,
                            ),
                        ),
                    ),
                )
                .child(
                  h_flex()
                    .flex_none()
                    .items_center()
                    .gap(4)
                    .child(
                      retroButton(
                        `tm-up-${r.id}`,
                        "^",
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            await reorderRoleAction(r.id, "up");
                            cx.notify();
                          });
                        },
                        { size: 10, px: 5, py: 2, disabled: idx === 0 },
                      ),
                    )
                    .child(
                      retroButton(
                        `tm-dn-${r.id}`,
                        "v",
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            await reorderRoleAction(r.id, "down");
                            cx.notify();
                          });
                        },
                        { size: 10, px: 5, py: 2, disabled: idx === roles.length - 1 },
                      ),
                    )
                    .when(!isCoord && r.enabled && !r.archived, (b) =>
                      b.child(
                        retroButton(
                          `tm-lead-${r.id}`,
                          "[ LEAD ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              const res = await setPrimaryCoordinatorAction(r.id);
                              setBanner(
                                res.ok ? `Primary coordinator set to ${r.name}.` : res.error,
                                !res.ok,
                              );
                              cx.notify();
                            });
                          },
                          { size: 10, px: 6, py: 2 },
                        ),
                      ),
                    )
                    .child(
                      retroButton(
                        `tm-edit-${r.id}`,
                        "[ EDIT ]",
                        (_e, cx) => {
                          loadRoleIntoForm(r);
                          cx.notify();
                        },
                        { size: 10, px: 6, py: 2 },
                      ),
                    )
                    .child(
                      retroButton(
                        `tm-dup-${r.id}`,
                        "[ DUP ]",
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            const res = await duplicateRoleAction(r.id);
                            setBanner(
                              res.ok ? `Duplicated as ${res.role.name} (${res.role.id}).` : res.error,
                              !res.ok,
                            );
                            cx.notify();
                          });
                        },
                        { size: 10, px: 6, py: 2 },
                      ),
                    )
                    .when(!r.archived, (b) =>
                      b.child(
                        retroButton(
                          `tm-en-${r.id}`,
                          r.enabled ? "[ ON ]" : "[ OFF ]",
                          (_e, cx) => {
                            cx.spawn(async (cx) => {
                              await toggleRoleEnabled(r.id);
                              cx.notify();
                            });
                          },
                          { size: 10, px: 6, py: 2, active: r.enabled },
                        ),
                      ),
                    )
                    .child(
                      retroButton(
                        `tm-del-${r.id}`,
                        confirmingDel ? "[ CONFIRM DEL ]" : "[ DEL ]",
                        (_e, cx) => {
                          if (!confirmingDel) {
                            view.deleteConfirmRole = r.id;
                            view.archiveConfirmRole = null;
                            if (activeCount > 0) {
                              view.archiveReassignTo =
                                enabledRoles.find((x) => x.id !== r.id)?.id ?? "unassigned";
                            }
                            setBanner(
                              activeCount > 0
                                ? `Permanently delete ${r.name} and reassign ${activeCount} active task(s)? Click [ CONFIRM DEL ] to proceed.`
                                : `Permanently delete ${r.name} (${r.id})? Click [ CONFIRM DEL ] to proceed.`,
                              true,
                            );
                            cx.notify();
                            return;
                          }
                          view.deleteConfirmRole = null;
                          cx.spawn(async (cx) => {
                            const res = await deleteRolePermanentlyAction(r.id, {
                              confirmed: true,
                              reassignTo: view.archiveReassignTo ?? "unassigned",
                            });
                            setBanner(
                              res.ok ? `Permanently deleted ${r.name} (${r.id}).` : res.error,
                              !res.ok,
                            );
                            cx.notify();
                          });
                        },
                        { size: 10, px: 6, py: 2, danger: true },
                      ),
                    ),
                ),
            )
            .when((confirming || confirmingDel) && activeCount > 0, (c) =>
              c.child(
                h_flex()
                  .w_full()
                  .pt(4)
                  .gap(8)
                  .items_center()
                  .child(
                    div()
                      .text_size(uiTextSize(10.5))
                      .text_color(C.amber)
                      .child(`Reassign ${activeCount} active task(s) to:`),
                  )
                  .child(
                    retroButton(
                      `tm-reassign-${r.id}`,
                      view.archiveReassignTo ?? "unassigned",
                      (_e, cx) => {
                        const targets = [
                          "unassigned",
                          ...enabledRoles.filter((x) => x.id !== r.id).map((x) => x.id),
                        ];
                        const curIdx = targets.indexOf(view.archiveReassignTo ?? "unassigned");
                        view.archiveReassignTo = targets[(curIdx + 1) % targets.length];
                        cx.notify();
                      },
                      { size: 10, px: 6, py: 2 },
                    ),
                  ),
              ),
            );
        }),
      );

  const renderRoleFormTab = (isEdit) => {
    const prov = PROVIDERS.find((p) => p.id === draft.provider) ?? PROVIDERS[0];
    const editingRole = isEdit
      ? (team?.roles ?? []).find((r) => r.id === view.editingRoleId) ?? null
      : null;

    if (isEdit && !editingRole) {
      return v_flex()
        .flex_1()
        .p(12)
        .gap(8)
        .child(div().text_size(uiTextSize(12)).text_color(C.red).child("Selected agent role was not found."))
        .child(
          retroButton(
            "rm-edit-back",
            "[ BACK TO ROSTER ]",
            (_e, cx) => {
              resetRoleForm();
              view.teamTab = "roster";
              cx.notify();
            },
            { size: 11 },
          ),
        );
    }

    const applyRoleTemplate = (tpl) => {
      view.selectedRoleTemplate = tpl.templateKey;
      view.rmNameInput.set_value(tpl.name ?? "");
      view.rmIdInput.set_value(tpl.id ?? "");
      view.rmDescInput.set_value(tpl.description ?? "");
      view.rmCapsInput.set_value((tpl.capabilities ?? []).join(", "));
      view.rmRespInput.set_value((tpl.responsibilities ?? []).join("; "));
      view.rmInstInput.set_value(tpl.instructions ?? "");
      view.roleDraft = {
        ...draft,
        avatar: tpl.avatar ?? draft.avatar,
        max_concurrent_instances: tpl.max_concurrent_instances ?? 1,
        activation_policy: tpl.activation_policy ?? "on_demand",
        reports_to: tpl.reports_to ?? (team.primary_coordinator_id ?? "product-owner"),
      };
      setBanner(`Applied "${tpl.label}" template. Role ID will auto-prefix with workspace.`);
    };

    return v_flex()
      .flex_1()
      .min_h(0)
      .w_full()
      .gap(7)
      .overflow_y_scrollbar()
      .when(!isEdit, (el) =>
        el.child(
          v_flex()
            .w_full()
            .gap(4)
            .p(8)
            .bg(C.bg)
            .border_1()
            .border_color(C.borderInner)
            .child(
              div()
                .text_size(uiTextSize(10.5))
                .text_color(C.muted)
                .child("Default Skill Templates (click to auto-fill role)"),
            )
            .child(
              h_flex()
                .w_full()
                .flex_wrap()
                .gap(6)
                .children(
                  DEFAULT_ROLE_TEMPLATES.map((tpl) =>
                    retroButton(
                      `rm-tpl-${tpl.templateKey}`,
                      `[ ${tpl.label.toUpperCase()} ]`,
                      (_e, cx) => {
                        applyRoleTemplate(tpl);
                        cx.notify();
                      },
                      {
                        active: view.selectedRoleTemplate === tpl.templateKey,
                        size: 10.5,
                        px: 8,
                        py: 3,
                      },
                    ),
                  ),
                ),
            ),
        ),
      )
      .child(
        h_flex()
          .w_full()
          .gap(8)
          .child(
            v_flex()
              .flex_1()
              .gap(3)
              .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child("Display Name *"))
              .child(
                Input.new(view.rmNameInput)
                  .h(28)
                  .px(8)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.border)
                  .text_size(uiTextSize(12))
                  .text_color(C.text),
              ),
          )
          .child(
            v_flex()
              .flex_1()
              .gap(3)
              .child(
                div()
                  .text_size(uiTextSize(10.5))
                  .text_color(C.muted)
                  .child(
                    isEdit
                      ? "Role ID (immutable)"
                      : "Role ID (auto-prefixed with workspace, e.g. <ws>-frontend-developer)",
                  ),
              )
              .child(
                isEdit
                  ? div()
                      .h(28)
                      .px(8)
                      .flex()
                      .items_center()
                      .bg(C.bg)
                      .border_1()
                      .border_color(C.borderInner)
                      .text_size(uiTextSize(12))
                      .text_color(C.dim)
                      .child(editingRole.id)
                  : Input.new(view.rmIdInput)
                      .h(28)
                      .px(8)
                      .bg(C.card)
                      .border_1()
                      .border_color(C.border)
                      .text_size(uiTextSize(12))
                      .text_color(C.text),
              ),
          ),
      )
      .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child("Description"))
      .child(roleTextarea(view.rmDescInput, 64))
      .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child("Capabilities / Skills (comma-separated, e.g. security, audit, owasp)"))
      .child(roleTextarea(view.rmCapsInput, 52))
      .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child("Responsibilities (semicolon-separated)"))
      .child(roleTextarea(view.rmRespInput, 64))
      .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child("Custom Role Instructions"))
      .child(roleTextarea(view.rmInstInput, 112))
      .child(
        h_flex()
          .w_full()
          .gap(8)
          .child(
            v_flex()
              .flex_1()
              .gap(3)
              .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child("Command *"))
              .child(
                Input.new(view.rmCmdInput)
                  .h(28)
                  .px(8)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.border)
                  .text_size(uiTextSize(12))
                  .text_color(C.text),
              ),
          )
          .child(
            v_flex()
              .flex_1()
              .gap(3)
              .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child("CLI Args (space-separated)"))
              .child(
                Input.new(view.rmArgsInput)
                  .h(28)
                  .px(8)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.border)
                  .text_size(uiTextSize(12))
                  .text_color(C.text),
              ),
          ),
      )
      .child(
        h_flex()
          .w_full()
          .gap(8)
          .child(
            v_flex()
              .flex_1()
              .gap(3)
              .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child("Model"))
              .child(
                Input.new(view.rmModelInput)
                  .h(28)
                  .px(8)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.border)
                  .text_size(uiTextSize(12))
                  .text_color(C.text),
              ),
          )
          .child(
            v_flex()
              .flex_1()
              .gap(3)
              .child(div().text_size(uiTextSize(10.5)).text_color(C.muted).child("Working Directory (optional)"))
              .child(
                Input.new(view.rmCwdInput)
                  .h(28)
                  .px(8)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.border)
                  .text_size(uiTextSize(12))
                  .text_color(C.text),
              ),
          ),
      )
      .child(
        h_flex()
          .w_full()
          .gap(8)
          .items_center()
          .child(
            retroButton(
              "rm-prov",
              `Provider: ${prov.label}`,
              (_e, cx) => {
                const prevProv = prov;
                cycleDraft("provider", PROVIDERS.map((p) => p.id));
                const nextProv = PROVIDERS.find((p) => p.id === view.roleDraft.provider) ?? PROVIDERS[0];
                const curCmd = (view.rmCmdInput?.value?.() ?? "").trim();
                if (!curCmd || curCmd === (prevProv.defaultCommand || "")) {
                  view.rmCmdInput?.set_value?.(nextProv.defaultCommand || "");
                  view.rmArgsInput?.set_value?.((nextProv.defaultArgs ?? []).join(" "));
                }
                cx.notify();
              },
              { size: 10.5 },
            ),
          )
          .child(
            h_flex()
              .items_center()
              .gap(8)
              .child(pixelAvatar(draft.avatar, 48, 48))
              .child(
                div()
                  .text_size(uiTextSize(11))
                  .text_color(C.muted)
                  .child(`Avatar: ${draft.avatar}`),
              ),
          ),
      )
      .child(
        v_flex()
          .w_full()
          .p(6)
          .gap(6)
          .bg(C.card)
          .border_1()
          .border_color(C.borderInner)
          .child(
            div()
              .text_size(uiTextSize(10.5))
              .font_semibold()
              .text_color(C.muted)
              .child("AVATAR GALLERY (click to select)"),
          )
          .child(
            h_flex()
              .w_full()
              .flex_wrap()
              .gap(6)
              .children(
                AVAILABLE_AVATARS.map((av) => {
                  const selected = draft.avatar === av;
                  return v_flex()
                    .id(`rm-av-${av}`)
                    .px(6)
                    .py(4)
                    .gap(3)
                    .items_center()
                    .bg(selected ? C.sage : C.panel)
                    .border_1()
                    .border_color(selected ? C.muted : C.borderInner)
                    .cursor_pointer()
                    .hover((s) =>
                      s
                        .bg(selected ? C.sage : C.hover)
                        .border_color(C.border),
                    )
                    .on_click((_e, cx) => {
                      view.roleDraft = { ...view.roleDraft, avatar: av };
                      cx.notify();
                    })
                    .child(pixelAvatar(av, 64, 64))
                    .child(
                      div()
                        .text_size(uiTextSize(9.5))
                        .text_color(selected ? C.text : C.muted)
                        .child(av),
                    );
                }),
              ),
          ),
      )
      .child(
        h_flex()
          .w_full()
          .gap(8)
          .child(
            retroButton(
              "rm-reports",
              `Reports to: ${draft.reports_to}`,
              (_e, cx) => {
                cycleDraft("reports_to", [
                  "product-owner",
                  ...enabledRoles.filter((r) => !isEdit || r.id !== editingRole.id).map((r) => r.id),
                ]);
                cx.notify();
              },
              { size: 10.5 },
            ),
          )
          .child(
            retroButton(
              "rm-max",
              `Max instances: ${draft.max_concurrent_instances}`,
              (_e, cx) => {
                cycleDraft("max_concurrent_instances", [1, 2, 3, 4]);
                cx.notify();
              },
              { size: 10.5 },
            ),
          )
          .child(
            retroButton(
              "rm-policy",
              `Activation: ${draft.activation_policy}`,
              (_e, cx) => {
                cycleDraft("activation_policy", ACTIVATION_POLICIES);
                cx.notify();
              },
              { size: 10.5 },
            ),
          ),
      )
      .child(
        h_flex()
          .w_full()
          .pt(6)
          .gap(8)
          .justify_end()
          .when(isEdit, (el) =>
            el.child(
              retroButton(
                "rm-cancel-edit-btn",
                "[ CANCEL ]",
                (_e, cx) => {
                  resetRoleForm();
                  view.teamTab = "roster";
                  cx.notify();
                },
                { size: 11 },
              ),
            ),
          )
          .child(
            retroButton(
              isEdit ? "rm-save-btn" : "rm-create-btn",
              isEdit ? "[ SAVE CHANGES ]" : "[ + ADD CUSTOM ROLE ]",
              (_e, cx) => {
                const name = (view.rmNameInput.value() ?? "").trim();
                const id = (view.rmIdInput.value() ?? "").trim();
                const description = (view.rmDescInput.value() ?? "").trim();
                const capabilities = (view.rmCapsInput.value() ?? "").trim();
                const responsibilities = (view.rmRespInput.value() ?? "").trim();
                const instructions = (view.rmInstInput.value() ?? "").trim();
                const command = (view.rmCmdInput?.value?.() ?? "").trim() || prov.defaultCommand || "agy";
                const argsRaw = (view.rmArgsInput?.value?.() ?? "").trim();
                const args = argsRaw ? argsRaw.split(/\s+/).filter(Boolean) : [];
                const model = (view.rmModelInput?.value?.() ?? "").trim() || "default";
                const cwd = (view.rmCwdInput?.value?.() ?? "").trim();

                cx.spawn(async (cx) => {
                  if (isEdit) {
                    const nameChanged = name && name !== editingRole.name;
                    const res = await saveRoleConfiguration({
                      ...editingRole,
                      name,
                      shortName: nameChanged ? undefined : editingRole.shortName,
                      tabLabel: nameChanged ? undefined : editingRole.tabLabel,
                      role: nameChanged ? name : editingRole.role,
                      description,
                      capabilities,
                      responsibilities,
                      instructions,
                      provider: draft.provider,
                      command,
                      args,
                      model,
                      cwd,
                      avatar: draft.avatar,
                      reports_to: draft.reports_to,
                      max_concurrent_instances: draft.max_concurrent_instances,
                      activation_policy: draft.activation_policy,
                    });
                    if (res.ok) {
                      resetRoleForm();
                      view.teamTab = "roster";
                      setBanner(`Updated role "${res.role.name}" (${res.role.id}).`);
                    } else {
                      setBanner(res.error, true);
                    }
                  } else {
                    const res = await addCustomRoleAction({
                      id: id || name,
                      name,
                      description,
                      capabilities,
                      responsibilities,
                      instructions:
                        instructions ||
                        `You are ${name} in the AI IT Division. Follow assigned scope and report results to ${draft.reports_to}.`,
                      provider: draft.provider,
                      command,
                      args,
                      model,
                      cwd,
                      avatar: draft.avatar,
                      reports_to: draft.reports_to,
                      max_concurrent_instances: draft.max_concurrent_instances,
                      activation_policy: draft.activation_policy,
                    });
                    if (res.ok) {
                      resetRoleForm();
                      view.teamTab = "roster";
                      setBanner(`Added custom role "${res.role.name}" (${res.role.id}).`);
                    } else {
                      setBanner(res.error, true);
                    }
                  }
                  cx.notify();
                });
              },
              { active: true },
            ),
          ),
      );
  };

  const renderImportTab = () => {
    const activeWs = getActiveWorkspace();
    const targetName = activeWs?.name ?? project;
    const otherWorkspaces = (getWorkspacesStore().workspaces ?? []).filter(
      (w) => w.workspace_id !== activeWs?.workspace_id && w.name !== targetName,
    );

    return v_flex()
      .flex_1()
      .min_h(0)
      .w_full()
      .gap(8)
      .overflow_y_scrollbar()
      .when(otherWorkspaces.length === 0, (el) =>
        el.child(
          div()
            .p(12)
            .bg(C.card)
            .border_1()
            .border_color(C.borderInner)
            .text_size(uiTextSize(11.5))
            .text_color(C.muted)
            .child("No other workspaces found. Create another workspace to import/copy roles from it."),
        ),
      )
      .children(
        otherWorkspaces.map((ws) => {
          const srcTeam = getActiveProjectTeam(ws.name);
          const srcRoles = (srcTeam?.roles ?? []).filter((r) => !r.archived);
          return v_flex()
            .id(`tm-imp-ws-${ws.workspace_id}`)
            .w_full()
            .p(10)
            .gap(6)
            .bg(C.card)
            .border_1()
            .border_color(C.border)
            .child(
              h_flex()
                .w_full()
                .items_center()
                .justify_between()
                .child(sectionBadge(ws.name))
                .child(
                  div()
                    .text_size(uiTextSize(10.5))
                    .text_color(C.muted)
                    .child(`${srcRoles.length} role(s) • ${ws.root_dir || "no root"}`),
                ),
            )
            .when(srcRoles.length === 0, (el) =>
              el.child(div().text_size(uiTextSize(11)).text_color(C.dim).child("No active roles in this workspace.")),
            )
            .children(
              srcRoles.map((sr) => {
                const previewId = buildWorkspaceScopedRoleId(
                  targetName,
                  sr.id,
                  team.roles,
                  ws.name,
                  otherWorkspaces.map((w) => w.name),
                );
                return h_flex()
                  .id(`tm-imp-role-${ws.workspace_id}-${sr.id}`)
                  .w_full()
                  .p(7)
                  .items_center()
                  .justify_between()
                  .gap(8)
                  .bg(C.panel)
                  .border_1()
                  .border_color(C.borderInner)
                  .child(
                    h_flex()
                      .flex_1()
                      .min_w(0)
                      .items_center()
                      .gap(8)
                      .child(pixelAvatar(sr.avatar, 24, 24))
                      .child(
                        v_flex()
                          .flex_1()
                          .min_w(0)
                          .gap(2)
                          .child(
                            div()
                              .text_size(uiTextSize(12))
                              .font_semibold()
                              .text_color(C.text)
                              .child(`${sr.name} (${sr.role})`),
                          )
                          .child(
                            div()
                              .truncate()
                              .text_size(uiTextSize(10.5))
                              .text_color(C.muted)
                              .child(`Copy ID: ${previewId} • ${sr.provider}/${sr.model || "default"} • cwd -> target root`),
                          ),
                      ),
                  )
                  .child(
                    retroButton(
                      `tm-copy-${ws.workspace_id}-${sr.id}`,
                      "[ COPY ROLE ]",
                      (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const res = await copyRoleFromWorkspaceAction(ws.workspace_id, sr.id, project);
                          if (res.ok) {
                            setBanner(`Copied "${sr.name}" from ${ws.name} as "${res.role.id}" (cwd reset to target workspace).`);
                          } else {
                            setBanner(res.error ?? "Failed to copy role.", true);
                          }
                          cx.notify();
                        });
                      },
                      { size: 10.5, px: 8, py: 3 },
                    ),
                  );
              }),
            );
        }),
      );
  };

  return v_flex()
    .id("itcc-team-mgmt")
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
        .child(sectionBadge(`TEAM MANAGEMENT — ${project}`))
        .child(
          h_flex()
            .gap(6)
            .child(
              retroButton("tm-presets", "[ PRESETS ]", () => {
                closeOverlay(overlayId);
                view.openAgentPresets?.();
              }, { size: 11 }),
            )
            .child(retroButton("tm-close", "[ ESC / CLOSE ]", () => closeOverlay(overlayId), { size: 11 })),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .gap(8)
            .child(
              retroButton(
                "tmtab-roster",
                `[ TEAM ROSTER (${roles.length}) ]`,
                (_e, cx) => {
                  view.teamTab = "roster";
                  cx.notify();
                },
                { active: tab === "roster", size: 11 },
              ),
            )
            .child(
              retroButton(
                "tmtab-add",
                "[ + ADD CUSTOM ROLE ]",
                (_e, cx) => {
                  resetRoleForm();
                  view.teamTab = "add";
                  cx.notify();
                },
                { active: tab === "add", size: 11 },
              ),
            )
            .child(
              retroButton(
                "tmtab-import",
                "[ IMPORT FROM WORKSPACE ]",
                (_e, cx) => {
                  view.teamTab = "import";
                  cx.notify();
                },
                { active: tab === "import", size: 11 },
              ),
            )
            .when(tab === "edit" && Boolean(view.editingRoleId), (el) =>
              el.child(
                retroButton(
                  "tmtab-edit",
                  `[ EDIT: ${view.editingRoleId} ]`,
                  (_e, cx) => {
                    view.teamTab = "edit";
                    cx.notify();
                  },
                  { active: true, size: 11 },
                ),
              ),
            ),
        ),
    )
    .when(Boolean(view.teamBanner), (el) =>
      el.child(
        div()
          .w_full()
          .min_w(0)
          .flex_none()
          .p(6)
          .bg(C.card)
          .border_1()
          .border_color(view.teamBanner.isErr ? C.red : C.sage)
          .text_size(uiTextSize(11.5))
          .text_color(view.teamBanner.isErr ? C.red : C.green)
          .child(view.teamBanner.msg),
      ),
    )
    .child(
      tab === "add"
        ? renderRoleFormTab(false)
        : tab === "edit"
          ? renderRoleFormTab(true)
          : tab === "import"
            ? renderImportTab()
            : renderRosterTab(),
    );
}
