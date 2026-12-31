import test from "node:test";
import assert from "node:assert/strict";
import { scopeRecordsToWorkspace } from "../mods/itcc/workspace-service.js";
import { filterRecords } from "../mods/itcc/work-history.js";
import { filterActivities } from "../mods/itcc/activity.js";

test("scopeRecordsToWorkspace isolates worklog and activity records to active workspace and aliases", () => {
  const ws = {
    workspace_id: "ws-it-command-center",
    name: "it-command-center",
    legacy_project_aliases: ["IT Command Center"],
  };

  const records = [
    { id: "1", project_id: "it-command-center", agent_id: "programmer" },
    { id: "2", workspace_id: "ws-it-command-center", project_id: "legacy", agent_id: "qa" },
    { id: "3", project_id: "IT Command Center", agent_id: "tech-leader" },
    { id: "4", project_id: "other-project", agent_id: "programmer" },
    { id: "5", workspace_id: "ws-other", project_id: "other-project", agent_id: "qa" },
    { id: "6", agent_id: "programmer" },
  ];

  const scoped = scopeRecordsToWorkspace(records, "it-command-center", ws);
  assert.deepEqual(
    scoped.map((r) => r.id),
    ["1", "2", "3"],
  );
});

test("scopeRecordsToWorkspace + filterRecords/filterActivities never leak other workspaces when agent_id is all", () => {
  const ws = {
    workspace_id: "ws-it-command-center",
    name: "it-command-center",
    legacy_project_aliases: [],
  };

  const workItems = [
    { work_id: "w1", project_id: "it-command-center", agent_id: "tech-leader", task_id: "ITCC-001" },
    { work_id: "w2", project_id: "ktp-reader", agent_id: "tech-leader", task_id: "KTP-001" },
  ];
  const events = [
    { event_id: "e1", project_id: "it-command-center", agent_id: "programmer", execution_status: "ok" },
    { event_id: "e2", project_id: "ktp-reader", agent_id: "programmer", execution_status: "ok" },
  ];

  const scopedWork = filterRecords(scopeRecordsToWorkspace(workItems, "it-command-center", ws), {
    agent_id: "all",
    task_id: "all",
    date: "all",
  });
  const scopedEvents = filterActivities(scopeRecordsToWorkspace(events, "it-command-center", ws), {
    agent_id: "all",
    task_id: "all",
    event_type: "all",
    execution_status: "all",
    date: "all",
  });

  assert.deepEqual(scopedWork.map((w) => w.work_id), ["w1"]);
  assert.deepEqual(scopedEvents.map((e) => e.event_id), ["e1"]);
});
