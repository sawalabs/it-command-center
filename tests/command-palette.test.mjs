import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCommandRegistry,
  searchCommands,
  fuzzyMatchScore,
  recordRecentCommand,
} from "../mods/itcc/command-palette-service.js";

test("Command Palette indexes all 10 categories and searches case-insensitively with fuzzy matching", () => {
  const registry = buildCommandRegistry({
    currentProject: "it-command-center",
    activeWorkspace: {
      workspace_id: "ws-it-command-center",
      name: "it-command-center",
      components: [{ component_id: "cmp-1", name: "Core UI", component_type: "frontend", archived: false }],
    },
    workspaces: [
      { workspace_id: "ws-it-command-center", name: "it-command-center", archived: false },
      { workspace_id: "ws-scholar", name: "scholar", archived: false },
    ],
    roles: [
      { id: "it-command-center-programmer", name: "Programmer", role: "Programmer", provider: "agy", capabilities: ["coding"] },
    ],
    tasks: [
      { task_id: "CMD-01", project_id: "it-command-center", workspace_id: "ws-it-command-center", title: "Command registry", status: "in_progress", assigned_agent: "it-command-center-programmer", archived: false },
      { task_id: "SCHO-01", project_id: "scholar", workspace_id: "ws-scholar", title: "Scholar task", status: "todo", archived: false },
    ],
    approvals: [
      { approval_id: "apr-1", project_id: "it-command-center", workspace_id: "ws-it-command-center", status: "pending", summary: "Approve npm test", requesting_agent_id: "it-command-center-programmer" },
    ],
    notes: [
      { note_id: "n-1", workspace_id: "ws-it-command-center", project_id: "it-command-center", scope: "workspace", title: "Auth idea", tags: ["auth"], archived: false },
      { note_id: "n-other", workspace_id: "ws-scholar", project_id: "scholar", scope: "workspace", title: "Secret scholar note", archived: false },
    ],
    deliverables: [
      { deliverable_id: "del-1", workspace_id: "ws-it-command-center", project_id: "it-command-center", file_name: "qol-1-report.md", category: "Markdown", status: "Draft" },
    ],
    presets: [
      { preset_id: "web-dev", name: "Web Development", roles: [{ id: "tech-leader", name: "Tech Leader" }] },
    ],
  });

  const categories = new Set(registry.map((c) => c.category));
  for (const expected of ["pages", "actions", "agents", "workspaces", "components", "tasks", "approvals", "scratchpad", "deliverables", "presets"]) {
    assert.equal(categories.has(expected), true, `Missing category ${expected}`);
  }

  // Private/other-workspace scratchpad note must not leak into current workspace registry
  assert.equal(registry.some((c) => c.id === "note:n-other"), false);

  // Search "programmer" surfaces focus, details, work history, assigned tasks, pending approvals
  const progResults = searchCommands(registry, "PROGRAMMER");
  assert.ok(progResults.some((r) => r.actionType === "focus-agent"));
  assert.ok(progResults.some((r) => r.actionType === "open-agent-detail"));
  assert.ok(progResults.some((r) => r.actionType === "filter-agent-tasks"));

  // Cross-workspace task is clearly marked
  const schoResults = searchCommands(registry, "SCHO-01");
  assert.equal(schoResults.length >= 1, true);
  assert.equal(schoResults[0].isCrossWorkspace, true);
  assert.equal(schoResults[0].workspaceName, "scholar");

  // Fuzzy match works
  assert.ok(fuzzyMatchScore("apprc", "Approval Center") > 0);

  // Recent commands appear first when query is empty
  const recent = recordRecentCommand([], "action:create-note");
  const emptyQueryResults = searchCommands(registry, "", { recentIds: recent });
  assert.equal(emptyQueryResults[0].id, "action:create-note");
  assert.equal(emptyQueryResults[0].isRecent, true);
});
