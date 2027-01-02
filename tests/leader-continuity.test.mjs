import test from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultMemoryStore,
  createMemoryRecord,
  sanitizeTerminalExcerpt,
  saveLeaderContinuitySnapshot,
  buildLeaderStartupMemoryContext,
} from "../mods/itcc/memory-service.js";
import { buildRoleBootstrapPrompt, startAgentSession } from "../mods/itcc/runtime.js";

test("sanitizeTerminalExcerpt strips ANSI codes, noise lines, and redacts secrets", () => {
  const raw = [
    "\x1b[32m──────────\x1b[0m",
    "\x1b[1mWorking on ITCC-003\x1b[0m",
    "OPENAI_API_KEY=sk-1234567890abcdefghijklmnop",
    "Tests passed 80/80",
  ].join("\n");

  const out = sanitizeTerminalExcerpt(raw, 400);
  assert.doesNotMatch(out, /\x1b\[/);
  assert.doesNotMatch(out, /──────────/);
  assert.doesNotMatch(out, /sk-1234567890/);
  assert.match(out, /Working on ITCC-003/);
  assert.match(out, /Tests passed 80\/80/);
});

test("saveLeaderContinuitySnapshot upserts workspace snapshot across stop, restart, and agent switch", () => {
  let store = createDefaultMemoryStore();
  const tasks = [
    {
      task_id: "ITCC-010",
      project_id: "it-command-center",
      title: "Add Leader Memory",
      status: "in_progress",
      assigned_agent: "it-command-center-programmer",
    },
    {
      task_id: "OTHER-001",
      project_id: "other-project",
      title: "Should Not Leak",
      status: "in_progress",
      assigned_agent: "other-programmer",
    },
  ];
  const activities = [
    {
      project_id: "it-command-center",
      event_type: "task_assigned",
      description: "Assigned ITCC-010 to programmer",
    },
    {
      project_id: "other-project",
      event_type: "task_assigned",
      description: "Assigned OTHER-001",
    },
  ];

  const first = saveLeaderContinuitySnapshot(store, {
    workspaceId: "ws-itcc",
    projectId: "it-command-center",
    previousRole: { id: "it-command-center-tech-leader", provider: "agy", model: "default", sessionId: "t3j" },
    reason: "stopped",
    tasks,
    activities,
    liveWorkers: [{ roleId: "it-command-center-programmer", sessionId: "t2w", status: "working" }],
    terminalExcerpt: "Delegated ITCC-010 to t2w",
  });
  assert.equal(first.ok, true);
  assert.equal(first.store.records.length, 1);
  assert.match(first.record.content, /reason: stopped/);
  assert.match(first.record.content, /ITCC-010/);
  assert.doesNotMatch(first.record.content, /OTHER-001/);

  const second = saveLeaderContinuitySnapshot(first.store, {
    workspaceId: "ws-itcc",
    projectId: "it-command-center",
    previousRole: { id: "it-command-center-tech-leader", provider: "claude", model: "sonnet", sessionId: "t3k" },
    reason: "agent_switched",
    tasks,
    activities,
    liveWorkers: [],
    terminalExcerpt: "Switched provider to claude",
  });
  assert.equal(second.ok, true);
  assert.equal(second.updated, true);
  assert.equal(second.store.records.length, 1);
  assert.match(second.record.content, /reason: agent_switched/);
  assert.match(second.record.content, /claude\/sonnet/);
});

test("buildLeaderStartupMemoryContext combines persisted memory and live workspace state within budget", () => {
  let store = createDefaultMemoryStore();
  store = createMemoryRecord(store, {
    scope: "workspace",
    workspace_id: "ws-itcc",
    category: "decision",
    title: "Use Workspace Continuity",
    content: "Persist leader continuity in memory.v1.json.",
  }).store;
  store = saveLeaderContinuitySnapshot(store, {
    workspaceId: "ws-itcc",
    projectId: "it-command-center",
    previousRole: { id: "it-command-center-tech-leader", provider: "agy", model: "default", sessionId: "t3j" },
    reason: "restarted",
    tasks: [
      {
        task_id: "ITCC-011",
        project_id: "it-command-center",
        title: "Verify Restart Memory",
        status: "awaiting_review",
        assigned_agent: "it-command-center-programmer",
      },
    ],
    activities: [],
    liveWorkers: [{ roleId: "it-command-center-qa-tester", sessionId: "t2x", status: "idle" }],
  }).store;

  const ctx = buildLeaderStartupMemoryContext({
    memoryStore: store,
    workspace: { workspace_id: "ws-itcc", name: "it-command-center" },
    role: { id: "it-command-center-tech-leader" },
    tasks: [
      {
        task_id: "ITCC-011",
        project_id: "it-command-center",
        title: "Verify Restart Memory",
        status: "awaiting_review",
        assigned_agent: "it-command-center-programmer",
      },
    ],
    activities: [],
    liveWorkers: [{ roleId: "it-command-center-qa-tester", sessionId: "t2x", status: "idle" }],
    maxChars: 3200,
  });

  assert.match(ctx.text, /Use Workspace Continuity/);
  assert.match(ctx.text, /Leader Continuity Snapshot/);
  assert.match(ctx.text, /\[LIVE WORKSPACE STATE \| project:it-command-center\]/);
  assert.match(ctx.text, /ITCC-011\[awaiting_review/);
  assert.match(ctx.text, /it-command-center-qa-tester:t2x/);
  assert.ok(ctx.budgetUsed <= 3200);
});

test("buildRoleBootstrapPrompt and startAgentSession inject memoryContext for leader startup", async () => {
  const prompt = buildRoleBootstrapPrompt({
    roleCfg: { id: "tech-leader", name: "Tech Leader", enabled: true },
    projectId: "it-command-center",
    workspaceId: "ws-itcc",
    memoryContext: "Previous decision: keep caveman mode.",
  });
  assert.match(prompt, /\[ITCC PREVIOUS MEMORY & WORKSPACE CONTINUITY\]/);
  assert.match(prompt, /Previous decision: keep caveman mode\./);

  const res = await startAgentSession({
    roleCfg: {
      id: "tech-leader",
      name: "Tech Leader",
      provider: "custom",
      command: "custom-agent",
      args: [],
      enabled: true,
    },
    projectId: "it-command-center",
    workspaceId: "ws-itcc",
    memoryContext: "Restored task ITCC-011.",
    execFn: async () => ({ code: 0, stdout: "C:\\bin\\custom-agent.exe\n" }),
    hcFn: async () => ({ code: 0, stdout: JSON.stringify({ address: "t99" }) }),
  });

  assert.equal(res.ok, true);
  assert.equal(res.bootstrapDeliveredViaFlag, false);
  assert.match(res.bootstrapPrompt, /\[ITCC PREVIOUS MEMORY & WORKSPACE CONTINUITY\]/);
  assert.match(res.bootstrapPrompt, /Restored task ITCC-011\./);
});
