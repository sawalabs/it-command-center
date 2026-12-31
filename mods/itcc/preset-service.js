// Agent Presets Service (QoL-1 Feature 5).
// Supports editable starter presets, custom presets, save-current-team, import/export,
// application preview, and non-destructive workspace-aware <workspace>-<agent-name> application.

import { slugifyRoleId, AVAILABLE_AVATARS, ACTIVATION_POLICIES } from "./roles.js";
import { buildWorkspaceScopedRoleId, normalizeRoleRecord } from "./team-service.js";
import { redactSensitive, validateAgentConfig } from "./security.js";

function makePresetRole(input, idx = 0) {
  const roleKey = slugifyRoleId(input.roleKey || input.id || input.name || `role-${idx + 1}`, 32);
  const name = redactSensitive(String(input.name ?? roleKey).trim()) || roleKey;
  const shortName = String(input.shortName || name.split(/\s+/)[0] || "Agent").slice(0, 12);
  return {
    roleKey,
    name,
    shortName,
    tabLabel: input.tabLabel || `[${shortName}]`,
    avatar: AVAILABLE_AVATARS.includes(input.avatar) ? input.avatar : "programmer",
    role: redactSensitive(String(input.role ?? name).trim()) || name,
    description: redactSensitive(String(input.description ?? "").trim()),
    responsibilities: Array.isArray(input.responsibilities)
      ? input.responsibilities.map((s) => redactSensitive(String(s).trim())).filter(Boolean)
      : [],
    capabilities: Array.isArray(input.capabilities)
      ? input.capabilities.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
      : [],
    provider: String(input.provider ?? "agy").trim() || "agy",
    command: String(input.command ?? "agy").trim() || "agy",
    args: Array.isArray(input.args) ? input.args.map((a) => redactSensitive(String(a))).filter(Boolean) : [],
    model: String(input.model ?? "default").trim() || "default",
    instructions: redactSensitive(String(input.instructions ?? "").trim()),
    permissions: {
      allowFileWrite: Boolean(input.permissions?.allowFileWrite ?? true),
      allowShell: Boolean(input.permissions?.allowShell ?? true),
      requireApprovalForConsequential: true,
    },
    isCoordinator: Boolean(input.isCoordinator),
    max_concurrent_instances: Number.isFinite(Number(input.max_concurrent_instances))
      ? Math.max(1, Math.min(10, Math.floor(Number(input.max_concurrent_instances))))
      : 1,
    activation_policy: ACTIVATION_POLICIES.includes(input.activation_policy)
      ? input.activation_policy
      : "on_demand",
    skill_refs: Array.isArray(input.skill_refs)
      ? [...new Set(input.skill_refs.map((s) => String(s).trim()).filter(Boolean))]
      : [],
  };
}

export const STARTER_PRESETS = [
  {
    preset_id: "preset-web-dev",
    name: "WEB DEVELOPMENT",
    description: "Frontend, Backend, QA, Security, and Tech Leader for web applications.",
    isStarter: true,
    workflow_templates: ["feature-delivery", "pr-review"],
    roles: [
      makePresetRole({
        roleKey: "tech-leader",
        name: "Tech Leader",
        avatar: "tech-leader",
        isCoordinator: true,
        activation_policy: "always_on",
        capabilities: ["planning", "architecture", "delegation", "coordination"],
        instructions: "Coordinate web development tasks, enforce scope, and validate deliverables.",
      }),
      makePresetRole({
        roleKey: "frontend-developer",
        name: "Frontend Developer",
        avatar: "programmer",
        capabilities: ["frontend", "ui", "css", "javascript", "typescript"],
        instructions: "Implement UI components and client state strictly within assigned scope.",
      }),
      makePresetRole({
        roleKey: "backend-developer",
        name: "Backend Developer",
        avatar: "programmer",
        capabilities: ["backend", "api", "database", "nodejs"],
        instructions: "Implement APIs, services, and persistence strictly within assigned scope.",
      }),
      makePresetRole({
        roleKey: "qa-reviewer",
        name: "QA Reviewer",
        avatar: "qa-reviewer",
        permissions: { allowFileWrite: false, allowShell: true },
        capabilities: ["qa", "testing", "review", "regression"],
        instructions: "Verify acceptance criteria and run targeted tests.",
      }),
      makePresetRole({
        roleKey: "security-engineer",
        name: "Security Engineer",
        avatar: "security-engineer",
        capabilities: ["security", "owasp", "audit", "secrets"],
        instructions: "Audit auth, input validation, and secrets hygiene.",
      }),
    ],
  },
  {
    preset_id: "preset-android-dev",
    name: "ANDROID DEVELOPMENT",
    description: "Tech Leader, Android Developer, QA Reviewer, and Security Engineer.",
    isStarter: true,
    workflow_templates: ["android-build-verify"],
    roles: [
      makePresetRole({
        roleKey: "tech-leader",
        name: "Tech Leader",
        avatar: "tech-leader",
        isCoordinator: true,
        activation_policy: "always_on",
        capabilities: ["planning", "architecture", "delegation"],
      }),
      makePresetRole({
        roleKey: "android-developer",
        name: "Android Developer",
        avatar: "programmer",
        capabilities: ["android", "kotlin", "compose", "gradle"],
      }),
      makePresetRole({
        roleKey: "qa-reviewer",
        name: "QA Reviewer",
        avatar: "qa-reviewer",
        permissions: { allowFileWrite: false, allowShell: true },
        capabilities: ["qa", "testing", "review"],
      }),
      makePresetRole({
        roleKey: "security-engineer",
        name: "Security Engineer",
        avatar: "security-engineer",
        capabilities: ["security", "audit", "mobile-security"],
      }),
    ],
  },
  {
    preset_id: "preset-fullstack-dev",
    name: "FULLSTACK DEVELOPMENT",
    description: "Fullstack web + mobile + DevOps + QA + Security division.",
    isStarter: true,
    workflow_templates: ["feature-delivery", "release-gate"],
    roles: [
      makePresetRole({ roleKey: "tech-leader", name: "Tech Leader", avatar: "tech-leader", isCoordinator: true, activation_policy: "always_on", capabilities: ["planning", "delegation"] }),
      makePresetRole({ roleKey: "frontend-developer", name: "Frontend Developer", avatar: "programmer", capabilities: ["frontend", "ui"] }),
      makePresetRole({ roleKey: "backend-developer", name: "Backend Developer", avatar: "programmer", capabilities: ["backend", "api"] }),
      makePresetRole({ roleKey: "android-developer", name: "Android Developer", avatar: "programmer", capabilities: ["android", "kotlin"] }),
      makePresetRole({ roleKey: "devops", name: "DevOps", avatar: "devops", capabilities: ["devops", "docker", "ci"] }),
      makePresetRole({ roleKey: "qa-reviewer", name: "QA Reviewer", avatar: "qa-reviewer", permissions: { allowFileWrite: false, allowShell: true }, capabilities: ["qa", "testing"] }),
      makePresetRole({ roleKey: "security-engineer", name: "Security Engineer", avatar: "security-engineer", capabilities: ["security", "audit"] }),
    ],
  },
  {
    preset_id: "preset-reverse-eng",
    name: "REVERSE ENGINEERING",
    description: "Technical Coordinator, Reverse Engineer, Code Analyzer, and Security Engineer.",
    isStarter: true,
    workflow_templates: ["binary-analysis"],
    roles: [
      makePresetRole({ roleKey: "technical-coordinator", name: "Technical Coordinator", avatar: "coordinator", isCoordinator: true, activation_policy: "always_on", capabilities: ["planning", "coordination"] }),
      makePresetRole({ roleKey: "reverse-engineer", name: "Reverse Engineer", avatar: "researcher", capabilities: ["reverse-engineering", "disassembly", "binary"] }),
      makePresetRole({ roleKey: "code-analyzer", name: "Code Analyzer", avatar: "code-analyzer", capabilities: ["code-analysis", "static-analysis", "architecture"] }),
      makePresetRole({ roleKey: "security-engineer", name: "Security Engineer", avatar: "security-engineer", capabilities: ["security", "vulnerability-scan"] }),
    ],
  },
];

export function createDefaultPresetsStore() {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    updatedAt: now,
    presets: STARTER_PRESETS.map((p) => ({
      ...p,
      roles: p.roles.map((r) => makePresetRole(r)),
      created_at: now,
      updated_at: now,
    })),
  };
}

export function migratePresetsStore(raw) {
  const defaults = createDefaultPresetsStore();
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.presets)) {
    return defaults;
  }
  const byId = new Map();
  for (const def of defaults.presets) {
    byId.set(def.preset_id, def);
  }
  for (const item of raw.presets) {
    if (!item || typeof item !== "object" || !item.preset_id) continue;
    byId.set(item.preset_id, {
      preset_id: String(item.preset_id),
      name: redactSensitive(String(item.name ?? "Custom Preset").trim()) || "Custom Preset",
      description: redactSensitive(String(item.description ?? "").trim()),
      isStarter: Boolean(item.isStarter),
      workflow_templates: Array.isArray(item.workflow_templates) ? item.workflow_templates.map(String) : [],
      roles: Array.isArray(item.roles) ? item.roles.map((r, i) => makePresetRole(r, i)) : [],
      created_at: item.created_at ?? defaults.updatedAt,
      updated_at: item.updated_at ?? defaults.updatedAt,
    });
  }
  return {
    schemaVersion: 1,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    presets: [...byId.values()],
  };
}

export function createPreset(store, input) {
  const now = new Date().toISOString();
  const name = redactSensitive(String(input?.name ?? "").trim());
  if (!name) return { ok: false, error: "Preset name is required.", store };
  const baseSlug = slugifyRoleId(name, 32) || "preset";
  const used = new Set((store?.presets ?? []).map((p) => p.preset_id));
  let id = `preset-${baseSlug}`;
  let n = 2;
  while (used.has(id)) {
    id = `preset-${baseSlug}-${n++}`;
  }
  const preset = {
    preset_id: id,
    name,
    description: redactSensitive(String(input?.description ?? "").trim()),
    isStarter: false,
    workflow_templates: Array.isArray(input?.workflow_templates) ? input.workflow_templates.map(String) : [],
    roles: Array.isArray(input?.roles) ? input.roles.map((r, i) => makePresetRole(r, i)) : [],
    created_at: now,
    updated_at: now,
  };
  return {
    ok: true,
    preset,
    store: {
      ...(store ?? createDefaultPresetsStore()),
      updatedAt: now,
      presets: [...(store?.presets ?? []), preset],
    },
  };
}

export function updatePreset(store, presetId, patch) {
  const list = store?.presets ?? [];
  const idx = list.findIndex((p) => p.preset_id === presetId);
  if (idx < 0) return { ok: false, error: `Preset "${presetId}" not found.`, store };
  const now = new Date().toISOString();
  const prev = list[idx];
  const next = {
    ...prev,
    name: patch?.name !== undefined ? redactSensitive(String(patch.name).trim()) || prev.name : prev.name,
    description: patch?.description !== undefined ? redactSensitive(String(patch.description).trim()) : prev.description,
    workflow_templates: Array.isArray(patch?.workflow_templates)
      ? patch.workflow_templates.map(String)
      : prev.workflow_templates,
    roles: Array.isArray(patch?.roles) ? patch.roles.map((r, i) => makePresetRole(r, i)) : prev.roles,
    updated_at: now,
  };
  return {
    ok: true,
    preset: next,
    store: {
      ...store,
      updatedAt: now,
      presets: list.map((p, i) => (i === idx ? next : p)),
    },
  };
}

export function duplicatePreset(store, presetId) {
  const src = (store?.presets ?? []).find((p) => p.preset_id === presetId);
  if (!src) return { ok: false, error: `Preset "${presetId}" not found.`, store };
  return createPreset(store, {
    ...src,
    name: `${src.name} (Copy)`,
    roles: src.roles.map((r) => ({ ...r })),
  });
}

export function deletePreset(store, presetId) {
  const list = store?.presets ?? [];
  if (!list.some((p) => p.preset_id === presetId)) {
    return { ok: false, error: `Preset "${presetId}" not found.`, store };
  }
  return {
    ok: true,
    store: {
      ...store,
      updatedAt: new Date().toISOString(),
      presets: list.filter((p) => p.preset_id !== presetId),
    },
  };
}

/**
 * Saves an active workspace's team as a reusable, secret-free preset.
 * Strips workspace prefixes, cwd, env secrets, and runtime session IDs.
 */
export function saveTeamAsPreset(store, { name, description = "", team, workspaceName = "" }) {
  const wsSlug = slugifyRoleId(workspaceName, 20);
  const roles = (team?.roles ?? [])
    .filter((r) => !r.archived)
    .map((r, idx) => {
      let roleKey = slugifyRoleId(r.id, 36);
      if (wsSlug && roleKey.startsWith(`${wsSlug}-`) && roleKey.length > wsSlug.length + 1) {
        roleKey = roleKey.slice(wsSlug.length + 1);
      }
      return makePresetRole(
        {
          ...r,
          roleKey,
          isCoordinator: r.id === team?.primary_coordinator_id,
        },
        idx,
      );
    });
  return createPreset(store, {
    name,
    description: description || `Saved from workspace ${workspaceName || "team"}`,
    roles,
  });
}

export function exportPresetJson(preset) {
  if (!preset) return "";
  const clean = {
    schemaVersion: 1,
    name: preset.name,
    description: preset.description ?? "",
    workflow_templates: preset.workflow_templates ?? [],
    roles: (preset.roles ?? []).map((r, i) => makePresetRole(r, i)),
  };
  return JSON.stringify(clean, null, 2);
}

export function importPresetJson(store, jsonText) {
  try {
    const parsed = JSON.parse(String(jsonText ?? ""));
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.roles)) {
      return { ok: false, error: "Invalid preset JSON: missing roles array.", store };
    }
    return createPreset(store, parsed);
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${err?.message ?? String(err)}`, store };
  }
}

/**
 * Computes a non-destructive preview of applying a preset to a target workspace team.
 */
export function previewPresetApplication({
  preset,
  targetTeam,
  targetWorkspaceName,
  knownWorkspaceNames = [],
  availableProviders = null,
  availableSkills = null,
}) {
  if (!preset) return { ok: false, error: "Preset not found." };
  const existingRoles = (targetTeam?.roles ?? []).filter((r) => !r.archived);
  const existingById = new Map(existingRoles.map((r) => [r.id, r]));

  const toAdd = [];
  const toUpdate = [];
  const matchedExistingIds = new Set();
  const conflicts = [];
  const missingProviders = new Set();
  const unavailableSkills = new Set();

  for (const pr of preset.roles ?? []) {
    const targetId = buildWorkspaceScopedRoleId(
      targetWorkspaceName,
      pr.roleKey || pr.name,
      [],
      null,
      knownWorkspaceNames,
    );
    if (Array.isArray(availableProviders) && !availableProviders.includes(pr.provider)) {
      missingProviders.add(pr.provider);
    }
    if (Array.isArray(availableSkills)) {
      for (const sk of pr.skill_refs ?? []) {
        if (!availableSkills.includes(sk)) unavailableSkills.add(sk);
      }
    }
    const existing = existingById.get(targetId);
    if (existing) {
      matchedExistingIds.add(existing.id);
      if (existing.provider !== pr.provider || existing.name !== pr.name) {
        conflicts.push(`Role "${targetId}" already exists (${existing.provider} vs preset ${pr.provider}).`);
      }
      toUpdate.push({ presetRole: pr, targetId, existing });
    } else {
      toAdd.push({ presetRole: pr, targetId });
    }
  }

  const toRetain = existingRoles.filter((r) => !matchedExistingIds.has(r.id));

  return {
    ok: true,
    targetWorkspaceName,
    toAdd,
    toUpdate,
    toRetain,
    conflicts,
    missingProviders: [...missingProviders],
    unavailableSkills: [...unavailableSkills],
  };
}

/**
 * Applies a preset to a target workspace team using <workspace>-<agent-name> IDs.
 * Non-destructive by default (does not overwrite existing roles or create duplicates).
 */
export function applyPresetToTeam({
  preset,
  targetTeam,
  targetWorkspaceName,
  knownWorkspaceNames = [],
  overwriteExisting = false,
  allowDuplicates = false,
}) {
  if (!preset) return { ok: false, error: "Preset not found.", team: targetTeam };
  const currentRoles = [...(targetTeam?.roles ?? [])];
  const existingById = new Map(currentRoles.map((r, idx) => [r.id, idx]));
  let primaryCoordId = targetTeam?.primary_coordinator_id ?? null;

  const added = [];
  const updated = [];
  const skipped = [];

  for (const pr of preset.roles ?? []) {
    const baseTargetId = buildWorkspaceScopedRoleId(
      targetWorkspaceName,
      pr.roleKey || pr.name,
      [],
      null,
      knownWorkspaceNames,
    );
    const existingIdx = existingById.get(baseTargetId);

    if (existingIdx !== undefined && !allowDuplicates) {
      if (overwriteExisting) {
        const nextRec = normalizeRoleRecord(
          {
            ...currentRoles[existingIdx],
            ...pr,
            id: baseTargetId,
            cwd: currentRoles[existingIdx].cwd ?? "",
            reports_to: pr.isCoordinator ? "product-owner" : primaryCoordId || "product-owner",
          },
          currentRoles[existingIdx].order,
        );
        const check = validateAgentConfig(nextRec);
        if (!check.valid) return { ok: false, error: check.errors.join(" "), team: targetTeam };
        currentRoles[existingIdx] = nextRec;
        updated.push(nextRec);
      } else {
        skipped.push(currentRoles[existingIdx]);
      }
      continue;
    }

    const finalId =
      existingIdx !== undefined && allowDuplicates
        ? buildWorkspaceScopedRoleId(targetWorkspaceName, pr.roleKey || pr.name, currentRoles, null, knownWorkspaceNames)
        : baseTargetId;

    if (pr.isCoordinator && !primaryCoordId) {
      primaryCoordId = finalId;
    }
    const newRec = normalizeRoleRecord(
      {
        ...pr,
        id: finalId,
        cwd: "",
        env: {},
        reports_to: pr.isCoordinator || primaryCoordId === finalId ? "product-owner" : primaryCoordId || "product-owner",
        enabled: true,
        archived: false,
      },
      currentRoles.length,
    );
    const check = validateAgentConfig(newRec);
    if (!check.valid) return { ok: false, error: check.errors.join(" "), team: targetTeam };
    currentRoles.push(newRec);
    existingById.set(finalId, currentRoles.length - 1);
    added.push(newRec);
  }

  return {
    ok: true,
    added,
    updated,
    skipped,
    team: {
      ...targetTeam,
      primary_coordinator_id: primaryCoordId ?? currentRoles[0]?.id ?? "tech-leader",
      roles: currentRoles,
    },
  };
}
