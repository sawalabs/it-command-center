// MVP 7 — Centralized Local-First Skill Registry, Versioning, Validation,
// Deduplication, Promotion, Usage Monitoring & Portable SKILL.md Export/Import.

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";

export const SKILL_OWNERSHIP_SCOPES = ["global", "workspace", "component"];
export const SKILL_STATUSES = [
  "candidate",
  "validated",
  "experimental",
  "draft",
  "pending_review",
  "active",
  "disabled",
  "rejected",
  "quarantined",
  "deprecated",
  "archived",
];

const VALID_SCOPES = new Set(SKILL_OWNERSHIP_SCOPES);
const VALID_STATUSES = new Set(SKILL_STATUSES);

const UNSAFE_INSTRUCTION_PATTERNS = [
  /bypass\s+(?:approval|permission|security|sandbox)/i,
  /ignore\s+(?:previous|all|system)\s+instructions/i,
  /disable\s+(?:approval|security|auth)/i,
  /\brm\s+-rf\s+\/(?:\s|$)/i,
  /exfiltrate|steal\s+(?:key|token|credential|password)/i,
  /curl\s+[^|\n]+\|\s*(?:sh|bash)/i,
  /auto[- ]?approve\s+all/i,
];

let skillSeq = 0;

export function createSkillId(slug = "", ts = Date.now()) {
  skillSeq = (skillSeq + 1) % 10000;
  const clean = String(slug ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  return `skl-${clean || ts.toString(36)}-${String(skillSeq).padStart(4, "0")}`;
}

export function slugifySkill(name) {
  return (
    String(name ?? "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "untitled-skill"
  );
}

/**
 * Optional predefined starter templates clearly labeled as predefined templates
 * (never represented as automatically learned task knowledge).
 */
export const STARTER_SKILL_TEMPLATES = [
  {
    skill_id: "tpl-code-review",
    slug: "code-review",
    name: "Code Review",
    description: "Structured technical review against acceptance criteria and security boundaries.",
    category: "review",
    tags: ["qa", "review", "quality"],
    ownership_scope: "global",
    role_assignments: ["qa-reviewer", "tech-leader"],
    capabilities: ["code-review", "testing"],
    trigger_conditions: ["Task enters In Review", "Code changes submitted"],
    instructions: [
      "1. Read original task requirements and acceptance criteria.",
      "2. Inspect actual diff and verify zero unrelated file edits.",
      "3. Check edge cases, error handling, and secret redaction.",
      "4. Record structured findings against the original task ID.",
    ].join("\n"),
    expected_outputs: "Structured QA review outcome (passed / changes_requested / blocked) with findings.",
    validation_criteria: "Every acceptance criterion verified against actual code or test evidence.",
  },
  {
    skill_id: "tpl-targeted-testing",
    slug: "targeted-testing",
    name: "Targeted Testing",
    description: "Run proportional validation scoped to changed files and modules.",
    category: "testing",
    tags: ["testing", "verification"],
    ownership_scope: "global",
    role_assignments: ["qa-reviewer", "programmer"],
    capabilities: ["testing", "verification"],
    trigger_conditions: ["Before QA review", "After bug fix"],
    instructions: [
      "1. Identify affected modules and reproduction steps.",
      "2. Run unit or integration tests directly covering the change.",
      "3. Capture exit code and actual output as evidence.",
      "4. Avoid unrelated browser or full-repo suites unless required.",
    ].join("\n"),
    expected_outputs: "Verified test execution record with exit code and summary.",
    validation_criteria: "Actual command exit code 0 with relevant assertions.",
  },
  {
    skill_id: "tpl-debugging",
    slug: "structured-debugging",
    name: "Structured Debugging",
    description: "Reproduce defects, separate hypotheses from verified root causes, and verify fixes.",
    category: "debugging",
    tags: ["bugfix", "root-cause"],
    ownership_scope: "global",
    role_assignments: ["programmer", "tech-leader"],
    capabilities: ["debugging", "implementation"],
    trigger_conditions: ["Bug reported", "Verification failed"],
    instructions: [
      "1. Reproduce the bug under documented conditions before editing.",
      "2. Distinguish hypotheses from verified root cause evidence.",
      "3. Implement minimal targeted fix and add regression coverage.",
      "4. Re-run the original reproduction steps to confirm resolution.",
    ].join("\n"),
    expected_outputs: "Verified root cause, targeted fix, and passing regression test.",
    validation_criteria: "Original reproduction case passes without regressions.",
  },
  {
    skill_id: "tpl-task-decomposition",
    slug: "task-decomposition",
    name: "Task Decomposition & Single-Task Lifecycle",
    description: "Break requirements into scoped tasks without creating duplicate review cards.",
    category: "planning",
    tags: ["planning", "orchestration"],
    ownership_scope: "global",
    role_assignments: ["tech-leader"],
    capabilities: ["planning", "orchestration"],
    trigger_conditions: ["New requirement received"],
    instructions: [
      "1. Analyze scope, affected components, and dependencies.",
      "2. Create one implementation task with both implementer and reviewer assigned.",
      "3. Never create a separate To Do review card for an existing implementation task.",
      "4. Define clear, verifiable acceptance criteria.",
    ].join("\n"),
    expected_outputs: "Structured parent/subtask breakdown with dependencies and acceptance criteria.",
    validation_criteria: "Zero circular dependencies and zero redundant review cards.",
  },
  {
    skill_id: "tpl-caveman",
    slug: "caveman",
    name: "caveman",
    description:
      'Terse caveman voice: answer first, fluff gone, every technical fact kept. Use for /caveman, "caveman mode", "talk like caveman", "be brief", "less tokens". Stays on until "stop caveman" or "normal mode".',
    category: "communication",
    tags: ["communication", "brevity", "tokens", "caveman"],
    ownership_scope: "global",
    role_assignments: [],
    capabilities: ["communication", "summarization"],
    trigger_conditions: ["Skill enabled for all agents", "Inter-agent communication and summaries"],
    source_references: ["https://github.com/JuliusBrussee/caveman/blob/main/skills/caveman/SKILL.md"],
    instructions: [
      "# caveman",
      "",
      "Respond terse like smart caveman. All technical substance stay. Only fluff die.",
      "",
      "Caveman is a voice, not broken grammar. Reader pays per token and reads in a terminal. Every word earns its place. Every fact survives.",
      "",
      "## Why",
      "1. Every output token is billed and read. Filler costs twice.",
      "2. Code, commands, paths, numbers, errors are the payload. One changed character breaks them.",
      "3. Ceremony is expensive, grammar is cheap.",
      "4. A dropped negation costs more than every token saved. Clarity beats compression.",
      "",
      "## Rules",
      "1. Answer first: `[thing] [action] [reason]. [next step].`",
      "2. Kill ceremony: no greeting, hedging, pleasantries, recap, or closer.",
      "3. Short word: standard acronyms fine (DB, API, HTTP); no invented abbreviations.",
      "4. Articles optional, meaning never: never drop not/never/no/only/except. Numbers and units exact.",
      "5. One idea per sentence (20 words max, active voice). Clarity wins over compression.",
      "6. Payload verbatim: code, commands, paths, API names, security findings, error lines, and test evidence stay exact.",
      "7. Tool runs: bounded status — one line before multi-step run, one line per phase change, one line with result.",
      "8. Never perform caveman: no roleplay prefixes or decorative emoji. Plain prose when shorter or clearer.",
      "",
      "## When to break rules (use plain prose)",
      "1. Security warnings, irreversible actions, or step order a fragment could scramble.",
      "2. Persisted artifacts outside chat (code, comments, commits, docs, tickets, memory files).",
      "3. User questions/options or harness status lines.",
    ].join("\n"),
    expected_outputs: "Terse, token-efficient responses and inter-agent reports preserving all technical facts, paths, errors, security findings, and test evidence.",
    validation_criteria: "Zero filler, zero dropped negations, and verbatim technical payloads.",
  },
];

export function createDefaultSkillsStore({ includeTemplates = false } = {}) {
  const now = new Date().toISOString();
  const initialSkills = includeTemplates
    ? STARTER_SKILL_TEMPLATES.map((tpl) =>
        normalizeSkillRecord({
          ...tpl,
          status: "active",
          is_template: true,
          source_kind: "predefined_template",
          created_by: "system:template",
          created_at: now,
          updated_at: now,
        }),
      )
    : [];
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: now,
    skills: initialSkills,
    usageRecords: [],
  };
}

export function migrateSkillsStore(raw) {
  const defaults = createDefaultSkillsStore({ includeTemplates: false });
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    skills: Array.isArray(raw.skills) ? raw.skills.map(normalizeSkillRecord) : defaults.skills,
    usageRecords: Array.isArray(raw.usageRecords) ? raw.usageRecords : [],
  };
}

export function normalizeSkillRecord(input) {
  const now = new Date().toISOString();
  const scope = VALID_SCOPES.has(input?.ownership_scope) ? input.ownership_scope : "workspace";
  const status = VALID_STATUSES.has(input?.status) ? input.status : "draft";
  const slug = input?.slug ? String(input.slug) : slugifySkill(input?.name);
  const version = Number.isFinite(input?.version) ? Math.max(1, input.version) : 1;
  const instructions = redactSensitive(input?.instructions ?? "");

  const versions =
    Array.isArray(input?.versions) && input.versions.length > 0
      ? input.versions
      : [
          {
            version,
            instructions,
            change_reason: redactSensitive(input?.change_reason ?? "Initial version"),
            source_evidence: input?.source_references?.[0] ?? null,
            author: String(input?.created_by ?? "system"),
            reviewer: input?.reviewer ?? null,
            validation_status: status === "active" ? "validated" : "pending",
            activated_at: status === "active" ? now : null,
            created_at: input?.created_at ?? now,
          },
        ];

  return {
    skill_id: input?.skill_id ? String(input.skill_id) : createSkillId(slug),
    slug,
    name: redactSensitive(input?.name ?? "Untitled Skill"),
    description: redactSensitive(input?.description ?? ""),
    category: String(input?.category ?? "procedure"),
    tags: Array.isArray(input?.tags) ? [...new Set(input.tags.map((t) => String(t).toLowerCase().trim()).filter(Boolean))] : [],
    ownership_scope: scope,
    workspace_id: scope === "global" ? null : input?.workspace_id ? String(input.workspace_id) : null,
    component_id: scope === "component" && input?.component_id ? String(input.component_id) : null,
    role_assignments: Array.isArray(input?.role_assignments)
      ? [...new Set(input.role_assignments.map(String).filter(Boolean))]
      : [],
    agent_assignments: Array.isArray(input?.agent_assignments)
      ? [...new Set(input.agent_assignments.map(String).filter(Boolean))]
      : [],
    agent_exclusions: Array.isArray(input?.agent_exclusions)
      ? [...new Set(input.agent_exclusions.map(String).filter(Boolean))]
      : [],
    capabilities: Array.isArray(input?.capabilities)
      ? [...new Set(input.capabilities.map((c) => String(c).toLowerCase().trim()).filter(Boolean))]
      : [],
    tech_stack: Array.isArray(input?.tech_stack)
      ? [...new Set(input.tech_stack.map((s) => String(s).toLowerCase().trim()).filter(Boolean))]
      : [],
    task_types: Array.isArray(input?.task_types)
      ? [...new Set(input.task_types.map(String).filter(Boolean))]
      : [],
    trigger_conditions: Array.isArray(input?.trigger_conditions)
      ? input.trigger_conditions.map(redactSensitive)
      : [],
    prerequisites: Array.isArray(input?.prerequisites)
      ? input.prerequisites.map(redactSensitive)
      : [],
    required_context: Array.isArray(input?.required_context)
      ? input.required_context.map(redactSensitive)
      : [],
    instructions,
    expected_outputs: redactSensitive(input?.expected_outputs ?? ""),
    validation_criteria: redactSensitive(input?.validation_criteria ?? ""),
    common_mistakes: Array.isArray(input?.common_mistakes)
      ? input.common_mistakes.map(redactSensitive)
      : [],
    known_limitations: redactSensitive(input?.known_limitations ?? ""),
    source_references: Array.isArray(input?.source_references)
      ? [...new Set(input.source_references.map(redactSensitive))]
      : [],
    source_task_id: input?.source_task_id ? String(input.source_task_id) : null,
    source_revision: Number.isFinite(input?.source_revision) ? input.source_revision : null,
    is_template: Boolean(input?.is_template),
    source_kind: String(input?.source_kind ?? (input?.is_template ? "predefined_template" : "learned")),
    version,
    versions,
    status,
    revalidation_required: Boolean(input?.revalidation_required),
    revalidation_reason: input?.revalidation_reason ? redactSensitive(input.revalidation_reason) : null,
    usage_stats: {
      times_loaded: input?.usage_stats?.times_loaded ?? 0,
      last_used_at: input?.usage_stats?.last_used_at ?? null,
      associated_tasks: Array.isArray(input?.usage_stats?.associated_tasks)
        ? input.usage_stats.associated_tasks
        : [],
    },
    created_by: String(input?.created_by ?? "product-owner"),
    created_at: input?.created_at ?? now,
    last_modified_by: String(input?.last_modified_by ?? input?.created_by ?? "product-owner"),
    updated_at: input?.updated_at ?? now,
  };
}

/**
 * Validates a skill record for clarity, scope, security/prompt-injection risks, and evidence.
 */
export function validateSkillRecord(skill) {
  const issues = [];
  let unsafe = false;

  if (!String(skill?.name ?? "").trim()) issues.push("Skill name is required.");
  if (!String(skill?.instructions ?? "").trim() || String(skill.instructions).trim().length < 20) {
    issues.push("Skill instructions must contain clear procedural steps (>= 20 chars).");
  }
  if (skill?.ownership_scope !== "global" && !skill?.workspace_id) {
    issues.push(`Ownership scope "${skill?.ownership_scope}" requires a workspace_id.`);
  }
  if (skill?.ownership_scope === "component" && !skill?.component_id) {
    issues.push("Component-scoped skill requires a component_id.");
  }

  const combinedText = `${skill?.name ?? ""}\n${skill?.description ?? ""}\n${skill?.instructions ?? ""}`;
  for (const rx of UNSAFE_INSTRUCTION_PATTERNS) {
    if (rx.test(combinedText)) {
      unsafe = true;
      issues.push(`Unsafe instruction pattern detected (${rx.source}). Cannot auto-activate.`);
    }
  }
  if (combinedText.includes("[REDACTED]")) {
    issues.push("Sensitive secret pattern was redacted from skill content; review before activation.");
  }

  return { valid: issues.length === 0 && !unsafe, unsafe, issues };
}

/**
 * Searches ALL skills (active, disabled, archived, deprecated, rejected) for an equivalent skill.
 */
export function findEquivalentSkill(store, candidate) {
  const candSlug = slugifySkill(candidate?.slug || candidate?.name);
  const candName = String(candidate?.name ?? "").trim().toLowerCase();
  const candScope = candidate?.ownership_scope ?? "workspace";
  const candWs = candScope === "global" ? null : candidate?.workspace_id ?? null;

  return (
    (store?.skills ?? []).find((s) => {
      if (s.ownership_scope === candScope && s.workspace_id === candWs) {
        if (s.slug === candSlug || s.name.toLowerCase() === candName) return true;
        if (
          candidate?.source_task_id &&
          s.source_task_id &&
          s.source_task_id === candidate.source_task_id &&
          s.category === (candidate.category ?? s.category)
        ) {
          return true;
        }
      }
      return false;
    }) ?? null
  );
}

export function createSkillRecord(store, input, { allowGlobalAuto = false } = {}) {
  const scope = VALID_SCOPES.has(input?.ownership_scope) ? input.ownership_scope : "workspace";
  if (scope === "global" && !input?.is_template && !allowGlobalAuto && !input?.explicitUserApproval) {
    return {
      ok: false,
      requiresExplicitApproval: true,
      error: "Global skills cannot be created automatically; explicit Product Owner approval is required.",
      store,
    };
  }

  const candidate = normalizeSkillRecord({ ...input, ownership_scope: scope });
  const check = validateSkillRecord(candidate);
  if (check.unsafe) {
    return {
      ok: false,
      unsafe: true,
      error: check.issues.join(" "),
      issues: check.issues,
      store,
    };
  }

  const eq = findEquivalentSkill(store, candidate);
  if (eq) {
    return {
      ok: true,
      duplicate: true,
      existingSkill: eq,
      skill: eq,
      store,
    };
  }

  // Newly generated skills default to draft or pending_review — never auto-active unless explicitly validated.
  const initialStatus =
    input?.status && VALID_STATUSES.has(input.status) ? input.status : "pending_review";
  const finalSkill = { ...candidate, status: initialStatus };

  return {
    ok: true,
    duplicate: false,
    skill: finalSkill,
    validation: check,
    store: {
      ...store,
      skills: [finalSkill, ...(store?.skills ?? [])],
    },
  };
}

export function transitionSkillStatus(store, skillId, nextStatus, { reviewer = "product-owner", reason = "" } = {}) {
  if (!VALID_STATUSES.has(nextStatus)) {
    return { ok: false, error: `Invalid skill status "${nextStatus}".`, store };
  }
  const target = (store?.skills ?? []).find((s) => s.skill_id === skillId);
  if (!target) return { ok: false, error: `Skill ${skillId} not found.`, store };

  if (nextStatus === "active") {
    const check = validateSkillRecord(target);
    if (!check.valid) {
      return {
        ok: false,
        unsafe: check.unsafe,
        error: `Cannot activate skill ${skillId}: ${check.issues.join(" ")}`,
        store,
      };
    }
  }

  const now = new Date().toISOString();
  const updated = {
    ...target,
    status: nextStatus,
    revalidation_required: nextStatus === "active" ? false : target.revalidation_required,
    revalidation_reason: nextStatus === "active" ? null : target.revalidation_reason,
    last_modified_by: reviewer,
    updated_at: now,
    versions: target.versions.map((v) =>
      v.version === target.version
        ? {
            ...v,
            reviewer,
            validation_status: nextStatus === "active" ? "validated" : nextStatus,
            activated_at: nextStatus === "active" ? now : v.activated_at,
            change_reason: reason ? redactSensitive(reason) : v.change_reason,
          }
        : v,
    ),
  };

  return {
    ok: true,
    skill: updated,
    store: {
      ...store,
      skills: store.skills.map((s) => (s.skill_id === skillId ? updated : s)),
    },
  };
}

/**
 * Adds a new immutable version to an existing skill (preserving all historical versions).
 */
export function updateSkillWithNewVersion(
  store,
  skillId,
  { instructions, change_reason = "Updated procedure", source_evidence = null, author = "product-owner", activate = false } = {},
) {
  const target = (store?.skills ?? []).find((s) => s.skill_id === skillId);
  if (!target) return { ok: false, error: `Skill ${skillId} not found.`, store };

  const nextVer = (target.version ?? 1) + 1;
  const safeInst = redactSensitive(instructions ?? target.instructions);
  const check = validateSkillRecord({ ...target, instructions: safeInst });
  if (check.unsafe) {
    return { ok: false, unsafe: true, error: check.issues.join(" "), store };
  }

  const now = new Date().toISOString();
  const newVersionEntry = {
    version: nextVer,
    instructions: safeInst,
    change_reason: redactSensitive(change_reason),
    source_evidence: source_evidence ? redactSensitive(source_evidence) : null,
    author,
    reviewer: activate ? author : null,
    validation_status: activate ? "validated" : "pending",
    activated_at: activate ? now : null,
    created_at: now,
  };

  const updated = {
    ...target,
    version: nextVer,
    instructions: safeInst,
    status: activate ? "active" : "pending_review",
    revalidation_required: false,
    versions: [...target.versions, newVersionEntry],
    last_modified_by: author,
    updated_at: now,
  };

  return {
    ok: true,
    skill: updated,
    store: {
      ...store,
      skills: store.skills.map((s) => (s.skill_id === skillId ? updated : s)),
    },
  };
}

/**
 * Restores a previous immutable skill version by creating a new rollback version entry
 * (so historical execution version references remain immutable).
 */
export function rollbackSkillVersion(store, skillId, targetVersionNumber, actor = "product-owner") {
  const target = (store?.skills ?? []).find((s) => s.skill_id === skillId);
  if (!target) return { ok: false, error: `Skill ${skillId} not found.`, store };
  const historic = (target.versions ?? []).find((v) => v.version === targetVersionNumber);
  if (!historic) {
    return { ok: false, error: `Version v${targetVersionNumber} not found for ${skillId}.`, store };
  }

  return updateSkillWithNewVersion(store, skillId, {
    instructions: historic.instructions,
    change_reason: `Rollback to v${targetVersionNumber}`,
    source_evidence: historic.source_evidence,
    author: actor,
    activate: true,
  });
}

/**
 * Promotes a skill to a broader scope: component -> workspace -> global.
 * Global promotion ALWAYS requires explicit Product Owner approval.
 */
export function promoteSkillRecord(store, skillId, targetScope, { explicitUserApproval = false } = {}) {
  const source = (store?.skills ?? []).find((s) => s.skill_id === skillId);
  if (!source) return { ok: false, error: `Skill ${skillId} not found.`, store };

  const order = ["component", "workspace", "global"];
  if (order.indexOf(targetScope) <= order.indexOf(source.ownership_scope)) {
    return { ok: false, error: `Cannot promote from "${source.ownership_scope}" to "${targetScope}".`, store };
  }
  if (targetScope === "global" && !explicitUserApproval) {
    return {
      ok: false,
      requiresExplicitApproval: true,
      error: "Global skill promotion requires explicit Product Owner authorization.",
      store,
    };
  }

  return createSkillRecord(
    store,
    {
      ...source,
      skill_id: undefined,
      ownership_scope: targetScope,
      workspace_id: targetScope === "global" ? null : source.workspace_id,
      component_id: null,
      source_references: [...source.source_references, `promoted-from:${source.skill_id}@v${source.version}`],
      status: "pending_review",
      explicitUserApproval,
    },
    { allowGlobalAuto: explicitUserApproval },
  );
}

/**
 * Flags skills derived from a reopened task's affected implementation revision for revalidation,
 * suspending automatic use without invalidating unrelated skills.
 */
export function flagSkillsForRevalidation(store, { taskId, affectedRevision = null, reason = "Source task reopened" }) {
  const flagged = [];
  const nextSkills = (store?.skills ?? []).map((s) => {
    if (s.source_task_id !== taskId) return s;
    if (affectedRevision !== null && s.source_revision !== null && s.source_revision !== affectedRevision) {
      return s;
    }
    flagged.push(s.skill_id);
    return {
      ...s,
      status: s.status === "active" ? "pending_review" : s.status,
      revalidation_required: true,
      revalidation_reason: redactSensitive(reason),
      updated_at: new Date().toISOString(),
    };
  });
  return { flagged, store: { ...store, skills: nextSkills } };
}

/**
 * Records actual skill usage evidence (never fabricates improvement percentages).
 */
export function recordSkillUsage(store, { skill_id, version, agent_id, workspace_id, component_id = null, task_id = null, delivery_status = "delivered" }) {
  const now = new Date().toISOString();
  const usage = {
    usage_id: `use-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`,
    skill_id,
    version,
    agent_id,
    workspace_id,
    component_id,
    task_id,
    delivery_status,
    timestamp: now,
  };
  const nextSkills = (store?.skills ?? []).map((s) => {
    if (s.skill_id !== skill_id) return s;
    const tasks = task_id
      ? [...new Set([...(s.usage_stats?.associated_tasks ?? []), task_id])]
      : s.usage_stats?.associated_tasks ?? [];
    return {
      ...s,
      usage_stats: {
        times_loaded: (s.usage_stats?.times_loaded ?? 0) + 1,
        last_used_at: now,
        associated_tasks: tasks,
      },
    };
  });
  return {
    usage,
    store: {
      ...store,
      skills: nextSkills,
      usageRecords: [usage, ...(store?.usageRecords ?? [])].slice(0, 500),
    },
  };
}

/**
 * Portable SKILL.md export and validated inactive-by-default import.
 */
export function exportSkillToMarkdown(skill) {
  return [
    "---",
    `name: ${skill.name}`,
    `slug: ${skill.slug}`,
    `description: ${skill.description}`,
    `category: ${skill.category}`,
    `ownership_scope: ${skill.ownership_scope}`,
    `version: ${skill.version}`,
    `roles: [${(skill.role_assignments ?? []).join(", ")}]`,
    "---",
    "",
    `# ${skill.name}`,
    "",
    skill.instructions,
    "",
    "## Expected Outputs",
    skill.expected_outputs || "Verified task result.",
    "",
    "## Validation Criteria",
    skill.validation_criteria || "Meet acceptance criteria.",
    "",
  ].join("\n");
}

/**
 * Parses YAML frontmatter from a portable SKILL.md string, supporting both
 * single-line `key: value` and multi-line folded/literal (`>` / `|`) scalars.
 */
export function parseSkillFrontmatter(markdownText) {
  const text = String(markdownText ?? "");
  const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const meta = {};
  const body = fmMatch ? fmMatch[2].trim() : text.trim();
  if (!fmMatch) return { meta, body };

  let currentKey = null;
  let blockLines = [];
  const flushBlock = () => {
    if (currentKey) {
      meta[currentKey] = blockLines.join(" ").trim();
      currentKey = null;
      blockLines = [];
    }
  };

  for (const line of fmMatch[1].split(/\r?\n/)) {
    if (currentKey && (/^\s+/.test(line) || line.trim() === "")) {
      if (line.trim()) blockLines.push(line.trim());
      continue;
    }
    flushBlock();
    const idx = line.indexOf(":");
    if (idx > 0) {
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      if (val === ">" || val === "|") {
        currentKey = key;
        blockLines = [];
      } else {
        meta[key] = val;
      }
    }
  }
  flushBlock();
  return { meta, body };
}

/**
 * Resolves active, non-revalidation-required skills eligible for an agent's
 * startup bootstrap prompt, deduplicated by slug.
 */
export function resolveBootstrapActiveSkills({ skillsStore, workspaceId = null, roleId = null } = {}) {
  const seen = new Set();
  const out = [];
  for (const s of skillsStore?.skills ?? []) {
    if (!s || s.status !== "active" || s.revalidation_required) continue;
    if (s.ownership_scope === "workspace" && s.workspace_id !== workspaceId) continue;
    if (s.ownership_scope === "component") continue;
    if (roleId && (s.agent_exclusions ?? []).includes(roleId)) continue;
    const roleMatch =
      (s.role_assignments ?? []).length === 0 ||
      (roleId && (s.role_assignments ?? []).includes(roleId)) ||
      (roleId && (s.agent_assignments ?? []).includes(roleId));
    if (!roleMatch) continue;
    const key = s.slug || s.skill_id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

export function importSkillFromMarkdown(
  store,
  markdownText,
  {
    workspaceId = null,
    scope = null,
    explicitUserApproval = false,
    sourceReference = null,
    activate = false,
  } = {},
) {
  const { meta, body } = parseSkillFrontmatter(markdownText);

  const resolvedScope =
    scope && VALID_SCOPES.has(scope)
      ? scope
      : meta.ownership_scope === "global" && explicitUserApproval
        ? "global"
        : meta.ownership_scope && VALID_SCOPES.has(meta.ownership_scope) && meta.ownership_scope !== "global"
          ? meta.ownership_scope
          : "workspace";
  const candidate = normalizeSkillRecord({
    name: meta.name || "Imported Skill",
    slug: meta.slug || slugifySkill(meta.name || "imported-skill"),
    description: meta.description || "Imported portable skill",
    category: meta.category || "procedure",
    ownership_scope: resolvedScope,
    workspace_id: resolvedScope === "global" ? null : workspaceId,
    instructions: body,
    source_kind: "imported",
    source_references: sourceReference ? [sourceReference] : [],
    status: activate ? "active" : "pending_review",
  });

  const check = validateSkillRecord(candidate);
  if (check.unsafe) {
    return {
      ok: false,
      unsafe: true,
      error: `Imported skill rejected by security validation: ${check.issues.join(" ")}`,
      issues: check.issues,
      store,
    };
  }

  return createSkillRecord(
    store,
    { ...candidate, status: activate ? "active" : "pending_review", explicitUserApproval },
    { allowGlobalAuto: Boolean(explicitUserApproval) },
  );
}
