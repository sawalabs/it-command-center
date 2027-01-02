// Acceptance Tests — Automatic Memory Generation Quality Gate & Audit/Quarantine (ITCC-008).
import test from "node:test";
import assert from "node:assert/strict";

import {
  createDefaultMemoryStore,
  createMemoryRecord,
  MEMORY_EVIDENCE_TYPES,
  auditMemoryStore,
  quarantineBadMemories,
} from "../mods/itcc/memory-service.js";
import { createDefaultSkillsStore } from "../mods/itcc/skill-service.js";
import {
  createDefaultLearningStore,
  evaluateAcceptedTaskForLearning,
  LEARNING_OUTCOMES,
} from "../mods/itcc/learning-service.js";
import {
  LEARNING_TRIGGERS,
  MEMORY_DECISIONS,
  runCentralizedKnowledgeExtraction,
  evaluateMemoryQualityGate,
} from "../mods/itcc/knowledge-extractor.js";
import { createDefaultSecurityStore, recordSecurityFindings } from "../mods/itcc/security-center-service.js";

test("Scenario A: instruction-only task.description -> NO_KNOWLEDGE_TO_SAVE, 0 memories", () => {
  const res = runCentralizedKnowledgeExtraction({
    trigger: LEARNING_TRIGGERS.SESSION_COMPLETED,
    workspaceId: "ws-itcc",
    agentId: "programmer",
    task: {
      task_id: "ITCC-A",
      title: "Fix controller bug",
      description: "Fix the security gate ordering in controller.js and run tests before reporting back.",
      status: "in_progress",
    },
    verified: true,
    learningStore: createDefaultLearningStore(),
    memoryStore: createDefaultMemoryStore(),
    skillsStore: createDefaultSkillsStore(),
  });

  assert.equal(res.ok, true);
  assert.equal(res.memoryDecision, MEMORY_DECISIONS.NO_KNOWLEDGE_TO_SAVE);
  assert.equal(res.persistedMemoryIds.length, 0);
  assert.equal(res.persistedSkillIds.length, 0);
  assert.equal(res.memoryStore.records.length, 0);
});

test("Scenario B: verified reusable solution after QA + Security + PO acceptance -> saved with structured fields", () => {
  const task = {
    task_id: "ITCC-B",
    workspace_id: "ws-itcc",
    project_id: "it-command-center",
    task_type: "bug",
    title: "CORS preflight fails on custom header",
    description: "Fix CORS preflight failure on custom X-ITCC-Token header.",
    status: "done",
    review_status: "passed",
    approval_status: "approved",
    execution_result:
      "Root cause: Access-Control-Allow-Headers omitted X-ITCC-Token. Solution: added X-ITCC-Token to preflight handler and verified 204 response.",
    review_result: "QA verified preflight returns 204 with X-ITCC-Token.",
    bug_resolution: {
      reproduction_steps: "Send OPTIONS request with Access-Control-Request-Headers: X-ITCC-Token -> 403.",
      root_cause_verified: "Preflight allow-headers list omitted X-ITCC-Token.",
      verification_evidence: "node --test tests/cors.test.mjs passed.",
      regression_passed: true,
    },
  };

  const res = evaluateAcceptedTaskForLearning({
    task,
    workspaceId: "ws-itcc",
    learningStore: createDefaultLearningStore(),
    memoryStore: createDefaultMemoryStore(),
    skillsStore: createDefaultSkillsStore(),
    securityStore: createDefaultSecurityStore(),
  });

  assert.equal(res.ok, true);
  assert.ok(res.evaluation.generated_memory_ids.length >= 1);
  const solMem = res.memoryStore.records.find(
    (m) => m.evidence_type === MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION && m.category_label === "Verified Solution",
  );
  assert.ok(solMem, "Should save a verified_execution memory");
  assert.match(solMem.content, /Root Cause:/);
  assert.match(solMem.content, /Solution:/);
  assert.match(solMem.content, /Validation:/);
});

test("Scenario C: QA passed without PO approval -> no verified solution memory or skill", () => {
  const task = {
    task_id: "ITCC-C",
    workspace_id: "ws-itcc",
    task_type: "bug",
    title: "Fix lock lookup",
    description: "Read getSchedulerStore().locks instead of activeLocks.",
    status: "awaiting_approval",
    review_status: "passed",
    approval_status: "pending",
    execution_result: "Root cause: controller read .activeLocks instead of .locks. Fixed and verified.",
  };

  const resExtract = runCentralizedKnowledgeExtraction({
    trigger: LEARNING_TRIGGERS.SESSION_COMPLETED,
    workspaceId: "ws-itcc",
    task,
    verified: true,
    learningStore: createDefaultLearningStore(),
    memoryStore: createDefaultMemoryStore(),
    skillsStore: createDefaultSkillsStore(),
  });
  assert.equal(resExtract.persistedSkillIds.length, 0);
  assert.equal(
    resExtract.memoryStore.records.some((m) => m.evidence_type === MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION),
    false,
  );

  const resLearn = evaluateAcceptedTaskForLearning({
    task,
    workspaceId: "ws-itcc",
    learningStore: createDefaultLearningStore(),
    memoryStore: createDefaultMemoryStore(),
    skillsStore: createDefaultSkillsStore(),
  });
  assert.equal(resLearn.blocked, true);
  assert.equal(resLearn.memoryStore.records.length, 0);
});

test("Scenario D: PO rejected -> no verified solution generated", () => {
  const task = {
    task_id: "ITCC-D",
    workspace_id: "ws-itcc",
    title: "Rejected solution",
    description: "Implement feature X.",
    status: "in_progress",
    review_status: "passed",
    approval_status: "rejected",
    execution_result: "Root cause: missing config. Solution: added fallback.",
  };

  const res = runCentralizedKnowledgeExtraction({
    trigger: LEARNING_TRIGGERS.TASK_COMPLETED,
    workspaceId: "ws-itcc",
    task,
    verified: true,
    learningStore: createDefaultLearningStore(),
    memoryStore: createDefaultMemoryStore(),
    skillsStore: createDefaultSkillsStore(),
  });
  assert.equal(res.persistedSkillIds.length, 0);
  assert.equal(
    res.memoryStore.records.some((m) => m.evidence_type === MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION),
    false,
  );

  const gateRes = evaluateAcceptedTaskForLearning({
    task,
    workspaceId: "ws-itcc",
    learningStore: createDefaultLearningStore(),
    memoryStore: createDefaultMemoryStore(),
    skillsStore: createDefaultSkillsStore(),
  });
  assert.equal(gateRes.blocked, true);
});

test("Scenario E: duplicate solution -> prevented", () => {
  const task = {
    task_id: "ITCC-E",
    workspace_id: "ws-itcc",
    title: "Scheduler lock field",
    description: "Fix scheduler lock lookup.",
    status: "done",
    review_status: "passed",
    approval_status: "approved",
    execution_result: "Root cause: scheduler store exposes .locks not .activeLocks. Updated controller.js.",
  };

  const r1 = runCentralizedKnowledgeExtraction({
    trigger: LEARNING_TRIGGERS.TASK_COMPLETED,
    workspaceId: "ws-itcc",
    task,
    verified: true,
    learningStore: createDefaultLearningStore(),
    memoryStore: createDefaultMemoryStore(),
    skillsStore: createDefaultSkillsStore(),
  });
  assert.ok(r1.persistedMemoryIds.length >= 1);

  const r2 = runCentralizedKnowledgeExtraction({
    trigger: LEARNING_TRIGGERS.TASK_COMPLETED,
    workspaceId: "ws-itcc",
    task: { ...task, task_id: "ITCC-E-2" },
    verified: true,
    learningStore: r1.learningStore,
    memoryStore: r1.memoryStore,
    skillsStore: r1.skillsStore,
  });
  assert.equal(r2.persistedMemoryIds.length, 0);
  assert.equal(r2.memoryDecision, MEMORY_DECISIONS.NO_KNOWLEDGE_TO_SAVE);
});

test("Scenario F: repeated prompt or repetitive sentences -> rejected", () => {
  const prompt = "Fix audit findings in controller.js and run node --test tests/*.test.mjs.";
  const rPrompt = runCentralizedKnowledgeExtraction({
    trigger: LEARNING_TRIGGERS.SESSION_COMPLETED,
    workspaceId: "ws-itcc",
    task: {
      task_id: "ITCC-F1",
      title: "Fix audit findings",
      description: prompt,
      execution_result: prompt,
    },
    observations: [prompt],
    verified: true,
    learningStore: createDefaultLearningStore(),
    memoryStore: createDefaultMemoryStore(),
    skillsStore: createDefaultSkillsStore(),
  });
  assert.equal(rPrompt.memoryDecision, MEMORY_DECISIONS.NO_KNOWLEDGE_TO_SAVE);
  assert.equal(rPrompt.persistedMemoryIds.length, 0);

  const repGate = evaluateMemoryQualityGate({
    title: "Repetitive note",
    content: "Always check locks before starting. Always check locks before starting.",
    category: "convention",
    scope: "workspace",
    workspaceId: "ws-itcc",
  });
  assert.equal(repGate.passed, false);
  assert.equal(repGate.decision, MEMORY_DECISIONS.NO_KNOWLEDGE_TO_SAVE);
});

test("Scenario G: unresolved bug or blocked security gate -> no verified solution claimed", () => {
  const unresolvedTask = {
    task_id: "ITCC-G",
    workspace_id: "ws-itcc",
    task_type: "bug",
    title: "Memory leak in poller",
    description: "Investigate poller leak.",
    status: "in_progress",
    blocker: "Repro still intermittent",
    execution_result: "Investigated timer cleanup; issue still reproduces.",
    bug_resolution: {
      reproduction_steps: "Run poller 10m",
      regression_passed: false,
    },
  };
  const r1 = runCentralizedKnowledgeExtraction({
    trigger: LEARNING_TRIGGERS.SESSION_COMPLETED,
    workspaceId: "ws-itcc",
    task: unresolvedTask,
    verified: true,
    learningStore: createDefaultLearningStore(),
    memoryStore: createDefaultMemoryStore(),
    skillsStore: createDefaultSkillsStore(),
  });
  assert.equal(
    r1.memoryStore.records.some((m) => m.evidence_type === MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION),
    false,
  );

  // Also test Security Gate blocking an otherwise done+approved task
  let secStore = createDefaultSecurityStore();
  secStore = recordSecurityFindings(secStore, [
    {
      workspace_id: "ws-itcc",
      task_id: "ITCC-G2",
      severity: "critical",
      title: "Hardcoded secret",
    },
  ]).store;
  const rSec = evaluateAcceptedTaskForLearning({
    task: {
      task_id: "ITCC-G2",
      workspace_id: "ws-itcc",
      title: "Auth fix",
      status: "done",
      review_status: "passed",
      approval_status: "approved",
      execution_result: "Solution: rotated token.",
    },
    workspaceId: "ws-itcc",
    learningStore: createDefaultLearningStore(),
    memoryStore: createDefaultMemoryStore(),
    skillsStore: createDefaultSkillsStore(),
    securityStore: secStore,
  });
  assert.equal(rSec.blocked, true);
  assert.equal(rSec.memoryStore.records.length, 0);
});

test("Scenario H: routine task -> NO_KNOWLEDGE_TO_SAVE", () => {
  const res = runCentralizedKnowledgeExtraction({
    trigger: LEARNING_TRIGGERS.SESSION_COMPLETED,
    workspaceId: "ws-itcc",
    task: {
      task_id: "ITCC-H",
      title: "Check status",
      description: "Check status.",
      execution_result: "completed",
    },
    observations: ["Task completed"],
    verified: true,
    learningStore: createDefaultLearningStore(),
    memoryStore: createDefaultMemoryStore(),
    skillsStore: createDefaultSkillsStore(),
  });
  assert.equal(res.memoryDecision, MEMORY_DECISIONS.NO_KNOWLEDGE_TO_SAVE);
  assert.equal(res.persistedMemoryIds.length, 0);
  assert.equal(res.persistedSkillIds.length, 0);
});

test("Memory Audit & Quarantine: detects defects, requires explicit authorization, preserves valid & user memories", () => {
  let mem = createDefaultMemoryStore();
  const tasks = [
    {
      task_id: "T-UNAPPROVED",
      description: "Fix the sidebar layout in main.js",
      status: "in_progress",
      review_status: null,
      approval_status: null,
    },
  ];

  // 1. Valid user-provided memory (must NEVER be archived)
  mem = createMemoryRecord(mem, {
    scope: "workspace",
    workspace_id: "ws-itcc",
    title: "User Coding Preference",
    content: "Always use terse caveman replies in terminal.",
    category: "preference",
    evidence_type: MEMORY_EVIDENCE_TYPES.USER_PROVIDED,
  }).store;

  // 2. Repeated instruction + wrong verification label
  mem = createMemoryRecord(mem, {
    scope: "task",
    workspace_id: "ws-itcc",
    task_id: "T-UNAPPROVED",
    title: "Episode: Fix sidebar",
    content: "Fix the sidebar layout in main.js",
    category: "summary",
    evidence_type: MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION,
  }).store;

  // 3. Duplicate sentences
  mem = createMemoryRecord(mem, {
    scope: "workspace",
    workspace_id: "ws-itcc",
    title: "Noisy note",
    content: "Check tests before merge. Check tests before merge.",
    category: "convention",
    evidence_type: MEMORY_EVIDENCE_TYPES.AGENT_REPORTED,
  }).store;

  // 4. Empty/routine knowledge
  mem = createMemoryRecord(mem, {
    scope: "workspace",
    workspace_id: "ws-itcc",
    title: "Status",
    content: "done",
    category: "summary",
    evidence_type: MEMORY_EVIDENCE_TYPES.AGENT_REPORTED,
  }).store;

  const audit = auditMemoryStore(mem, { workspaceId: "ws-itcc", tasks });
  assert.equal(audit.totalScanned, 4);
  assert.equal(audit.flagged.length, 3);
  assert.ok(audit.summary.repeated_instruction >= 1);
  assert.ok(audit.summary.wrong_verification_label >= 1);
  assert.ok(audit.summary.duplicate_sentences >= 1);
  assert.ok(audit.summary.empty_knowledge >= 1);

  // Without authorization -> 0 archived
  const unauth = quarantineBadMemories(mem, { auditReport: audit, authorized: false });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.archivedCount, 0);

  // With explicit authorization -> 3 flagged archived, 0 deleted, user memory untouched
  const auth = quarantineBadMemories(mem, { auditReport: audit, authorized: true });
  assert.equal(auth.ok, true);
  assert.equal(auth.archivedCount, 3);
  assert.equal(auth.store.records.length, 4, "Never deletes records");
  const userRec = auth.store.records.find((r) => r.title === "User Coding Preference");
  assert.equal(userRec.archived, false);
});
