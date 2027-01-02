import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { launchAllScopedAgents, stopAllScopedAgents } from "../mods/itcc/runtime.js";

test("launchAllScopedAgents starts only enabled, non-archived, offline scoped roles", async () => {
  const launched = [];
  const roles = [
    { id: "ws-tech-leader", name: "Tech Leader", enabled: true, archived: false },
    { id: "ws-programmer", name: "Programmer", enabled: true, archived: false },
    { id: "ws-qa", name: "QA Tester", enabled: false, archived: false },
    { id: "ws-old", name: "Archived Role", enabled: true, archived: true },
  ];
  const runtime = {
    "ws-tech-leader": { sessionId: "t1", status: "working" },
    "ws-programmer": { sessionId: null, status: "offline" },
  };

  const res = await launchAllScopedAgents({
    roles,
    runtime,
    launchFn: async (roleId) => {
      launched.push(roleId);
      return { ok: true, sessionId: `sess-${roleId}` };
    },
  });

  assert.equal(res.ok, true);
  assert.deepEqual(launched, ["ws-programmer"]);
  assert.equal(res.started.length, 1);
  assert.equal(res.started[0].roleId, "ws-programmer");
  assert.equal(res.started[0].sessionId, "sess-ws-programmer");
  assert.deepEqual(res.skipped, ["ws-tech-leader", "ws-qa", "ws-old"]);
  assert.deepEqual(res.failed, []);
  assert.match(res.summary, /Started 1 scoped agent\(s\)/);
});

test("launchAllScopedAgents continues on individual role failure and reports summary", async () => {
  const roles = [
    { id: "ws-a", name: "Agent A", enabled: true, archived: false },
    { id: "ws-b", name: "Agent B", enabled: true, archived: false },
  ];

  const res = await launchAllScopedAgents({
    roles,
    runtime: {},
    launchFn: async (roleId) => {
      if (roleId === "ws-a") return { ok: false, error: "Provider offline" };
      return { ok: true, sessionId: "t99" };
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.started.length, 1);
  assert.equal(res.started[0].roleId, "ws-b");
  assert.equal(res.failed.length, 1);
  assert.equal(res.failed[0].roleId, "ws-a");
  assert.equal(res.failed[0].error, "Provider offline");
  assert.match(res.summary, /Started 1 scoped agent\(s\), 1 failed\./);
});

test("launchAllScopedAgents handles empty scoped role list", async () => {
  const res = await launchAllScopedAgents({
    roles: [],
    runtime: {},
    launchFn: async () => ({ ok: true, sessionId: "never" }),
  });

  assert.equal(res.ok, true);
  assert.deepEqual(res.started, []);
  assert.deepEqual(res.skipped, []);
  assert.deepEqual(res.failed, []);
  assert.equal(res.summary, "No enabled scoped agents to start.");
});

test("renderAgentsView wires btn-start-all-agents to launchAllRolesAction", () => {
  const mainSrc = fs.readFileSync(path.resolve("mods/itcc/main.js"), "utf8");
  const ctrlSrc = fs.readFileSync(path.resolve("mods/itcc/controller.js"), "utf8");
  assert.match(mainSrc, /launchAllRolesAction/);
  assert.match(mainSrc, /btn-start-all-agents/);
  assert.match(mainSrc, /\[ START ALL \]/);
  assert.match(mainSrc, /stopAllRolesAction/);
  assert.match(mainSrc, /btn-stop-all-agents/);
  assert.match(mainSrc, /\[ STOP ALL \]/);
  assert.match(ctrlSrc, /launchAllScopedAgents/);
  assert.match(ctrlSrc, /stopAllScopedAgents/);
});

test("stopAllScopedAgents stops only running, non-archived scoped roles and tracks confirmation", async () => {
  const calls = [];
  const roles = [
    { id: "ws-tech-leader", name: "Tech Leader", enabled: true, archived: false },
    { id: "ws-programmer", name: "Programmer", enabled: true, archived: false },
    { id: "ws-qa", name: "QA Tester", enabled: false, archived: false },
    { id: "ws-old", name: "Archived Role", enabled: true, archived: true },
  ];
  const runtime = {
    "ws-tech-leader": { sessionId: "t1", status: "working" },
    "ws-programmer": { sessionId: "t2", status: "idle" },
    "ws-qa": { sessionId: null, status: "offline" },
    "ws-old": { sessionId: "t9", status: "idle" },
  };

  const res = await stopAllScopedAgents({
    roles,
    runtime,
    confirmed: false,
    stopFn: async (roleId, confirmed) => {
      calls.push({ roleId, confirmed });
      if (roleId === "ws-tech-leader" && !confirmed) {
        return { ok: false, needsConfirmation: true };
      }
      return { ok: true, sessionId: runtime[roleId].sessionId };
    },
  });

  assert.equal(res.ok, false);
  assert.deepEqual(calls, [
    { roleId: "ws-tech-leader", confirmed: false },
    { roleId: "ws-programmer", confirmed: false },
  ]);
  assert.equal(res.stopped.length, 1);
  assert.equal(res.stopped[0].roleId, "ws-programmer");
  assert.deepEqual(res.needsConfirmation, ["ws-tech-leader"]);
  assert.deepEqual(res.skipped, ["ws-qa", "ws-old"]);
  assert.match(res.summary, /Stopped 1 scoped agent\(s\), 1 active/);
});
