import test from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultScratchpadStore,
  createNote,
  updateNote,
  duplicateNote,
  filterNotes,
  exportNoteMarkdown,
  buildNoteSharePayload,
  noteToKanbanTaskInput,
} from "../mods/itcc/scratchpad-service.js";

test("Scratchpad CRUD, workspace isolation, private scope, autosave timestamps, and note-to-task conversion", () => {
  let store = createDefaultScratchpadStore();

  const r1 = createNote(store, {
    title: "Auth debugging idea",
    content: "- Check token refresh",
    note_type: "feature_idea",
    scope: "workspace",
    workspace_id: "ws-it-command-center",
    project_id: "it-command-center",
    tags: ["auth", "qol"],
  });
  store = r1.store;

  const r2 = createNote(store, {
    title: "Private secret note",
    content: "Personal draft",
    scope: "global_private",
  });
  store = r2.store;

  const r3 = createNote(store, {
    title: "Scholar note",
    content: "Only in scholar",
    scope: "workspace",
    workspace_id: "ws-scholar",
    project_id: "scholar",
  });
  store = r3.store;

  // Workspace isolation: it-command-center sees r1 and global_private r2, NOT scholar r3
  const itccVisible = filterNotes(store, { workspaceId: "ws-it-command-center", projectName: "it-command-center" });
  assert.equal(itccVisible.length, 2);
  assert.equal(itccVisible.some((n) => n.note_id === r3.note.note_id), false);

  // Update preserves created_at and updates content
  const u1 = updateNote(store, r1.note.note_id, { content: "- Updated token check", pinned: true });
  assert.equal(u1.ok, true);
  assert.equal(u1.note.created_at, r1.note.created_at);
  assert.equal(u1.note.pinned, true);
  store = u1.store;

  // Duplicate works
  const dup = duplicateNote(store, r1.note.note_id);
  assert.equal(dup.ok, true);
  assert.equal(dup.note.title, "Auth debugging idea (Copy)");

  // Export Markdown
  const md = exportNoteMarkdown(u1.note);
  assert.ok(md.includes("# Auth debugging idea"));
  assert.ok(md.includes("- Updated token check"));

  // Explicit share payload
  const share = buildNoteSharePayload(u1.note, "it-command-center-programmer");
  assert.ok(share.includes("ITCC SCRATCHPAD SHARE"));

  // Convert to Kanban task
  const taskInput = noteToKanbanTaskInput(u1.note, {
    projectId: "it-command-center",
    workspaceId: "ws-it-command-center",
    assignedAgent: "it-command-center-programmer",
    reviewer: "it-command-center-qa-tester",
  });
  assert.equal(taskInput.title, "Auth debugging idea");
  assert.ok(taskInput.labels.includes("from-scratchpad"));
});
