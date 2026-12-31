// Scratchpad Service (QoL-1 Feature 6).
// Lightweight notebook for temporary notes, ideas, plans, and experimental info.
// Strictly separated from verified Memory and Skill systems.

import { redactSensitive } from "./security.js";

export const NOTE_TYPES = [
  "general",
  "feature_idea",
  "bug_observation",
  "todo_list",
  "code_snippet",
  "prompt_draft",
  "research_note",
  "technical_decision",
];

export const NOTE_SCOPES = [
  "workspace",
  "global_private",
  "component",
  "task",
];

export const NOTE_FORMATS = ["markdown", "plain"];

export function createDefaultScratchpadStore() {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    notes: [],
  };
}

export function migrateScratchpadStore(raw) {
  const defaults = createDefaultScratchpadStore();
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.notes)) {
    return defaults;
  }
  return {
    schemaVersion: 1,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    notes: raw.notes
      .filter((n) => n && typeof n === "object" && n.note_id)
      .map((n) => ({
        note_id: String(n.note_id),
        title: redactSensitive(String(n.title ?? "Untitled Note").trim()) || "Untitled Note",
        content: String(n.content ?? ""),
        note_type: NOTE_TYPES.includes(n.note_type) ? n.note_type : "general",
        format: NOTE_FORMATS.includes(n.format) ? n.format : "markdown",
        scope: NOTE_SCOPES.includes(n.scope) ? n.scope : "workspace",
        workspace_id: n.workspace_id ? String(n.workspace_id) : null,
        project_id: n.project_id ? String(n.project_id) : null,
        component_id: n.component_id ? String(n.component_id) : null,
        task_id: n.task_id ? String(n.task_id) : null,
        tags: Array.isArray(n.tags) ? [...new Set(n.tags.map((t) => String(t).trim()).filter(Boolean))] : [],
        pinned: Boolean(n.pinned),
        archived: Boolean(n.archived),
        shared_with_agents: Array.isArray(n.shared_with_agents) ? n.shared_with_agents.map(String) : [],
        created_at: n.created_at ?? defaults.updatedAt,
        updated_at: n.updated_at ?? defaults.updatedAt,
      })),
  };
}

export function createNote(store, input = {}) {
  const now = new Date().toISOString();
  const scope = NOTE_SCOPES.includes(input.scope) ? input.scope : "workspace";
  const note = {
    note_id: `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: redactSensitive(String(input.title ?? "Untitled Note").trim()) || "Untitled Note",
    content: String(input.content ?? ""),
    note_type: NOTE_TYPES.includes(input.note_type) ? input.note_type : "general",
    format: NOTE_FORMATS.includes(input.format) ? input.format : "markdown",
    scope,
    workspace_id: scope === "global_private" ? null : (input.workspace_id ?? null),
    project_id: scope === "global_private" ? null : (input.project_id ?? null),
    component_id: scope === "component" ? (input.component_id ?? null) : null,
    task_id: scope === "task" ? (input.task_id ?? null) : (input.task_id ?? null),
    tags: Array.isArray(input.tags)
      ? [...new Set(input.tags.map((t) => String(t).trim()).filter(Boolean))]
      : [],
    pinned: Boolean(input.pinned),
    archived: false,
    shared_with_agents: [],
    created_at: now,
    updated_at: now,
  };
  const base = store ?? createDefaultScratchpadStore();
  return {
    ok: true,
    note,
    store: {
      ...base,
      updatedAt: now,
      notes: [note, ...(base.notes ?? [])],
    },
  };
}

export function updateNote(store, noteId, patch = {}) {
  const list = store?.notes ?? [];
  const idx = list.findIndex((n) => n.note_id === noteId);
  if (idx < 0) return { ok: false, error: `Note "${noteId}" not found.`, store };
  const prev = list[idx];
  const now = new Date().toISOString();
  const nextScope = patch.scope && NOTE_SCOPES.includes(patch.scope) ? patch.scope : prev.scope;
  const next = {
    ...prev,
    title: patch.title !== undefined ? redactSensitive(String(patch.title).trim()) || prev.title : prev.title,
    content: patch.content !== undefined ? String(patch.content) : prev.content,
    note_type: patch.note_type && NOTE_TYPES.includes(patch.note_type) ? patch.note_type : prev.note_type,
    format: patch.format && NOTE_FORMATS.includes(patch.format) ? patch.format : prev.format,
    scope: nextScope,
    workspace_id: nextScope === "global_private" ? null : (patch.workspace_id !== undefined ? patch.workspace_id : prev.workspace_id),
    project_id: nextScope === "global_private" ? null : (patch.project_id !== undefined ? patch.project_id : prev.project_id),
    component_id: patch.component_id !== undefined ? patch.component_id : prev.component_id,
    task_id: patch.task_id !== undefined ? patch.task_id : prev.task_id,
    tags: Array.isArray(patch.tags)
      ? [...new Set(patch.tags.map((t) => String(t).trim()).filter(Boolean))]
      : prev.tags,
    pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : prev.pinned,
    archived: patch.archived !== undefined ? Boolean(patch.archived) : prev.archived,
    shared_with_agents: Array.isArray(patch.shared_with_agents)
      ? [...new Set(patch.shared_with_agents.map(String))]
      : prev.shared_with_agents,
    created_at: prev.created_at,
    updated_at: now,
  };
  return {
    ok: true,
    note: next,
    store: {
      ...store,
      updatedAt: now,
      notes: list.map((n, i) => (i === idx ? next : n)),
    },
  };
}

export function duplicateNote(store, noteId) {
  const src = (store?.notes ?? []).find((n) => n.note_id === noteId);
  if (!src) return { ok: false, error: `Note "${noteId}" not found.`, store };
  return createNote(store, {
    ...src,
    title: `${src.title} (Copy)`,
    pinned: false,
  });
}

export function deleteNote(store, noteId) {
  const list = store?.notes ?? [];
  if (!list.some((n) => n.note_id === noteId)) {
    return { ok: false, error: `Note "${noteId}" not found.`, store };
  }
  return {
    ok: true,
    store: {
      ...store,
      updatedAt: new Date().toISOString(),
      notes: list.filter((n) => n.note_id !== noteId),
    },
  };
}

export function filterNotes(
  store,
  { workspaceId = null, projectName = null, scopeFilter = "all", tagFilter = "", query = "", includeArchived = false } = {},
) {
  const q = String(query ?? "").trim().toLowerCase();
  const tagQ = String(tagFilter ?? "").trim().toLowerCase();
  return (store?.notes ?? [])
    .filter((n) => (includeArchived ? true : !n.archived))
    .filter((n) => {
      if (n.scope === "global_private") return true;
      if (workspaceId && n.workspace_id) return n.workspace_id === workspaceId;
      if (projectName && n.project_id) return n.project_id === projectName;
      return !workspaceId && !projectName;
    })
    .filter((n) => (scopeFilter === "all" ? true : n.scope === scopeFilter))
    .filter((n) => (!tagQ ? true : (n.tags ?? []).some((t) => t.toLowerCase() === tagQ)))
    .filter((n) => {
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        (n.tags ?? []).some((t) => t.toLowerCase().includes(q))
      );
    })
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.updated_at).localeCompare(String(a.updated_at)));
}

export function exportNoteMarkdown(note) {
  if (!note) return "";
  const lines = [
    `# ${note.title}`,
    "",
    `- Type: ${note.note_type}`,
    `- Scope: ${note.scope}`,
    `- Tags: ${(note.tags ?? []).join(", ") || "none"}`,
    `- Created: ${note.created_at}`,
    `- Updated: ${note.updated_at}`,
    "",
    "---",
    "",
    note.content ?? "",
  ];
  return lines.join("\n");
}

/**
 * Explicit sharing only: builds a message payload to send selected content to a specific agent.
 * Private notes are NEVER automatically injected into agent prompts.
 */
export function buildNoteSharePayload(note, targetAgentId, selectedContent = null) {
  if (!note || !targetAgentId) return null;
  const body = selectedContent !== null && String(selectedContent).trim()
    ? redactSensitive(String(selectedContent))
    : redactSensitive(note.content);
  return `[ITCC SCRATCHPAD SHARE | note:${note.note_id} | title:${note.title}]\n${body}`;
}

/**
 * Converts a Scratchpad note into a standard Kanban task creation input.
 * Does NOT bypass QA or Product Owner gates.
 */
export function noteToKanbanTaskInput(
  note,
  { projectId, workspaceId = null, componentId = null, createdBy = "tech-leader", assignedAgent = null, reviewer = null } = {},
) {
  if (!note) return null;
  return {
    project_id: projectId ?? note.project_id,
    workspace_id: workspaceId ?? note.workspace_id,
    component_id: componentId ?? note.component_id ?? null,
    title: note.title,
    description: redactSensitive(note.content) || `Created from Scratchpad note ${note.note_id}.`,
    task_type: note.note_type === "bug_observation" ? "bug" : "feature",
    priority: "P1",
    created_by: createdBy,
    assigned_agent: assignedAgent,
    reviewer,
    labels: [...new Set(["from-scratchpad", ...(note.tags ?? [])])],
  };
}
