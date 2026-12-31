import test from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultSkillsStore,
  importSkillFromMarkdown,
  parseSkillFrontmatter,
  resolveBootstrapActiveSkills,
  transitionSkillStatus,
} from "../mods/itcc/skill-service.js";
import { buildRoleBootstrapPrompt, startAgentSession } from "../mods/itcc/runtime.js";
import { resolveExecutionContextWithSkills } from "../mods/itcc/learning-service.js";
import { createDefaultMemoryStore } from "../mods/itcc/memory-service.js";
import { createDefaultLearningStore } from "../mods/itcc/learning-service.js";

const OFFICIAL_CAVEMAN_MD = `---
name: caveman
description: >
  Terse caveman voice: answer first, fluff gone, every technical fact kept.
  Use for /caveman, "caveman mode", "talk like caveman", "be brief", "less
  tokens". Stays on until "stop caveman" or "normal mode".
---

# caveman

Respond terse like smart caveman. All technical substance stay. Only fluff die.

## Rules
1. Answer first.
2. Kill ceremony.
3. Payload verbatim: code, commands, paths, security findings, errors, and test evidence stay exact.`;

test("importSkillFromMarkdown parses multi-line YAML description and imports Caveman as global active skill", () => {
  const parsed = parseSkillFrontmatter(OFFICIAL_CAVEMAN_MD);
  assert.equal(parsed.meta.name, "caveman");
  assert.match(parsed.meta.description, /Terse caveman voice: answer first/);

  const base = createDefaultSkillsStore({ includeTemplates: false });
  const res = importSkillFromMarkdown(base, OFFICIAL_CAVEMAN_MD, {
    scope: "global",
    explicitUserApproval: true,
    sourceReference: "https://github.com/JuliusBrussee/caveman/blob/main/skills/caveman/SKILL.md",
    activate: true,
  });

  assert.equal(res.ok, true);
  assert.equal(res.duplicate, false);
  assert.equal(res.skill.slug, "caveman");
  assert.equal(res.skill.ownership_scope, "global");
  assert.equal(res.skill.status, "active");
  assert.deepEqual(res.skill.role_assignments, []);

  // Re-importing the same SKILL.md is idempotent (no duplicate skill record)
  const dupRes = importSkillFromMarkdown(res.store, OFFICIAL_CAVEMAN_MD, {
    scope: "global",
    explicitUserApproval: true,
    activate: true,
  });
  assert.equal(dupRes.ok, true);
  assert.equal(dupRes.duplicate, true);
  assert.equal(dupRes.store.skills.length, 1);
});

test("Caveman auto-activates for all agents when enabled and stops when disabled", async () => {
  const base = createDefaultSkillsStore({ includeTemplates: false });
  const imported = importSkillFromMarkdown(base, OFFICIAL_CAVEMAN_MD, {
    scope: "global",
    explicitUserApproval: true,
    activate: true,
  });

  for (const roleId of ["tech-leader", "programmer", "qa-tester", "security-engineer"]) {
    const activeSkills = resolveBootstrapActiveSkills({
      skillsStore: imported.store,
      workspaceId: "ws-itcc",
      roleId,
    });
    assert.equal(activeSkills.length, 1);
    assert.equal(activeSkills[0].slug, "caveman");

    let capturedArgs = null;
    const sessionRes = await startAgentSession({
      roleCfg: {
        id: roleId,
        name: roleId,
        provider: "agy",
        command: "agy",
        args: [],
        enabled: true,
      },
      projectId: "it-command-center",
      workspaceId: "ws-itcc",
      activeSkills,
      execFn: async () => ({ code: 0, stdout: "C:\\bin\\agy.exe\n", stderr: "" }),
      hcFn: async (args) => {
        capturedArgs = args;
        return { code: 0, stdout: JSON.stringify({ address: "t50" }), stderr: "" };
      },
      platform: "windows",
    });

    assert.equal(sessionRes.ok, true);
    assert.equal(sessionRes.bootstrapDeliveredViaFlag, true);
    const bootstrap = capturedArgs[capturedArgs.indexOf("-i") + 1];
    assert.match(bootstrap, /\[ACTIVE SKILL: caveman@v1\]/);
    assert.match(bootstrap, /ITCC CAVEMAN RULE: Apply caveman brevity to inter-agent messages/);
  }

  // Disabling via existing Skill Manager transition removes it from bootstrap
  const disabled = transitionSkillStatus(imported.store, imported.skill.skill_id, "disabled", {
    reviewer: "product-owner",
  });
  assert.equal(disabled.ok, true);
  const afterDisable = resolveBootstrapActiveSkills({
    skillsStore: disabled.store,
    workspaceId: "ws-itcc",
    roleId: "programmer",
  });
  assert.equal(afterDisable.length, 0);
});

test("Prevent duplicate Caveman skill injection across bootstrap and task execution context", () => {
  const base = createDefaultSkillsStore({ includeTemplates: false });
  const imported = importSkillFromMarkdown(base, OFFICIAL_CAVEMAN_MD, {
    scope: "global",
    explicitUserApproval: true,
    activate: true,
  });

  // 1. Duplicate entries in activeSkills array are deduplicated in buildRoleBootstrapPrompt
  const prompt = buildRoleBootstrapPrompt({
    roleCfg: { id: "programmer", name: "Programmer" },
    projectId: "it-command-center",
    workspaceId: "ws-itcc",
    activeSkills: [imported.skill, imported.skill],
  });
  const matches = prompt.match(/\[ACTIVE SKILL: caveman@v1\]/g) ?? [];
  assert.equal(matches.length, 1);

  // 2. resolveExecutionContextWithSkills skips alreadyInjectedSlugs=["caveman"]
  const ctxAlreadyInjected = resolveExecutionContextWithSkills({
    workspace: { workspace_id: "ws-itcc", name: "it-command-center" },
    role: { id: "programmer", name: "Programmer" },
    memoryStore: createDefaultMemoryStore(),
    skillsStore: imported.store,
    learningStore: createDefaultLearningStore(),
    alreadyInjectedSlugs: ["caveman"],
  });
  assert.equal(ctxAlreadyInjected.manifest.skills.length, 0);

  // 3. When not yet injected, resolveExecutionContextWithSkills includes caveman
  const ctxFresh = resolveExecutionContextWithSkills({
    workspace: { workspace_id: "ws-itcc", name: "it-command-center" },
    role: { id: "programmer", name: "Programmer" },
    memoryStore: createDefaultMemoryStore(),
    skillsStore: imported.store,
    learningStore: createDefaultLearningStore(),
    alreadyInjectedSlugs: [],
  });
  assert.equal(ctxFresh.manifest.skills.length, 1);
  assert.equal(ctxFresh.manifest.skills[0].slug, "caveman");
  assert.match(ctxFresh.text, /\[SKILL caveman@v1 \| global\]/);
});
