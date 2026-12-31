import test from "node:test";
import assert from "node:assert/strict";
import { hasTasksStoreChanged } from "../mods/itcc/task-service.js";

test("hasTasksStoreChanged returns false when updatedAt and tasks are identical", () => {
  const cur = {
    version: 1,
    updatedAt: "2026-12-31T10:00:00Z",
    tasks: [
      {
        task_id: "ITCC-001",
        project_id: "it-command-center",
        status: "todo",
        review_status: "none",
        updated_at: "2026-12-31T10:00:00Z",
      },
    ],
  };
  const next = structuredClone(cur);
  assert.equal(hasTasksStoreChanged(next, cur), false);
});

test("hasTasksStoreChanged detects in-place task edits even when root updatedAt and length are unchanged", () => {
  const cur = {
    version: 1,
    updatedAt: "2026-12-31T10:00:00Z",
    tasks: [
      {
        task_id: "ITCC-001",
        project_id: "it-command-center",
        status: "in_progress",
        review_status: "pending",
        updated_at: "2026-12-31T10:00:00Z",
      },
    ],
  };
  const next = {
    ...structuredClone(cur),
    tasks: [
      {
        ...cur.tasks[0],
        status: "done",
        review_status: "approved",
        updated_at: "2026-12-31T10:05:00Z",
      },
    ],
  };
  assert.equal(hasTasksStoreChanged(next, cur), true);
});

test("hasTasksStoreChanged detects root updatedAt and task length changes", () => {
  const cur = {
    version: 1,
    updatedAt: "2026-12-31T10:00:00Z",
    tasks: [{ task_id: "ITCC-001", status: "todo" }],
  };
  assert.equal(
    hasTasksStoreChanged({ ...structuredClone(cur), updatedAt: "2026-12-31T10:01:00Z" }, cur),
    true,
  );
  assert.equal(
    hasTasksStoreChanged(
      { ...structuredClone(cur), tasks: [...cur.tasks, { task_id: "ITCC-002", status: "todo" }] },
      cur,
    ),
    true,
  );
});
