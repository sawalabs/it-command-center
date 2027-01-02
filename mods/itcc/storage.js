// Versioned local persistence for agent config, activity history, and orchestration records.
// Uses Herdr's appHome() + readTextFile/writeTextFile (atomic) with localStorage fast cache.

import { cloneDefaultRoles, createDefaultTeamTemplate } from "./roles.js";
import { normalizeRoleRecord } from "./team-service.js";
import { sanitizeEnvForPersistence, redactObject } from "./security.js";

export const SCHEMA_VERSION = 1;
export const DEFAULT_RETENTION = {
  maxEvents: 500,
  maxAgeDays: 30,
};

function joinPath(base, ...parts) {
  const sep = base.includes("\\") ? "\\" : "/";
  const cleanBase = base.replace(/[\\/]+$/, "");
  return [cleanBase, ...parts].join(sep);
}

export function createDefaultConfigStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    retention: { ...DEFAULT_RETENTION },
    roles: cloneDefaultRoles(),
    teamsByProject: {
      "Rclone Union": createDefaultTeamTemplate(),
      "Herdr Core": createDefaultTeamTemplate(),
      "Sync Daemon": createDefaultTeamTemplate(),
    },
  };
}

export function createDefaultActivityStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    events: [],
  };
}

export function createDefaultOrchestrationStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    tasks: [],
    messages: [],
    approvals: [],
  };
}

export function createDefaultWorklogStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    workItems: [],
    conversations: [],
    executions: [],
  };
}

export function createDefaultRunnersStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    runners: [],
    runtime: {},
  };
}

/**
 * Migrates older or partial config snapshots to SCHEMA_VERSION safely.
 */
export function migrateConfigStore(raw) {
  const defaults = createDefaultConfigStore();
  if (!raw || typeof raw !== "object") return defaults;

  const existingById = new Map(
    (Array.isArray(raw.roles) ? raw.roles : []).map((r) => [r.id, r]),
  );

  // Preserve all existing roles (default + any custom roles) without dropping custom IDs.
  const mergedDefaultRoles = defaults.roles.map((def, idx) => {
    const saved = existingById.get(def.id);
    if (!saved || typeof saved !== "object") return def;
    return normalizeRoleRecord({ ...def, ...saved, id: def.id }, idx);
  });
  const extraLegacyRoles = (Array.isArray(raw.roles) ? raw.roles : [])
    .filter((r) => r?.id && !defaults.roles.some((d) => d.id === r.id))
    .map((r, i) => normalizeRoleRecord(r, mergedDefaultRoles.length + i));
  const migratedFlatRoles = [...mergedDefaultRoles, ...extraLegacyRoles];

  // Migrate or normalize project-specific team configurations.
  const teamsByProject = {};
  if (raw.teamsByProject && typeof raw.teamsByProject === "object") {
    for (const [projId, team] of Object.entries(raw.teamsByProject)) {
      const roles = Array.isArray(team?.roles)
        ? team.roles.map((r, i) => normalizeRoleRecord(r, i))
        : migratedFlatRoles.map((r, i) => normalizeRoleRecord(r, i));
      teamsByProject[projId] = {
        primary_coordinator_id: team?.primary_coordinator_id ?? roles[0]?.id ?? "tech-leader",
        roles,
      };
    }
  } else {
    // Seamless upgrade from pre-dynamic flat config: carry legacy role settings into each default project.
    for (const projId of Object.keys(defaults.teamsByProject)) {
      teamsByProject[projId] = {
        primary_coordinator_id: "tech-leader",
        roles: migratedFlatRoles.map((r, i) => normalizeRoleRecord(r, i)),
      };
    }
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    retention: {
      maxEvents: Number.isFinite(raw.retention?.maxEvents)
        ? Math.max(50, Math.min(5000, raw.retention.maxEvents))
        : DEFAULT_RETENTION.maxEvents,
      maxAgeDays: Number.isFinite(raw.retention?.maxAgeDays)
        ? Math.max(1, Math.min(365, raw.retention.maxAgeDays))
        : DEFAULT_RETENTION.maxAgeDays,
    },
    roles: migratedFlatRoles,
    teamsByProject,
  };
}

export function migrateActivityStore(raw) {
  const defaults = createDefaultActivityStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    events: Array.isArray(raw.events) ? raw.events : [],
  };
}

export function migrateOrchestrationStore(raw) {
  const defaults = createDefaultOrchestrationStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
    messages: Array.isArray(raw.messages) ? raw.messages : [],
    approvals: Array.isArray(raw.approvals) ? raw.approvals : [],
  };
}

export function migrateWorklogStore(raw) {
  const defaults = createDefaultWorklogStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    workItems: Array.isArray(raw.workItems) ? raw.workItems : [],
    conversations: Array.isArray(raw.conversations) ? raw.conversations : [],
    executions: Array.isArray(raw.executions) ? raw.executions : [],
  };
}

export function migrateRunnersStore(raw) {
  const defaults = createDefaultRunnersStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    runners: Array.isArray(raw.runners) ? raw.runners : [],
    runtime: raw.runtime && typeof raw.runtime === "object" && !Array.isArray(raw.runtime) ? raw.runtime : {},
  };
}

/**
 * Storage adapter supporting both Herdr's native file APIs and an injectable test backend.
 */
export class LocalStore {
  constructor({ baseDir, readFile, writeFile, cache = null, snapshots = null }) {
    this.baseDir = baseDir;
    this.readFile = readFile;
    this.writeFile = writeFile;
    this.cache = cache;
    this.snapshots = snapshots instanceof Map ? snapshots : new Map();
  }

  pathFor(name) {
    return joinPath(this.baseDir, "data", "itcc", `${name}.v${SCHEMA_VERSION}.json`);
  }

  async load(name, migrateFn) {
    const filePath = this.pathFor(name);
    let rawText = null;
    try {
      rawText = await this.readFile(filePath);
    } catch (err) {
      if (err?.code === "ENOENT" || /ENOENT|no such file|not found|does not exist/i.test(err?.message ?? "")) {
        rawText = null;
      } else {
        throw err;
      }
    }

    if (rawText !== null && rawText !== undefined) {
      this.snapshots.set(name, rawText);
      try {
        const cleanText = String(rawText).replace(/^\uFEFF/, "");
        const parsed = JSON.parse(cleanText);
        const migrated = migrateFn(parsed);
        this.writeCache(name, migrated);
        return migrated;
      } catch {
        // Corrupt file falls back cleanly to defaults without crashing UI.
      }
    }

    const cached = this.readCache(name, migrateFn);
    if (cached) return cached;

    this.snapshots.set(name, null);
    return migrateFn(null);
  }

  readCache(name, migrateFn) {
    if (!this.cache) return null;
    try {
      const raw = this.cache.getItem(`itcc.${name}.v${SCHEMA_VERSION}`);
      if (!raw) return null;
      return migrateFn(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  writeCache(name, data) {
    if (!this.cache) return;
    try {
      this.cache.setItem(`itcc.${name}.v${SCHEMA_VERSION}`, JSON.stringify(data));
    } catch {
      // Ignore storage quota errors in cache.
    }
  }

  async save(name, data) {
    const safeData = redactObject({
      ...data,
      schemaVersion: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
    });
    const text = JSON.stringify(safeData, null, 2) + "\n";
    const filePath = this.pathFor(name);

    const expected = this.snapshots.has(name) ? this.snapshots.get(name) : null;
    try {
      await this.writeFile(filePath, text, expected);
      this.snapshots.set(name, text);
      this.writeCache(name, safeData);
      return { ok: true, data: safeData };
    } catch (firstErr) {
      // Check current file before retrying so we never clobber a concurrent writer.
      try {
        const current = await this.readFile(filePath);
        if (current !== expected) {
          return {
            ok: false,
            conflict: true,
            error: firstErr?.message ?? String(firstErr),
            data: safeData,
          };
        }
        await this.writeFile(filePath, text, current);
        this.snapshots.set(name, text);
        this.writeCache(name, safeData);
        return { ok: true, data: safeData };
      } catch (err) {
        return { ok: false, error: err?.message ?? String(err), data: safeData };
      }
    }
  }
}
