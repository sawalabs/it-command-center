// MVP 6 Extension — Multi-Workspace, Multi-Component & Multi-Repository Registry.
// Uses stable workspace_id, component_id, and repo_id keys so renaming never breaks relationships.
// Supports single-component, multi-component monorepo, and multi-repository workspaces uniformly.

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";

let wsSeq = 0;
let cmpSeq = 0;
let repoSeq = 0;

export function slugifyStableId(prefix, name, fallbackSeq) {
  const slug = String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `${prefix}-${slug || fallbackSeq}`;
}

export function createWorkspaceId(name = "") {
  wsSeq = (wsSeq + 1) % 10000;
  return slugifyStableId("ws", name, `${Date.now().toString(36)}-${wsSeq}`);
}

export function createComponentId(name = "") {
  cmpSeq = (cmpSeq + 1) % 10000;
  return slugifyStableId("cmp", name, `${Date.now().toString(36)}-${cmpSeq}`);
}

export function createRepoId(label = "") {
  repoSeq = (repoSeq + 1) % 10000;
  return slugifyStableId("repo", label, `${Date.now().toString(36)}-${repoSeq}`);
}

export function normalizeFsPath(p) {
  return String(p ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

/**
 * Scores how strongly a live terminal belongs to a workspace:
 *  4 = exact `itcc.workspace` match
 *  3 = exact `itcc.project` / legacy alias match
 *  2 = unlabeled terminal whose cwd is inside workspace root/component/repo
 *  0 = unlabeled terminal with no folder match
 * -1 = explicitly labeled for a different workspace or project
 */
export function scoreTerminalForWorkspace(term, workspace) {
  if (!term || !workspace) return 1;
  const wsId = typeof workspace === "string" ? workspace : workspace.workspace_id;
  const wsName = typeof workspace === "string" ? null : workspace.name;
  const aliases = typeof workspace === "string" ? [] : workspace.legacy_project_aliases ?? [];

  const termWs = term.labels?.["itcc.workspace"];
  if (termWs) {
    return termWs === wsId ? 4 : -1;
  }

  const termProj = term.labels?.["itcc.project"];
  if (termProj) {
    const matchesProj =
      termProj === wsId ||
      (wsName && termProj === wsName) ||
      aliases.includes(termProj);
    return matchesProj ? 3 : -1;
  }

  if (typeof workspace === "object") {
    const termCwd = normalizeFsPath(term.foreground?.cwd ?? term.cwd ?? "");
    if (termCwd) {
      const roots = [
        workspace.root_dir,
        ...(workspace.components ?? []).map((c) => c.working_dir),
        ...(workspace.repositories ?? []).map((r) => r.repo_root),
      ]
        .map(normalizeFsPath)
        .filter(Boolean);
      if (roots.some((root) => termCwd === root || termCwd.startsWith(`${root}/`))) {
        return 2;
      }
    }
  }

  return 0;
}

export function createDefaultWorkspacesStore() {
  const now = new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: now,
    activeWorkspaceId: "ws-herdr-core",
    migratedFromLegacy: false,
    workspaces: [
      normalizeWorkspaceRecord({
        workspace_id: "ws-herdr-core",
        name: "Herdr Core",
        description: "Default IT Command Center workspace",
        root_dir: "",
        legacy_project_aliases: ["Herdr Core"],
        created_at: now,
        last_active_at: now,
      }),
      normalizeWorkspaceRecord({
        workspace_id: "ws-rclone-union",
        name: "Rclone Union",
        description: "Secondary workspace",
        root_dir: "",
        legacy_project_aliases: ["Rclone Union"],
        created_at: now,
        last_active_at: now,
      }),
      normalizeWorkspaceRecord({
        workspace_id: "ws-sync-daemon",
        name: "Sync Daemon",
        description: "Background daemon workspace",
        root_dir: "",
        legacy_project_aliases: ["Sync Daemon"],
        created_at: now,
        last_active_at: now,
      }),
    ],
  };
}

export function normalizeComponentRecord(input, workspaceId) {
  const now = new Date().toISOString();
  const name = String(input?.name ?? "Main Component").trim() || "Main Component";
  return {
    component_id: input?.component_id ? String(input.component_id) : createComponentId(name),
    workspace_id: String(input?.workspace_id ?? workspaceId),
    name: redactSensitive(name),
    description: redactSensitive(input?.description ?? ""),
    component_type: String(input?.component_type ?? "application").trim() || "application",
    working_dir: String(input?.working_dir ?? "").trim(),
    tech_stack: Array.isArray(input?.tech_stack)
      ? input.tech_stack.map((s) => String(s).trim()).filter(Boolean)
      : [],
    repo_id: input?.repo_id ? String(input.repo_id) : null,
    assigned_agents: Array.isArray(input?.assigned_agents)
      ? [...new Set(input.assigned_agents.map(String).filter(Boolean))]
      : [],
    dependencies: Array.isArray(input?.dependencies)
      ? [...new Set(input.dependencies.map(String).filter(Boolean))]
      : [],
    build_command: redactSensitive(input?.build_command ?? ""),
    test_command: redactSensitive(input?.test_command ?? ""),
    instructions: redactSensitive(input?.instructions ?? ""),
    archived: Boolean(input?.archived),
    created_at: input?.created_at ?? now,
    updated_at: input?.updated_at ?? now,
  };
}

export function normalizeRepositoryRecord(input, workspaceId) {
  const root = String(input?.repo_root ?? "").trim();
  const label = String(input?.label ?? (root.split(/[\\/]/).pop() || "repository")).trim();
  return {
    repo_id: input?.repo_id ? String(input.repo_id) : createRepoId(label),
    workspace_id: String(input?.workspace_id ?? workspaceId),
    repo_root: root,
    normalized_root: normalizeFsPath(root),
    label: redactSensitive(label),
    component_ids: Array.isArray(input?.component_ids)
      ? [...new Set(input.component_ids.map(String).filter(Boolean))]
      : [],
  };
}

export function normalizeWorkspaceRecord(input) {
  const now = new Date().toISOString();
  const name = String(input?.name ?? "Untitled Workspace").trim() || "Untitled Workspace";
  const wsId = input?.workspace_id ? String(input.workspace_id) : createWorkspaceId(name);
  const components = Array.isArray(input?.components)
    ? input.components.map((c) => normalizeComponentRecord(c, wsId))
    : [];
  const repositories = Array.isArray(input?.repositories)
    ? input.repositories.map((r) => normalizeRepositoryRecord(r, wsId))
    : [];

  return {
    workspace_id: wsId,
    name: redactSensitive(name),
    description: redactSensitive(input?.description ?? ""),
    root_dir: String(input?.root_dir ?? "").trim(),
    components,
    repositories,
    primary_coordinator_id: String(input?.primary_coordinator_id ?? "tech-leader"),
    project_instructions: redactSensitive(input?.project_instructions ?? ""),
    legacy_project_aliases: Array.isArray(input?.legacy_project_aliases)
      ? [...new Set(input.legacy_project_aliases.map(String).filter(Boolean))]
      : [name],
    created_at: input?.created_at ?? now,
    last_active_at: input?.last_active_at ?? now,
    archived: Boolean(input?.archived),
    preferences:
      input?.preferences && typeof input.preferences === "object"
        ? { ...input.preferences }
        : {},
  };
}

export function migrateWorkspacesStore(raw) {
  const defaults = createDefaultWorkspacesStore();
  if (!raw || typeof raw !== "object") return defaults;
  const list = Array.isArray(raw.workspaces)
    ? raw.workspaces.map(normalizeWorkspaceRecord)
    : defaults.workspaces;
  const activeId =
    raw.activeWorkspaceId && list.some((w) => w.workspace_id === raw.activeWorkspaceId)
      ? raw.activeWorkspaceId
      : list.find((w) => !w.archived)?.workspace_id ?? list[0]?.workspace_id ?? defaults.activeWorkspaceId;

  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    activeWorkspaceId: activeId,
    migratedFromLegacy: Boolean(raw.migratedFromLegacy),
    workspaces: list,
  };
}

/**
 * Resolves a workspace by stable workspace_id OR legacy display-name alias.
 */
export function resolveWorkspace(store, idOrName) {
  const list = store?.workspaces ?? [];
  if (!idOrName) {
    return list.find((w) => w.workspace_id === store?.activeWorkspaceId) ?? list[0] ?? null;
  }
  return (
    list.find((w) => w.workspace_id === idOrName) ??
    list.find((w) => (w.legacy_project_aliases ?? []).includes(idOrName)) ??
    list.find((w) => w.name === idOrName) ??
    null
  );
}

/**
 * Checks whether a legacy project_id string belongs to a given workspace.
 */
export function recordMatchesWorkspace(record, workspace) {
  if (!record || !workspace) return false;
  if (record.workspace_id && record.workspace_id === workspace.workspace_id) return true;
  const pid = record.project_id;
  if (!pid) return false;
  return (
    pid === workspace.workspace_id ||
    pid === workspace.name ||
    (workspace.legacy_project_aliases ?? []).includes(pid)
  );
}

/**
 * Filters a list of records (workItems, conversations, executions, events, approvals)
 * to only those belonging to the active workspace/project.
 */
export function scopeRecordsToWorkspace(records, project, workspace = null) {
  const list = Array.isArray(records) ? records : [];
  return list.filter((rec) => {
    if (!rec) return false;
    if (workspace && recordMatchesWorkspace(rec, workspace)) return true;
    return Boolean(project) && rec.project_id === project;
  });
}

export function createWorkspace(store, input) {
  const name = String(input?.name ?? "").trim();
  if (!name) return { ok: false, error: "Workspace name is required.", store };

  const existing = store?.workspaces ?? [];
  let wsId = input?.workspace_id ? String(input.workspace_id) : createWorkspaceId(name);
  if (existing.some((w) => w.workspace_id === wsId)) {
    wsId = `${wsId}-${Date.now().toString(36).slice(-4)}`;
  }

  let ws = normalizeWorkspaceRecord({
    ...input,
    workspace_id: wsId,
    name,
    legacy_project_aliases: [name],
  });

  // Optional initial components (supports both single-component and multi-component setup).
  if (Array.isArray(input?.initial_components) && input.initial_components.length > 0) {
    for (const cmpInput of input.initial_components) {
      const added = addComponentToWorkspace(ws, cmpInput);
      if (added.ok) ws = added.workspace;
    }
  } else if (ws.root_dir && input?.register_root_as_component !== false) {
    const added = addComponentToWorkspace(ws, {
      name: input?.initial_component_name || name,
      component_type: input?.initial_component_type || "application",
      working_dir: ws.root_dir,
      tech_stack: input?.tech_stack ?? [],
      repo_root: input?.repo_root ?? null,
    });
    if (added.ok) ws = added.workspace;
  }

  return {
    ok: true,
    workspace: ws,
    store: {
      ...store,
      activeWorkspaceId: input?.activate ? ws.workspace_id : store.activeWorkspaceId,
      workspaces: [...existing, ws],
    },
  };
}

export function updateWorkspace(store, workspaceId, patch) {
  const list = store?.workspaces ?? [];
  let updated = null;
  const next = list.map((w) => {
    if (w.workspace_id !== workspaceId) return w;
    // Preserve stable workspace_id and legacy aliases when renaming.
    updated = normalizeWorkspaceRecord({
      ...w,
      ...patch,
      workspace_id: w.workspace_id,
      legacy_project_aliases: w.legacy_project_aliases,
      last_active_at: new Date().toISOString(),
    });
    return updated;
  });
  if (!updated) return { ok: false, error: `Workspace "${workspaceId}" not found.`, store };
  return { ok: true, workspace: updated, store: { ...store, workspaces: next } };
}

export function switchActiveWorkspace(store, workspaceId) {
  const target = (store?.workspaces ?? []).find((w) => w.workspace_id === workspaceId);
  if (!target) return { ok: false, error: `Workspace "${workspaceId}" not found.`, store };
  if (target.archived) return { ok: false, error: `Workspace "${target.name}" is archived. Restore it first.`, store };

  const now = new Date().toISOString();
  const nextList = store.workspaces.map((w) =>
    w.workspace_id === workspaceId ? { ...w, last_active_at: now } : w,
  );
  return {
    ok: true,
    workspace: { ...target, last_active_at: now },
    store: { ...store, activeWorkspaceId: workspaceId, workspaces: nextList },
  };
}

export function archiveWorkspace(store, workspaceId) {
  const activeNonArchived = (store?.workspaces ?? []).filter(
    (w) => !w.archived && w.workspace_id !== workspaceId,
  );
  if (activeNonArchived.length === 0) {
    return { ok: false, error: "Cannot archive the last active workspace.", store };
  }
  const res = updateWorkspace(store, workspaceId, { archived: true });
  if (!res.ok) return res;
  const nextActive =
    store.activeWorkspaceId === workspaceId
      ? activeNonArchived[0].workspace_id
      : store.activeWorkspaceId;
  return { ...res, store: { ...res.store, activeWorkspaceId: nextActive } };
}

export function restoreWorkspace(store, workspaceId) {
  return updateWorkspace(store, workspaceId, { archived: false });
}

/**
 * Registers or deduplicates a repository record within a workspace by normalized repo_root.
 */
export function registerRepositoryInWorkspace(workspace, repoRoot, label = null, componentId = null) {
  const norm = normalizeFsPath(repoRoot);
  if (!norm) return { workspace, repo: null };

  const existing = (workspace.repositories ?? []).find((r) => r.normalized_root === norm);
  if (existing) {
    const nextCompIds = componentId
      ? [...new Set([...(existing.component_ids ?? []), componentId])]
      : existing.component_ids ?? [];
    const updatedRepo = { ...existing, component_ids: nextCompIds };
    return {
      repo: updatedRepo,
      workspace: {
        ...workspace,
        repositories: workspace.repositories.map((r) =>
          r.repo_id === existing.repo_id ? updatedRepo : r,
        ),
      },
    };
  }

  const repo = normalizeRepositoryRecord(
    {
      repo_root: repoRoot,
      label: label || String(repoRoot).split(/[\\/]/).pop() || "repository",
      component_ids: componentId ? [componentId] : [],
    },
    workspace.workspace_id,
  );
  return {
    repo,
    workspace: {
      ...workspace,
      repositories: [...(workspace.repositories ?? []), repo],
    },
  };
}

export function addComponentToWorkspace(workspace, input) {
  const name = String(input?.name ?? "").trim();
  if (!name) return { ok: false, error: "Component name is required.", workspace };

  const existing = workspace.components ?? [];
  let cmpId = input?.component_id ? String(input.component_id) : createComponentId(name);
  if (existing.some((c) => c.component_id === cmpId)) {
    cmpId = `${cmpId}-${Date.now().toString(36).slice(-4)}`;
  }

  let nextWs = workspace;
  let repoId = input?.repo_id ?? null;
  if (input?.repo_root) {
    const reg = registerRepositoryInWorkspace(nextWs, input.repo_root, input.repo_label ?? name, cmpId);
    nextWs = reg.workspace;
    repoId = reg.repo?.repo_id ?? repoId;
  }

  const cmp = normalizeComponentRecord(
    {
      ...input,
      component_id: cmpId,
      workspace_id: workspace.workspace_id,
      repo_id: repoId,
    },
    workspace.workspace_id,
  );

  return {
    ok: true,
    component: cmp,
    workspace: {
      ...nextWs,
      components: [...existing, cmp],
    },
  };
}

export function editComponentInWorkspace(workspace, componentId, patch) {
  const list = workspace.components ?? [];
  let updated = null;
  let nextWs = workspace;

  if (patch?.repo_root) {
    const reg = registerRepositoryInWorkspace(nextWs, patch.repo_root, patch.repo_label ?? null, componentId);
    nextWs = reg.workspace;
    patch = { ...patch, repo_id: reg.repo?.repo_id ?? patch.repo_id };
  }

  const nextComponents = list.map((c) => {
    if (c.component_id !== componentId) return c;
    updated = normalizeComponentRecord(
      {
        ...c,
        ...patch,
        component_id: c.component_id,
        workspace_id: c.workspace_id,
        updated_at: new Date().toISOString(),
      },
      workspace.workspace_id,
    );
    return updated;
  });

  if (!updated) return { ok: false, error: `Component "${componentId}" not found.`, workspace };
  return { ok: true, component: updated, workspace: { ...nextWs, components: nextComponents } };
}

export function archiveComponentInWorkspace(workspace, componentId, archived = true) {
  return editComponentInWorkspace(workspace, componentId, { archived: Boolean(archived) });
}

export function searchWorkspaces(store, { query = "", includeArchived = false } = {}) {
  const q = String(query ?? "").trim().toLowerCase();
  return (store?.workspaces ?? []).filter((w) => {
    if (!includeArchived && w.archived) return false;
    if (!q) return true;
    const hay = `${w.name} ${w.workspace_id} ${w.description} ${w.root_dir} ${(w.components ?? []).map((c) => c.name).join(" ")}`.toLowerCase();
    return hay.includes(q);
  });
}

/**
 * Computes background & active workspace indicators across tasks, messages, notifications, approvals, and live sessions.
 */
export function computeWorkspaceIndicators(
  workspace,
  { tasks = [], messages = [], archivedThreads = [], notifications = [], approvals = [], liveTerminals = [] } = {},
) {
  const wsTasks = tasks.filter((t) => !t.archived && recordMatchesWorkspace(t, workspace));
  const runningTasks = wsTasks.filter((t) => t.status === "in_progress").length;

  const archivedSet = new Set(archivedThreads);
  const unreadMessages = messages.filter(
    (m) => !m.read && !archivedSet.has(m.thread_id) && recordMatchesWorkspace(m, workspace),
  ).length;

  const unreadNotifications = notifications.filter(
    (n) => !n.read && recordMatchesWorkspace(n, workspace),
  ).length;

  const pendingApprovals = approvals.filter(
    (a) => a.status === "pending" && recordMatchesWorkspace(a, workspace),
  ).length;

  const wsTerms = liveTerminals.filter((t) => {
    if (t.state !== "live") return false;
    return scoreTerminalForWorkspace(t, workspace) >= 2;
  });

  const activeAgents = wsTerms.length;
  const blockedAgents = wsTerms.filter((t) => {
    const st = typeof t.status === "string" ? t.status : t.status?.state;
    return st === "blocked";
  }).length;

  return {
    activeAgents,
    runningTasks,
    blockedAgents,
    unreadMessages,
    unreadNotifications,
    pendingApprovals,
  };
}

/**
 * Safely migrates legacy project-keyed data (config, git-state) into the workspace registry
 * without losing or deleting original data. Returns a migration report and recoverable backup snapshot.
 */
export function migrateLegacyToWorkspaces({ workspacesStore, configStore, gitStore }) {
  const backup = {
    backed_up_at: new Date().toISOString(),
    workspacesStore,
    configProjects: Object.keys(configStore?.teamsByProject ?? {}),
    gitRepos: { ...(gitStore?.repoByProject ?? {}) },
  };

  let nextStore = migrateWorkspacesStore(workspacesStore);
  const migratedProjects = [];
  const ambiguousRecords = [];

  const legacyNames = new Set([
    ...Object.keys(configStore?.teamsByProject ?? {}),
    ...Object.keys(gitStore?.repoByProject ?? {}),
  ]);

  for (const name of legacyNames) {
    if (!name || !name.trim()) {
      ambiguousRecords.push({ kind: "empty_project_name", value: name });
      continue;
    }
    let ws = resolveWorkspace(nextStore, name);
    const repoPath = gitStore?.repoByProject?.[name] ?? "";

    if (!ws) {
      const created = createWorkspace(nextStore, {
        name,
        root_dir: repoPath,
        repo_root: repoPath || null,
        register_root_as_component: Boolean(repoPath),
      });
      if (created.ok) {
        nextStore = created.store;
        migratedProjects.push({ name, workspace_id: created.workspace.workspace_id, action: "created" });
      }
    } else if (repoPath && ws.components.length === 0) {
      const added = addComponentToWorkspace(ws, {
        name: ws.name,
        component_type: "application",
        working_dir: repoPath,
        repo_root: repoPath,
      });
      if (added.ok) {
        nextStore = updateWorkspace(nextStore, ws.workspace_id, {
          root_dir: ws.root_dir || repoPath,
          components: added.workspace.components,
          repositories: added.workspace.repositories,
        }).store;
        migratedProjects.push({ name, workspace_id: ws.workspace_id, action: "attached_component" });
      }
    } else {
      migratedProjects.push({ name, workspace_id: ws.workspace_id, action: "preserved" });
    }
  }

  nextStore = { ...nextStore, migratedFromLegacy: true };
  return {
    ok: true,
    store: nextStore,
    backup,
    report: {
      migratedCount: migratedProjects.length,
      migratedProjects,
      ambiguousRecords,
    },
  };
}
