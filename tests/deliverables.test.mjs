import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  DELIVERABLE_STATUSES,
  createDefaultDeliverablesStore,
  resolveWorkspaceFilePath,
  isMeaningfulArtifactPath,
  extractArtifactPathsFromReport,
  registerDeliverable,
  verifyDeliverableFile,
  updateDeliverableStatus,
  syncDeliverablesForTaskLifecycle,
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
  const badJump = updateDeliverableStatus(store, reg1.deliverable.deliverable_id, DELIVERABLE_STATUSES.QA_VERIFIED, {
    actor: "qa-reviewer",
    evidence: "Verified",
  });
  assert.equal(badJump.ok, false);

  // Mark Under Review -> QA Verified, then modify file -> Verification Stale
  const rev = updateDeliverableStatus(store, reg1.deliverable.deliverable_id, DELIVERABLE_STATUSES.UNDER_REVIEW);
  assert.equal(rev.ok, true);
  const qa = updateDeliverableStatus(rev.store, reg1.deliverable.deliverable_id, DELIVERABLE_STATUSES.QA_VERIFIED, {
    actor: "qa-reviewer",
    evidence: "QA passed",
  });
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

test("Deliverable Center resolves relative paths against workspace root and blocks relative traversal/sensitive files", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "itcc-del-rel-"));
  const docsDir = path.join(tmpDir, "docs");
  fs.mkdirSync(docsDir, { recursive: true });
  const docFile = path.join(docsDir, "known-limitations.md");
  fs.writeFileSync(docFile, "# Known Limitations\nNone.");
  const envFile = path.join(tmpDir, ".env");
  fs.writeFileSync(envFile, "SECRET=123");

  const workspace = {
    workspace_id: "ws-rel",
    name: "rel",
    root_dir: tmpDir,
    components: [],
    repositories: [],
  };
  const statFn = (p) => {
    const s = fs.statSync(p);
    return { exists: true, size: s.size, mtimeMs: s.mtimeMs };
  };

  let store = createDefaultDeliverablesStore();

  // Relative path inside workspace succeeds
  const resolved = resolveWorkspaceFilePath("docs/known-limitations.md", workspace);
  assert.equal(path.normalize(resolved), path.normalize(docFile));
  const regRel = registerDeliverable(store, { file_path: "docs/known-limitations.md" }, { statFn, workspace });
  assert.equal(regRel.ok, true);
  assert.equal(path.normalize(regRel.deliverable.file_path), path.normalize(docFile));
  assert.equal(regRel.deliverable.category, "Markdown");

  // Relative traversal outside workspace is blocked
  const trav = registerDeliverable(store, { file_path: "../../Windows/System32/hosts" }, { statFn, workspace });
  assert.equal(trav.ok, false);
  assert.match(trav.error, /outside/i);

  // Relative sensitive file is blocked
  const sens = registerDeliverable(store, { file_path: ".env" }, { statFn, workspace });
  assert.equal(sens.ok, false);
  assert.match(sens.error, /sensitive/i);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("ITCC-016 — Meaningful artifact filtering, auto-registration fields, QA->PO lifecycle gates, and missing/changed verification", () => {
  // 1. Artifact filtering
  assert.equal(isMeaningfulArtifactPath("docs/architecture.md"), true);
  assert.equal(isMeaningfulArtifactPath("dist/app-release.apk"), true);
  assert.equal(isMeaningfulArtifactPath("reports/test-results.junit.xml"), true);
  assert.equal(isMeaningfulArtifactPath("build/fix.patch"), true);
  assert.equal(isMeaningfulArtifactPath("mods/itcc/controller.js"), false);
  assert.equal(isMeaningfulArtifactPath("src/index.ts"), false);
  assert.equal(isMeaningfulArtifactPath("node_modules/pkg/README.md"), false);
  assert.equal(isMeaningfulArtifactPath("scratch/notes.md"), false);
  assert.equal(isMeaningfulArtifactPath("logs/debug.log"), false);
  assert.equal(isMeaningfulArtifactPath(".env"), false);

  const report =
    "Updated mods/itcc/controller.js, ignored node_modules/foo/README.md and scratch/tmp.md, produced docs/final-report.md and dist/release.zip.";
  assert.deepEqual(extractArtifactPathsFromReport(report), ["docs/final-report.md", "dist/release.zip"]);

  // 2. Auto-registration with component_id & revision_round + QA->PO lifecycle
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "itcc-del-life-"));
  const docDir = path.join(tmpDir, "docs");
  fs.mkdirSync(docDir, { recursive: true });
  const reportFile = path.join(docDir, "final-report.md");
  fs.writeFileSync(reportFile, "# Final Report\nv1");

  const workspace = { workspace_id: "ws-1", name: "ws", root_dir: tmpDir, components: [], repositories: [] };
  const statFn = (p) => {
    if (!fs.existsSync(p)) return { exists: false };
    const s = fs.statSync(p);
    return { exists: true, size: s.size, mtimeMs: s.mtimeMs };
  };

  let store = createDefaultDeliverablesStore();
  const reg = registerDeliverable(
    store,
    {
      file_path: "docs/final-report.md",
      workspace_id: "ws-1",
      project_id: "ws",
      component_id: "cmp-api",
      related_task_id: "ITCC-016",
      producing_agent: "programmer",
      revision_round: 2,
      auto_registered: true,
    },
    { statFn, workspace },
  );
  assert.equal(reg.ok, true);
  assert.equal(reg.deliverable.component_id, "cmp-api");
  assert.equal(reg.deliverable.revision_round, 2);
  assert.equal(reg.deliverable.auto_registered, true);
  store = reg.store;

  // Reject unverified PO acceptance (still Draft) and missing actor/evidence
  const badPo = updateDeliverableStatus(store, reg.deliverable.deliverable_id, DELIVERABLE_STATUSES.PO_ACCEPTED, {
    actor: "product-owner",
  });
  assert.equal(badPo.ok, false);

  const task = { task_id: "ITCC-016", reviewer: "qa-tester", review_result: "All checks passed" };

  // submitted_for_review -> Under Review
  const s1 = syncDeliverablesForTaskLifecycle(store, task, { event: "submitted_for_review" });
  assert.equal(s1.updatedCount, 1);
  assert.equal(s1.store.deliverables[0].status, DELIVERABLE_STATUSES.UNDER_REVIEW);

  // qa_changes_requested -> Draft
  const sChanges = syncDeliverablesForTaskLifecycle(s1.store, task, { event: "qa_changes_requested" });
  assert.equal(sChanges.store.deliverables[0].status, DELIVERABLE_STATUSES.DRAFT);

  // qa_passed -> QA Verified (with qa_verified_by & qa_evidence)
  const sQa = syncDeliverablesForTaskLifecycle(sChanges.store, task, {
    event: "qa_passed",
    actor: "qa-tester",
    evidence: "100% tests passed",
  });
  assert.equal(sQa.store.deliverables[0].status, DELIVERABLE_STATUSES.QA_VERIFIED);
  assert.equal(sQa.store.deliverables[0].qa_verified_by, "qa-tester");
  assert.equal(sQa.store.deliverables[0].qa_evidence, "100% tests passed");

  // Reject PO_ACCEPTED with wrong actor
  const wrongActor = updateDeliverableStatus(sQa.store, reg.deliverable.deliverable_id, DELIVERABLE_STATUSES.PO_ACCEPTED, {
    actor: "programmer",
  });
  assert.equal(wrongActor.ok, false);

  // po_accepted -> Product Owner Accepted
  const sPo = syncDeliverablesForTaskLifecycle(sQa.store, task, { event: "po_accepted", actor: "product-owner" });
  assert.equal(sPo.store.deliverables[0].status, DELIVERABLE_STATUSES.PO_ACCEPTED);
  assert.equal(sPo.store.deliverables[0].po_accepted_by, "product-owner");

  // File deleted on disk -> Missing File
  fs.unlinkSync(reportFile);
  const verMissing = verifyDeliverableFile(sPo.store, reg.deliverable.deliverable_id, { statFn });
  assert.equal(verMissing.deliverable.status, DELIVERABLE_STATUSES.MISSING_FILE);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
