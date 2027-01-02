// Project Runner Core Service (ITCC-017).
// Pure auto-detection, CRUD, topological startup ordering, port detection,
// security validation, and executable deliverable runner generation.

import { redactSensitive, sanitizeEnvForPersistence } from "./security.js";
import { classifyCommandRisk } from "./security-center-service.js";
import { isPathWithinWorkspace } from "./deliverable-service.js";
import { createDefaultRunnersStore } from "./storage.js";

export const PROJECT_TYPES = [
  "android",
  "backend",
  "frontend",
  "desktop",
  "docker",
  "node",
  "python",
  "rust",
  "go",
  "java",
  "dotnet",
  "custom",
];

export const RUNNER_ORIGINS = {
  AUTO_DETECTED: "auto_detected",
  MANUALLY_CREATED: "manually_created",
  CUSTOMIZED: "customized",
};

export const RUNNER_SERVICE_KINDS = {
  SERVICE: "service",
  ONE_SHOT: "one_shot",
};

export const RUNNER_STATUSES = {
  STOPPED: "stopped",
  STARTING: "starting",
  RUNNING: "running",
  FAILED: "failed",
  EXITED: "exited",
  UNKNOWN: "unknown",
};

const VALID_PROJECT_TYPES = new Set(PROJECT_TYPES);
const VALID_ORIGINS = new Set(Object.values(RUNNER_ORIGINS));
const VALID_KINDS = new Set(Object.values(RUNNER_SERVICE_KINDS));
const VALID_STATUSES = new Set(Object.values(RUNNER_STATUSES));

const EXCLUDED_SCAN_DIRS = new Set([
  "node_modules",
  ".git",
  "target",
  "dist",
  "build",
  ".venv",
  "venv",
  "vendor",
  "__pycache__",
  ".gradle",
  "bin",
  "obj",
]);

const EXECUTABLE_DELIVERABLE_EXTS = new Set([
  ".exe",
  ".bat",
  ".cmd",
  ".ps1",
  ".sh",
  ".jar",
  ".py",
  ".mjs",
  ".js",
]);

let runnerSeq = 0;

export function createRunnerId(ts = Date.now()) {
  runnerSeq = (runnerSeq + 1) % 100000;
  return `run-${ts.toString(36)}-${String(runnerSeq).padStart(5, "0")}`;
}

export function createDefaultRunnerRuntime(overrides = {}) {
  return {
    status: VALID_STATUSES.has(overrides?.status) ? overrides.status : RUNNER_STATUSES.STOPPED,
    terminal_address: overrides?.terminal_address ?? null,
    pid: Number.isFinite(Number(overrides?.pid)) ? Number(overrides.pid) : null,
    detected_port: Number.isFinite(Number(overrides?.detected_port)) ? Number(overrides.detected_port) : null,
    port_status: overrides?.port_status ?? "unknown",
    port_conflict: overrides?.port_conflict ?? null,
    exit_code: Number.isFinite(Number(overrides?.exit_code)) ? Number(overrides.exit_code) : null,
    started_at: overrides?.started_at ?? null,
    ended_at: overrides?.ended_at ?? null,
    error: overrides?.error ? redactSensitive(String(overrides.error)) : null,
    logs: Array.isArray(overrides?.logs) ? overrides.logs : [],
  };
}

export function appendRunnerLog(runtimeState, { stream = "stdout", text = "", timestamp = new Date().toISOString() } = {}, maxLogs = 200) {
  const base = createDefaultRunnerRuntime(runtimeState);
  const clean = redactSensitive(String(text ?? ""));
  if (!clean) return base;
  const entry = {
    timestamp,
    stream: stream === "stderr" ? "stderr" : "stdout",
    text: clean,
  };
  return {
    ...base,
    logs: [...base.logs, entry].slice(-maxLogs),
  };
}

export function normalizeRunnerRecord(input) {
  const now = new Date().toISOString();
  const portNum = Number(input?.expected_port);
  const expectedPort = Number.isInteger(portNum) && portNum > 0 && portNum <= 65535 ? portNum : null;
  const timeoutNum = Number(input?.startup_timeout_ms);

  return {
    runner_id: input?.runner_id ? String(input.runner_id) : createRunnerId(),
    name: String(input?.name ?? "Unnamed Runner").trim() || "Unnamed Runner",
    workspace_id: input?.workspace_id ? String(input.workspace_id) : null,
    project_id: input?.project_id ? String(input.project_id) : null,
    component_id: input?.component_id ? String(input.component_id) : null,
    project_type: VALID_PROJECT_TYPES.has(input?.project_type) ? input.project_type : "custom",
    executable: String(input?.executable ?? "").trim(),
    args: Array.isArray(input?.args) ? input.args.map((a) => String(a)) : [],
    working_dir: String(input?.working_dir ?? "").trim(),
    env: sanitizeEnvForPersistence(input?.env),
    expected_port: expectedPort,
    startup_timeout_ms: Number.isFinite(timeoutNum) && timeoutNum >= 500 ? timeoutNum : 15000,
    origin: VALID_ORIGINS.has(input?.origin) ? input.origin : RUNNER_ORIGINS.MANUALLY_CREATED,
    service_kind: VALID_KINDS.has(input?.service_kind) ? input.service_kind : RUNNER_SERVICE_KINDS.SERVICE,
    depends_on: Array.isArray(input?.depends_on) ? [...new Set(input.depends_on.map(String).filter(Boolean))] : [],
    enabled: typeof input?.enabled === "boolean" ? input.enabled : true,
    detected_signature: input?.detected_signature ? String(input.detected_signature) : null,
    source_file: input?.source_file ? String(input.source_file) : null,
    created_at: input?.created_at ?? now,
    updated_at: input?.updated_at ?? now,
  };
}

// ---------------------------------------------------------------------------
// Port Detection & Conflict Analysis
// ---------------------------------------------------------------------------

export function extractPortFromConfig(text, filename = "") {
  const raw = String(text ?? "");
  if (!raw) return null;

  // Docker compose ports: "8080:80" or 8080:80
  if (/compose/i.test(filename) || /\bports\s*:/i.test(raw)) {
    const composeMatch = raw.match(/["']?(?:127\.0\.0\.1:|0\.0\.0\.0:)?(\d{2,5}):\d{2,5}["']?/);
    if (composeMatch) {
      const p = Number(composeMatch[1]);
      if (p > 0 && p <= 65535) return p;
    }
  }

  const patterns = [
    /\bPORT\s*[=:]\s*(\d{2,5})\b/i,
    /--port[=\s]+(\d{2,5})\b/i,
    /(?:^|\s)-p\s+(\d{2,5})\b/,
    /\.listen\(\s*(\d{2,5})\b/,
    /\bserver\.port\s*=\s*(\d{2,5})\b/i,
    /localhost:(\d{2,5})\b/i,
    /127\.0\.0\.1:(\d{2,5})\b/,
  ];
  for (const rx of patterns) {
    const m = raw.match(rx);
    if (m) {
      const p = Number(m[1]);
      if (p > 0 && p <= 65535) return p;
    }
  }
  return null;
}

export function extractPortFromOutput(text) {
  const raw = String(text ?? "");
  if (!raw) return null;
  const patterns = [
    /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})\b/i,
    /(?:listening|running|started|serving)\s+(?:on|at)\s+(?:https?:\/\/)?(?:[\w.*:-]+:)?(?:port\s+)?(\d{2,5})\b/i,
    /\bport\s*[:=]\s*(\d{2,5})\b/i,
  ];
  for (const rx of patterns) {
    const m = raw.match(rx);
    if (m) {
      const p = Number(m[1]);
      if (p > 0 && p <= 65535) return p;
    }
  }
  return null;
}

export function parseListeningPortsOutput(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const results = [];
  const seen = new Set();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Windows netstat -ano: TCP    0.0.0.0:3000    0.0.0.0:0    LISTENING    12345
    const netstatMatch = trimmed.match(/^(TCP|UDP)\s+([^\s]+):(\d{1,5})\s+\S+\s+(?:LISTENING\s+)?(\d+)\s*$/i);
    if (netstatMatch) {
      const port = Number(netstatMatch[3]);
      const pid = Number(netstatMatch[4]);
      const key = `${netstatMatch[1].toUpperCase()}:${port}:${pid}`;
      if (!seen.has(key) && port > 0 && port <= 65535) {
        seen.add(key);
        results.push({
          protocol: netstatMatch[1].toUpperCase(),
          address: netstatMatch[2],
          port,
          pid: Number.isFinite(pid) ? pid : null,
        });
      }
      continue;
    }

    // POSIX ss -tulpn: tcp   LISTEN 0  511  127.0.0.1:5173  0.0.0.0:*  users:(("node",pid=4321,fd=20))
    const ssMatch = trimmed.match(/^(tcp|udp)\s+LISTEN\s+\d+\s+\d+\s+([^\s]+):(\d{1,5})\s+/i);
    if (ssMatch) {
      const port = Number(ssMatch[3]);
      const pidM = trimmed.match(/pid=(\d+)/);
      const pid = pidM ? Number(pidM[1]) : null;
      const key = `${ssMatch[1].toUpperCase()}:${port}:${pid}`;
      if (!seen.has(key) && port > 0 && port <= 65535) {
        seen.add(key);
        results.push({
          protocol: ssMatch[1].toUpperCase(),
          address: ssMatch[2],
          port,
          pid,
        });
      }
      continue;
    }

    // POSIX lsof -i: node  4321  user  20u  IPv4  ...  TCP *:3000 (LISTEN)
    const lsofMatch = trimmed.match(/^\S+\s+(\d+)\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+(TCP|UDP)\s+([^\s:]+):(\d{1,5})\s+\(LISTEN\)/i);
    if (lsofMatch) {
      const pid = Number(lsofMatch[1]);
      const port = Number(lsofMatch[4]);
      const key = `${lsofMatch[2].toUpperCase()}:${port}:${pid}`;
      if (!seen.has(key) && port > 0 && port <= 65535) {
        seen.add(key);
        results.push({
          protocol: lsofMatch[2].toUpperCase(),
          address: lsofMatch[3],
          port,
          pid,
        });
      }
    }
  }
  return results;
}

export function detectPortConflict(expectedPort, listeningPorts = [], ownedPid = null) {
  const port = Number(expectedPort);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    return { conflict: false, port: null, occupiedByPid: null, owned: false, status: "unknown" };
  }
  const matches = (listeningPorts ?? []).filter((p) => Number(p?.port) === port);
  if (matches.length === 0) {
    return { conflict: false, port, occupiedByPid: null, owned: false, status: "free" };
  }
  if (ownedPid !== null && ownedPid !== undefined && matches.some((m) => m.pid === Number(ownedPid))) {
    return { conflict: false, port, occupiedByPid: Number(ownedPid), owned: true, status: "listening_owned" };
  }
  const occupiedByPid = matches[0]?.pid ?? null;
  return { conflict: true, port, occupiedByPid, owned: false, status: "conflict" };
}

// ---------------------------------------------------------------------------
// Pure Auto Detection (never executes commands, excludes vendor/cache/build dirs)
// ---------------------------------------------------------------------------

function isExcludedPath(filePath) {
  const segs = String(filePath ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean);
  return segs.some((s) => EXCLUDED_SCAN_DIRS.has(s));
}

function dirOf(filePath) {
  const norm = String(filePath ?? "").replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  return idx > 0 ? norm.slice(0, idx) : "";
}

function joinDir(base, rel) {
  const b = String(base ?? "").replace(/[\\/]+$/, "");
  const r = String(rel ?? "").replace(/^[\\/]+/, "");
  if (!b) return r;
  if (!r) return b;
  const sep = b.includes("\\") ? "\\" : "/";
  return `${b}${sep}${r.replace(/[\\/]+/g, sep)}`;
}

function makeSig(sourceFile, executable, args, workingDir) {
  return `${sourceFile}::${executable}::${(args ?? []).join(" ")}::${workingDir}`;
}

function splitCommandLine(cmd) {
  const tokens = String(cmd ?? "")
    .trim()
    .match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g);
  if (!tokens || tokens.length === 0) return { executable: "", args: [] };
  const clean = tokens.map((t) => t.replace(/^["']|["']$/g, ""));
  return { executable: clean[0], args: clean.slice(1) };
}

function stripJsonComments(text) {
  return String(text ?? "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

export function detectWorkspaceRunners({ workspace = null, files = {}, components = null } = {}) {
  const entries = [];
  if (files instanceof Map) {
    for (const [p, c] of files.entries()) entries.push([String(p), String(c ?? "")]);
  } else if (Array.isArray(files)) {
    for (const item of files) {
      if (item?.path) entries.push([String(item.path), String(item.content ?? "")]);
    }
  } else if (files && typeof files === "object") {
    for (const [p, c] of Object.entries(files)) entries.push([String(p), String(c ?? "")]);
  }

  const validFiles = entries.filter(([p]) => !isExcludedPath(p));
  const filePathSet = new Set(validFiles.map(([p]) => p.replace(/\\/g, "/")));
  const wsId = workspace?.workspace_id ?? null;
  const projId = workspace?.name ?? null;
  const rootDir = workspace?.root_dir ?? "";
  const compList = components ?? workspace?.components ?? [];

  const detected = [];
  const addDetected = (spec) => {
    const workingDir = spec.working_dir || rootDir || ".";
    const sig = makeSig(spec.source_file || "component", spec.executable, spec.args, workingDir);
    detected.push(
      normalizeRunnerRecord({
        ...spec,
        workspace_id: wsId,
        project_id: projId,
        working_dir: workingDir,
        origin: RUNNER_ORIGINS.AUTO_DETECTED,
        detected_signature: sig,
      }),
    );
  };

  for (const [rawPath, content] of validFiles) {
    const normPath = rawPath.replace(/\\/g, "/");
    const baseName = normPath.split("/").pop();
    const relDir = dirOf(normPath);
    const workingDir = relDir ? joinDir(rootDir, relDir) : rootDir;
    const hasSibling = (name) => filePathSet.has(relDir ? `${relDir}/${name}` : name);

    // 1. package.json
    if (baseName === "package.json") {
      try {
        const pkg = JSON.parse(content);
        const scripts = pkg?.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
        const pkgMgr = hasSibling("pnpm-lock.yaml")
          ? "pnpm"
          : hasSibling("yarn.lock")
            ? "yarn"
            : "npm";
        const allDeps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
        const pType =
          allDeps.react || allDeps.vite || allDeps.next || allDeps.vue || allDeps.svelte || allDeps["@angular/core"]
            ? "frontend"
            : allDeps.express || allDeps.fastify || allDeps["@nestjs/core"] || allDeps.koa || allDeps.hono
              ? "backend"
              : "node";

        for (const [scriptName, scriptCmd] of Object.entries(scripts)) {
          if (typeof scriptCmd !== "string" || !scriptCmd.trim()) continue;
          const isService = /^(?:dev|start|serve|preview|watch)(?:[:_-]|$)/i.test(scriptName);
          const args = pkgMgr === "npm" ? ["run", scriptName] : [scriptName];
          addDetected({
            name: `${pkg.name ? `${pkg.name}: ` : ""}${scriptName}`,
            project_type: pType,
            executable: pkgMgr,
            args,
            working_dir: workingDir,
            expected_port: extractPortFromConfig(scriptCmd, "package.json"),
            service_kind: isService ? RUNNER_SERVICE_KINDS.SERVICE : RUNNER_SERVICE_KINDS.ONE_SHOT,
            source_file: normPath,
          });
        }
      } catch {}
      continue;
    }

    // 2. Docker Compose
    if (/^(?:docker-)?compose\.ya?ml$/i.test(baseName)) {
      addDetected({
        name: "Docker Compose Up",
        project_type: "docker",
        executable: "docker",
        args: ["compose", "up"],
        working_dir: workingDir,
        expected_port: extractPortFromConfig(content, baseName),
        service_kind: RUNNER_SERVICE_KINDS.SERVICE,
        source_file: normPath,
      });
      continue;
    }

    // 3. Gradle (Android / Java)
    if (baseName === "build.gradle" || baseName === "build.gradle.kts") {
      const isAndroid = /com\.android\.application|com\.android\.library|android\s*\{/i.test(content);
      const hasWrapper = hasSibling("gradlew.bat") || hasSibling("gradlew");
      const exe = hasSibling("gradlew.bat") ? "gradlew.bat" : hasWrapper ? "./gradlew" : "gradle";
      const tasks = isAndroid ? ["assembleDebug", "test"] : ["run", "build", "test"];
      for (const taskName of tasks) {
        addDetected({
          name: `Gradle ${taskName}`,
          project_type: isAndroid ? "android" : "java",
          executable: exe,
          args: [taskName],
          working_dir: workingDir,
          service_kind: taskName === "run" ? RUNNER_SERVICE_KINDS.SERVICE : RUNNER_SERVICE_KINDS.ONE_SHOT,
          source_file: normPath,
        });
      }
      continue;
    }

    // 4. Maven pom.xml
    if (baseName === "pom.xml") {
      const isSpring = /spring-boot/i.test(content);
      const specs = isSpring
        ? [{ name: "Maven Spring Boot Run", args: ["spring-boot:run"], kind: RUNNER_SERVICE_KINDS.SERVICE }]
        : [];
      specs.push(
        { name: "Maven Test", args: ["test"], kind: RUNNER_SERVICE_KINDS.ONE_SHOT },
        { name: "Maven Package", args: ["package"], kind: RUNNER_SERVICE_KINDS.ONE_SHOT },
      );
      for (const s of specs) {
        addDetected({
          name: s.name,
          project_type: "java",
          executable: "mvn",
          args: s.args,
          working_dir: workingDir,
          expected_port: s.kind === RUNNER_SERVICE_KINDS.SERVICE ? extractPortFromConfig(content, "pom.xml") : null,
          service_kind: s.kind,
          source_file: normPath,
        });
      }
      continue;
    }

    // 5. Python pyproject.toml
    if (baseName === "pyproject.toml") {
      const exe = hasSibling("uv.lock") ? "uv" : /\[tool\.poetry\]/i.test(content) ? "poetry" : "python";
      const prefix = exe === "uv" || exe === "poetry" ? ["run"] : ["-m"];
      if (/fastapi|uvicorn/i.test(content)) {
        addDetected({
          name: "Python API Server",
          project_type: "python",
          executable: exe,
          args: [...prefix, "uvicorn", "app.main:app", "--reload"],
          working_dir: workingDir,
          expected_port: extractPortFromConfig(content, "pyproject.toml") ?? 8000,
          service_kind: RUNNER_SERVICE_KINDS.SERVICE,
          source_file: normPath,
        });
      }
      if (/pytest/i.test(content)) {
        addDetected({
          name: "Python Tests (pytest)",
          project_type: "python",
          executable: exe,
          args: [...prefix, "pytest"],
          working_dir: workingDir,
          service_kind: RUNNER_SERVICE_KINDS.ONE_SHOT,
          source_file: normPath,
        });
      }
      // Parse explicit [project.scripts] or [tool.poetry.scripts]
      const scriptSection = content.match(/\[(?:project|tool\.poetry)\.scripts\]([\s\S]*?)(?:\n\[|$)/i);
      if (scriptSection) {
        for (const ln of scriptSection[1].split(/\r?\n/)) {
          const kv = ln.match(/^\s*([a-zA-Z0-9_-]+)\s*=\s*["']([^"']+)["']/);
          if (kv) {
            addDetected({
              name: `Python Script: ${kv[1]}`,
              project_type: "python",
              executable: exe,
              args: exe === "python" ? ["-m", kv[2].split(":")[0]] : ["run", kv[1]],
              working_dir: workingDir,
              service_kind: RUNNER_SERVICE_KINDS.ONE_SHOT,
              source_file: normPath,
            });
          }
        }
      }
      continue;
    }

    // 6. Rust Cargo.toml
    if (baseName === "Cargo.toml") {
      const isWeb = /axum|actix-web|rocket|warp|tide/i.test(content);
      for (const cmd of ["run", "build", "test"]) {
        addDetected({
          name: `Cargo ${cmd}`,
          project_type: "rust",
          executable: "cargo",
          args: [cmd],
          working_dir: workingDir,
          expected_port: cmd === "run" && isWeb ? extractPortFromConfig(content, "Cargo.toml") ?? 8080 : null,
          service_kind: cmd === "run" && isWeb ? RUNNER_SERVICE_KINDS.SERVICE : RUNNER_SERVICE_KINDS.ONE_SHOT,
          source_file: normPath,
        });
      }
      continue;
    }

    // 7. Go go.mod
    if (baseName === "go.mod") {
      addDetected({
        name: "Go Run",
        project_type: "go",
        executable: "go",
        args: ["run", "."],
        working_dir: workingDir,
        expected_port: extractPortFromConfig(content, "go.mod"),
        service_kind: RUNNER_SERVICE_KINDS.SERVICE,
        source_file: normPath,
      });
      addDetected({
        name: "Go Build",
        project_type: "go",
        executable: "go",
        args: ["build", "./..."],
        working_dir: workingDir,
        service_kind: RUNNER_SERVICE_KINDS.ONE_SHOT,
        source_file: normPath,
      });
      addDetected({
        name: "Go Test",
        project_type: "go",
        executable: "go",
        args: ["test", "./..."],
        working_dir: workingDir,
        service_kind: RUNNER_SERVICE_KINDS.ONE_SHOT,
        source_file: normPath,
      });
      continue;
    }

    // 8. .NET *.csproj
    if (/\.csproj$/i.test(baseName)) {
      const isWeb = /Microsoft\.NET\.Sdk\.Web/i.test(content);
      addDetected({
        name: `.NET Run (${baseName})`,
        project_type: "dotnet",
        executable: "dotnet",
        args: ["run"],
        working_dir: workingDir,
        expected_port: isWeb ? extractPortFromConfig(content, baseName) ?? 5000 : null,
        service_kind: isWeb ? RUNNER_SERVICE_KINDS.SERVICE : RUNNER_SERVICE_KINDS.ONE_SHOT,
        source_file: normPath,
      });
      addDetected({
        name: `.NET Build (${baseName})`,
        project_type: "dotnet",
        executable: "dotnet",
        args: ["build"],
        working_dir: workingDir,
        service_kind: RUNNER_SERVICE_KINDS.ONE_SHOT,
        source_file: normPath,
      });
      continue;
    }

    // 9. VS Code launch.json
    if (normPath.endsWith(".vscode/launch.json")) {
      try {
        const parsed = JSON.parse(stripJsonComments(content));
        for (const cfg of parsed?.configurations ?? []) {
          const exe = cfg.runtimeExecutable || cfg.program;
          if (!exe) continue;
          const args = Array.isArray(cfg.args) ? cfg.args.map(String) : [];
          if (cfg.runtimeExecutable && cfg.program) args.unshift(String(cfg.program));
          addDetected({
            name: cfg.name || `Launch: ${exe}`,
            project_type: "custom",
            executable: String(exe),
            args,
            working_dir: cfg.cwd ? String(cfg.cwd).replace("${workspaceFolder}", rootDir || ".") : workingDir,
            env: cfg.env ?? {},
            service_kind: RUNNER_SERVICE_KINDS.SERVICE,
            source_file: normPath,
          });
        }
      } catch {}
    }
  }

  // 10. Component documented commands
  for (const comp of compList ?? []) {
    if (!comp) continue;
    const cwd = comp.working_dir || rootDir || ".";
    for (const [field, kind, label] of [
      ["run_command", RUNNER_SERVICE_KINDS.SERVICE, "Run"],
      ["build_command", RUNNER_SERVICE_KINDS.ONE_SHOT, "Build"],
      ["test_command", RUNNER_SERVICE_KINDS.ONE_SHOT, "Test"],
    ]) {
      const cmdStr = comp[field];
      if (!cmdStr || typeof cmdStr !== "string") continue;
      const { executable, args } = splitCommandLine(cmdStr);
      if (!executable) continue;
      addDetected({
        name: `${comp.name || comp.component_id} (${label})`,
        component_id: comp.component_id ?? null,
        project_type: VALID_PROJECT_TYPES.has(comp.type) ? comp.type : "custom",
        executable,
        args,
        working_dir: cwd,
        service_kind: kind,
        source_file: `component:${comp.component_id ?? comp.name}`,
      });
    }
  }

  return detected;
}

// ---------------------------------------------------------------------------
// Merge / Rescan & Reset
// ---------------------------------------------------------------------------

export function mergeDetectedRunners(existingRunners = [], detectedRunners = []) {
  const existing = (existingRunners ?? []).map(normalizeRunnerRecord);
  const result = [];
  const consumedDetected = new Set();

  for (const cur of existing) {
    const matchIdx = detectedRunners.findIndex(
      (d, idx) =>
        !consumedDetected.has(idx) &&
        ((cur.detected_signature && d.detected_signature === cur.detected_signature) ||
          (cur.source_file &&
            d.source_file === cur.source_file &&
            d.name === cur.name &&
            (d.component_id ?? null) === (cur.component_id ?? null))),
    );
    if (cur.origin === RUNNER_ORIGINS.MANUALLY_CREATED || cur.origin === RUNNER_ORIGINS.CUSTOMIZED) {
      if (cur.origin === RUNNER_ORIGINS.CUSTOMIZED && matchIdx >= 0) {
        consumedDetected.add(matchIdx);
      }
      result.push(cur);
      continue;
    }
    if (matchIdx >= 0) {
      consumedDetected.add(matchIdx);
      const d = detectedRunners[matchIdx];
      result.push(
        normalizeRunnerRecord({
          ...d,
          runner_id: cur.runner_id,
          enabled: cur.enabled,
          depends_on: cur.depends_on,
          created_at: cur.created_at,
          updated_at: new Date().toISOString(),
        }),
      );
    }
  }

  for (let i = 0; i < detectedRunners.length; i++) {
    if (!consumedDetected.has(i)) {
      result.push(normalizeRunnerRecord(detectedRunners[i]));
    }
  }

  return result;
}

export function resetRunnerToDetected(runner, detectedSpec) {
  if (!runner || !detectedSpec) return null;
  return normalizeRunnerRecord({
    ...detectedSpec,
    runner_id: runner.runner_id,
    origin: RUNNER_ORIGINS.AUTO_DETECTED,
    created_at: runner.created_at,
    updated_at: new Date().toISOString(),
  });
}

// ---------------------------------------------------------------------------
// CRUD Operations
// ---------------------------------------------------------------------------

export function createManualRunner(store, input) {
  const base = store ?? createDefaultRunnersStore();
  if (!String(input?.name ?? "").trim() || !String(input?.executable ?? "").trim()) {
    return { ok: false, error: "Runner name and executable are required.", store: base };
  }
  const record = normalizeRunnerRecord({
    ...input,
    origin: RUNNER_ORIGINS.MANUALLY_CREATED,
  });
  const now = new Date().toISOString();
  return {
    ok: true,
    runner: record,
    store: {
      ...base,
      updatedAt: now,
      runners: [record, ...(base.runners ?? [])],
    },
  };
}

export function updateRunner(store, runnerId, patch) {
  const base = store ?? createDefaultRunnersStore();
  const list = base.runners ?? [];
  const idx = list.findIndex((r) => r.runner_id === runnerId);
  if (idx < 0) return { ok: false, error: `Runner ${runnerId} not found.`, store: base };

  const prev = list[idx];
  const nextOrigin =
    prev.origin === RUNNER_ORIGINS.AUTO_DETECTED
      ? RUNNER_ORIGINS.CUSTOMIZED
      : prev.origin;
  const now = new Date().toISOString();
  const updated = normalizeRunnerRecord({
    ...prev,
    ...patch,
    runner_id: prev.runner_id,
    origin: patch?.origin ?? nextOrigin,
    created_at: prev.created_at,
    updated_at: now,
  });

  return {
    ok: true,
    runner: updated,
    store: {
      ...base,
      updatedAt: now,
      runners: list.map((r, i) => (i === idx ? updated : r)),
    },
  };
}

export function duplicateRunner(store, runnerId) {
  const base = store ?? createDefaultRunnersStore();
  const target = (base.runners ?? []).find((r) => r.runner_id === runnerId);
  if (!target) return { ok: false, error: `Runner ${runnerId} not found.`, store: base };
  const now = new Date().toISOString();
  const copy = normalizeRunnerRecord({
    ...target,
    runner_id: createRunnerId(),
    name: `${target.name} (Copy)`,
    origin: RUNNER_ORIGINS.MANUALLY_CREATED,
    detected_signature: null,
    created_at: now,
    updated_at: now,
  });
  return {
    ok: true,
    runner: copy,
    store: {
      ...base,
      updatedAt: now,
      runners: [copy, ...(base.runners ?? [])],
    },
  };
}

export function deleteRunner(store, runnerId) {
  const base = store ?? createDefaultRunnersStore();
  const list = base.runners ?? [];
  if (!list.some((r) => r.runner_id === runnerId)) {
    return { ok: false, error: `Runner ${runnerId} not found.`, store: base };
  }
  const now = new Date().toISOString();
  return {
    ok: true,
    store: {
      ...base,
      updatedAt: now,
      runners: list
        .filter((r) => r.runner_id !== runnerId)
        .map((r) => ({
          ...r,
          depends_on: (r.depends_on ?? []).filter((d) => d !== runnerId),
        })),
    },
  };
}

export function toggleRunnerEnabled(store, runnerId, enabled = null) {
  const base = store ?? createDefaultRunnersStore();
  const target = (base.runners ?? []).find((r) => r.runner_id === runnerId);
  if (!target) return { ok: false, error: `Runner ${runnerId} not found.`, store: base };
  const nextEnabled = typeof enabled === "boolean" ? enabled : !target.enabled;
  const now = new Date().toISOString();
  const updated = { ...target, enabled: nextEnabled, updated_at: now };
  return {
    ok: true,
    runner: updated,
    store: {
      ...base,
      updatedAt: now,
      runners: (base.runners ?? []).map((r) => (r.runner_id === runnerId ? updated : r)),
    },
  };
}

// ---------------------------------------------------------------------------
// Multi-Component Topological Startup Order
// ---------------------------------------------------------------------------

export function resolveStartupOrder(runners = [], selectedIds = null) {
  const byId = new Map((runners ?? []).map((r) => [r.runner_id, r]));
  const seeds = Array.isArray(selectedIds)
    ? selectedIds.filter((id) => byId.has(id))
    : (runners ?? []).filter((r) => r.enabled).map((r) => r.runner_id);

  // Collect transitive closure of dependencies
  const needed = new Set();
  const stack = [...seeds];
  while (stack.length > 0) {
    const id = stack.pop();
    if (needed.has(id)) continue;
    const r = byId.get(id);
    if (!r) continue;
    needed.add(id);
    for (const dep of r.depends_on ?? []) {
      if (byId.has(dep) && !needed.has(dep)) {
        stack.push(dep);
      }
    }
  }

  const ordered = [];
  const state = new Map(); // 0 = visiting, 1 = visited

  const visit = (id, trail) => {
    const st = state.get(id);
    if (st === 1) return { ok: true };
    if (st === 0) {
      const idx = trail.indexOf(id);
      return { ok: false, cycle: [...trail.slice(idx), id] };
    }
    state.set(id, 0);
    const r = byId.get(id);
    for (const dep of r?.depends_on ?? []) {
      if (!needed.has(dep)) continue;
      const res = visit(dep, [...trail, id]);
      if (!res.ok) return res;
    }
    state.set(id, 1);
    ordered.push(r);
    return { ok: true };
  };

  for (const id of needed) {
    const res = visit(id, []);
    if (!res.ok) {
      return {
        ok: false,
        error: `Dependency cycle detected: ${res.cycle.join(" -> ")}`,
        cycle: res.cycle,
        ordered: [],
        orderIds: [],
      };
    }
  }

  return {
    ok: true,
    ordered,
    orderIds: ordered.map((r) => r.runner_id),
  };
}

// ---------------------------------------------------------------------------
// Security Validation
// ---------------------------------------------------------------------------

export function validateRunnerConfig(runner, workspace = null, securityPolicy = {}) {
  const errors = [];
  const warnings = [];
  if (!runner || typeof runner !== "object") {
    return { ok: false, valid: false, requiresApproval: false, errors: ["Runner config is required."], warnings };
  }

  const exe = String(runner.executable ?? "").trim();
  const args = Array.isArray(runner.args) ? runner.args.map(String) : [];
  if (!exe) {
    errors.push("Executable is required.");
  } else if (/[;&|`$<>]/.test(exe)) {
    errors.push("Executable must not contain shell metacharacters.");
  }

  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(exe) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(String(runner.working_dir ?? ""))) {
    errors.push("Path traversal (..) is not allowed in executable or working directory.");
  }
  for (const a of args) {
    if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(a)) {
      errors.push(`Path traversal (..) is not allowed in argument: ${a}`);
    }
  }

  const effectiveWorkingDir = String(runner.working_dir ?? "").trim() || String(workspace?.root_dir ?? "").trim();
  if (workspace) {
    if (!effectiveWorkingDir || !isPathWithinWorkspace(effectiveWorkingDir, workspace)) {
      errors.push("Working directory is missing or outside active workspace boundaries.");
    }
  } else if (!effectiveWorkingDir) {
    errors.push("Working directory is required.");
  }

  const fullCmd = `${exe} ${args.join(" ")}`.trim();
  const riskClassification = classifyCommandRisk(fullCmd, {
    workspaceRoot: workspace?.root_dir ?? null,
    executionPath: "itcc_controlled",
  });

  // Inspect args for shell metacharacters / subshell patterns
  for (const a of args) {
    if (/[;&|`$<>]|\$\(|\$\{/.test(a)) {
      const msg = `Argument contains shell metacharacters or subshell syntax: ${a}`;
      warnings.push(msg);
      riskClassification.reasons = [...(riskClassification.reasons ?? []), msg];
      if (riskClassification.risk_level === "low" || riskClassification.risk_level === "medium") {
        riskClassification.risk_level = "high";
      }
      riskClassification.requires_approval = true;
    }
  }

  // Enforce securityPolicy.restricted_commands
  const restrictedList = Array.isArray(securityPolicy?.restricted_commands)
    ? securityPolicy.restricted_commands
    : [];
  const fullCmdLower = fullCmd.toLowerCase();
  const exeLower = exe.toLowerCase();
  for (const rawRestricted of restrictedList) {
    const pat = String(rawRestricted ?? "").trim().toLowerCase();
    if (!pat) continue;
    if (exeLower === pat || fullCmdLower.includes(pat)) {
      const msg = `Command matches restricted security policy pattern: ${rawRestricted}`;
      errors.push(msg);
      riskClassification.reasons = [...(riskClassification.reasons ?? []), msg];
      if (riskClassification.risk_level === "low" || riskClassification.risk_level === "medium") {
        riskClassification.risk_level = "high";
      }
      riskClassification.requires_approval = true;
    }
  }

  if (riskClassification.risk_level === "critical") {
    errors.push(...riskClassification.reasons);
  } else if (riskClassification.risk_level === "high") {
    if (securityPolicy?.blockHighRisk) {
      errors.push(...riskClassification.reasons);
    } else {
      warnings.push(...riskClassification.reasons);
    }
  }

  return {
    ok: errors.length === 0,
    valid: errors.length === 0,
    requiresApproval: riskClassification.requires_approval,
    riskClassification,
    errors,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Executable Deliverables Integration
// ---------------------------------------------------------------------------

export function isExecutableDeliverable(deliverable) {
  const target = String(deliverable?.file_path ?? deliverable?.file_name ?? "").trim().toLowerCase();
  if (!target) return false;
  for (const ext of EXECUTABLE_DELIVERABLE_EXTS) {
    if (target.endsWith(ext)) return true;
  }
  return false;
}

export function buildDeliverableRunnerSpec(deliverable, workspace = null) {
  if (!isExecutableDeliverable(deliverable)) {
    return { ok: false, error: "Deliverable is not an executable artifact." };
  }
  const filePath = String(deliverable.file_path ?? deliverable.file_name).trim();
  const lower = filePath.toLowerCase();
  const workingDir = dirOf(filePath) || workspace?.root_dir || ".";

  let executable = filePath;
  let args = [];
  let projectType = "custom";

  if (lower.endsWith(".jar")) {
    executable = "java";
    args = ["-jar", filePath];
    projectType = "java";
  } else if (lower.endsWith(".py")) {
    executable = "python";
    args = [filePath];
    projectType = "python";
  } else if (lower.endsWith(".mjs") || lower.endsWith(".js")) {
    executable = "node";
    args = [filePath];
    projectType = "node";
  } else if (lower.endsWith(".ps1")) {
    executable = "pwsh";
    args = ["-File", filePath];
    projectType = "desktop";
  } else if (lower.endsWith(".sh")) {
    executable = "sh";
    args = [filePath];
    projectType = "custom";
  } else if (lower.endsWith(".exe") || lower.endsWith(".bat") || lower.endsWith(".cmd")) {
    executable = filePath;
    args = [];
    projectType = "desktop";
  }

  const runnerSpec = normalizeRunnerRecord({
    name: `Run ${deliverable.file_name || filePath.split(/[\\/]/).pop()}`,
    workspace_id: deliverable.workspace_id ?? workspace?.workspace_id ?? null,
    project_id: deliverable.project_id ?? workspace?.name ?? null,
    component_id: deliverable.component_id ?? null,
    project_type: projectType,
    executable,
    args,
    working_dir: workingDir,
    origin: RUNNER_ORIGINS.MANUALLY_CREATED,
    service_kind: RUNNER_SERVICE_KINDS.ONE_SHOT,
    source_file: filePath,
  });

  return { ok: true, runnerSpec };
}
