import test from "node:test";
import assert from "node:assert/strict";
import { buildRoleBootstrapPrompt, matchTerminalRole, startAgentSession } from "../mods/itcc/runtime.js";
import { buildCompletionRelayMessage } from "../mods/itcc/comms.js";

test("buildRoleBootstrapPrompt includes resolved ITCC Kanban paths and workspace scoping", () => {
  const prompt = buildRoleBootstrapPrompt({
    roleCfg: {
      id: "tech-leader",
      name: "Tech Leader",
      instructions: "Coordinate tasks.",
    },
    projectId: "ktp-reader-z90",
    workspaceId: "ws-ktp-reader-z90-5brj",
    workspaceName: "ktp-reader-z90",
    teamRoles: [
      { id: "tech-leader", name: "Tech Leader", enabled: true, archived: false },
      { id: "qa-reviewer", name: "QA Reviewer", enabled: true, archived: false },
    ],
    dataDir: "C:\\Users\\Iman\\.config\\herdr-app\\data\\itcc\\",
  });

  assert.match(prompt, /\[ITCC AGENT CONTEXT/);
  assert.match(prompt, /C:\\Users\\Iman\\\.config\\herdr-app\\data\\itcc\\tasks\.v1\.json/);
  assert.match(prompt, /C:\\Users\\Iman\\\.config\\herdr-app\\data\\itcc\\config\.v1\.json/);
  assert.match(prompt, /C:\\Users\\Iman\\\.config\\herdr-app\\data\\itcc\\workspaces\.v1\.json/);
  assert.match(prompt, /project_id == "ktp-reader-z90"/);
  assert.match(prompt, /teamsByProject\["ktp-reader-z90"\]/);
  assert.match(prompt, /read_file\/edit_file/);
});

test("buildRoleBootstrapPrompt falls back to ~/.config/herdr-app/data/itcc when dataDir is omitted", () => {
  const prompt = buildRoleBootstrapPrompt({
    roleCfg: { id: "tech-leader", name: "Tech Leader" },
    projectId: "bulog-natura",
    workspaceId: "ws-bulog-natura",
  });

  assert.match(prompt, /~\/\.config\/herdr-app\/data\/itcc\/tasks\.v1\.json/);
  assert.match(prompt, /~\/\.config\/herdr-app\/data\/itcc\/config\.v1\.json/);
  assert.match(prompt, /~\/\.config\/herdr-app\/data\/itcc\/workspaces\.v1\.json/);
  assert.match(prompt, /project_id == "bulog-natura"/);
});

test("startAgentSession forwards dataDir into the interactive bootstrap prompt", async () => {
  let capturedArgs = null;
  const res = await startAgentSession({
    roleCfg: {
      id: "tech-leader",
      name: "Tech Leader",
      provider: "agy",
      command: "agy",
      args: [],
      enabled: true,
    },
    projectId: "ktp-reader-os12",
    workspaceId: "ws-ktp-reader-os12",
    workspaceName: "ktp-reader-os12",
    dataDir: "C:\\Users\\Iman\\.config\\herdr-app\\data\\itcc",
    execFn: async () => ({ code: 0, stdout: "C:\\bin\\agy.exe\n", stderr: "" }),
    hcFn: async (args) => {
      capturedArgs = args;
      return { code: 0, stdout: JSON.stringify({ address: "t99" }), stderr: "" };
    },
    platform: "windows",
  });

  assert.equal(res.ok, true);
  assert.equal(res.sessionId, "t99");
  assert.equal(res.bootstrapDeliveredViaFlag, true);
  const flagIdx = capturedArgs.indexOf("-i");
  assert.notEqual(flagIdx, -1);
  const bootstrap = capturedArgs[flagIdx + 1];
  assert.match(bootstrap, /C:\\Users\\Iman\\\.config\\herdr-app\\data\\itcc\\tasks\.v1\.json/);
  assert.match(bootstrap, /project_id == "ktp-reader-os12"/);
});

test("buildRoleBootstrapPrompt instructs non-coordinator workers to report back to prefixed coordinator session", () => {
  const prompt = buildRoleBootstrapPrompt({
    roleCfg: {
      id: "ktp-reader-os12-android-dev",
      name: "Android Developer",
      reports_to: "ktp-reader-os12-tech-leader",
      instructions: "Implement Android features.",
    },
    projectId: "ktp-reader-os12",
    workspaceId: "ws-ktp-reader-os12",
    workspaceName: "ktp-reader-os12",
    teamRoles: [
      { id: "ktp-reader-os12-tech-leader", name: "Tech Leader", enabled: true, archived: false },
      { id: "ktp-reader-os12-android-dev", name: "Android Developer", enabled: true, archived: false },
    ],
    primaryCoordinatorId: "ktp-reader-os12-tech-leader",
    coordinatorSessionId: "t12",
  });

  assert.match(prompt, /Primary Coordinator \/ Tech Leader: "Tech Leader" \(role: ktp-reader-os12-tech-leader, live session: t12\)/);
  assert.match(prompt, /hc send t12 "\[ITCC RESULT_REPORT/);
});

test("buildRoleBootstrapPrompt provides hc ls fallback when coordinator session is not live yet", () => {
  const prompt = buildRoleBootstrapPrompt({
    roleCfg: {
      id: "ws1-qa",
      name: "QA Reviewer",
      reports_to: "ws1-lead",
    },
    projectId: "ws1",
    workspaceId: "ws-ws1",
    teamRoles: [
      { id: "ws1-lead", name: "Tech Leader", enabled: true, archived: false },
      { id: "ws1-qa", name: "QA Reviewer", enabled: true, archived: false },
    ],
    primaryCoordinatorId: "ws1-lead",
    coordinatorSessionId: null,
  });

  assert.match(prompt, /CRITICAL REPORTING RULE/);
  assert.match(prompt, /labels\["itcc\.role"\] == "ws1-lead"/);
  assert.match(prompt, /hc send <coordinator_session>/);
});

test("buildRoleBootstrapPrompt omits worker report-back rule for the primary coordinator itself", () => {
  const prompt = buildRoleBootstrapPrompt({
    roleCfg: {
      id: "ws1-lead",
      name: "Tech Leader",
      reports_to: "product-owner",
    },
    projectId: "ws1",
    workspaceId: "ws-ws1",
    teamRoles: [
      { id: "ws1-lead", name: "Tech Leader", enabled: true, archived: false },
    ],
    primaryCoordinatorId: "ws1-lead",
    coordinatorSessionId: "t1",
  });

  assert.doesNotMatch(prompt, /CRITICAL REPORTING RULE/);
});

test("startAgentSession returns deferred bootstrapPrompt for custom non-agy providers", async () => {
  let capturedArgs = null;
  const res = await startAgentSession({
    roleCfg: {
      id: "ktp-reader-os12-android-dev",
      name: "Android Developer",
      provider: "custom",
      command: "omp",
      args: ["--profile", "idgroup"],
      enabled: true,
      reports_to: "ktp-reader-os12-tech-leader",
    },
    projectId: "ktp-reader-os12",
    workspaceId: "ws-ktp-reader-os12",
    workspaceName: "ktp-reader-os12",
    teamRoles: [
      { id: "ktp-reader-os12-tech-leader", name: "Tech Leader", enabled: true, archived: false },
      { id: "ktp-reader-os12-android-dev", name: "Android Developer", enabled: true, archived: false },
    ],
    primaryCoordinatorId: "ktp-reader-os12-tech-leader",
    coordinatorSessionId: "t42",
    execFn: async () => ({ code: 0, stdout: "C:\\bin\\omp.exe\n", stderr: "" }),
    hcFn: async (args) => {
      capturedArgs = args;
      return { code: 0, stdout: JSON.stringify({ address: "t55" }), stderr: "" };
    },
    platform: "windows",
  });

  assert.equal(res.ok, true);
  assert.equal(res.sessionId, "t55");
  assert.equal(res.bootstrapDeliveredViaFlag, false);
  assert.equal(capturedArgs.includes("-i"), false);
  assert.match(res.bootstrapPrompt, /\[ITCC AGENT CONTEXT/);
  assert.match(res.bootstrapPrompt, /hc send t42 "\[ITCC RESULT_REPORT/);
});

test("buildCompletionRelayMessage formats structured completion relay for coordinator", () => {
  const msg = buildCompletionRelayMessage({
    agentId: "ktp-reader-os12-android-dev",
    agentName: "Android Developer",
    sessionId: "t55",
    projectId: "ktp-reader-os12",
    taskId: "task-101",
    executionStatus: "idle",
    outputSnippet: "Build succeeded\nAll 4 tests passed.",
  });

  assert.match(msg, /^\[ITCC AGENT_COMPLETED \| agent:ktp-reader-os12-android-dev \| session:t55 \| task:task-101 \| project:ktp-reader-os12\]/);
  assert.match(msg, /Android Developer \(ktp-reader-os12-android-dev\) finished \(idle\)\./);
  assert.match(msg, /Latest output: Build succeeded All 4 tests passed\./);
});

test("matchTerminalRole maps generic tech-leader label to workspace-scoped <ws>-tech-leader", () => {
  const ws = { workspace_id: "ws-my-app", name: "My App", legacy_project_aliases: ["My App"] };
  const term = {
    address: "t12",
    state: "live",
    name: "tech-leader",
    labels: { "itcc.workspace": "ws-my-app", "itcc.role": "tech-leader" },
  };
  const matched = matchTerminalRole(term, ["my-app-tech-leader", "my-app-programmer"], ws);
  assert.equal(matched, "my-app-tech-leader");
});

test("buildRoleBootstrapPrompt includes COORDINATOR DELEGATION RULE for workspace-scoped coordinator", () => {
  const prompt = buildRoleBootstrapPrompt({
    roleCfg: {
      id: "my-app-tech-leader",
      name: "Tech Leader",
      enabled: true,
      archived: false,
      reports_to: "product-owner",
    },
    projectId: "My App",
    workspaceId: "ws-my-app",
    workspaceName: "My App",
    teamRoles: [
      { id: "my-app-tech-leader", name: "Tech Leader", enabled: true, archived: false },
      { id: "my-app-programmer", name: "Programmer", enabled: true, archived: false },
    ],
    primaryCoordinatorId: "my-app-tech-leader",
  });
  assert.match(prompt, /COORDINATOR DELEGATION RULE:/);
  assert.match(prompt, /hc send <your_session>/);
});
