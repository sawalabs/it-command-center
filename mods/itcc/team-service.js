// Dynamic IT Division Management & Capability-Based Role Discovery.
// Supports project-specific teams, custom roles, duplicating, reordering, archiving with
// active-task reassignment protection, configurable primary coordinator, and multi-instance limits.

import {
  AVAILABLE_AVATARS,
  ACTIVATION_POLICIES,
  buildWorkspacePrefixedRoleId,
  createDefaultTeamTemplate,
  createMinimalTeamTemplate,
  slugifyRoleId,
} from "./roles.js";
import { validateAgentConfig, sanitizeEnvForPersistence, redactSensitive } from "./security.js";

const slugifyId = slugifyRoleId;
export { buildWorkspacePrefixedRoleId };

function normalizeList(val) {
  if (Array.isArray(val)) {
    return [...new Set(val.map((s) => redactSensitive(String(s).trim())).filter(Boolean))];
  }
  if (typeof val === "string") {
    return [...new Set(val.split(/[,;]/).map((s) => redactSensitive(s.trim())).filter(Boolean))];
  }
  return [];
}

function makeShortName(name) {
  const words = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "Agent";
  return words[0].slice(0, 12);
}

function resolvePersistentAvatar(avatar) {
  const val = String(avatar ?? "").trim();
  if (AVAILABLE_AVATARS.includes(val)) return val;
  if (val && (val.endsWith(".svg") || val.endsWith(".png")) && !val.includes("..")) {
    return val;
  }
  return "programmer";
}

export function normalizeRoleRecord(input, fallbackOrder = 0) {
  const id = slugifyId(input.id || input.name || `role-${fallbackOrder + 1}`);
  const name = redactSensitive(String(input.name ?? id).trim()) || id;
  const shortName = String(input.shortName || makeShortName(name)).trim();
  const maxInstances = Number.isFinite(Number(input.max_concurrent_instances))
    ? Math.max(1, Math.min(10, Math.floor(Number(input.max_concurrent_instances))))
    : 1;

  return {
    id,
    name,
    shortName,
    tabLabel: input.tabLabel || `[${shortName}]`,
    avatar: resolvePersistentAvatar(input.avatar),
    role: redactSensitive(String(input.role ?? name).trim()) || name,
    description: redactSensitive(String(input.description ?? "").trim()),
    responsibilities: normalizeList(input.responsibilities),
    capabilities: normalizeList(input.capabilities).map((c) => c.toLowerCase()),
    provider: String(input.provider ?? "agy"),
    command: String(input.command ?? "agy").trim() || "agy",
    args: Array.isArray(input.args) ? input.args.map(String).filter(Boolean) : [],
    model: String(input.model ?? "default").trim() || "default",
    cwd: String(input.cwd ?? "").trim(),
    env: sanitizeEnvForPersistence(input.env),
    instructions: redactSensitive(String(input.instructions ?? "").trim()),
    permissions: {
      allowFileWrite: Boolean(input.permissions?.allowFileWrite ?? true),
      allowShell: Boolean(input.permissions?.allowShell ?? true),
      requireApprovalForConsequential: true,
    },
    reports_to: input.reports_to ? String(input.reports_to) : "product-owner",
    max_concurrent_instances: maxInstances,
    activation_policy: ACTIVATION_POLICIES.includes(input.activation_policy)
      ? input.activation_policy
      : "on_demand",
    enabled: typeof input.enabled === "boolean" ? input.enabled : true,
    archived: Boolean(input.archived),
    order: Number.isFinite(input.order) ? input.order : fallbackOrder,
  };
}

export function getSortedRoles(team, { includeArchived = false, onlyEnabled = false } = {}) {
  const list = Array.isArray(team?.roles) ? [...team.roles] : [];
  return list
    .filter((r) => (includeArchived ? true : !r.archived))
    .filter((r) => (onlyEnabled ? r.enabled && !r.archived : true))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

export function getPrimaryCoordinator(team) {
  const active = getSortedRoles(team, { onlyEnabled: true });
  return (
    active.find((r) => r.id === team?.primary_coordinator_id) ??
    active[0] ??
    null
  );
}

function syncReportsToOnCoordinatorChange(roles, prevCoordinatorId, nextCoordinatorId) {
  if (!Array.isArray(roles) || !nextCoordinatorId) return roles ?? [];
  const roleIds = new Set(roles.map((r) => r.id));
  return roles.map((r) => {
    if (r.id === nextCoordinatorId) {
      if (
        r.reports_to === nextCoordinatorId ||
        (prevCoordinatorId && r.reports_to === prevCoordinatorId) ||
        (r.reports_to === "tech-leader" && !roleIds.has("tech-leader"))
      ) {
        return { ...r, reports_to: "product-owner" };
      }
      return r;
    }
    const pointsToOldCoord =
      (prevCoordinatorId && r.reports_to === prevCoordinatorId) ||
      (r.reports_to === "tech-leader" && nextCoordinatorId !== "tech-leader" && !roleIds.has("tech-leader"));
    if (pointsToOldCoord) {
      return { ...r, reports_to: nextCoordinatorId };
    }
    return r;
  });
}

export function setPrimaryCoordinator(team, roleId) {
  const target = (team?.roles ?? []).find((r) => r.id === roleId);
  if (!target) return { ok: false, error: `Role "${roleId}" not found.`, team };
  if (target.archived || !target.enabled) {
    return {
      ok: false,
      error: `Cannot set primary coordinator to disabled or archived role "${target.name}".`,
      team,
    };
  }
  const prevPrimary = team?.primary_coordinator_id ?? null;
  const nextRoles = syncReportsToOnCoordinatorChange(team?.roles ?? [], prevPrimary, roleId);
  return {
    ok: true,
    team: { ...team, primary_coordinator_id: roleId, roles: nextRoles },
  };
}

export function addCustomRole(team, input, { workspaceName = null } = {}) {
  const existing = team?.roles ?? [];
  const rawId = input?.id || input?.name || `role-${existing.length + 1}`;
  const prefixedId = workspaceName
    ? buildWorkspacePrefixedRoleId(workspaceName, rawId)
    : slugifyId(rawId);
  const rec = normalizeRoleRecord({ ...input, id: prefixedId }, existing.length);
  const check = validateAgentConfig(rec);
  if (!check.valid) return { ok: false, error: check.errors.join(" "), team };
  if (existing.some((r) => r.id === rec.id)) {
    return { ok: false, error: `Role ID "${rec.id}" already exists in this project.`, team };
  }
  return {
    ok: true,
    role: rec,
    team: { ...team, roles: [...existing, rec] },
  };
}

export function editRoleInTeam(team, roleId, patch) {
  const existing = team?.roles ?? [];
  const target = existing.find((r) => r.id === roleId);
  if (!target) return { ok: false, error: `Role "${roleId}" not found.`, team };

  const merged = normalizeRoleRecord({ ...target, ...patch, id: target.id }, target.order);
  const check = validateAgentConfig(merged);
  if (!check.valid) return { ok: false, error: check.errors.join(" "), team };

  return {
    ok: true,
    role: merged,
    team: {
      ...team,
      roles: existing.map((r) => (r.id === roleId ? merged : r)),
    },
  };
}

export function duplicateRoleInTeam(team, roleId, overrides = {}) {
  const existing = team?.roles ?? [];
  const source = existing.find((r) => r.id === roleId);
  if (!source) return { ok: false, error: `Role "${roleId}" not found.`, team };

  let candidateId = slugifyId(overrides.id || `${source.id}-copy`);
  let n = 2;
  while (existing.some((r) => r.id === candidateId)) {
    candidateId = `${slugifyId(source.id)}-copy-${n}`;
    n += 1;
  }

  const copy = normalizeRoleRecord(
    {
      ...source,
      ...overrides,
      id: candidateId,
      name: overrides.name ?? `${source.name} (Copy)`,
      shortName: overrides.shortName ?? `${source.shortName}2`,
      tabLabel: overrides.tabLabel ?? `[${overrides.shortName ?? `${source.shortName}2`}]`,
      archived: false,
      order: existing.length,
    },
    existing.length,
  );

  return {
    ok: true,
    role: copy,
    team: { ...team, roles: [...existing, copy] },
  };
}

export function reorderRoleInTeam(team, roleId, direction) {
  const sorted = getSortedRoles(team, { includeArchived: true });
  const idx = sorted.findIndex((r) => r.id === roleId);
  if (idx < 0) return { ok: false, error: `Role "${roleId}" not found.`, team };
  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= sorted.length) return { ok: true, team };

  const next = [...sorted];
  [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
  const renumbered = next.map((r, i) => ({ ...r, order: i }));
  return { ok: true, team: { ...team, roles: renumbered } };
}

/**
 * Archives a role without deleting any historical work records.
 * Blocks archiving a role with active Kanban tasks unless confirmed AND a reassignment strategy is provided.
 */
export function archiveRoleInTeam(team, roleId, { activeTasks = [], confirmed = false, reassignTo = null } = {}) {
  const existing = team?.roles ?? [];
  const target = existing.find((r) => r.id === roleId);
  if (!target) return { ok: false, error: `Role "${roleId}" not found.`, team };

  const activeForRole = (activeTasks ?? []).filter(
    (t) =>
      !t.archived &&
      t.assigned_agent === roleId &&
      t.status !== "done" &&
      t.status !== "cancelled",
  );

  if (activeForRole.length > 0 && (!confirmed || reassignTo === null)) {
    return {
      ok: false,
      needsConfirmation: true,
      activeTaskCount: activeForRole.length,
      error: `Role "${target.name}" has ${activeForRole.length} active task(s). Confirm archiving and select a reassignment target (or "unassigned").`,
      team,
    };
  }

  if (reassignTo && reassignTo !== "unassigned") {
    const dest = existing.find((r) => r.id === reassignTo && !r.archived && r.enabled && r.id !== roleId);
    if (!dest) {
      return {
        ok: false,
        error: `Reassignment target "${reassignTo}" must be an active enabled role.`,
        team,
      };
    }
  }

  let nextRoles = existing.map((r) =>
    r.id === roleId ? { ...r, archived: true, enabled: false } : r,
  );
  let nextPrimary = team.primary_coordinator_id;
  if (nextPrimary === roleId) {
    const fallback = nextRoles.find((r) => !r.archived && r.enabled);
    nextPrimary = fallback?.id ?? null;
    if (nextPrimary) {
      nextRoles = syncReportsToOnCoordinatorChange(nextRoles, roleId, nextPrimary);
    }
  }

  const reassignedTaskIds = activeForRole.map((t) => t.task_id);
  return {
    ok: true,
    reassignedTaskIds,
    reassignTo: reassignTo === "unassigned" ? null : reassignTo,
    team: { ...team, primary_coordinator_id: nextPrimary, roles: nextRoles },
  };
}

/**
 * Restores an archived role back to enabled status.
 */
export function unarchiveRoleInTeam(team, roleId) {
  const existing = team?.roles ?? [];
  const target = existing.find((r) => r.id === roleId);
  if (!target) return { ok: false, error: `Role "${roleId}" not found.`, team };
  if (!target.archived) return { ok: true, role: target, team };

  const nextRoles = existing.map((r) =>
    r.id === roleId ? { ...r, archived: false, enabled: true } : r,
  );
  const nextPrimary = team.primary_coordinator_id || roleId;
  return {
    ok: true,
    role: nextRoles.find((r) => r.id === roleId),
    team: { ...team, primary_coordinator_id: nextPrimary, roles: nextRoles },
  };
}

/**
 * Permanently deletes a role from the project team.
 * Requires confirmation and reassignment target if the role still has active Kanban tasks.
 */
export function deleteRolePermanentlyInTeam(
  team,
  roleId,
  { activeTasks = [], confirmed = false, reassignTo = null } = {},
) {
  const existing = team?.roles ?? [];
  const target = existing.find((r) => r.id === roleId);
  if (!target) return { ok: false, error: `Role "${roleId}" not found.`, team };

  const activeForRole = (activeTasks ?? []).filter(
    (t) =>
      !t.archived &&
      t.assigned_agent === roleId &&
      t.status !== "done" &&
      t.status !== "cancelled",
  );

  if (activeForRole.length > 0 && (!confirmed || reassignTo === null)) {
    return {
      ok: false,
      needsConfirmation: true,
      activeTaskCount: activeForRole.length,
      error: `Role "${target.name}" has ${activeForRole.length} active task(s). Confirm permanent delete and reassignment target.`,
      team,
    };
  }

  if (reassignTo && reassignTo !== "unassigned") {
    const dest = existing.find(
      (r) => r.id === reassignTo && !r.archived && r.enabled && r.id !== roleId,
    );
    if (!dest) {
      return {
        ok: false,
        error: `Reassignment target "${reassignTo}" must be an active enabled role.`,
        team,
      };
    }
  }

  let nextRoles = existing
    .filter((r) => r.id !== roleId)
    .map((r, idx) => ({ ...r, order: idx }));
  let nextPrimary = team.primary_coordinator_id;
  if (nextPrimary === roleId) {
    const fallback = nextRoles.find((r) => !r.archived && r.enabled) ?? nextRoles[0];
    nextPrimary = fallback?.id ?? null;
    if (nextPrimary) {
      nextRoles = syncReportsToOnCoordinatorChange(nextRoles, roleId, nextPrimary);
    }
  }

  return {
    ok: true,
    deletedRoleId: roleId,
    reassignedTaskIds: activeForRole.map((t) => t.task_id),
    reassignTo: reassignTo === "unassigned" ? null : reassignTo,
    team: { ...team, primary_coordinator_id: nextPrimary, roles: nextRoles },
  };
}

/**
 * Validates whether a delegation target role exists, is enabled & non-archived,
 * and is within its `max_concurrent_instances` limit.
 */
export function validateDynamicDelegationTarget(team, targetRoleId, liveSessionCount = 0) {
  const role = (team?.roles ?? []).find((r) => r.id === targetRoleId);
  if (!role) {
    return {
      ok: false,
      needsClarification: true,
      error: `Role "${targetRoleId}" does not exist in this project's team configuration.`,
    };
  }
  if (role.archived) {
    return {
      ok: false,
      needsClarification: true,
      error: `Role "${role.name}" is archived and cannot receive new tasks.`,
    };
  }
  if (!role.enabled) {
    return {
      ok: false,
      needsClarification: true,
      error: `Role "${role.name}" is disabled in this project. Enable it or ask the Product Owner for an alternative assignee.`,
    };
  }
  if (liveSessionCount >= (role.max_concurrent_instances ?? 1)) {
    return {
      ok: false,
      atCapacity: true,
      error: `Role "${role.name}" is at max concurrent instances (${role.max_concurrent_instances}).`,
    };
  }
  return { ok: true, role };
}

/**
 * Dynamic capability-based role selection for the Primary Coordinator.
 * Ignores disabled and archived roles; asks Product Owner for clarification when no suitable role matches.
 */
export function selectRoleForWork(team, { requirement = "", requiredCapabilities = [], excludeRoleIds = [] } = {}) {
  const eligible = getSortedRoles(team, { onlyEnabled: true }).filter(
    (r) => !excludeRoleIds.includes(r.id),
  );
  if (eligible.length === 0) {
    return {
      matched: false,
      needsClarification: true,
      role: null,
      reason: "No enabled roles are configured for this project. Ask the Product Owner to enable or add a role.",
      availableRoles: [],
    };
  }

  const reqTokens = new Set(
    [
      ...String(requirement).toLowerCase().split(/[^a-z0-9-]+/),
      ...requiredCapabilities.map((c) => String(c).toLowerCase()),
    ].filter((w) => w.length >= 2),
  );

  const scored = eligible
    .map((role) => {
      let score = 0;
      const capSet = new Set((role.capabilities ?? []).map((c) => c.toLowerCase()));
      for (const reqCap of requiredCapabilities) {
        if (capSet.has(String(reqCap).toLowerCase())) score += 5;
      }
      for (const tok of reqTokens) {
        if (capSet.has(tok)) score += 3;
        if (role.name.toLowerCase().includes(tok)) score += 2;
        if (role.description.toLowerCase().includes(tok)) score += 1;
        if ((role.responsibilities ?? []).some((r) => r.toLowerCase().includes(tok))) score += 2;
      }
      return { role, score };
    })
    .sort((a, b) => b.score - a.score);

  if (scored[0].score <= 0) {
    return {
      matched: false,
      needsClarification: true,
      role: null,
      reason: `No enabled role matches "${requirement || requiredCapabilities.join(", ")}". Ask the Product Owner which role should handle it or add a custom role.`,
      availableRoles: eligible.map((r) => r.id),
    };
  }

  return {
    matched: true,
    needsClarification: false,
    role: scored[0].role,
    score: scored[0].score,
    candidates: scored.filter((s) => s.score > 0).map((s) => ({ id: s.role.id, score: s.score })),
  };
}

/**
 * Ensures a project has its own independent team entry in `configStore.teamsByProject`.
 */
export function ensureProjectTeam(configStore, projectId) {
  const key = String(projectId || "default");
  const teams = configStore?.teamsByProject ?? {};
  if (teams[key] && Array.isArray(teams[key].roles)) {
    return teams[key];
  }
  return createMinimalTeamTemplate(key === "default" ? "" : key);
}

export function buildWorkspaceScopedRoleId(
  targetWorkspaceName,
  sourceRoleId,
  existingRoles = [],
  sourceWorkspaceName = null,
  knownWorkspaceNames = [],
) {
  const wsSlug = slugifyId(targetWorkspaceName || "workspace", 20) || "workspace";
  let baseSlug = slugifyId(sourceRoleId || "agent", 48) || "agent";
  const prefixCandidates = [
    wsSlug,
    sourceWorkspaceName ? slugifyId(sourceWorkspaceName, 20) : "",
    ...(Array.isArray(knownWorkspaceNames)
      ? knownWorkspaceNames.map((n) => slugifyId(n, 20))
      : []),
  ]
    .filter(Boolean)
    .filter((v, idx, arr) => arr.indexOf(v) === idx)
    .sort((a, b) => b.length - a.length);
  for (const prefix of prefixCandidates) {
    if (baseSlug.startsWith(`${prefix}-`) && baseSlug.length > prefix.length + 1) {
      baseSlug = baseSlug.slice(prefix.length + 1);
      break;
    }
  }
  const baseId = `${wsSlug}-${baseSlug}`.slice(0, 48).replace(/-+$/, "");
  const used = new Set((existingRoles ?? []).map((r) => r.id));
  if (!used.has(baseId)) return baseId;
  let n = 2;
  while (true) {
    const suffix = `-${n}`;
    const candidate = `${baseId.slice(0, 48 - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!used.has(candidate)) return candidate;
    n++;
  }
}

export function copyRoleFromWorkspace(targetTeam, sourceRole, targetWorkspaceName, opts = {}) {
  if (!sourceRole || typeof sourceRole !== "object") {
    return { ok: false, error: "Source role not found." };
  }
  const newId = buildWorkspaceScopedRoleId(
    targetWorkspaceName,
    sourceRole.id,
    targetTeam?.roles ?? [],
    opts?.sourceWorkspaceName ?? null,
    opts?.knownWorkspaceNames ?? [],
  );
  const coordinatorId = targetTeam?.primary_coordinator_id || "product-owner";
  return addCustomRole(
    targetTeam,
    {
      ...sourceRole,
      id: newId,
      cwd: "",
      reports_to: coordinatorId === newId ? "product-owner" : coordinatorId,
      enabled: true,
      archived: false,
    },
    { workspaceName: targetWorkspaceName },
  );
}
