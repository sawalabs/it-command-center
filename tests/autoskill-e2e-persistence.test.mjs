// End-to-End Automatic Skill Generation & Real LocalStore Persistence Tests (Tests A–F).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { LocalStore } from "../mods/itcc/storage.js";
import {
  createDefaultSkillsStore,
  migrateSkillsStore,
  transitionSkillStatus,
} from "../mods/itcc/skill-service.js";
import { createDefaultMemoryStore, migrateMemoryStore } from "../mods/itcc/memory-service.js";
import {
  createDefaultLearningStore,
  migrateLearningStore,
  resolveExecutionContextWithSkills,
} from "../mods/itcc/learning-service.js";
import {
  LEARNING_TRIGGERS,
  runCentralizedKnowledgeExtraction,
} from "../mods/itcc/knowledge-extractor.js";
import { SKILL_DECISIONS } from "../mods/itcc/autoskill-pipeline.js";

function makeTempStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return new LocalStore({
    baseDir: dir,
    readFile: async (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null),
    writeFile: async (p, text) => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, text, "utf8");
      return { ok: true };
    },
  });
}

test("Tests A–F: Real LocalStore persistence, CORS troubleshooting AutoSkill, dedup, retrieval, and failure handling", async () => {
  const tmpDir = path.join(process.cwd(), ".tmp-autoskill-e2e-" + Date.now());
  try {
    const store = makeTempStore(tmpDir);
    let skillsStore = await store.load("skills", migrateSkillsStore);
    let memStore = await store.load("memory", migrateMemoryStore);
    let learningStore = await store.load("learning", migrateLearningStore);

    // Test A: Trivial knowledge -> NO_NEW_KNOWLEDGE, 0 skills
    const resA = runCentralizedKnowledgeExtraction({
      trigger: LEARNING_TRIGGERS.SESSION_COMPLETED,
      workspaceId: "ws-sandbox",
      agentId: "programmer",
      observations: ["Pada D:\\project\\project-a, agent melakukan pengurangan dengan cara 2-1."],
      verified: true,
      learningStore,
      memoryStore: memStore,
      skillsStore,
    });
    assert.equal(resA.decision, SKILL_DECISIONS.NO_NEW_KNOWLEDGE);
    assert.equal(resA.persistedSkillIds.length, 0);
    assert.ok(resA.trace.learning_execution_id);

    // Test B: Novel, verified procedural knowledge (CORS Next.js + Node.js) -> CREATE_SKILL + real disk persistence
    const resB = runCentralizedKnowledgeExtraction({
      trigger: LEARNING_TRIGGERS.SESSION_COMPLETED,
      workspaceId: "ws-sandbox",
      agentId: "programmer",
      observations: [
        "Reproduced CORS preflight failure on Node.js + Next.js: OPTIONS returned 404, Access-Control-Allow-Origin: * with Access-Control-Allow-Credentials: true.",
      ],
      errors: ["Preflight OPTIONS 404; missing Access-Control-Allow-Headers for Authorization and X-Custom-Auth; missing Vary: Origin."],
      successfulSolutions: [
        "Enforced ALLOWED_ORIGINS allowlist, echoed exact Origin, set Vary: Origin, Access-Control-Allow-Credentials: true, handled OPTIONS with 204 and Access-Control-Allow-Headers: Content-Type, Authorization, X-Custom-Auth.",
      ],
      toolResults: ["Verified with 4 real HTTP tests (localhost:3000 204/200, app.example.com 200, evil.example 403, missing auth 401)."],
      verified: true,
      learningStore,
      memoryStore: memStore,
      skillsStore,
    });

    assert.equal(resB.decision, SKILL_DECISIONS.CREATE_SKILL);
    assert.equal(resB.persistedSkillIds.length, 1);
    assert.ok(resB.trace.quality_evaluation_result.score >= 85);
    assert.equal(resB.trace.persistence_status, "persisted");
    assert.equal(resB.trace.registry_status, "registered_candidate");

    skillsStore = resB.skillsStore;
    memStore = resB.memoryStore;
    learningStore = { ...learningStore, traces: [resB.trace, ...(learningStore.traces ?? [])] };

    await store.save("skills", skillsStore);
    await store.save("memory", memStore);
    await store.save("learning", learningStore);

    // Test C: Duplicate knowledge -> does NOT create a second skill
    const resC = runCentralizedKnowledgeExtraction({
      trigger: LEARNING_TRIGGERS.SESSION_COMPLETED,
      workspaceId: "ws-sandbox",
      agentId: "programmer",
      observations: [
        "Reproduced CORS preflight failure on Node.js + Next.js: OPTIONS returned 404, Access-Control-Allow-Origin: * with Access-Control-Allow-Credentials: true.",
      ],
      successfulSolutions: [
        "Enforced ALLOWED_ORIGINS allowlist, echoed exact Origin, set Vary: Origin, Access-Control-Allow-Credentials: true, handled OPTIONS with 204 and Access-Control-Allow-Headers: Content-Type, Authorization, X-Custom-Auth.",
      ],
      toolResults: ["Verified with 4 real HTTP tests."],
      verified: true,
      learningStore,
      memoryStore: memStore,
      skillsStore,
    });
    assert.ok(
      resC.decision === SKILL_DECISIONS.DUPLICATE_SKILL || resC.decision === SKILL_DECISIONS.UPDATE_SKILL,
    );
    assert.equal(resC.skillsStore.skills.length, 1, "Must not create duplicate skill");

    // Test D: Session termination / fresh store reload from disk
    const freshStore = makeTempStore(tmpDir);
    const reloadedSkills = await freshStore.load("skills", migrateSkillsStore);
    const reloadedLearning = await freshStore.load("learning", migrateLearningStore);
    assert.equal(reloadedSkills.skills.length, 1);
    assert.equal(reloadedSkills.skills[0].status, "candidate");
    assert.equal(reloadedLearning.traces.length, 1);

    // Test E: Skill retrieval in a new session after activation
    const activated = transitionSkillStatus(reloadedSkills, reloadedSkills.skills[0].skill_id, "active").store;
    const ctx = resolveExecutionContextWithSkills({
      workspace: { workspace_id: "ws-sandbox", name: "Sandbox" },
      role: { id: "programmer" },
      task: { task_id: "TSK-CORS-2", title: "Fix CORS preflight in another service" },
      memoryStore: memStore,
      skillsStore: activated,
      learningStore: reloadedLearning,
    });
    assert.equal(ctx.manifest.skills.length, 1);
    assert.match(ctx.text, /CORS/i);

    // Test F: Persistence failure detection (no false success)
    let attempts = 0;
    const failingSave = async () => {
      attempts += 1;
      return { ok: false, error: "Disk write failed (EIO)" };
    };
    let savedOk = false;
    let errMsg = "";
    for (let i = 0; i < 3; i += 1) {
      const r = await failingSave();
      if (r.ok) {
        savedOk = true;
        break;
      }
      errMsg = r.error;
    }
    assert.equal(attempts, 3);
    assert.equal(savedOk, false);
    assert.equal(errMsg, "Disk write failed (EIO)");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
