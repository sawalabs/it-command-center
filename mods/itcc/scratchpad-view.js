// Scratchpad View (QoL-1 Feature 6).
// Lightweight notebook in WORKSPACE navigation with autosave, Markdown preview,
// scope/visibility badges, tags, search, explicit agent sharing, and note-to-task conversion.

import { div } from "gpui-kit";
import { v_flex, h_flex, Input, Textarea } from "gpui-base";
import { shared, setShared } from "herdr";
import { C, sectionBadge, retroButton,
  uiTextSize,
  chalkBorderOr,
} from "./ui.js";
import {
  NOTE_TYPES,
  NOTE_SCOPES,
  NOTE_FORMATS,
  filterNotes,
  exportNoteMarkdown,
} from "./scratchpad-service.js";
import {
  getScratchpadStore,
  getActiveWorkspace,
  getActiveProjectRoles,
  getTasksStore,
  createScratchpadNoteAction,
  updateScratchpadNoteAction,
  duplicateScratchpadNoteAction,
  deleteScratchpadNoteAction,
  shareScratchpadNoteToAgentAction,
  convertScratchpadNoteToTaskAction,
  getCurrentProjectName,
} from "./controller.js";

function scopeVisibilityLabel(note) {
  if (!note) return "";
  if (note.scope === "global_private") return "PRIVATE (Not shared with any agent)";
  if (note.scope === "component") return `COMPONENT (${note.component_id || "workspace"})`;
  if (note.scope === "task") return `TASK (${note.task_id || "unlinked"})`;
  return `WORKSPACE (${note.project_id || "current"})`;
}

export function renderScratchpadView(view, cx = null) {
  if (cx) view._cx = cx;
  const store = getScratchpadStore();
  const activeWs = getActiveWorkspace();
  const project = getCurrentProjectName();
  const roles = getActiveProjectRoles({ onlyEnabled: true });
  const tasks = (getTasksStore().tasks ?? []).filter(
    (t) => !t.archived && (t.project_id === project || t.workspace_id === activeWs?.workspace_id),
  );

  const searchQ = view.noteSearchInput?.value?.() ?? "";
  const scopeFilter = view.noteScopeFilter ?? "all";
  const includeArchived = Boolean(view.noteShowArchived);

  const visibleNotes = filterNotes(store, {
    workspaceId: activeWs?.workspace_id ?? null,
    projectName: project,
    scopeFilter,
    query: searchQ,
    includeArchived,
  });

  const requestedId = shared("itcc.selectedNoteId");
  if (requestedId && visibleNotes.some((n) => n.note_id === requestedId)) {
    view.selectedNoteId = requestedId;
    setShared("itcc.selectedNoteId", null);
  }
  if (!view.selectedNoteId || !visibleNotes.some((n) => n.note_id === view.selectedNoteId)) {
    view.selectedNoteId = visibleNotes[0]?.note_id ?? null;
  }

  const selected = visibleNotes.find((n) => n.note_id === view.selectedNoteId) ?? null;

  // Sync editor inputs when switching selected note
  if (selected && view._loadedNoteId !== selected.note_id) {
    view._loadedNoteId = selected.note_id;
    view.noteDirty = false;
    view.noteTitleInput?.set_value?.(selected.title ?? "");
    view.noteTagsInput?.set_value?.((selected.tags ?? []).join(", "));
    view.noteContentInput?.set_value?.(selected.content ?? "");
  } else if (!selected && view._loadedNoteId) {
    view._loadedNoteId = null;
    view.noteDirty = false;
    if (view._autosaveTimer) {
      clearTimeout(view._autosaveTimer);
      view._autosaveTimer = null;
    }
  }

  // Autosave check: if editor text differs from persisted note, persist quietly without notification spam
  if (selected && view.noteTitleInput && view.noteContentInput && view.noteTagsInput) {
    const curTitle = view.noteTitleInput.value?.() ?? "";
    const curContent = view.noteContentInput.value?.() ?? "";
    const curTags = (view.noteTagsInput.value?.() ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const sameTags =
      curTags.length === (selected.tags ?? []).length &&
      curTags.every((t, i) => t === selected.tags[i]);
    const changed =
      curTitle !== (selected.title ?? "") ||
      curContent !== (selected.content ?? "") ||
      !sameTags;
    if (changed) {
      view.noteDirty = true;
      const sig = `${selected.note_id}:${curTitle}:${curContent}:${curTags.join(",")}`;
      if (view._lastAutosaveSig !== sig) {
        view._lastAutosaveSig = sig;
        if (view._autosaveTimer) clearTimeout(view._autosaveTimer);
        const noteIdSnap = selected.note_id;
        view._autosaveTimer = setTimeout(() => {
          view._autosaveTimer = null;
          if (view.selectedNoteId !== noteIdSnap) return;
          updateScratchpadNoteAction(noteIdSnap, {
            title: curTitle || "Untitled Note",
            content: curContent,
            tags: curTags,
          })
            .then(() => {
              view.noteDirty = false;
              (cx ?? view._cx)?.notify?.();
            })
            .catch(() => {});
        }, 400);
      }
    }
  }

  const selectNote = (nextId, cx) => {
    if (view.noteDirty && selected && nextId !== selected.note_id && !view.noteDiscardConfirmed) {
      view.noteBanner = {
        msg: "Unsaved edits pending autosave — click again or press [ SAVE NOW ] before switching.",
        isErr: true,
      };
      view.noteDiscardConfirmed = true;
      cx.notify();
      return;
    }
    if (view._autosaveTimer) {
      clearTimeout(view._autosaveTimer);
      view._autosaveTimer = null;
    }
    view.noteDiscardConfirmed = false;
    view.selectedNoteId = nextId;
    cx.notify();
  };

  return v_flex()
    .id("itcc-scratchpad-view")
    .size_full()
    .p(10)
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
            .child(sectionBadge("SCRATCHPAD"))
            .child(
              div()
                .text_size(uiTextSize(11))
                .text_color(C.muted)
                .child("Unverified notes • Not auto-injected into agent prompts, memory, or skills"),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(
              retroButton(
                "note-new-btn",
                "[ + NEW NOTE ]",
                (_e, cx) => {
                  cx.spawn(async (cx) => {
                    const res = await createScratchpadNoteAction({
                      title: "New Note",
                      scope: "workspace",
                      note_type: "general",
                    });
                    if (res.ok) {
                      view.selectedNoteId = res.note.note_id;
                      view._loadedNoteId = null;
                      view.noteBanner = { msg: "Created new workspace note.", isErr: false };
                    }
                    cx.notify();
                  });
                },
                { active: true },
              ),
            )
            .child(
              retroButton("note-toggle-arch", includeArchived ? "[ HIDE ARCHIVED ]" : "[ SHOW ARCHIVED ]", (_e, cx) => {
                view.noteShowArchived = !includeArchived;
                cx.notify();
              }),
            ),
        ),
    )
    .when(Boolean(view.noteBanner), (el) =>
      el.child(
        div()
          .w_full()
          .px(8)
          .py(4)
          .bg(C.card)
          .when(true, chalkBorderOr(view.noteBanner.isErr ? C.red : C.green))
          .text_size(uiTextSize(11))
          .text_color(view.noteBanner.isErr ? C.red : C.green)
          .child(view.noteBanner.msg),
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
            .w(260)
            .h_full()
            .bg(C.panel)
            .when(true, chalkBorderOr(C.borderInner))
            .p(8)
            .gap(6)
            .child(
              Input.new(view.noteSearchInput)
                .w_full()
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
                .w_full()
                .gap(4)
                .child(
                  retroButton("note-scope-filter", `Scope: ${scopeFilter}`, (_e, cx) => {
                    const order = ["all", ...NOTE_SCOPES];
                    view.noteScopeFilter = order[(order.indexOf(scopeFilter) + 1) % order.length];
                    cx.notify();
                  }),
                ),
            )
            .child(
              v_flex()
                .flex_1()
                .min_h(0)
                .gap(4)
                .overflow_y_scrollbar()
                .when(visibleNotes.length === 0, (el) =>
                  el.child(div().p(8).text_size(uiTextSize(11)).text_color(C.dim).child("No notes in this view.")),
                )
                .children(
                  visibleNotes.map((n) => {
                    const active = n.note_id === selected?.note_id;
                    return div()
                      .id(`note-row-${n.note_id}`)
                      .w_full()
                      .p(7)
                      .bg(active ? C.activeNav : C.card)
                      .when(true, chalkBorderOr(active ? C.sage : C.borderInner))
                      .cursor_pointer()
                      .on_click((_e, cx) => selectNote(n.note_id, cx))
                      .child(
                        h_flex()
                          .w_full()
                          .items_center()
                          .justify_between()
                          .child(
                            div()
                              .truncate()
                              .text_size(uiTextSize(11.5))
                              .font_semibold()
                              .text_color(C.text)
                              .child(`${n.pinned ? "* " : ""}${n.title}`),
                          )
                          .when(n.archived, (b) =>
                            b.child(div().text_size(uiTextSize(9.5)).text_color(C.amber).child("ARCH")),
                          ),
                      )
                      .child(
                        div()
                          .truncate()
                          .text_size(uiTextSize(10))
                          .text_color(n.scope === "global_private" ? C.amber : C.muted)
                          .child(`${n.scope} • ${n.note_type}`),
                      );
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
            .when(true, chalkBorderOr(C.borderInner))
            .p(10)
            .gap(6)
            .when(!selected, (el) =>
              el.child(
                div()
                  .p(16)
                  .text_size(uiTextSize(12))
                  .text_color(C.muted)
                  .child("Select a note or click [ + NEW NOTE ] to start."),
              ),
            )
            .when(Boolean(selected), (el) =>
              el
                .child(
                  h_flex()
                    .w_full()
                    .items_center()
                    .justify_between()
                    .gap(6)
                    .child(
                      div()
                        .px(6)
                        .py(2)
                        .bg(C.card)
                        .when(true, chalkBorderOr(selected.scope === "global_private" ? C.amber : C.border))
                        .text_size(uiTextSize(10.5))
                        .text_color(selected.scope === "global_private" ? C.amber : C.sage)
                        .child(`Visibility: ${scopeVisibilityLabel(selected)}`),
                    )
                    .child(
                      div()
                        .text_size(uiTextSize(10.5))
                        .text_color(view.noteDirty ? C.amber : C.green)
                        .child(view.noteDirty ? "Autosaving..." : "Saved"),
                    ),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(6)
                    .child(
                      div()
                        .flex_1()
                        .child(
                          Input.new(view.noteTitleInput)
                            .w_full()
                            .px(8)
                            .py(5)
                            .bg(C.card)
                            .border_1()
                            .border_color(C.border)
                            .text_size(uiTextSize(12.5))
                            .text_color(C.text),
                        ),
                    )
                    .child(
                      retroButton("note-type-cycle", `Type: ${selected.note_type}`, (_e, cx) => {
                        const next = NOTE_TYPES[(NOTE_TYPES.indexOf(selected.note_type) + 1) % NOTE_TYPES.length];
                        cx.spawn(async (cx) => {
                          await updateScratchpadNoteAction(selected.note_id, { note_type: next });
                          cx.notify();
                        });
                      }),
                    )
                    .child(
                      retroButton("note-scope-cycle", `Scope: ${selected.scope}`, (_e, cx) => {
                        const next = NOTE_SCOPES[(NOTE_SCOPES.indexOf(selected.scope) + 1) % NOTE_SCOPES.length];
                        cx.spawn(async (cx) => {
                          await updateScratchpadNoteAction(selected.note_id, {
                            scope: next,
                            workspace_id: next === "global_private" ? null : activeWs?.workspace_id ?? null,
                            project_id: next === "global_private" ? null : project,
                          });
                          cx.notify();
                        });
                      }),
                    )
                    .child(
                      retroButton("note-fmt-cycle", selected.format.toUpperCase(), (_e, cx) => {
                        const next = NOTE_FORMATS[(NOTE_FORMATS.indexOf(selected.format) + 1) % NOTE_FORMATS.length];
                        cx.spawn(async (cx) => {
                          await updateScratchpadNoteAction(selected.note_id, { format: next });
                          cx.notify();
                        });
                      }),
                    ),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(6)
                    .items_center()
                    .child(div().text_size(uiTextSize(11)).text_color(C.muted).child("Tags:"))
                    .child(
                      div()
                        .flex_1()
                        .child(
                          Input.new(view.noteTagsInput)
                            .w_full()
                            .px(8)
                            .py(4)
                            .bg(C.card)
                            .border_1()
                            .border_color(C.border)
                            .text_size(uiTextSize(11))
                            .text_color(C.text),
                        ),
                    )
                    .child(
                      retroButton("note-preview-toggle", view.notePreviewMode ? "[ EDIT ]" : "[ PREVIEW MD ]", (_e, cx) => {
                        view.notePreviewMode = !view.notePreviewMode;
                        cx.notify();
                      }),
                    ),
                )
                .when(!view.notePreviewMode, (ed) =>
                  ed.child(
                    Textarea.new(view.noteContentInput)
                      .w_full()
                      .flex_1()
                      .min_h(160)
                      .px(10)
                      .py(8)
                      .bg(C.card)
                      .when(true, chalkBorderOr(C.border))
                      .text_size(uiTextSize(12))
                      .text_color(C.text),
                  ),
                )
                .when(Boolean(view.notePreviewMode), (pv) =>
                  pv.child(
                    v_flex()
                      .w_full()
                      .flex_1()
                      .min_h(160)
                      .p(10)
                      .bg(C.card)
                      .when(true, chalkBorderOr(C.border))
                      .overflow_y_scrollbar()
                      .gap(4)
                      .children(
                        (selected.content || "(empty)").split("\n").map((line) =>
                          div()
                            .text_size(line.startsWith("#") ? 13.5 : 12)
                            .when(line.startsWith("#"), (d) => d.font_semibold())
                            .text_color(line.startsWith("#") ? C.sage : C.text)
                            .child(line || " "),
                        ),
                      ),
                  ),
                )
                .child(
                  h_flex()
                    .w_full()
                    .gap(5)
                    .overflow_x_hidden()
                    .child(
                      retroButton("note-pin", selected.pinned ? "[ UNPIN ]" : "[ PIN ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          await updateScratchpadNoteAction(selected.note_id, { pinned: !selected.pinned });
                          cx.notify();
                        });
                      }),
                    )
                    .child(
                      retroButton("note-dup", "[ DUPLICATE ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          const res = await duplicateScratchpadNoteAction(selected.note_id);
                          if (res.ok) {
                            view.selectedNoteId = res.note.note_id;
                            view._loadedNoteId = null;
                          }
                          cx.notify();
                        });
                      }),
                    )
                    .child(
                      retroButton("note-arch", selected.archived ? "[ UNARCHIVE ]" : "[ ARCHIVE ]", (_e, cx) => {
                        cx.spawn(async (cx) => {
                          await updateScratchpadNoteAction(selected.note_id, { archived: !selected.archived });
                          cx.notify();
                        });
                      }),
                    )
                    .child(
                      retroButton("note-export-md", "[ EXPORT MD ]", (_e, cx) => {
                        view.noteExportPreview = exportNoteMarkdown(selected);
                        view.noteBanner = { msg: "Markdown export generated below (ready to copy).", isErr: false };
                        cx.notify();
                      }),
                    )
                    .when(tasks.length > 0, (b) =>
                      b.child(
                        retroButton("note-link-task", `[ LINK TASK: ${selected.task_id || tasks[0].task_id} ]`, (_e, cx) => {
                          const idx = tasks.findIndex((t) => t.task_id === selected.task_id);
                          const nextTask = tasks[(idx + 1) % tasks.length];
                          cx.spawn(async (cx) => {
                            await updateScratchpadNoteAction(selected.note_id, { task_id: nextTask.task_id });
                            view.noteBanner = { msg: `Linked note to task ${nextTask.task_id}.`, isErr: false };
                            cx.notify();
                          });
                        }),
                      ),
                    )
                    .when(roles.length > 0, (b) =>
                      b.child(
                        retroButton("note-share-agent", `[ SHARE -> ${roles[0].shortName || roles[0].id} ]`, (_e, cx) => {
                          cx.spawn(async (cx) => {
                            const res = await shareScratchpadNoteToAgentAction(selected.note_id, roles[0].id);
                            view.noteBanner = {
                              msg: res.ok ? `Explicitly shared note with ${roles[0].id}.` : (res.error ?? "Share failed."),
                              isErr: !res.ok,
                            };
                            cx.notify();
                          });
                        }),
                      ),
                    )
                    .child(
                      retroButton(
                        "note-to-task",
                        "[ CONVERT TO KANBAN TASK ]",
                        (_e, cx) => {
                          cx.spawn(async (cx) => {
                            const res = await convertScratchpadNoteToTaskAction(selected.note_id);
                            view.noteBanner = {
                              msg: res.ok ? `Created Kanban task ${res.task.task_id} from note.` : (res.error ?? "Conversion failed."),
                              isErr: !res.ok,
                            };
                            cx.notify();
                          });
                        },
                        { active: true },
                      ),
                    )
                    .child(
                      retroButton("note-del", "[ DELETE ]", (_e, cx) => {
                        if (view._autosaveTimer) {
                          clearTimeout(view._autosaveTimer);
                          view._autosaveTimer = null;
                        }
                        cx.spawn(async (cx) => {
                          await deleteScratchpadNoteAction(selected.note_id);
                          view.selectedNoteId = null;
                          view._loadedNoteId = null;
                          cx.notify();
                        });
                      }),
                    ),
                )
                .when(Boolean(view.noteExportPreview), (ex) =>
                  ex.child(
                    div()
                      .w_full()
                      .max_h(100)
                      .p(6)
                      .bg(C.card)
                      .when(true, chalkBorderOr(C.borderInner))
                      .overflow_y_scrollbar()
                      .text_size(uiTextSize(10.5))
                      .text_color(C.muted)
                      .child(view.noteExportPreview),
                  ),
                ),
            ),
        ),
    );
}
