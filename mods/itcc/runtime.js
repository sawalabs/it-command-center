// Real-Time Agent Status Synchronization & Native Herdr Lifecycle Adapter.
// Maps real Herdr terminals/agents/panes to the 5 roles without fabricating status.

import { buildLaunchArgv, checkExecutableAvailable } from "./providers.js";
import { validateAgentConfig, redactSensitive } from "./security.js";
import { EVIDENCE_TYPES } from "./activity.js";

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
export function matchTerminalRole(term, roleIds, activeWorkspaceId = null) {
  if (!term) return null;
  // Workspace isolation: if a terminal is explicitly labeled for another workspace, skip it.
  if (activeWorkspaceId) {
    const termWs = term.labels?.["itcc.workspace"];
    if (termWs && termWs !== activeWorkspaceId) return null;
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
}) {
  const roleIds = roles.map((r) => r.id);
  const liveTerms = (terminalsList ?? []).filter((t) => t.state === "live");
  const agentByAddr = new Map((agentsList ?? []).map((a) => [a.address, a]));
  const paneByTerm = new Map(
    (panesList ?? []).filter((p) => p.terminal).map((p) => [p.terminal, p]),
  );

  const termsByRole = new Map(roleIds.map((id) => [id, []]));
  for (const term of liveTerms) {
    const matched = matchTerminalRole(term, roleIds, activeWorkspaceId);
    if (matched) termsByRole.get(matched).push(term);
  }

  const snapshot = {};
  for (const role of roles) {
    const matchedTerms = termsByRole.get(role.id) ?? [];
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
  componentId = null,
  cwdOverride = null,
  initialTask = null,
  allowDuplicate = false,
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

  const sessionName = allowDuplicate
    ? `${roleCfg.id}-${Date.now().toString(36).slice(-4)}`
    : roleCfg.id;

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
    args.push("--cwd", effectiveCwd);
  }

  args.push("--", ...built.argv);
  if (initialTask) {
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
export function focusAgentSession(runtime, runFn) {
  if (!runtime?.sessionId || !runFn) return false;
  if (runtime.hasPane) {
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
