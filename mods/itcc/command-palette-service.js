// Command Palette Registry & Search Service (QoL-1 Feature 1).
// Fast local case-insensitive + basic fuzzy search across all 10 categories.
// Reuses existing data sources without indexing sensitive content (credentials/tokens/env).

export const COMMAND_CATEGORIES = {
  pages: "Page",
  agents: "Agent",
  workspaces: "Workspace",
  components: "Component",
  tasks: "Task",
  approvals: "Approval",
  scratchpad: "Note",
  deliverables: "Deliverable",
  presets: "Preset",
  actions: "Action",
};

/**
 * Case-insensitive fuzzy match score. Returns 0 if no match.
 */
export function fuzzyMatchScore(query, text) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return 1;
  const target = String(text ?? "").toLowerCase();
  if (!target) return 0;

  if (target === q) return 1000;
  if (target.startsWith(q)) return 800 - Math.min(200, target.length - q.length);

  const idx = target.indexOf(q);
  if (idx >= 0) {
    const atBoundary = idx === 0 || /[\s\-_:/[\]]/.test(target[idx - 1]);
    return (atBoundary ? 650 : 500) - Math.min(150, idx);
  }

  // Ordered subsequence fuzzy match
  let qi = 0;
  let consecutive = 0;
  let maxConsecutive = 0;
  let firstMatchIdx = -1;
  for (let ti = 0; ti < target.length && qi < q.length; ti++) {
    if (target[ti] === q[qi]) {
      if (firstMatchIdx < 0) firstMatchIdx = ti;
      qi++;
      consecutive++;
      if (consecutive > maxConsecutive) maxConsecutive = consecutive;
    } else {
      consecutive = 0;
    }
  }
  if (qi < q.length) return 0;
  const density = q.length / Math.max(1, target.length);
  return Math.max(50, Math.round(180 + maxConsecutive * 25 + density * 80 - firstMatchIdx));
}

export function recordRecentCommand(recentIds = [], commandId, max = 10) {
  const id = String(commandId ?? "").trim();
  if (!id) return Array.isArray(recentIds) ? [...recentIds] : [];
  const next = [id, ...(Array.isArray(recentIds) ? recentIds : []).filter((x) => x !== id)];
  return next.slice(0, max);
}

/**
 * Builds the centralized command palette registry from existing stores.
 * Never indexes env vars, secrets, or private cross-workspace notes.
 */
export function buildCommandRegistry({
  currentProject = "",
  activeWorkspace = null,
  workspaces = [],
  roles = [],
  tasks = [],
  approvals = [],
  notes = [],
  deliverables = [],
  presets = [],
  runners = [],
} = {}) {
  const commands = [];
  const activeWsId = activeWorkspace?.workspace_id ?? null;
  const activeWsName = activeWorkspace?.name ?? currentProject ?? "default";

  const addCmd = (cmd) => {
    commands.push({
      id: cmd.id,
      title: String(cmd.title ?? ""),
      subtitle: String(cmd.subtitle ?? ""),
      category: cmd.category,
      categoryLabel: COMMAND_CATEGORIES[cmd.category] ?? "Item",
      workspaceName: cmd.workspaceName ?? activeWsName,
      isCrossWorkspace: Boolean(cmd.isCrossWorkspace),
      keywords: String(cmd.keywords ?? ""),
      requiresConfirmation: Boolean(cmd.requiresConfirmation),
      actionType: cmd.actionType,
      payload: cmd.payload ?? {},
    });
  };

  // 1. Application Pages
  const pages = [
    { id: "overview", title: "Overview", words: "dashboard summary metrics" },
    { id: "agents", title: "Agents", words: "division roster terminals runtime" },
    { id: "kanban", title: "Kanban", words: "board tasks cards" },
    { id: "inbox", title: "Inbox", words: "messages comms conversations" },
    { id: "approvals", title: "Approval Center", words: "permissions product acceptance review" },
    { id: "scratchpad", title: "Scratchpad", words: "notes markdown ideas todo" },
    { id: "deliverables", title: "Deliverable Center", words: "artifacts files outputs exports" },
    { id: "workflows", title: "Workflows", words: "scheduler pipeline automation" },
    { id: "project-runner", title: "Project Runner", words: "run dev server build test ports logs" },
    { id: "code-intel", title: "Code Intel", words: "symbols search index" },
    { id: "security", title: "Security & Risk Center", words: "audit vulnerabilities policy" },
    { id: "health", title: "Health Monitor", words: "incidents watchdog recovery" },
    { id: "analytics", title: "Analytics", words: "metrics throughput usage" },
    { id: "memory", title: "Memory & Skills", words: "knowledge learning autoskill" },
    { id: "settings", title: "Settings", words: "themes appearance config" },
  ];
  for (const p of pages) {
    addCmd({
      id: `page:${p.id}`,
      title: `Open ${p.title}`,
      subtitle: `Navigate to ${p.title} view`,
      category: "pages",
      keywords: `${p.id} ${p.title} ${p.words}`,
      actionType: "navigate",
      payload: { nav: p.id },
    });
  }

  // 2. Application Actions
  const appActions = [
    {
      id: "action:create-task",
      title: "Create Kanban Task",
      subtitle: `Create a new task in ${activeWsName}`,
      keywords: "new task card kanban add",
      actionType: "open-create-task",
    },
    {
      id: "action:create-note",
      title: "Create Scratchpad Note",
      subtitle: `New note in ${activeWsName}`,
      keywords: "new note scratchpad markdown idea",
      actionType: "create-scratchpad-note",
    },
    {
      id: "action:open-approvals",
      title: "Open Approval Center",
      subtitle: "Review pending permissions and product acceptance",
      keywords: "approval center gate permission acceptance",
      actionType: "navigate",
      payload: { nav: "approvals" },
    },
    {
      id: "action:review-permissions",
      title: "Review Pending Permissions",
      subtitle: "Filter Approval Center to provider permissions",
      keywords: "approval permission command shell file",
      actionType: "open-approval-filter",
      payload: { filter: "provider_permission" },
    },
    {
      id: "action:review-acceptance",
      title: "Review Pending Product Acceptance",
      subtitle: "Filter Approval Center to task acceptance gates",
      keywords: "approval product owner acceptance task done",
      actionType: "open-approval-filter",
      payload: { filter: "product_acceptance" },
    },
    {
      id: "action:open-team-mgmt",
      title: "Open Team Management",
      subtitle: `Manage roles and presets in ${activeWsName}`,
      keywords: "team roles add agent config",
      actionType: "open-team-mgmt",
    },
    {
      id: "action:open-presets",
      title: "Open Agent Presets",
      subtitle: "Browse, edit, or apply team templates",
      keywords: "preset template team web android fullstack",
      actionType: "open-presets",
    },
    {
      id: "action:open-workspaces",
      title: "Open Workspace Manager",
      subtitle: "Create, switch, or configure workspaces",
      keywords: "workspace switch create project",
      actionType: "open-workspaces",
    },
    {
      id: "action:open-notifications",
      title: "Open Notifications",
      subtitle: "View recent alerts and events",
      keywords: "bell notifications alerts",
      actionType: "open-notifications",
    },
    {
      id: "action:open-watchdog",
      title: "Open Task Watchdog",
      subtitle: "Inspect scope deviation and failure findings",
      keywords: "watchdog deviation stall evidence",
      actionType: "open-watchdog",
    },
    {
      id: "action:scan-workspace-runners",
      title: "Scan Workspace Runners",
      subtitle: `Detect runnable scripts & services in ${activeWsName}`,
      keywords: "scan detect project runner scripts services",
      actionType: "scan-workspace-runners",
    },
    {
      id: "action:add-manual-runner",
      title: "Add Manual Runner",
      subtitle: `Create a custom project runner in ${activeWsName}`,
      keywords: "add manual project runner custom command",
      actionType: "open-add-runner",
    },
  ];
  for (const act of appActions) {
    addCmd({ ...act, category: "actions" });
  }

  // 2b. Project Runners (per-runner Run / Stop / Restart / Logs commands)
  for (const r of runners ?? []) {
    const isOtherWs =
      r.workspace_id && activeWsId
        ? r.workspace_id !== activeWsId && r.project_id !== activeWsName
        : r.project_id && r.project_id !== activeWsName;
    const wsLabel = r.project_id || r.workspace_id || activeWsName;
    const cmdText = `${r.executable || ""} ${(r.args ?? []).join(" ")}`.trim();
    addCmd({
      id: `runner-run:${r.runner_id}`,
      title: `Run ${r.name}`,
      subtitle: `${r.project_type || "custom"} • ${cmdText}`,
      category: "actions",
      workspaceName: wsLabel,
      isCrossWorkspace: Boolean(isOtherWs),
      keywords: `run start project runner ${r.name} ${r.project_type || ""} ${r.executable || ""}`,
      actionType: "run-project-runner",
      payload: { runnerId: r.runner_id },
    });
    addCmd({
      id: `runner-stop:${r.runner_id}`,
      title: `Stop ${r.name}`,
      subtitle: `Stop running process for ${r.name}`,
      category: "actions",
      workspaceName: wsLabel,
      isCrossWorkspace: Boolean(isOtherWs),
      keywords: `stop kill project runner ${r.name}`,
      actionType: "stop-project-runner",
      payload: { runnerId: r.runner_id },
    });
    addCmd({
      id: `runner-restart:${r.runner_id}`,
      title: `Restart ${r.name}`,
      subtitle: `Restart ${r.name}`,
      category: "actions",
      workspaceName: wsLabel,
      isCrossWorkspace: Boolean(isOtherWs),
      keywords: `restart reload project runner ${r.name}`,
      actionType: "restart-project-runner",
      payload: { runnerId: r.runner_id },
    });
    addCmd({
      id: `runner-logs:${r.runner_id}`,
      title: `View ${r.name} Logs`,
      subtitle: `Open Project Runner logs for ${r.name}`,
      category: "actions",
      workspaceName: wsLabel,
      isCrossWorkspace: Boolean(isOtherWs),
      keywords: `logs output terminal project runner ${r.name}`,
      actionType: "view-runner-logs",
      payload: { runnerId: r.runner_id },
    });
  }

  // 3. Agents (current workspace roles)
  for (const role of (roles ?? []).filter((r) => !r.archived)) {
    const label = role.name || role.id;
    addCmd({
      id: `agent-focus:${role.id}`,
      title: `Focus ${label} terminal`,
      subtitle: `${role.id} • ${role.provider || "agy"}`,
      category: "agents",
      keywords: `${role.id} ${label} ${role.role} terminal focus ${(role.capabilities ?? []).join(" ")}`,
      actionType: "focus-agent",
      payload: { roleId: role.id },
    });
    addCmd({
      id: `agent-detail:${role.id}`,
      title: `Open ${label} details`,
      subtitle: `Inspect config & status for ${role.id}`,
      category: "agents",
      keywords: `${role.id} ${label} details config`,
      actionType: "open-agent-detail",
      payload: { roleId: role.id, tab: "overview" },
    });
    addCmd({
      id: `agent-history:${role.id}`,
      title: `View ${label} work history`,
      subtitle: `Execution & worklog for ${role.id}`,
      category: "agents",
      keywords: `${role.id} ${label} work history logs`,
      actionType: "open-agent-detail",
      payload: { roleId: role.id, tab: "history" },
    });
    addCmd({
      id: `agent-tasks:${role.id}`,
      title: `View ${label} assigned tasks`,
      subtitle: `Filter Kanban for ${role.id}`,
      category: "agents",
      keywords: `${role.id} ${label} assigned tasks kanban`,
      actionType: "filter-agent-tasks",
      payload: { roleId: role.id },
    });
    addCmd({
      id: `agent-approvals:${role.id}`,
      title: `View ${label} pending approvals`,
      subtitle: `Approval queue for ${role.id}`,
      category: "agents",
      keywords: `${role.id} ${label} pending approvals`,
      actionType: "open-approval-filter",
      payload: { agentId: role.id },
    });
    addCmd({
      id: `agent-consult:${role.id}`,
      title: `Consult ${label}`,
      subtitle: `Request advisory consultation from ${role.id}`,
      category: "agents",
      keywords: `${role.id} ${label} consult advice ask`,
      actionType: "open-consultation",
      payload: { targetRoleId: role.id },
    });
  }

  // 4. Workspaces
  for (const ws of (workspaces ?? []).filter((w) => !w.archived)) {
    const isCurrent = ws.workspace_id === activeWsId || ws.name === activeWsName;
    addCmd({
      id: `workspace:${ws.workspace_id}`,
      title: isCurrent ? `Workspace: ${ws.name} (active)` : `Switch workspace: ${ws.name}`,
      subtitle: ws.root_dir || ws.description || ws.workspace_id,
      category: "workspaces",
      workspaceName: ws.name,
      isCrossWorkspace: !isCurrent,
      keywords: `switch workspace ${ws.name} ${ws.workspace_id}`,
      actionType: "switch-workspace",
      payload: { workspaceId: ws.workspace_id },
    });
  }

  // 5. Components (active workspace)
  for (const cmp of (activeWorkspace?.components ?? []).filter((c) => !c.archived)) {
    addCmd({
      id: `component:${cmp.component_id}`,
      title: `Component: ${cmp.name}`,
      subtitle: `${cmp.component_type || "component"} • ${cmp.working_dir || activeWsName}`,
      category: "components",
      keywords: `component ${cmp.name} ${cmp.component_type || ""} ${(cmp.tech_stack ?? []).join(" ")}`,
      actionType: "open-workspaces",
      payload: { componentId: cmp.component_id },
    });
  }

  // 6. Kanban Tasks (current workspace + clearly tagged cross-workspace)
  for (const t of (tasks ?? []).filter((x) => !x.archived)) {
    const isOtherWs =
      t.workspace_id && activeWsId
        ? t.workspace_id !== activeWsId && t.project_id !== activeWsName
        : t.project_id && t.project_id !== activeWsName;
    addCmd({
      id: `task:${t.task_id}`,
      title: `${t.task_id}: ${t.title}`,
      subtitle: `${t.status} • ${t.assigned_agent || "unassigned"}`,
      category: "tasks",
      workspaceName: t.project_id || t.workspace_id || activeWsName,
      isCrossWorkspace: Boolean(isOtherWs),
      keywords: `${t.task_id} ${t.title} ${t.status} ${t.assigned_agent || ""} ${(t.labels ?? []).join(" ")}`,
      actionType: "open-task-detail",
      payload: { taskId: t.task_id, projectId: t.project_id },
    });
  }

  // 7. Pending Approvals
  for (const apr of (approvals ?? []).filter((a) => a.status === "pending")) {
    const isOtherWs =
      apr.workspace_id && activeWsId
        ? apr.workspace_id !== activeWsId && apr.project_id !== activeWsName
        : apr.project_id && apr.project_id !== activeWsName;
    addCmd({
      id: `approval:${apr.approval_id}`,
      title: `Approval: ${apr.summary || apr.request_type || apr.approval_id}`,
      subtitle: `${apr.requesting_agent_id || "agent"} • ${apr.governance_type || "approval"}`,
      category: "approvals",
      workspaceName: apr.project_id || apr.workspace_id || activeWsName,
      isCrossWorkspace: Boolean(isOtherWs),
      requiresConfirmation: true,
      keywords: `approval ${apr.approval_id} ${apr.summary || ""} ${apr.requesting_agent_id || ""}`,
      actionType: "navigate",
      payload: { nav: "approvals", approvalId: apr.approval_id },
    });
  }

  // 8. Scratchpad Notes (current workspace + user's global private notes)
  for (const n of (notes ?? []).filter((x) => !x.archived)) {
    const isGlobalPrivate = n.scope === "global_private";
    const sameWs = n.workspace_id === activeWsId || n.project_id === activeWsName;
    if (!isGlobalPrivate && !sameWs) continue;
    addCmd({
      id: `note:${n.note_id}`,
      title: `Note: ${n.title || "Untitled"}`,
      subtitle: `${n.scope} • ${(n.tags ?? []).join(", ") || n.note_type || "general"}`,
      category: "scratchpad",
      workspaceName: isGlobalPrivate ? "Private" : activeWsName,
      isCrossWorkspace: false,
      keywords: `note scratchpad ${n.title} ${(n.tags ?? []).join(" ")} ${n.note_type || ""}`,
      actionType: "open-scratchpad-note",
      payload: { noteId: n.note_id },
    });
  }

  // 9. Deliverables
  for (const d of deliverables ?? []) {
    const isOtherWs =
      d.workspace_id && activeWsId
        ? d.workspace_id !== activeWsId
        : d.project_id && d.project_id !== activeWsName;
    addCmd({
      id: `deliverable:${d.deliverable_id}`,
      title: `Deliverable: ${d.file_name}`,
      subtitle: `${d.category} • ${d.status} • ${d.producing_agent || "agent"}`,
      category: "deliverables",
      workspaceName: d.project_id || d.workspace_id || activeWsName,
      isCrossWorkspace: Boolean(isOtherWs),
      keywords: `deliverable ${d.file_name} ${d.category} ${d.status} ${d.related_task_id || ""}`,
      actionType: "open-deliverable",
      payload: { deliverableId: d.deliverable_id },
    });
  }

  // 10. Agent Presets
  for (const p of presets ?? []) {
    addCmd({
      id: `preset:${p.preset_id}`,
      title: `Preset: ${p.name}`,
      subtitle: `${(p.roles ?? []).length} roles • ${p.description || "Agent team preset"}`,
      category: "presets",
      requiresConfirmation: true,
      keywords: `preset ${p.name} ${p.description || ""} ${(p.roles ?? []).map((r) => r.name || r.id).join(" ")}`,
      actionType: "open-presets",
      payload: { presetId: p.preset_id },
    });
  }

  return commands;
}

export function searchCommands(registry = [], query = "", { recentIds = [], limit = 40 } = {}) {
  const q = String(query ?? "").trim();
  const recentRank = new Map((recentIds ?? []).map((id, idx) => [id, idx]));

  if (!q) {
    const recentItems = (recentIds ?? [])
      .map((id) => registry.find((c) => c.id === id))
      .filter(Boolean)
      .map((c) => ({ ...c, isRecent: true, score: 1000 - (recentRank.get(c.id) ?? 0) }));
    const seen = new Set(recentItems.map((c) => c.id));
    const rest = registry
      .filter((c) => !seen.has(c.id) && (c.category === "actions" || c.category === "pages"))
      .map((c) => ({ ...c, isRecent: false, score: 100 }));
    return [...recentItems, ...rest].slice(0, limit);
  }

  const scored = [];
  for (const cmd of registry) {
    const titleScore = fuzzyMatchScore(q, cmd.title) * 1.4;
    const keyScore = fuzzyMatchScore(q, cmd.keywords) * 1.0;
    const subScore = fuzzyMatchScore(q, cmd.subtitle) * 0.8;
    const catScore = fuzzyMatchScore(q, cmd.categoryLabel) * 0.7;
    const best = Math.max(titleScore, keyScore, subScore, catScore);
    if (best <= 0) continue;
    const recentBoost = recentRank.has(cmd.id) ? 40 - recentRank.get(cmd.id) * 2 : 0;
    const localBoost = cmd.isCrossWorkspace ? 0 : 25;
    scored.push({
      ...cmd,
      isRecent: recentRank.has(cmd.id),
      score: best + recentBoost + localBoost,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return scored.slice(0, limit);
}
