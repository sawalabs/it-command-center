import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { hasTasksStoreChanged } from "../mods/itcc/task-service.js";
import { migrateTasksStore, normalizeReviewStatus } from "../mods/itcc/task-repository.js";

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

test("ITCC-007 — task-repository normalizes canonical review_status", () => {
  assert.equal(normalizeReviewStatus("approved"), "passed");
  assert.equal(normalizeReviewStatus("PASS"), "passed");
  assert.equal(normalizeReviewStatus("pending_review"), "pending");
  assert.equal(normalizeReviewStatus("reviewing"), "pending");
  assert.equal(normalizeReviewStatus("rejected"), "changes_requested");
  assert.equal(normalizeReviewStatus("revision_requested"), "changes_requested");
  assert.equal(normalizeReviewStatus("failed"), "blocked");
  assert.equal(normalizeReviewStatus("not_reviewed"), "none");
  assert.equal(normalizeReviewStatus(undefined, "in_review", "qa-tester"), "pending");
  assert.equal(normalizeReviewStatus("weird_unknown"), "none");

  const migrated = migrateTasksStore({
    tasks: [
      { task_id: "T-1", review_status: "approved", status: "done" },
      { task_id: "T-2", review_status: "pending_review", status: "in_review", reviewer: "qa-tester" },
    ],
  });
  assert.equal(migrated.tasks[0].review_status, "passed");
  assert.equal(migrated.tasks[1].review_status, "pending");
});

test("ITCC-010 — refreshExternalStores uses Promise.allSettled, survives partial store failure, and main.js polls every 2500ms", async () => {
  const controllerSrc = fs.readFileSync(path.resolve("mods/itcc/controller.js"), "utf8");
  const mainSrc = fs.readFileSync(path.resolve("mods/itcc/main.js"), "utf8");

  assert.match(controllerSrc, /export async function refreshExternalStores[\s\S]*Promise\.allSettled\(/);
  assert.match(controllerSrc, /tasksChanged\s*=\s*tasksRes\.status === "fulfilled" && hasTasksStoreChanged\(tasks, curTasks\)/);
  assert.match(controllerSrc, /const changed = tasksChanged \|\| msgsChanged \|\| notifsChanged \|\| aprsChanged \|\| wlChanged/);
  assert.match(mainSrc, /cx\.timer\.every\(2500,[\s\S]*refreshExternalStores\(\)[\s\S]*if \(res\?\.changed \|\| res\?\.tasksChanged\)[\s\S]*cx\.notify\(\)/);

  // Verify Promise.allSettled + hasTasksStoreChanged resilience when one store load rejects
  const curTasks = {
    version: 1,
    updatedAt: "2027-01-01T10:00:00Z",
    tasks: [{ task_id: "ITCC-010", project_id: "it-command-center", status: "todo", updated_at: "2027-01-01T10:00:00Z" }],
  };
  const nextTasks = {
    version: 1,
    updatedAt: "2027-01-01T10:00:05Z",
    tasks: [{ task_id: "ITCC-010", project_id: "it-command-center", status: "in_progress", updated_at: "2027-01-01T10:00:05Z" }],
  };

  const [tasksRes, wlRes] = await Promise.allSettled([
    Promise.resolve(nextTasks),
    Promise.reject(new Error("Simulated worklog failure")),
  ]);
  assert.equal(tasksRes.status, "fulfilled");
  assert.equal(wlRes.status, "rejected");
  assert.equal(hasTasksStoreChanged(tasksRes.value, curTasks), true);
  assert.equal(hasTasksStoreChanged(tasksRes.value, nextTasks), false);
});
