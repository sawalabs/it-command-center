// Real-Time Agent Status Synchronization & Native Herdr Lifecycle Adapter.
// Maps real Herdr terminals/agents/panes to the 5 roles without fabricating status.

import { buildLaunchArgv, checkExecutableAvailable, getProvider } from "./providers.js";
import { validateAgentConfig, redactSensitive } from "./security.js";
import { EVIDENCE_TYPES } from "./activity.js";
import { scoreTerminalForWorkspace } from "./workspace-service.js";

export const RUNTIME_STATUSES = {
  OFFLINE: "offline",
  STARTING: "starting",
  IDLE: "idle",
  WORKING: "working",
  AWAITING_INPUT: "awaiting_input",
  COMPLETED: "completed",
  ERROR: "error",
  UNKNOWN: "unknown",
};

export const STATUS_DISPLAY = {
  offline: { label: "offline", short: "offline", colorKey: "slate" },
  starting: { label: "starting", short: "starting", colorKey: "amber" },
  idle: { label: "idle", short: "idle", colorKey: "slate" },
  working: { label: "working", short: "working", colorKey: "green" },
  awaiting_input: { label: "awaiting input", short: "awaiting", colorKey: "amber" },
  completed: { label: "completed", short: "done", colorKey: "green" },
  error: { label: "error", short: "error", colorKey: "red" },
  unknown: { label: "unknown", short: "unknown", colorKey: "slate" },
};

/**
 * Matches a live Herdr terminal to one of the 5 division role IDs using explicit labels,
 * template name, or terminal name prefix.
 */
export function matchTerminalRole(term, roleIds, activeWorkspace = null) {
  if (!term) return null;
  // Strict workspace isolation: only match terminals belonging to the active workspace
  // (by itcc.workspace, itcc.project/alias, or cwd inside workspace root/component/repo).
  if (activeWorkspace && scoreTerminalForWorkspace(term, activeWorkspace) < 2) {
    return null;
  }
  const set = new Set(roleIds);
  const itccRole = term.labels?.["itcc.role"];
  if (itccRole && set.has(itccRole)) return itccRole;
  const genericRole = term.labels?.role;
  if (genericRole && set.has(genericRole)) return genericRole;
  if (term.template && set.has(term.template)) return term.template;
  const name = (term.name ?? "").toLowerCase();
  for (const id of roleIds) {
    if (name === id || name.startsWith(`${id}-`)) return id;
  }
  // Fallback for workspace-scoped coordinator roles (e.g. "<ws>-tech-leader") when a live
  // terminal in the same workspace carries the generic "tech-leader" label or name.
  if (!set.has("tech-leader")) {
    const scopedLeader = roleIds.find((id) => id.endsWith("-tech-leader"));
    if (
      scopedLeader &&
      (itccRole === "tech-leader" ||
        genericRole === "tech-leader" ||
        term.template === "tech-leader" ||
        name === "tech-leader" ||
        name.startsWith("tech-leader-"))
    ) {
      return scopedLeader;
    }
  }
  return null;
}

/**
 * Maps Herdr's native OSC 7501 status word to the canonical 8 MVP 2 runtime statuses.
 * Returns both status and explicit evidence source (never fabricates working/completed).
 */
export function resolveRuntimeStatus(term, agentInfo, pendingStart = false, hasPendingApproval = false) {
  if (!term || term.state !== "live") {
    if (pendingStart) {
      return { status: RUNTIME_STATUSES.STARTING, source: "system", raw: "launching" };
    }
    return { status: RUNTIME_STATUSES.OFFLINE, source: "runtime", raw: null };
  }

  if (hasPendingApproval) {
    return { status: RUNTIME_STATUSES.AWAITING_INPUT, source: "system", raw: "approval_pending" };
  }

  const raw = agentInfo?.status ?? (typeof term.status === "string" ? term.status : term.status?.state) ?? null;

  if (raw === "working") {
    return { status: RUNTIME_STATUSES.WORKING, source: "runtime", raw };
  }
  if (raw === "blocked") {
    return { status: RUNTIME_STATUSES.AWAITING_INPUT, source: "runtime", raw };
  }
  if (raw === "done") {
    return { status: RUNTIME_STATUSES.COMPLETED, source: "runtime", raw };
  }
  if (raw === "idle") {
    return { status: RUNTIME_STATUSES.IDLE, source: "runtime", raw };
  }
  if (raw === "error") {
    return { status: RUNTIME_STATUSES.ERROR, source: "runtime", raw };
  }
  if (pendingStart) {
    return { status: RUNTIME_STATUSES.STARTING, source: "system", raw: "starting" };
  }
  return { status: RUNTIME_STATUSES.UNKNOWN, source: "runtime", raw };
}

/**
 * Builds the live runtime snapshot for all configured roles from Herdr's live APIs.
 */
export function buildRuntimeSnapshot({
  roles,
  terminalsList,
  agentsList,
  panesList,
  startingRoles = new Set(),
  pendingApprovals = [],
  activeWorkspaceId = null,
  activeWorkspace = null,
}) {
  const effectiveWorkspace = activeWorkspace ?? activeWorkspaceId;
  const roleIds = roles.map((r) => r.id);
  const liveTerms = (terminalsList ?? []).filter((t) => t.state === "live");
  const agentByAddr = new Map((agentsList ?? []).map((a) => [a.address, a]));
  const paneByTerm = new Map(
    (panesList ?? []).filter((p) => p.terminal).map((p) => [p.terminal, p]),
  );

  const termsByRole = new Map(roleIds.map((id) => [id, []]));
  for (const term of liveTerms) {
    const matched = matchTerminalRole(term, roleIds, effectiveWorkspace);
    if (matched) termsByRole.get(matched).push(term);
  }

  const snapshot = {};
  for (const role of roles) {
    const matchedTerms = (termsByRole.get(role.id) ?? []).sort((a, b) => {
      const scoreDiff =
        scoreTerminalForWorkspace(b, effectiveWorkspace) -
        scoreTerminalForWorkspace(a, effectiveWorkspace);
      if (scoreDiff !== 0) return scoreDiff;
      return Number(paneByTerm.has(b.address)) - Number(paneByTerm.has(a.address));
    });
    const primary = matchedTerms[0] ?? null;
    const agentInfo = primary ? agentByAddr.get(primary.address) ?? null : null;
    const paneInfo = primary ? paneByTerm.get(primary.address) ?? null : null;
    const hasApproval = pendingApprovals.some(
      (a) => a.status === "pending" && a.agent_id === role.id,
    );
    const resolved = resolveRuntimeStatus(
      primary,
      agentInfo,
      startingRoles.has(role.id),
      hasApproval,
    );

    snapshot[role.id] = {
      roleId: role.id,
      status: resolved.status,
      statusSource: resolved.source,
      rawStatus: resolved.raw,
      sessionId: primary?.address ?? null,
      sessionName: primary?.name ?? null,
      sessions: matchedTerms.map((t) => t.address),
      hasPane: Boolean(paneInfo),
      paneId: paneInfo?.pane ?? null,
      tabId: paneInfo?.tab ?? null,
      cwd: primary?.foreground?.cwd ?? primary?.cwd ?? paneInfo?.cwd ?? role.cwd ?? null,
      branch: paneInfo?.branch ?? null,
      program: primary?.program ?? agentInfo?.program ?? null,
      lastActivityMs: agentInfo?.since ?? primary?.status_ms ?? primary?.created_ms ?? null,
      focused: Boolean(agentInfo?.focused || paneInfo?.focused),
    };
  }
  return snapshot;
}

/**
 * Compares previous and next runtime snapshots and emits verified runtime activity events.
 */
export function detectRuntimeTransitions(prevSnapshot, nextSnapshot, projectId) {
  if (!prevSnapshot) return [];
  const emitted = [];

  for (const [roleId, next] of Object.entries(nextSnapshot)) {
    const prev = prevSnapshot[roleId];
    if (!prev) continue;

    if (prev.sessionId && !next.sessionId) {
      emitted.push({
        project_id: projectId,
        agent_id: roleId,
        session_id: prev.sessionId,
        event_type: "agent_stopped",
        description: `${roleId} session ${prev.sessionId} ended.`,
        execution_status: "stopped",
        source_reference: `hc:${prev.sessionId}`,
        evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
      });
      continue;
    }

    if (!prev.sessionId && next.sessionId) {
      emitted.push({
        project_id: projectId,
        agent_id: roleId,
        session_id: next.sessionId,
        event_type: "agent_started",
        description: `${roleId} attached to live session ${next.sessionId}.`,
        execution_status: next.status,
        source_reference: `hc:${next.sessionId}`,
        evidence_type: EVIDENCE_TYPES.VERIFIED_RUNTIME,
      });
      continue;
    }

    if (prev.status !== next.status && next.sessionId) {
      const eventType =
        next.status === RUNTIME_STATUSES.ERROR
          ? "error_occurred"
          : next.status === RUNTIME_STATUSES.AWAITING_INPUT
            ? "approval_requested"
            : next.status === RUNTIME_STATUSES.COMPLETED ||
                (prev.status === RUNTIME_STATUSES.WORKING && next.status === RUNTIME_STATUSES.IDLE)
              ? "agent_completed"
              : "status_changed";
      emitted.push({
        project_id: projectId,
        agent_id: roleId,
        session_id: next.sessionId,
        event_type: eventType,
        description: `${roleId} runtime status: ${prev.status} -> ${next.status} (${next.statusSource}).`,
        execution_status: next.status,
        source_reference: `hc:${next.sessionId}`,
        evidence_type:
          next.statusSource === "runtime"
            ? EVIDENCE_TYPES.VERIFIED_RUNTIME
            : EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
      });
    }
  }
  return emitted;
}

async function checkDirectoryExists(dirPath, execFn, platform = "windows") {
  if (!dirPath || !execFn) return true;
  try {
    if (platform === "windows") {
      const res = await execFn("powershell", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Test-Path -LiteralPath '${String(dirPath).replace(/'/g, "''")}' -PathType Container`,
      ]);
      return res?.code === 0 && String(res?.stdout ?? "").trim().toLowerCase() === "true";
    }
    const res = await execFn("test", ["-d", dirPath]);
    return res?.code === 0;
  } catch {
    return true;
  }
}

function resolveItccDataDir(dataDir) {
  const raw = String(dataDir ?? "").trim();
  if (!raw) return "~/.config/herdr-app/data/itcc";
  return raw.replace(/[\\/]+$/, "");
}

function joinDataPath(baseDir, fileName) {
  const sep = baseDir.includes("\\") ? "\\" : "/";
  return `${baseDir}${sep}${fileName}`;
}

export function buildRoleBootstrapPrompt({
  roleCfg,
  projectId,
  workspaceId = null,
  workspaceName = null,
  teamRoles = [],
  primaryCoordinatorId = null,
  coordinatorSessionId = null,
  dataDir = null,
  initialTask = null,
  activeSkills = [],
  memoryContext = null,
}) {
  const wsLabel = workspaceName || projectId || "default";
  const activeRoles = (teamRoles ?? []).filter((r) => !r.archived && r.enabled);
  const enabledRoster = activeRoles
    .map((r) => `${r.id} (${r.name})`)
    .join(", ");

  const coordRole =
    activeRoles.find((r) => r.id === primaryCoordinatorId) ??
    (roleCfg.reports_to && roleCfg.reports_to !== "product-owner"
      ? activeRoles.find((r) => r.id === roleCfg.reports_to)
      : null) ??
    null;
  const resolvedCoordId = coordRole?.id ?? primaryCoordinatorId ?? null;
  const resolvedCoordName = coordRole?.name ?? resolvedCoordId ?? "Tech Leader";
  const isCoordinator =
    Boolean(resolvedCoordId && roleCfg.id === resolvedCoordId) ||
    (!resolvedCoordId && roleCfg.reports_to === "product-owner");

  const itccDataDir = resolveItccDataDir(dataDir);
  const tasksPath = joinDataPath(itccDataDir, "tasks.v1.json");
  const configPath = joinDataPath(itccDataDir, "config.v1.json");
  const workspacesPath = joinDataPath(itccDataDir, "workspaces.v1.json");

  const lines = [
    `[ITCC AGENT CONTEXT — acknowledge briefly and stay ready]`,
    `You are "${roleCfg.name}" (role: ${roleCfg.id}) in workspace "${wsLabel}" (workspace_id: ${workspaceId || "default"}, project: ${projectId}).`,
    enabledRoster
      ? `Workspace ITCC Division agents: ${enabledRoster}.`
      : `Check ${configPath} for this workspace's configured agents.`,
    `ITCC Kanban & Workspace Store (strictly scoped to project_id == "${projectId}"):`,
    `- Kanban tasks: ${tasksPath} (filter and modify ONLY tasks with project_id == "${projectId}"; never touch tasks from other workspaces).`,
    `- Team config: ${configPath} (under teamsByProject["${projectId}"]).`,
    `- Workspaces: ${workspacesPath}.`,
    `- Access note: use direct file tools (read_file/edit_file) on the absolute paths above; sandboxed shell commands to ${itccDataDir} may return Access is denied.`,
    `Do NOT confuse ITCC workspace agents with built-in CLI subagents (self/research/image-generator).`,
    `To inspect live agents in this workspace, run: hc ls --json (check labels["itcc.workspace"] == "${workspaceId || ""}" or labels["itcc.project"] == "${projectId}").`,
    `To start or message a workspace agent, use hc run --bg --keep --label itcc.workspace=${workspaceId || ""} --label itcc.project="${projectId}" --label itcc.role=<role_id> --name <unique_name> -- <cmd> or hc send <address> "<msg>".`,
  ];
  if (isCoordinator) {
    lines.push(
      `COORDINATOR DELEGATION RULE: When you delegate work to another agent via hc run or hc send, always find your own live session address via \`hc ls --json\` (matching labels["itcc.workspace"] == "${workspaceId || ""}") and instruct the worker to report back via \`hc send <your_session> "[ITCC RESULT_REPORT | task:<task_id> | status:completed|blocked | files:<paths> | tests:<summary> | blockers:<none>] <summary>"\` when finished.`,
    );
  }
  if (!isCoordinator && (resolvedCoordId || coordinatorSessionId)) {
    const coordLabel = resolvedCoordId
      ? `"${resolvedCoordName}" (role: ${resolvedCoordId}${coordinatorSessionId ? `, live session: ${coordinatorSessionId}` : ""})`
      : `live session ${coordinatorSessionId}`;
    lines.push(`Primary Coordinator / Tech Leader: ${coordLabel}.`);
    if (coordinatorSessionId) {
      lines.push(
        `CRITICAL REPORTING RULE: Whenever you finish a task, hit a blocker, or need clarification, you MUST report back to your Tech Leader via: hc send ${coordinatorSessionId} "[ITCC RESULT_REPORT | task:<task_id or none> | status:completed|blocked | files:<paths or none> | tests:<summary or none> | blockers:<none or text>] <concise summary>".`,
      );
    } else {
      const roleFilter =
        resolvedCoordId && resolvedCoordId.endsWith("-tech-leader")
          ? `"${resolvedCoordId}" or "tech-leader"`
          : `"${resolvedCoordId}"`;
      lines.push(
        `CRITICAL REPORTING RULE: Whenever you finish a task, hit a blocker, or need clarification, find your Tech Leader's live session via \`hc ls --json\` (matching labels["itcc.workspace"] == "${workspaceId || ""}" and labels["itcc.role"] == ${roleFilter}) and report back via: hc send <coordinator_session> "[ITCC RESULT_REPORT | task:<task_id or none> | status:completed|blocked | files:<paths or none> | tests:<summary or none> | blockers:<none or text>] <concise summary>".`,
      );
    }
  }
  if (roleCfg.instructions) {
    lines.push(`Role instructions: ${roleCfg.instructions}`);
  }
  const seenSkillKeys = new Set();
  for (const sk of activeSkills ?? []) {
    if (!sk || sk.status !== "active" || !sk.instructions) continue;
    const key = sk.slug || sk.skill_id || sk.name;
    if (!key || seenSkillKeys.has(key)) continue;
    seenSkillKeys.add(key);
    lines.push(`[ACTIVE SKILL: ${sk.slug || key}@v${sk.version ?? 1}]\n${sk.instructions}`);
    if (sk.slug === "caveman") {
      lines.push(
        `ITCC CAVEMAN RULE: Apply caveman brevity to inter-agent messages, delegation, progress updates, and task summaries; keep task IDs, file paths, security findings, error lines, and test evidence verbatim.`,
      );
    }
  }
  if (memoryContext && String(memoryContext).trim()) {
    lines.push(`[ITCC PREVIOUS MEMORY & WORKSPACE CONTINUITY]\n${String(memoryContext).trim()}`);
  }
  if (initialTask) {
    lines.push(`Initial task: ${initialTask}`);
  }
  return lines.join("\n");
}

/**
 * Starts a real Herdr agent session via `hc run --bg --keep`.
 * Validates role config and executable availability before launching.
 * Prevents duplicate live sessions unless `allowDuplicate` is explicitly true.
 */
export async function startAgentSession({
  roleCfg,
  currentRuntime,
  projectId,
  workspaceId = null,
  workspaceName = null,
  teamRoles = [],
  primaryCoordinatorId = null,
  coordinatorSessionId = null,
  dataDir = null,
  componentId = null,
  cwdOverride = null,
  initialTask = null,
  activeSkills = [],
  memoryContext = null,
  allowDuplicate = false,
  takenSessionNames = [],
  execFn,
  hcFn,
  platform = "windows",
}) {
  if (!roleCfg.enabled) {
    return { ok: false, error: `Role "${roleCfg.name}" is disabled.` };
  }

  const validation = validateAgentConfig(roleCfg);
  if (!validation.valid) {
    return { ok: false, error: validation.errors.join(" ") };
  }

  if (currentRuntime?.sessionId && !allowDuplicate) {
    return {
      ok: false,
      duplicate: true,
      sessionId: currentRuntime.sessionId,
      error: `${roleCfg.name} already has active session ${currentRuntime.sessionId}.`,
    };
  }

  const built = buildLaunchArgv(roleCfg);
  if (!built.ok) return { ok: false, error: built.error };

  const probe = await checkExecutableAvailable(built.argv[0], execFn, platform);
  if (!probe.available) {
    return { ok: false, error: probe.reason };
  }

  const baseName = String(roleCfg.id || "agent")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .slice(0, 24);
  const takenSet = new Set((takenSessionNames ?? []).map((n) => String(n).toLowerCase()));
  const needsUniqueSuffix = allowDuplicate || takenSet.has(baseName);
  const sessionName = needsUniqueSuffix
    ? `${baseName}-${Date.now().toString(36).slice(-4)}`.slice(0, 32)
    : baseName;

  const args = [
    "run",
    "--json",
    "--bg",
    "--keep",
    "--outlive-parent",
    "--name",
    sessionName,
    "--label",
    `role=${roleCfg.id}`,
    "--label",
    `itcc.role=${roleCfg.id}`,
    "--label",
    `itcc.project=${projectId}`,
  ];
  if (workspaceId) {
    args.push("--label", `itcc.workspace=${workspaceId}`);
  }
  if (componentId) {
    args.push("--label", `itcc.component=${componentId}`);
  }

  const effectiveCwd = (cwdOverride || roleCfg.cwd || "").trim();
  if (effectiveCwd) {
    const dirExists = await checkDirectoryExists(effectiveCwd, execFn, platform);
    if (!dirExists) {
      return {
        ok: false,
        error: `Working directory does not exist: "${effectiveCwd}". Update the workspace root or role CWD.`,
      };
    }
    args.push("--cwd", effectiveCwd);
  }

  args.push("--", ...built.argv);
  const provider = getProvider(roleCfg.provider);
  const bootstrap = buildRoleBootstrapPrompt({
    roleCfg,
    projectId,
    workspaceId,
    workspaceName,
    teamRoles,
    primaryCoordinatorId,
    coordinatorSessionId,
    dataDir,
    initialTask,
    activeSkills,
    memoryContext,
  });
  const bootstrapDeliveredViaFlag = Boolean(provider?.interactivePromptFlag);
  if (bootstrapDeliveredViaFlag) {
    args.push(provider.interactivePromptFlag, bootstrap);
  } else if (initialTask) {
    args.push(initialTask);
  }

  try {
    const res = await hcFn(args);
    if (!res || res.code !== 0) {
      return {
        ok: false,
        error: redactSensitive((res?.stderr || res?.stdout || "Failed to start agent.").trim()),
      };
    }
    let parsed = null;
    try {
      parsed = JSON.parse(res.stdout);
    } catch {
      parsed = null;
    }
    const address = parsed?.address ?? parsed?.terminal ?? sessionName;
    return {
      ok: true,
      sessionId: address,
      sessionName,
      executablePath: probe.path,
      firstMessage: parsed?.first_message ?? null,
      bootstrapPrompt: bootstrap,
      bootstrapDeliveredViaFlag,
    };
  } catch (err) {
    return { ok: false, error: redactSensitive(err?.message ?? String(err)) };
  }
}

/**
 * Stops an active Herdr agent session.
 * Requires `confirmed === true` when the agent is currently working or awaiting input.
 */
export async function stopAgentSession({ runtime, confirmed = false, hcFn }) {
  if (!runtime?.sessionId) {
    return { ok: false, error: "Agent has no active session to stop." };
  }
  const isActive =
    runtime.status === RUNTIME_STATUSES.WORKING ||
    runtime.status === RUNTIME_STATUSES.AWAITING_INPUT;

  if (isActive && !confirmed) {
    return {
      ok: false,
      needsConfirmation: true,
      error: `Agent ${runtime.roleId} is currently ${runtime.status}. Confirm stop before interrupting.`,
    };
  }

  try {
    const killRes = await hcFn(["kill", runtime.sessionId]);
    if (!killRes || killRes.code !== 0) {
      return {
        ok: false,
        error: redactSensitive((killRes?.stderr || killRes?.stdout || "hc kill failed").trim()),
      };
    }
    await hcFn(["rm", runtime.sessionId]).catch(() => {});
    return { ok: true, sessionId: runtime.sessionId };
  } catch (err) {
    return { ok: false, error: redactSensitive(err?.message ?? String(err)) };
  }
}

/**
 * Focuses or attaches an agent's terminal directly into the active live-terminal panel.
 * Uses `tab.select` + `pane.focus` when it already has a pane, or `terminal.keep`
 * to attach a background `hc` worker as a tab instead of opening a floating peek dialog.
 */
export function focusAgentSession(runtime, runFn, spacesList = null) {
  if (!runtime?.sessionId || !runFn) return false;
  if (runtime.hasPane) {
    if (runtime.tabId && Array.isArray(spacesList)) {
      const ownerSpace = spacesList.find((s) =>
        (s.tabs ?? []).some((t) => t.id === runtime.tabId),
      );
      if (ownerSpace && !ownerSpace.active) {
        runFn("space.select", { id: ownerSpace.id });
      }
    }
    if (runtime.tabId) {
      runFn("tab.select", { id: runtime.tabId });
    }
    runFn(
      "pane.focus",
      runtime.paneId
        ? { pane: runtime.paneId }
        : { terminal: runtime.sessionId },
    );
  } else {
    runFn("terminal.keep", { terminal: runtime.sessionId, place: "tab" });
  }
  return true;
}

/**
 * Starts all enabled, non-archived scoped roles that are not already running.
 * @param {{ roles?: Array<object>, runtime?: Record<string, object>, launchFn: (roleId: string) => Promise<object> }} params
 * @returns {Promise<{ ok: boolean, started: Array<{ roleId: string, name: string, sessionId: string | null }>, skipped: string[], failed: Array<{ roleId: string, name: string, error: string }>, summary: string }>}
 */
export async function launchAllScopedAgents({ roles = [], runtime = {}, launchFn } = {}) {
  const started = [];
  const skipped = [];
  const failed = [];

  for (const role of roles) {
    if (!role?.enabled || role?.archived) {
      skipped.push(role?.id ?? "unknown");
      continue;
    }
    const rt = runtime?.[role.id];
    if (rt?.sessionId) {
      skipped.push(role.id);
      continue;
    }
    const res = await launchFn(role.id);
    if (res?.ok) {
      started.push({ roleId: role.id, name: role.name ?? role.id, sessionId: res.sessionId ?? null });
    } else {
      failed.push({ roleId: role.id, name: role.name ?? role.id, error: res?.error ?? "Failed to start." });
    }
  }

  const parts = [];
  if (started.length > 0) parts.push(`Started ${started.length} scoped agent(s)`);
  if (skipped.length > 0) parts.push(`${skipped.length} already running/skipped`);
  if (failed.length > 0) parts.push(`${failed.length} failed`);
  const summary = parts.length > 0 ? `${parts.join(", ")}.` : "No enabled scoped agents to start.";

  return {
    ok: failed.length === 0,
    started,
    skipped,
    failed,
    summary,
  };
}

/**
 * Stops all running, non-archived scoped roles.
 * @param {{ roles?: Array<object>, runtime?: Record<string, object>, stopFn: (roleId: string, confirmed: boolean) => Promise<object>, confirmed?: boolean }} params
 * @returns {Promise<{ ok: boolean, stopped: Array<{ roleId: string, name: string, sessionId: string | null }>, skipped: string[], needsConfirmation: string[], failed: Array<{ roleId: string, name: string, error: string }>, summary: string }>}
 */
export async function stopAllScopedAgents({ roles = [], runtime = {}, stopFn, confirmed = false } = {}) {
  const stopped = [];
  const skipped = [];
  const needsConfirmation = [];
  const failed = [];

  for (const role of roles) {
    if (!role?.id || role?.archived) {
      skipped.push(role?.id ?? "unknown");
      continue;
    }
    const rt = runtime?.[role.id];
    if (!rt?.sessionId) {
      skipped.push(role.id);
      continue;
    }
    const res = await stopFn(role.id, confirmed);
    if (res?.ok) {
      stopped.push({ roleId: role.id, name: role.name ?? role.id, sessionId: res.sessionId ?? rt.sessionId });
    } else if (res?.needsConfirmation) {
      needsConfirmation.push(role.id);
    } else {
      failed.push({ roleId: role.id, name: role.name ?? role.id, error: res?.error ?? "Failed to stop." });
    }
  }

  const parts = [];
  if (stopped.length > 0) parts.push(`Stopped ${stopped.length} scoped agent(s)`);
  if (needsConfirmation.length > 0) parts.push(`${needsConfirmation.length} active (click [ CONFIRM STOP ALL ] to interrupt)`);
  if (failed.length > 0) parts.push(`${failed.length} failed`);
  const summary = parts.length > 0 ? `${parts.join(", ")}.` : "No running scoped agents to stop.";

  return {
    ok: failed.length === 0 && needsConfirmation.length === 0,
    stopped,
    skipped,
    needsConfirmation,
    failed,
    summary,
  };
}
