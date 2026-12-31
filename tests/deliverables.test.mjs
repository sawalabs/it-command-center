import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  DELIVERABLE_STATUSES,
  createDefaultDeliverablesStore,
  registerDeliverable,
  verifyDeliverableFile,
  updateDeliverableStatus,
  removeDeliverableRegistration,
} from "../mods/itcc/deliverable-service.js";

test("Deliverable Center verifies real files, detects missing/stale files, enforces boundaries, and preserves file on removal", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "itcc-del-"));
  const filePath = path.join(tmpDir, "qol-1-report.md");
  fs.writeFileSync(filePath, "# QoL 1 Report\nInitial");

  const workspace = {
    workspace_id: "ws-tmp",
    name: "tmp",
    root_dir: tmpDir,
    components: [],
    repositories: [],
  };
  const statFn = (p) => {
    const s = fs.statSync(p);
    return { exists: true, size: s.size, mtimeMs: s.mtimeMs };
  };

  let store = createDefaultDeliverablesStore();

  // Rejects non-existent file (never fabricates)
  const missing = registerDeliverable(store, { file_path: path.join(tmpDir, "nope.md") }, { statFn, workspace });
  assert.equal(missing.ok, false);

  // Rejects sensitive file
  const envFile = path.join(tmpDir, ".env");
  fs.writeFileSync(envFile, "SECRET=123");
  const sens = registerDeliverable(store, { file_path: envFile }, { statFn, workspace });
  assert.equal(sens.ok, false);

  // Rejects outside workspace
  const outside = registerDeliverable(store, { file_path: "C:\\Windows\\System32\\drivers\\etc\\hosts" }, { statFn, workspace });
  assert.equal(outside.ok, false);
  const traversal = registerDeliverable(store, { file_path: path.join(tmpDir, "..", "..", "Windows", "System32", "hosts") }, { statFn, workspace });
  assert.equal(traversal.ok, false);

  // Registers real file
  const reg1 = registerDeliverable(
    store,
    { file_path: filePath, related_task_id: "DEL-01", producing_agent: "tmp-programmer" },
    { statFn, workspace },
  );
  assert.equal(reg1.ok, true);
  assert.equal(reg1.deliverable.category, "Markdown");
  assert.equal(reg1.deliverable.status, DELIVERABLE_STATUSES.DRAFT);
  assert.equal(reg1.deliverable.version, 1);
  store = reg1.store;

  // Rejects jumping straight from Draft to QA Verified without Under Review
  const badJump = updateDeliverableStatus(store, reg1.deliverable.deliverable_id, DELIVERABLE_STATUSES.QA_VERIFIED);
  assert.equal(badJump.ok, false);

  // Mark Under Review -> QA Verified, then modify file -> Verification Stale
  const rev = updateDeliverableStatus(store, reg1.deliverable.deliverable_id, DELIVERABLE_STATUSES.UNDER_REVIEW);
  assert.equal(rev.ok, true);
  const qa = updateDeliverableStatus(rev.store, reg1.deliverable.deliverable_id, DELIVERABLE_STATUSES.QA_VERIFIED);
  assert.equal(qa.ok, true);
  store = qa.store;

  fs.writeFileSync(filePath, "# QoL 1 Report\nModified content after QA");
  const verStale = verifyDeliverableFile(store, reg1.deliverable.deliverable_id, { statFn });
  assert.equal(verStale.ok, true);
  assert.equal(verStale.deliverable.status, DELIVERABLE_STATUSES.VERIFICATION_STALE);
  store = verStale.store;

  // Remove registration must NOT delete actual file
  const rem = removeDeliverableRegistration(store, reg1.deliverable.deliverable_id);
  assert.equal(rem.ok, true);
  assert.equal(fs.existsSync(filePath), true);

  // Cleanup temp dir
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
