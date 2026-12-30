import test from "node:test";
import assert from "node:assert/strict";
import { buildRoleBootstrapPrompt, startAgentSession } from "../mods/itcc/runtime.js";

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
  const flagIdx = capturedArgs.indexOf("-i");
  assert.notEqual(flagIdx, -1);
  const bootstrap = capturedArgs[flagIdx + 1];
  assert.match(bootstrap, /C:\\Users\\Iman\\\.config\\herdr-app\\data\\itcc\\tasks\.v1\.json/);
  assert.match(bootstrap, /project_id == "ktp-reader-os12"/);
});
