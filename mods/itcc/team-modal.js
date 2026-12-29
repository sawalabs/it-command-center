// Dynamic IT Division Team Management Modal (`part: "team-mgmt"`).
// Supports adding custom roles, duplicating, reordering, enabling/disabling,
// setting primary coordinator, and archiving with active-task reassignment protection.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { closeOverlay } from "herdr";
import {
  C,
  sectionBadge,
  retroButton,
  pixelAvatar,
} from "./ui.js";
import { AVAILABLE_AVATARS, ACTIVATION_POLICIES } from "./roles.js";
import { PROVIDERS } from "./providers.js";
import { getSortedRoles } from "./team-service.js";
import {
  getActiveProjectTeam,
  getTasksStore,
  addCustomRoleAction,
  duplicateRoleAction,
  reorderRoleAction,
  toggleRoleEnabled,
  setPrimaryCoordinatorAction,
  archiveRoleAction,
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

  const cycleDraft = (key, values) => {
    const idx = values.indexOf(draft[key]);
    view.roleDraft = { ...draft, [key]: values[(idx + 1) % values.length] };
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
                            .items_center()
                            .gap(6)
                            .child(
                              div()
                                .text_size(12)
                                .font_semibold()
                                .text_color(r.enabled && !r.archived ? C.text : C.dim)
                                .child(r.name),
                            )
                            .child(div().text_size(10).text_color(C.dim).child(`(${r.id})`))
                            .when(isCoord, (c) =>
                              c.child(
                                div()
                                  .px(4)
                                  .bg(C.olive)
                                  .text_size(9.5)
                                  .font_semibold()
                                  .text_color(C.green)
                                  .child("COORDINATOR"),
                              ),
                            )
                            .when(r.archived, (a) =>
                              a.child(div().text_size(10).text_color(C.red).child("[ARCHIVED]")),
                            )
                            .when(!r.enabled && !r.archived, (d) =>
                              d.child(div().text_size(10).text_color(C.amber).child("[DISABLED]")),
                            ),
                        )
                        .child(
                          div()
                            .truncate()
                            .text_size(10.5)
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
                      b
                        .child(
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
                        )
                        .child(
                          retroButton(
                            `tm-arch-${r.id}`,
                            confirming ? "[ CONFIRM ]" : "[ ARCHIVE ]",
                            (_e, cx) => {
                              if (activeCount > 0 && !confirming) {
                                view.archiveConfirmRole = r.id;
                                view.archiveReassignTo =
                                  enabledRoles.find((x) => x.id !== r.id)?.id ?? "unassigned";
                                setBanner(
                                  `${r.name} has ${activeCount} active task(s). Confirm archive & reassignment below.`,
                                  true,
                                );
                                cx.notify();
                                return;
                              }
                              view.archiveConfirmRole = null;
                              cx.spawn(async (cx) => {
                                const res = await archiveRoleAction(r.id, {
                                  confirmed: true,
                                  reassignTo: view.archiveReassignTo ?? "unassigned",
                                });
                                setBanner(
                                  res.ok
                                    ? `Archived ${r.name} (history preserved).`
                                    : res.error,
                                  !res.ok,
                                );
                                cx.notify();
                              });
                            },
                            { size: 10, px: 6, py: 2, danger: confirming },
                          ),
                        ),
                    ),
                ),
            )
            .when(confirming && activeCount > 0, (c) =>
              c.child(
                h_flex()
                  .w_full()
                  .pt(4)
                  .gap(8)
                  .items_center()
                  .child(
                    div()
                      .text_size(10.5)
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

  const renderAddRoleTab = () => {
    const prov = PROVIDERS.find((p) => p.id === draft.provider) ?? PROVIDERS[0];
    return v_flex()
      .flex_1()
      .min_h(0)
      .w_full()
      .gap(7)
      .overflow_y_scrollbar()
      .child(
        h_flex()
          .w_full()
          .gap(8)
          .child(
            v_flex()
              .flex_1()
              .gap(3)
              .child(div().text_size(10.5).text_color(C.muted).child("Display Name *"))
              .child(
                Input.new(view.rmNameInput)
                  .h(28)
                  .px(8)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.border)
                  .text_size(12)
                  .text_color(C.text),
              ),
          )
          .child(
            v_flex()
              .flex_1()
              .gap(3)
              .child(div().text_size(10.5).text_color(C.muted).child("Stable Role ID (optional slug)"))
              .child(
                Input.new(view.rmIdInput)
                  .h(28)
                  .px(8)
                  .bg(C.card)
                  .border_1()
                  .border_color(C.border)
                  .text_size(12)
                  .text_color(C.text),
              ),
          ),
      )
      .child(div().text_size(10.5).text_color(C.muted).child("Description"))
      .child(
        Input.new(view.rmDescInput)
          .h(28)
          .px(8)
          .bg(C.card)
          .border_1()
          .border_color(C.border)
          .text_size(12)
          .text_color(C.text),
      )
      .child(div().text_size(10.5).text_color(C.muted).child("Capabilities / Skills (comma-separated, e.g. security, audit, owasp)"))
      .child(
        Input.new(view.rmCapsInput)
          .h(28)
          .px(8)
          .bg(C.card)
          .border_1()
          .border_color(C.border)
          .text_size(12)
          .text_color(C.text),
      )
      .child(div().text_size(10.5).text_color(C.muted).child("Responsibilities (semicolon-separated)"))
      .child(
        Input.new(view.rmRespInput)
          .h(28)
          .px(8)
          .bg(C.card)
          .border_1()
          .border_color(C.border)
          .text_size(12)
          .text_color(C.text),
      )
      .child(div().text_size(10.5).text_color(C.muted).child("Custom Role Instructions"))
      .child(
        Input.new(view.rmInstInput)
          .h(28)
          .px(8)
          .bg(C.card)
          .border_1()
          .border_color(C.border)
          .text_size(12)
          .text_color(C.text),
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
                cycleDraft("provider", PROVIDERS.map((p) => p.id));
                cx.notify();
              },
              { size: 10.5 },
            ),
          )
          .child(
            retroButton(
              "rm-avatar",
              `Avatar: ${draft.avatar}`,
              (_e, cx) => {
                cycleDraft("avatar", AVAILABLE_AVATARS);
                cx.notify();
              },
              { size: 10.5 },
            ),
          )
          .child(pixelAvatar(draft.avatar, 22, 22)),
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
                cycleDraft("reports_to", ["product-owner", ...enabledRoles.map((r) => r.id)]);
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
          .justify_end()
          .child(
            retroButton(
              "rm-create-btn",
              "[ + ADD CUSTOM ROLE ]",
              (_e, cx) => {
                const name = (view.rmNameInput.value() ?? "").trim();
                const id = (view.rmIdInput.value() ?? "").trim();
                const description = (view.rmDescInput.value() ?? "").trim();
                const capabilities = (view.rmCapsInput.value() ?? "").trim();
                const responsibilities = (view.rmRespInput.value() ?? "").trim();
                const instructions = (view.rmInstInput.value() ?? "").trim();

                cx.spawn(async (cx) => {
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
                    command: prov.defaultCommand || "agy",
                    args: [...prov.defaultArgs],
                    model: "default",
                    avatar: draft.avatar,
                    reports_to: draft.reports_to,
                    max_concurrent_instances: draft.max_concurrent_instances,
                    activation_policy: draft.activation_policy,
                  });
                  if (res.ok) {
                    view.rmNameInput.set_value("");
                    view.rmIdInput.set_value("");
                    view.rmDescInput.set_value("");
                    view.rmCapsInput.set_value("");
                    view.rmRespInput.set_value("");
                    view.rmInstInput.set_value("");
                    view.teamTab = "roster";
                    setBanner(`Added custom role "${res.role.name}" (${res.role.id}).`);
                  } else {
                    setBanner(res.error, true);
                  }
                  cx.notify();
                });
              },
              { active: true },
            ),
          ),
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
        .child(retroButton("tm-close", "[ ESC / CLOSE ]", () => closeOverlay(overlayId), { size: 11 })),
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
                  view.teamTab = "add";
                  cx.notify();
                },
                { active: tab === "add", size: 11 },
              ),
            ),
        )
        .child(
          retroButton(
            "tm-show-arch",
            view.showArchivedRoles ? "Archived: ON" : "Archived: OFF",
            (_e, cx) => {
              view.showArchivedRoles = !view.showArchivedRoles;
              cx.notify();
            },
            { size: 10.5, px: 7, py: 2, active: Boolean(view.showArchivedRoles) },
          ),
        ),
    )
    .when(Boolean(view.teamBanner), (el) =>
      el.child(
        div()
          .w_full()
          .flex_none()
          .p(6)
          .bg(C.card)
          .border_1()
          .border_color(view.teamBanner.isErr ? C.red : C.sage)
          .text_size(11.5)
          .text_color(view.teamBanner.isErr ? C.red : C.green)
          .child(view.teamBanner.msg),
      ),
    )
    .child(tab === "add" ? renderAddRoleTab() : renderRosterTab());
}
