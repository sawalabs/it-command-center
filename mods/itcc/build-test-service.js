// MVP 6.1 — Local Build & Test Execution Manager.
// Replaces remote CI/CD monitoring with configurable per-component local commands
// (build, lint, typecheck, unit_test, integration_test, e2e_test, custom),
// real process execution evidence, validation policies, and failure investigation hooks.

import { redactSensitive, sanitizeEnvForPersistence } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";

export const OPERATION_TYPES = [
  "build",
  "lint",
  "typecheck",
  "unit_test",
  "integration_test",
  "e2e_test",
  "custom",
];

export const EXECUTION_STATES = {
  QUEUED: "queued",
  RUNNING: "running",
  PASSED: "passed",
  FAILED: "failed",
  CANCELLED: "cancelled",
  TIMED_OUT: "timed_out",
  BLOCKED: "blocked",
  UNKNOWN: "unknown",
};

export const VALIDATION_POLICIES = [
  "manual",
  "after_implementation",
  "before_qa_review",
  "after_changes_requested",
  "before_completion",
];

const VALID_OPS = new Set(OPERATION_TYPES);
const VALID_POLICIES = new Set(VALIDATION_POLICIES);
const MAX_OUTPUT_CHARS = 6000;
const MAX_EXECUTIONS = 200;

let cmdSeq = 0;
let execSeq = 0;

export function createCommandId(ts = Date.now()) {
  cmdSeq = (cmdSeq + 1) % 100000;
  return `cmd-${ts.toString(36)}-${String(cmdSeq).padStart(5, "0")}`;
}

export function createExecutionId(ts = Date.now()) {
  execSeq = (execSeq + 1) % 100000;
  return `bex-${ts.toString(36)}-${String(execSeq).padStart(5, "0")}`;
}

export function createDefaultBuildTestStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    commands: [],
    executions: [],
    policiesByWorkspace: {}, // workspace_id -> policy string
  };
}

export function migrateBuildTestStore(raw) {
  const defaults = createDefaultBuildTestStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    commands: Array.isArray(raw.commands) ? raw.commands.map(normalizeCommandConfig) : [],
    executions: Array.isArray(raw.executions) ? raw.executions : [],
    policiesByWorkspace:
      raw.policiesByWorkspace && typeof raw.policiesByWorkspace === "object"
        ? { ...raw.policiesByWorkspace }
        : {},
  };
}

export function validateCommandConfig(input) {
  const errors = [];
  if (!String(input?.name ?? "").trim()) errors.push("Command name is required.");
  const exe = String(input?.executable ?? "").trim();
  if (!exe) errors.push("Executable is required.");
  else if (/[;&|`$<>]/.test(exe)) {
    errors.push("Executable must not contain shell metacharacters.");
  }
  if (input?.args !== undefined && !Array.isArray(input.args)) {
    errors.push("Arguments must be an array of strings.");
  }
  return { valid: errors.length === 0, errors };
}

export function normalizeCommandConfig(input) {
  return {
    command_id: input?.command_id ? String(input.command_id) : createCommandId(),
    workspace_id: String(input?.workspace_id ?? "default"),
    component_id: input?.component_id ? String(input.component_id) : null,
    name: redactSensitive(String(input?.name ?? "Custom Command").trim()),
    operation_type: VALID_OPS.has(input?.operation_type) ? input.operation_type : "custom",
    executable: String(input?.executable ?? "").trim(),
    args: Array.isArray(input?.args) ? input.args.map((a) => String(a)) : [],
    working_dir: String(input?.working_dir ?? "").trim(),
    env: sanitizeEnvForPersistence(input?.env ?? {}),
    timeout_ms: Number.isFinite(input?.timeout_ms)
      ? Math.max(1000, Math.min(600000, input.timeout_ms))
      : 60000,
    permission_policy: String(input?.permission_policy ?? "allow_local"),
    enabled: input?.enabled !== false,
    created_at: input?.created_at ?? new Date().toISOString(),
  };
}

export function addBuildCommand(store, input) {
  const val = validateCommandConfig(input);
  if (!val.valid) return { ok: false, error: val.errors.join(" "), store };
  const cmd = normalizeCommandConfig(input);
  return {
    ok: true,
    command: cmd,
    store: {
      ...store,
      commands: [...(store?.commands ?? []), cmd],
    },
  };
}

export function editBuildCommand(store, commandId, patch) {
  let updated = null;
  const next = (store?.commands ?? []).map((c) => {
    if (c.command_id !== commandId) return c;
    const candidate = normalizeCommandConfig({ ...c, ...patch, command_id: c.command_id });
    const val = validateCommandConfig(candidate);
    if (!val.valid) return c;
    updated = candidate;
    return updated;
  });
  if (!updated) return { ok: false, error: `Command ${commandId} not found or invalid.`, store };
  return { ok: true, command: updated, store: { ...store, commands: next } };
}

export function setWorkspaceValidationPolicy(store, workspaceId, policy) {
  if (!VALID_POLICIES.has(policy)) {
    return { ok: false, error: `Invalid validation policy "${policy}".`, store };
  }
  return {
    ok: true,
    store: {
      ...store,
      policiesByWorkspace: {
        ...(store?.policiesByWorkspace ?? {}),
        [workspaceId]: policy,
      },
    },
  };
}

/**
 * Discovers actual runnable commands from project metadata (package.json, gradle, cargo, node tests)
 * without hardcoding JavaScript commands for non-JS stacks.
 */
export function discoverCommandsFromFiles({
  workspaceId,
  componentId = null,
  workingDir = "",
  packageJson = null,
  fileNames = [],
}) {
  const discovered = [];
  const lowerFiles = new Set((fileNames ?? []).map((f) => String(f).toLowerCase()));

  if (packageJson && typeof packageJson.scripts === "object") {
    const map = [
      ["build", "build", "Build (npm)"],
      ["lint", "lint", "Lint (npm)"],
      ["typecheck", "typecheck", "Type Check (npm)"],
      ["test", "unit_test", "Unit Tests (npm)"],
    ];
    for (const [scriptKey, opType, label] of map) {
      if (packageJson.scripts[scriptKey]) {
        discovered.push(
          normalizeCommandConfig({
            workspace_id: workspaceId,
            component_id: componentId,
            name: label,
            operation_type: opType,
            executable: "npm",
            args: ["run", scriptKey],
            working_dir: workingDir,
          }),
        );
      }
    }
  }

  if (lowerFiles.has("gradlew.bat") || lowerFiles.has("gradlew")) {
    const exe = lowerFiles.has("gradlew.bat") ? "gradlew.bat" : "./gradlew";
    discovered.push(
      normalizeCommandConfig({
        workspace_id: workspaceId,
        component_id: componentId,
        name: "Assemble Debug (Gradle)",
        operation_type: "build",
        executable: exe,
        args: ["assembleDebug"],
        working_dir: workingDir,
      }),
      normalizeCommandConfig({
        workspace_id: workspaceId,
        component_id: componentId,
        name: "Unit Tests (Gradle)",
        operation_type: "unit_test",
        executable: exe,
        args: ["testDebugUnitTest"],
        working_dir: workingDir,
      }),
    );
  }

  if (lowerFiles.has("cargo.toml")) {
    discovered.push(
      normalizeCommandConfig({
        workspace_id: workspaceId,
        component_id: componentId,
        name: "Cargo Build",
        operation_type: "build",
        executable: "cargo",
        args: ["build"],
        working_dir: workingDir,
      }),
      normalizeCommandConfig({
        workspace_id: workspaceId,
        component_id: componentId,
        name: "Cargo Test",
        operation_type: "unit_test",
        executable: "cargo",
        args: ["test"],
        working_dir: workingDir,
      }),
    );
  }

  return discovered;
}

/**
 * Executes a real configured command via `execFn` and records verified process evidence.
 * Never marks missing/unreliable exit codes as `passed`.
 */
export async function runConfiguredCommand({
  store,
  commandId,
  execFn,
  taskId = null,
  initiatedBy = "product-owner",
  cwdFallback = null,
}) {
  const cmd = (store?.commands ?? []).find((c) => c.command_id === commandId);
  if (!cmd) return { ok: false, error: `Command ${commandId} not found.`, store };
  if (!cmd.enabled) return { ok: false, error: `Command "${cmd.name}" is disabled.`, store };
  if (!execFn) return { ok: false, error: "No process execution adapter available.", store };

  const startMs = Date.now();
  const startedAt = new Date(startMs).toISOString();
  const cwd = cmd.working_dir || cwdFallback || undefined;
  const display = `${cmd.executable} ${cmd.args.join(" ")}`.trim();

  let status = EXECUTION_STATES.UNKNOWN;
  let exitCode = null;
  let output = "";
  let errorSummary = null;

  try {
    const res = await execFn(cmd.executable, cmd.args, {
      cwd,
      timeout: cmd.timeout_ms,
    });
    if (res && typeof res.code === "number") {
      exitCode = res.code;
      const combined = [res.stdout ?? "", res.stderr ?? ""].filter(Boolean).join("\n").trim();
      output = redactSensitive(combined.slice(0, MAX_OUTPUT_CHARS));
      if (res.code === 0) {
        status = EXECUTION_STATES.PASSED;
      } else {
        status = EXECUTION_STATES.FAILED;
        errorSummary = redactSensitive(
          (res.stderr || res.stdout || `Exited with code ${res.code}`).trim().split(/\r?\n/)[0].slice(0, 220),
        );
      }
    } else {
      status = EXECUTION_STATES.UNKNOWN;
      errorSummary = "Process returned no verifiable exit code.";
    }
  } catch (err) {
    const msg = redactSensitive(err?.message ?? String(err));
    if (/timed?\s*out/i.test(msg)) {
      status = EXECUTION_STATES.TIMED_OUT;
    } else {
      status = EXECUTION_STATES.FAILED;
    }
    errorSummary = msg.slice(0, 220);
    output = msg.slice(0, MAX_OUTPUT_CHARS);
  }

  const endMs = Date.now();
  const execution = {
    execution_id: createExecutionId(startMs),
    command_id: cmd.command_id,
    command_name: cmd.name,
    operation_type: cmd.operation_type,
    command_display: redactSensitive(display),
    workspace_id: cmd.workspace_id,
    component_id: cmd.component_id,
    task_id: taskId ? String(taskId) : null,
    initiated_by: String(initiatedBy),
    status,
    started_at: startedAt,
    ended_at: new Date(endMs).toISOString(),
    duration_ms: Math.max(0, endMs - startMs),
    exit_code: exitCode,
    output,
    error_summary: errorSummary,
  };

  return {
    ok: status === EXECUTION_STATES.PASSED,
    execution,
    store: {
      ...store,
      executions: [execution, ...(store?.executions ?? [])].slice(0, MAX_EXECUTIONS),
    },
  };
}

export function filterExecutions(executions, filters = {}) {
  return (executions ?? []).filter((e) => {
    if (filters.workspace_id && filters.workspace_id !== "all" && e.workspace_id !== filters.workspace_id) {
      return false;
    }
    if (filters.component_id && filters.component_id !== "all" && e.component_id !== filters.component_id) {
      return false;
    }
    if (filters.status && filters.status !== "all" && e.status !== filters.status) {
      return false;
    }
    if (filters.task_id && filters.task_id !== "all" && e.task_id !== filters.task_id) {
      return false;
    }
    return true;
  });
}
