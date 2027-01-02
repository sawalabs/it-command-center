// Acceptance Tests — Project Runner Core Service, Auto Detection, Port Detection & Persistence (ITCC-017).
import test from "node:test";
import assert from "node:assert/strict";

import { createDefaultRunnersStore, migrateRunnersStore } from "../mods/itcc/storage.js";
import {
  RUNNER_ORIGINS,
  RUNNER_SERVICE_KINDS,
  RUNNER_STATUSES,
  createDefaultRunnerRuntime,
  appendRunnerLog,
  normalizeRunnerRecord,
  detectWorkspaceRunners,
  mergeDetectedRunners,
  resetRunnerToDetected,
  createManualRunner,
  updateRunner,
  duplicateRunner,
  deleteRunner,
  toggleRunnerEnabled,
  resolveStartupOrder,
  extractPortFromConfig,
  extractPortFromOutput,
  parseListeningPortsOutput,
  detectPortConflict,
  validateRunnerConfig,
  isExecutableDeliverable,
  buildDeliverableRunnerSpec,
} from "../mods/itcc/project-runner-service.js";

test("Persistence & sanitization: runners store migration, env secret stripping, and log redaction", () => {
  const def = createDefaultRunnersStore();
  assert.deepEqual(def.runners, []);
  assert.deepEqual(def.runtime, {});

  const migrated = migrateRunnersStore({ runners: [{ runner_id: "r1", name: "API" }], runtime: { r1: { status: "running" } } });
  assert.equal(migrated.runners.length, 1);
  assert.equal(migrated.runtime.r1.status, "running");

  const norm = normalizeRunnerRecord({
    name: "Backend",
    executable: "node",
    args: ["server.js"],
    env: {
      PORT: "3000",
      OPENAI_API_KEY: "sk-1234567890abcdef1234567890",
      DB_PASS: "$DB_PASS",
    },
  });
  assert.equal(norm.env.PORT, "3000");
  assert.equal(norm.env.OPENAI_API_KEY, undefined);
  assert.equal(norm.env.DB_PASS, "$DB_PASS");

  let rt = createDefaultRunnerRuntime();
  rt = appendRunnerLog(rt, { stream: "stdout", text: "Started with token=ghp_123456789012345678901234567890123456" });
  assert.equal(rt.logs.length, 1);
  assert.equal(rt.logs[0].text.includes("ghp_123456789012345678901234567890123456"), false);
});

test("Auto detection: detects multi-stack projects, uses right package manager, and excludes build/vendor dirs", () => {
  const workspace = {
    workspace_id: "ws-poly",
    name: "poly",
    root_dir: "D:\\repo",
    components: [
      {
        component_id: "cmp-worker",
        name: "Worker",
        type: "backend",
        working_dir: "D:\\repo\\worker",
        run_command: "node worker.js --port 4100",
      },
    ],
  };

  const files = {
    "frontend/package.json": JSON.stringify({
      name: "web",
      dependencies: { react: "^18.0.0", vite: "^5.0.0" },
      scripts: { dev: "vite --port 5173", build: "vite build" },
    }),
    "frontend/pnpm-lock.yaml": "lockfileVersion: '9.0'",
    "node_modules/bad-pkg/package.json": JSON.stringify({ name: "bad", scripts: { dev: "evil" } }),
    "target/debug/package.json": JSON.stringify({ name: "ignored", scripts: { start: "x" } }),
    "compose.yaml": "services:\n  api:\n    ports:\n      - \"8080:80\"",
    "android/build.gradle.kts": "plugins { id(\"com.android.application\") }",
    "android/gradlew.bat": "@echo off",
    "java-svc/pom.xml": "<project><dependencies><dependency>spring-boot-starter-web</dependency></dependencies></project>",
    "py-api/pyproject.toml": "[project]\nname = \"api\"\ndependencies = [\"fastapi\", \"uvicorn\", \"pytest\"]\n[project.scripts]\nserve = \"api.main:run\"",
    "rust-svc/Cargo.toml": "[package]\nname = \"svc\"\n[dependencies]\naxum = \"0.7\"",
    "go-svc/go.mod": "module example.com/svc\ngo 1.22",
    "dotnet-svc/App.csproj": "<Project Sdk=\"Microsoft.NET.Sdk.Web\"></Project>",
    ".vscode/launch.json": "// comment\n{\"configurations\":[{\"name\":\"Debug API\",\"runtimeExecutable\":\"node\",\"program\":\"api.js\"}]}",
  };

  const detected = detectWorkspaceRunners({ workspace, files });
  assert.equal(detected.some((r) => r.name.includes("bad")), false);
  assert.equal(detected.some((r) => r.name.includes("ignored")), false);

  const viteDev = detected.find((r) => r.name === "web: dev");
  assert.ok(viteDev);
  assert.equal(viteDev.executable, "pnpm");
  assert.deepEqual(viteDev.args, ["dev"]);
  assert.equal(viteDev.project_type, "frontend");
  assert.equal(viteDev.expected_port, 5173);
  assert.equal(viteDev.service_kind, RUNNER_SERVICE_KINDS.SERVICE);

  const compose = detected.find((r) => r.project_type === "docker");
  assert.ok(compose);
  assert.equal(compose.executable, "docker");
  assert.equal(compose.expected_port, 8080);

  const android = detected.find((r) => r.project_type === "android" && r.args.includes("assembleDebug"));
  assert.ok(android);
  assert.equal(android.executable, "gradlew.bat");

  assert.ok(detected.some((r) => r.executable === "mvn" && r.args.includes("spring-boot:run")));
  assert.ok(detected.some((r) => r.project_type === "python" && r.args.includes("uvicorn")));
  assert.ok(detected.some((r) => r.project_type === "rust" && r.executable === "cargo"));
  assert.ok(detected.some((r) => r.project_type === "go" && r.executable === "go"));
  assert.ok(detected.some((r) => r.project_type === "dotnet" && r.executable === "dotnet"));
  assert.ok(detected.some((r) => r.name === "Debug API" && r.executable === "node"));
  assert.ok(detected.some((r) => r.component_id === "cmp-worker" && r.executable === "node"));
});

test("Merge/rescan, CRUD, and resetRunnerToDetected preserve customized & manual runners", () => {
  const detected1 = detectWorkspaceRunners({
    workspace: { workspace_id: "ws-1", name: "ws", root_dir: "D:\\app" },
    files: { "package.json": JSON.stringify({ name: "app", scripts: { dev: "node index.js" } }) },
  });
  let store = createDefaultRunnersStore();
  store.runners = detected1;

  // Customize auto_detected runner -> origin becomes customized
  const upd = updateRunner(store, detected1[0].runner_id, { args: ["run", "dev", "--", "--port", "3001"] });
  assert.equal(upd.ok, true);
  assert.equal(upd.runner.origin, RUNNER_ORIGINS.CUSTOMIZED);
  store = upd.store;

  // Add manual runner
  const man = createManualRunner(store, { name: "Manual DB", executable: "sqlite3", args: ["app.db"] });
  assert.equal(man.ok, true);
  store = man.store;

  // Rescan with updated package.json -> customized & manual are NOT overwritten
  const detected2 = detectWorkspaceRunners({
    workspace: { workspace_id: "ws-1", name: "ws", root_dir: "D:\\app" },
    files: {
      "package.json": JSON.stringify({
        name: "app",
        scripts: { dev: "node index.js", test: "node --test" },
      }),
    },
  });
  const merged = mergeDetectedRunners(store.runners, detected2);
  assert.equal(merged.length, 3, "Should contain customized dev, manual DB, and new test runner without duplicating dev");
  assert.equal(merged.filter((r) => r.name === "app: dev").length, 1);
  const keptCustom = merged.find((r) => r.runner_id === upd.runner.runner_id);
  assert.equal(keptCustom.origin, RUNNER_ORIGINS.CUSTOMIZED);
  assert.deepEqual(keptCustom.args, ["run", "dev", "--", "--port", "3001"]);
  assert.ok(merged.some((r) => r.runner_id === man.runner.runner_id));
  assert.ok(merged.some((r) => r.name === "app: test"));

  // Reset customized runner back to detected spec
  const reset = resetRunnerToDetected(keptCustom, detected2[0]);
  assert.equal(reset.origin, RUNNER_ORIGINS.AUTO_DETECTED);
  assert.deepEqual(reset.args, ["run", "dev"]);

  // Duplicate, toggle, delete
  const dup = duplicateRunner(store, man.runner.runner_id);
  assert.equal(dup.ok, true);
  const tog = toggleRunnerEnabled(dup.store, dup.runner.runner_id, false);
  assert.equal(tog.runner.enabled, false);
  const del = deleteRunner(tog.store, dup.runner.runner_id);
  assert.equal(del.ok, true);
});

test("Multi-component topological sort resolves dependencies and detects cycles", () => {
  const db = normalizeRunnerRecord({ runner_id: "db", name: "DB", executable: "docker" });
  const api = normalizeRunnerRecord({ runner_id: "api", name: "API", executable: "node", depends_on: ["db"] });
  const web = normalizeRunnerRecord({ runner_id: "web", name: "Web", executable: "pnpm", depends_on: ["api"] });

  const order = resolveStartupOrder([web, api, db], ["web"]);
  assert.equal(order.ok, true);
  assert.deepEqual(order.orderIds, ["db", "api", "web"]);

  const cycA = normalizeRunnerRecord({ runner_id: "a", name: "A", executable: "node", depends_on: ["b"] });
  const cycB = normalizeRunnerRecord({ runner_id: "b", name: "B", executable: "node", depends_on: ["a"] });
  const cyc = resolveStartupOrder([cycA, cycB], ["a"]);
  assert.equal(cyc.ok, false);
  assert.match(cyc.error, /cycle/i);
});

test("Port detection & conflict analysis", () => {
  assert.equal(extractPortFromConfig("PORT=4000 node app.js"), 4000);
  assert.equal(extractPortFromOutput("Server listening on http://127.0.0.1:5173/"), 5173);

  const netstat = [
    "  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       1234",
    "  TCP    127.0.0.1:5432         0.0.0.0:0              LISTENING       5678",
  ].join("\n");
  const parsed = parseListeningPortsOutput(netstat);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].port, 3000);
  assert.equal(parsed[0].pid, 1234);

  assert.equal(detectPortConflict(3000, parsed, 1234).status, "listening_owned");
  assert.equal(detectPortConflict(3000, parsed, 9999).conflict, true);
  assert.equal(detectPortConflict(8080, parsed, 9999).status, "free");
});

test("Security validation & executable deliverable runner generation", () => {
  const ws = { workspace_id: "ws-1", name: "ws", root_dir: "D:\\repo" };

  assert.equal(
    validateRunnerConfig({ executable: "node", args: ["app.js"], working_dir: "D:\\repo\\api" }, ws).ok,
    true,
  );
  assert.equal(
    validateRunnerConfig({ executable: "node; rm -rf /", args: [], working_dir: "D:\\repo" }, ws).ok,
    false,
  );
  assert.equal(
    validateRunnerConfig({ executable: "node", args: ["../../etc/passwd"], working_dir: "D:\\repo" }, ws).ok,
    false,
  );
  assert.equal(
    validateRunnerConfig({ executable: "node", args: ["app.js"], working_dir: "C:\\Windows\\System32" }, ws).ok,
    false,
  );

  assert.equal(isExecutableDeliverable({ file_path: "dist/app.jar" }), true);
  assert.equal(isExecutableDeliverable({ file_path: "docs/report.md" }), false);

  const jarSpec = buildDeliverableRunnerSpec({ file_path: "D:\\repo\\dist\\app.jar", file_name: "app.jar" }, ws);
  assert.equal(jarSpec.ok, true);
  assert.equal(jarSpec.runnerSpec.executable, "java");
  assert.deepEqual(jarSpec.runnerSpec.args, ["-jar", "D:\\repo\\dist\\app.jar"]);
  assert.equal(jarSpec.runnerSpec.service_kind, RUNNER_SERVICE_KINDS.ONE_SHOT);
});

test("ITCC-020 — validateRunnerConfig enforces restricted_commands, args metacharacters, and empty working_dir boundary", () => {
  const ws = { workspace_id: "ws-1", name: "ws", root_dir: "D:\\repo" };

  // 1. restricted_commands blocks and requires approval
  const restrictedRes = validateRunnerConfig(
    { executable: "powershell", args: ["-Command", "Get-Process"], working_dir: "D:\\repo" },
    ws,
    { restricted_commands: ["powershell"] },
  );
  assert.equal(restrictedRes.ok, false);
  assert.equal(restrictedRes.requiresApproval, true);
  assert.equal(restrictedRes.riskClassification.risk_level, "high");

  // 2. Shell metacharacters / subshell syntax in args elevate risk & require approval
  const metaArgsRes = validateRunnerConfig(
    { executable: "node", args: ["app.js; whoami", "$(id)"], working_dir: "D:\\repo" },
    ws,
  );
  assert.equal(metaArgsRes.requiresApproval, true);
  assert.equal(metaArgsRes.riskClassification.risk_level, "high");
  assert.ok(metaArgsRes.warnings.some((w) => /shell metacharacters/i.test(w)));

  // 3. Empty working_dir fails when workspace has no root_dir, and resolves to workspace.root_dir when present
  const noRootRes = validateRunnerConfig(
    { executable: "node", args: ["app.js"], working_dir: "" },
    { workspace_id: "ws-empty", name: "empty", root_dir: "" },
  );
  assert.equal(noRootRes.ok, false);

  const validDefaultRootRes = validateRunnerConfig(
    { executable: "node", args: ["app.js"], working_dir: "" },
    ws,
  );
  assert.equal(validDefaultRootRes.ok, true);
});
