// Centralized Multi-Item Knowledge Extraction, Routing, Persistence & Retrieval Engine.
// Reuses autoskill-pipeline.js for procedural skills and memory-service.js for scoped persistence.

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";
import {
  MEMORY_SCOPES,
  MEMORY_CATEGORIES,
  MEMORY_EVIDENCE_TYPES,
  STRUCTURED_MEMORY_CATEGORIES,
  resolveMemoryCategory,
  upsertMemoryRecord,
  buildAgentExecutionContext,
  textSimilarity,
  hasRepetitiveSentences,
  isPromptLikeText,
} from "./memory-service.js";
import { evaluateSecurityGate } from "./security-center-service.js";
import {
  KNOWLEDGE_CLASSES,
  SKILL_DECISIONS,
  validateUntrustedLearningInput,
  stripSpecificArtifacts,
  runAutoSkillPipeline,
} from "./autoskill-pipeline.js";
import {
  createSkillRecord,
  updateSkillWithNewVersion,
} from "./skill-service.js";

export const EXTENDED_KNOWLEDGE_CLASSES = {
  ...KNOWLEDGE_CLASSES,
  PROJECT_KNOWLEDGE: "PROJECT_KNOWLEDGE",
};

export const MEMORY_DECISIONS = {
  SAVE: "SAVE",
  NO_KNOWLEDGE_TO_SAVE: "NO_KNOWLEDGE_TO_SAVE",
};

export const LEARNING_TRIGGERS = {
  TASK_COMPLETED: "task_completed",
  TASK_FAILED: "task_failed",
  SESSION_COMPLETED: "session_completed",
  AGENT_CORRECTION: "agent_correction",
  USER_FEEDBACK: "user_feedback",
  VERIFIED_DISCOVERY: "verified_discovery",
};

const DIR_STRUCTURE_RX =
  /(?:\b(?:docs|layouts|mods|tests|src|app|components|services)\/|\b(?:struktur\s+folder|directory\s+structure|project\s+structure|direktori\s+utama|folder\s+project)\b)/i;
const PROJECT_CONV_RX =
  /\b(convention|aturan\s+folder|project\s+rule|naming\s+rule|must\s+live\s+in|store\s+under|coding\s+standard|format\s+id|teamsByProject)\b/i;
const USER_PREF_RX =
  /\b(prefer|preference|preferensi|selalu\s+gunakan|jangan\s+ubah|jangan\s+dihapus|pisahin|always\s+use|never\s+use|do\s+not\s+use|ingat|simpan\s+di\s+memory)\b/i;
const SEMANTIC_RX =
  /\b(architecture|contract|schema|endpoint|persists?\s+in|uses\s+port|depends\s+on|fakta\s+teknis|root\s+cause|penyebab|diperbaiki|implemented|verified|lulus|passed|solution|resolved|workaround|limitation)\b/i;
const TRIVIAL_SEG_RX =
  /^(?:agent\s+)?(?:menghitung|calculated?|computed?)\b|\b\d+\s*[-+*/]\s*\d+\b/i;
const ROUTINE_STATUS_RX =
  /^(?:task\s+(?:started|completed|done|assigned|updated|created)|session\s+(?:started|completed|exited)|status:\s*\w+|no\s+changes|ok|done|completed)\.?$/i;

/**
 * Checks whether a task has passed QA + Security + Product Owner approval gates.
 */
export function isTaskGateApproved(task, securityAllowed = true) {
  if (securityAllowed === false) return false;
  if (!task) return true;
  if (task.status === undefined && task.approval_status === undefined) return true;
  if (task.status !== "done") return false;
  if (task.review_status !== "passed") return false;
  if (task.approval_status !== "approved") return false;
  if (task.blocker) return false;
  if (task.task_type === "bug" && task.bug_resolution?.regression_passed !== true) return false;
  return true;
}

/**
 * Formats structured memory fields, omitting inapplicable/empty fields and never fabricating.
 */
export function formatStructuredMemoryContent(fields = {}) {
  const ordered = [
    ["Problem", fields.problem],
    ["Root Cause", fields.rootCause],
    ["Solution", fields.solution],
    ["Validation", fields.validation],
    ["Lesson", fields.lesson],
    ["Scope", fields.scope],
    ["Evidence", fields.evidence],
  ];
  const lines = [];
  for (const [label, val] of ordered) {
    const clean = typeof val === "string" ? stripSpecificArtifacts(redactSensitive(val)).trim() : "";
    if (clean) lines.push(`${label}: ${clean}`);
  }
  return lines.join("\n");
}

/**
 * Memory Quality Gate: returns SAVE or NO_KNOWLEDGE_TO_SAVE.
 * Rejects prompt copies, repetitive sentences, duplicates, credentials, and invalid scope/category.
 */
export function evaluateMemoryQualityGate({
  title = "",
  content = "",
  category = "summary",
  scope = "workspace",
  evidenceType = MEMORY_EVIDENCE_TYPES.AGENT_REPORTED,
  task = null,
  existingRecords = [],
  workspaceId = null,
} = {}) {
  const reasons = [];
  const cleanTitle = String(title ?? "").trim();
  const cleanContent = String(content ?? "").trim();

  if (!cleanTitle || cleanContent.length < 15) {
    reasons.push("Empty or insufficient knowledge content.");
  }
  if (TRIVIAL_SEG_RX.test(cleanContent) || ROUTINE_STATUS_RX.test(cleanContent)) {
    reasons.push("Trivial or routine status-only text.");
  }
  const sec = validateUntrustedLearningInput(`${cleanTitle}\n${cleanContent}`);
  if (sec.hasInjection) {
    reasons.push("Prompt injection detected.");
  }
  if (sec.hasCredentials) {
    reasons.push("Credentials detected.");
  }
  if (!MEMORY_SCOPES.includes(scope)) {
    reasons.push(`Invalid scope "${scope}".`);
  }
  const resolvedCat = resolveMemoryCategory(category);
  if (!MEMORY_CATEGORIES.includes(resolvedCat.category)) {
    reasons.push(`Invalid category "${category}".`);
  }

  if (evidenceType !== MEMORY_EVIDENCE_TYPES.USER_PROVIDED) {
    if (isPromptLikeText(cleanContent, task)) {
      reasons.push("Content matches or repeats task prompt/instruction.");
    }
    if (hasRepetitiveSentences(cleanContent)) {
      reasons.push("Repetitive sentences detected.");
    }
  }

  const dup = (existingRecords ?? []).some(
    (r) =>
      !r.archived &&
      (!workspaceId || r.workspace_id === workspaceId || r.scope === "global") &&
      (String(r.content ?? "").trim().toLowerCase() === cleanContent.toLowerCase() ||
        (String(r.title ?? "").trim().toLowerCase() === cleanTitle.toLowerCase() &&
          textSimilarity(r.content, cleanContent) >= 0.72)),
  );
  if (dup) {
    reasons.push("Duplicate of existing memory record.");
  }

  return {
    passed: reasons.length === 0,
    decision: reasons.length === 0 ? MEMORY_DECISIONS.SAVE : MEMORY_DECISIONS.NO_KNOWLEDGE_TO_SAVE,
    reasons,
  };
}

/**
 * Splits multi-source experience (observations, tool results, verified task outputs, user feedback)
 * into zero, one, or multiple distinct knowledge items. Never uses task.description as memory content.
 */
export function extractMultiItemKnowledge({
  trigger = LEARNING_TRIGGERS.SESSION_COMPLETED,
  task = null,
  observations = [],
  toolResults = [],
  userFeedback = "",
  rawText = "",
  verified = true,
  securityAllowed = true,
  existingRecords = [],
  workspaceId = null,
} = {}) {
  const items = [];
  const seenKeys = new Set();
  const gateApproved = isTaskGateApproved(task, securityAllowed);
  const effectiveVerified = Boolean(verified) && gateApproved;

  const isPromptDuplicate = (s) => {
    if (!task) return false;
    return (
      (task.description && textSimilarity(s, task.description) >= 0.72) ||
      (task.title && s.length <= task.title.length + 20 && textSimilarity(s, task.title) >= 0.8)
    );
  };

  const pushItem = (item) => {
    const scope = item.scope ?? (task?.task_id && item.classification === EXTENDED_KNOWLEDGE_CLASSES.EPISODIC ? "task" : "workspace");
    const gate = evaluateMemoryQualityGate({
      title: item.title,
      content: item.content,
      category: item.category,
      scope,
      evidenceType: item.evidence_type,
      task,
      existingRecords,
      workspaceId,
    });
    if (!gate.passed) return;
    const key = `${item.classification}::${item.title.toLowerCase()}::${item.content.slice(0, 80).toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    items.push(item);
  };

  // Never include task.description (prompt/instruction) in extraction sources.
  const sources = [
    ...(Array.isArray(observations) ? observations : []),
    ...(Array.isArray(toolResults) ? toolResults : []),
    task?.execution_result,
    task?.review_result,
    task?.bug_resolution?.root_cause_verified,
    rawText,
  ]
    .filter((s) => typeof s === "string" && s.trim().length > 0)
    .map((s) => s.trim())
    .filter((s) => !isPromptDuplicate(s));

  const fullText = sources.join("\n");

  // 1. Check security on untrusted input first
  const sec = validateUntrustedLearningInput(`${fullText}\n${userFeedback}`);
  if (sec.hasInjection) {
    return {
      blockedBySecurity: true,
      reason: "Prompt injection detected in learning source; discarded.",
      decision: MEMORY_DECISIONS.NO_KNOWLEDGE_TO_SAVE,
      items: [],
    };
  }

  // 2. User feedback / correction -> USER_PREFERENCE or CODING_CONVENTION
  if (String(userFeedback ?? "").trim()) {
    const fb = redactSensitive(String(userFeedback).trim());
    if (!validateUntrustedLearningInput(fb).hasCredentials && !TRIVIAL_SEG_RX.test(fb)) {
      const isConv = PROJECT_CONV_RX.test(fb);
      const cls = isConv
        ? EXTENDED_KNOWLEDGE_CLASSES.PROJECT_CONVENTION
        : EXTENDED_KNOWLEDGE_CLASSES.USER_PREFERENCE;
      const catInfo = isConv
        ? STRUCTURED_MEMORY_CATEGORIES.CODING_CONVENTION
        : STRUCTURED_MEMORY_CATEGORIES.USER_PREFERENCE;
      pushItem({
        classification: cls,
        title: isConv ? "Project Rule from Feedback" : "User Preference",
        content: stripSpecificArtifacts(fb),
        category: catInfo.category,
        category_label: catInfo.label,
        evidence_type: MEMORY_EVIDENCE_TYPES.USER_PROVIDED,
        verified: true,
      });
    }
  }

  // 3. Project Directory / Codebase Structure Discovery -> PROJECT_KNOWLEDGE
  if (DIR_STRUCTURE_RX.test(fullText) && !TRIVIAL_SEG_RX.test(fullText)) {
    const dirLines = [
      ...new Set(
        fullText
          .split(/\r?\n/)
          .filter((ln) => /(?:docs|layouts|mods|tests|src|app|direktori|folder|berisi|fungsi)/i.test(ln))
          .map((ln) => stripSpecificArtifacts(ln))
          .filter(Boolean),
      ),
    ];
    const summaryContent = (dirLines.length > 0 ? dirLines : [stripSpecificArtifacts(fullText)])
      .join("\n")
      .slice(0, 1200);
    if (summaryContent.length >= 20) {
      pushItem({
        classification: EXTENDED_KNOWLEDGE_CLASSES.PROJECT_KNOWLEDGE,
        title: "Project Directory Structure & Module Roles",
        content: summaryContent,
        category: STRUCTURED_MEMORY_CATEGORIES.PROJECT_KNOWLEDGE.category,
        category_label: STRUCTURED_MEMORY_CATEGORIES.PROJECT_KNOWLEDGE.label,
        evidence_type: effectiveVerified ? MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION : MEMORY_EVIDENCE_TYPES.AGENT_REPORTED,
        verified: effectiveVerified,
      });
    }
  }

  // 4. Verified Solution / Troubleshooting / Conventions / Semantic Technical Facts
  const rawSolutionText = String(task?.bug_resolution?.root_cause_verified || task?.execution_result || "").trim();
  const hasMeaningfulSolution =
    rawSolutionText.length >= 25 &&
    !ROUTINE_STATUS_RX.test(rawSolutionText) &&
    !TRIVIAL_SEG_RX.test(rawSolutionText) &&
    !isPromptLikeText(rawSolutionText, task) &&
    !DIR_STRUCTURE_RX.test(rawSolutionText);

  let structuredSolutionCreated = false;
  if (effectiveVerified && task?.task_id && hasMeaningfulSolution) {
    const structuredFields = {
      problem: task.bug_resolution?.reproduction_steps || (task.task_type === "bug" ? task.title : ""),
      rootCause: task.bug_resolution?.root_cause_verified || "",
      solution: task.execution_result || "",
      validation: task.bug_resolution?.verification_evidence || task.review_result || "",
      scope: task.component_id ? `component:${task.component_id}` : `workspace:${task.project_id ?? "default"}`,
      evidence: `task:${task.task_id}`,
    };
    const formatted = formatStructuredMemoryContent(structuredFields);
    if (formatted.length >= 20) {
      const catInfo =
        task.task_type === "bug"
          ? STRUCTURED_MEMORY_CATEGORIES.VERIFIED_SOLUTION
          : STRUCTURED_MEMORY_CATEGORIES.TECHNICAL_KNOWLEDGE;
      pushItem({
        classification: EXTENDED_KNOWLEDGE_CLASSES.SEMANTIC,
        title: stripSpecificArtifacts(task.title || "Verified Solution").slice(0, 80),
        content: formatted.slice(0, 1200),
        category: catInfo.category,
        category_label: catInfo.label,
        structured_fields: structuredFields,
        evidence_type: MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION,
        verified: true,
      });
      structuredSolutionCreated = true;
    }
  }

  for (const src of sources) {
    if (validateUntrustedLearningInput(src).hasCredentials) continue;
    if (TRIVIAL_SEG_RX.test(src)) continue;

    if (USER_PREF_RX.test(src) && !DIR_STRUCTURE_RX.test(src)) {
      pushItem({
        classification: EXTENDED_KNOWLEDGE_CLASSES.USER_PREFERENCE,
        title: "Observed User Preference",
        content: stripSpecificArtifacts(src).slice(0, 600),
        category: STRUCTURED_MEMORY_CATEGORIES.USER_PREFERENCE.category,
        category_label: STRUCTURED_MEMORY_CATEGORIES.USER_PREFERENCE.label,
        evidence_type: MEMORY_EVIDENCE_TYPES.USER_PROVIDED,
        verified: true,
      });
    } else if (PROJECT_CONV_RX.test(src)) {
      pushItem({
        classification: EXTENDED_KNOWLEDGE_CLASSES.PROJECT_CONVENTION,
        title: "Project Convention",
        content: stripSpecificArtifacts(src).slice(0, 600),
        category: STRUCTURED_MEMORY_CATEGORIES.CODING_CONVENTION.category,
        category_label: STRUCTURED_MEMORY_CATEGORIES.CODING_CONVENTION.label,
        evidence_type: effectiveVerified ? MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION : MEMORY_EVIDENCE_TYPES.AGENT_REPORTED,
        verified: effectiveVerified,
      });
    } else if (
      SEMANTIC_RX.test(src) &&
      !DIR_STRUCTURE_RX.test(src) &&
      !(structuredSolutionCreated && (src === task?.execution_result || src === task?.bug_resolution?.root_cause_verified))
    ) {
      const isIssue = /\b(bug|error|fail|blocked|limitation|workaround)\b/i.test(src);
      const catInfo = isIssue
        ? STRUCTURED_MEMORY_CATEGORIES.TROUBLESHOOTING
        : STRUCTURED_MEMORY_CATEGORIES.TECHNICAL_KNOWLEDGE;
      pushItem({
        classification: EXTENDED_KNOWLEDGE_CLASSES.SEMANTIC,
        title: stripSpecificArtifacts(task?.title || catInfo.label).slice(0, 80),
        content: stripSpecificArtifacts(src).slice(0, 800),
        category: catInfo.category,
        category_label: catInfo.label,
        evidence_type: effectiveVerified ? MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION : MEMORY_EVIDENCE_TYPES.AGENT_REPORTED,
        verified: effectiveVerified,
      });
    }
  }

  // 5. Relevant Episodic Memory (ONLY from actual execution/review output, NEVER from fullText/prompt)
  const rawEp = task?.execution_result || task?.review_result || task?.bug_resolution?.root_cause_verified || "";
  const isTrivialOnly = TRIVIAL_SEG_RX.test(fullText) && !DIR_STRUCTURE_RX.test(fullText);
  if (
    !isTrivialOnly &&
    rawEp &&
    !isPromptDuplicate(rawEp) &&
    !isPromptLikeText(rawEp, task) &&
    !ROUTINE_STATUS_RX.test(rawEp.trim()) &&
    (task || trigger === LEARNING_TRIGGERS.TASK_FAILED)
  ) {
    const epTitle = task?.title
      ? `Episode: ${stripSpecificArtifacts(task.title).slice(0, 72)}`
      : `Episode: ${trigger.replace(/_/g, " ")}`;
    const epContent = stripSpecificArtifacts(rawEp).slice(0, 500);
    if (epContent.length >= 15 && !TRIVIAL_SEG_RX.test(epContent)) {
      pushItem({
        classification: EXTENDED_KNOWLEDGE_CLASSES.EPISODIC,
        title: epTitle,
        content: epContent,
        category: trigger === LEARNING_TRIGGERS.TASK_FAILED ? "issue" : "summary",
        evidence_type: effectiveVerified ? MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION : MEMORY_EVIDENCE_TYPES.AGENT_REPORTED,
        verified: effectiveVerified,
      });
    }
  }

  return {
    blockedBySecurity: false,
    decision: items.length > 0 ? MEMORY_DECISIONS.SAVE : MEMORY_DECISIONS.NO_KNOWLEDGE_TO_SAVE,
    items,
  };
}

/**
 * Routes and persists extracted knowledge items + optional procedural skill candidate.
 * Respects read-only mode, manual policy, workspace isolation, and idempotency.
 */
export function runCentralizedKnowledgeExtraction({
  trigger = LEARNING_TRIGGERS.SESSION_COMPLETED,
  workspaceId,
  componentId = null,
  agentId = null,
  task = null,
  workRecord = null,
  observations = [],
  toolResults = [],
  errors = [],
  attemptedSolutions = [],
  successfulSolutions = [],
  constraints = [],
  userFeedback = "",
  rawText = "",
  verified = true,
  readOnly = false,
  securityStore = null,
  securityGate = null,
  learningStore,
  memoryStore,
  skillsStore,
} = {}) {
  const startMs = Date.now();
  const execId = `lex-${startMs.toString(36)}-${Math.floor(Math.random() * 10000).toString(36)}`;
  const mode = learningStore?.policy?.mode ?? "automatic";

  const makeTrace = (overrides = {}) => ({
    learning_execution_id: execId,
    task_id: task?.task_id ?? null,
    workspace_id: workspaceId ?? null,
    trigger_source: trigger,
    pipeline_stage: "completed",
    extracted_knowledge_count: 0,
    knowledge_classification: null,
    skill_candidate: null,
    quality_evaluation_result: null,
    decision: SKILL_DECISIONS.NO_NEW_KNOWLEDGE,
    rejection_reason: null,
    persistence_status: "skipped",
    registry_status: "unchanged",
    execution_duration_ms: Math.max(0, Date.now() - startMs),
    error_details: null,
    timestamp: new Date().toISOString(),
    ...overrides,
  });

  if (readOnly || mode === "manual") {
    const reason = readOnly ? "Read-only mode active." : "Auto Learning is set to Manual.";
    return {
      ok: true,
      skipped: true,
      decision: SKILL_DECISIONS.POLICY_REJECTED,
      reason,
      persistedMemoryIds: [],
      persistedSkillIds: [],
      items: [],
      trace: makeTrace({
        pipeline_stage: "policy_gate",
        decision: SKILL_DECISIONS.POLICY_REJECTED,
        rejection_reason: reason,
      }),
      memoryStore,
      skillsStore,
      learningStore,
    };
  }

  if (!workspaceId) {
    return {
      ok: false,
      decision: SKILL_DECISIONS.POLICY_REJECTED,
      reason: "workspaceId is required for isolated persistence.",
      persistedMemoryIds: [],
      persistedSkillIds: [],
      items: [],
      trace: makeTrace({
        pipeline_stage: "policy_gate",
        decision: SKILL_DECISIONS.POLICY_REJECTED,
        rejection_reason: "Missing workspaceId.",
      }),
      memoryStore,
      skillsStore,
      learningStore,
    };
  }

  const secGateRes =
    securityGate ??
    (securityStore
      ? evaluateSecurityGate(securityStore, {
          workspaceId,
          taskId: task?.task_id ?? null,
          componentId,
        })
      : { allowed: true, blockers: [] });
  const gateApproved = isTaskGateApproved(task, secGateRes.allowed);
  const effectiveVerified = Boolean(verified) && gateApproved;

  const extracted = extractMultiItemKnowledge({
    trigger,
    task,
    observations: [...observations, ...errors, ...attemptedSolutions, ...successfulSolutions],
    toolResults,
    userFeedback,
    rawText,
    verified: effectiveVerified,
    securityAllowed: secGateRes.allowed,
    existingRecords: memoryStore?.records ?? [],
    workspaceId,
  });

  if (extracted.blockedBySecurity) {
    return {
      ok: false,
      blockedBySecurity: true,
      decision: SKILL_DECISIONS.POLICY_REJECTED,
      reason: extracted.reason,
      persistedMemoryIds: [],
      persistedSkillIds: [],
      items: [],
      trace: makeTrace({
        pipeline_stage: "security_validation",
        decision: SKILL_DECISIONS.POLICY_REJECTED,
        rejection_reason: extracted.reason,
      }),
      memoryStore,
      skillsStore,
      learningStore,
    };
  }

  let nextMemStore = memoryStore;
  let nextSkillsStore = skillsStore;
  const persistedMemoryIds = [];
  const persistedSkillIds = [];
  const sourceRef = task?.task_id
    ? `task:${task.task_id}`
    : `trigger:${trigger}:${agentId || "system"}`;

  // Route non-skill knowledge items to scoped Memory (never auto-promoted to global)
  for (const item of extracted.items) {
    if (!nextMemStore) break;
    const scope =
      item.classification === EXTENDED_KNOWLEDGE_CLASSES.EPISODIC && task?.task_id
        ? "task"
        : componentId
          ? "component"
          : "workspace";

    const memRes = upsertMemoryRecord(nextMemStore, {
      scope,
      workspace_id: workspaceId,
      component_id: scope === "component" || scope === "task" ? componentId : null,
      agent_id: scope === "task" ? agentId : null,
      task_id: scope === "task" ? task.task_id : null,
      title: item.title,
      content: item.content,
      category: item.category,
      category_label: item.category_label ?? null,
      structured_fields: item.structured_fields ?? null,
      knowledge_type: item.classification,
      source_reference: sourceRef,
      evidence_type: item.evidence_type,
    });

    if (memRes.ok && !memRes.duplicate) {
      nextMemStore = memRes.store;
      persistedMemoryIds.push(memRes.record.memory_id);
    }
  }

  // Always evaluate procedural skill candidate whenever ANY learning source exists
  const hasAnySource = Boolean(
    task ||
      rawText ||
      observations.length > 0 ||
      toolResults.length > 0 ||
      errors.length > 0 ||
      successfulSolutions.length > 0,
  );

  let skillDecision = SKILL_DECISIONS.NO_NEW_KNOWLEDGE;
  let skillClassification = extracted.items[0]?.classification ?? null;
  let skillCandidateName = null;
  let qualityResult = null;
  let rejectionReason = null;
  let persistenceStatus = persistedMemoryIds.length > 0 ? "memory_persisted" : "skipped";
  let registryStatus = "unchanged";

  if (nextSkillsStore && hasAnySource && effectiveVerified) {
    const skillPipe = runAutoSkillPipeline({
      task,
      workRecord,
      observations,
      toolResults,
      errors,
      attemptedSolutions,
      successfulSolutions,
      constraints,
      rawText,
      verified,
      workspaceId,
      componentId,
      skillsStore: nextSkillsStore,
    });

    skillClassification = skillPipe.classification ?? skillClassification;
    qualityResult = skillPipe.quality ?? null;
    skillCandidateName = skillPipe.skillCandidate?.name ?? null;

    if (skillPipe.decision === SKILL_DECISIONS.CREATE_SKILL && skillPipe.skillCandidate) {
      const skRes = createSkillRecord(nextSkillsStore, {
        ...skillPipe.skillCandidate,
        source_references: [sourceRef],
        source_task_id: task?.task_id ?? null,
        created_by: "centralized-learning",
        status: "candidate",
      });
      if (skRes.ok && !skRes.duplicate) {
        nextSkillsStore = skRes.store;
        persistedSkillIds.push(skRes.skill.skill_id);
        skillDecision = SKILL_DECISIONS.CREATE_SKILL;
        persistenceStatus = "persisted";
        registryStatus = "registered_candidate";
      } else if (skRes.duplicate) {
        skillDecision = SKILL_DECISIONS.DUPLICATE_SKILL;
        rejectionReason = `Duplicate of existing skill "${skRes.existing?.name ?? skRes.existing?.slug}".`;
      } else {
        skillDecision = SKILL_DECISIONS.QUALITY_REJECTED;
        rejectionReason = skRes.error ?? "Skill validation failed.";
      }
    } else if (
      skillPipe.decision === SKILL_DECISIONS.UPDATE_SKILL &&
      skillPipe.discovery?.existingSkill &&
      skillPipe.skillCandidate
    ) {
      const existing = skillPipe.discovery.existingSkill;
      const targetScope = skillPipe.skillCandidate.ownership_scope ?? "workspace";
      const sameWorkspaceScope =
        (existing.ownership_scope ?? "workspace") === targetScope &&
        (targetScope === "global" || existing.workspace_id === workspaceId) &&
        (targetScope !== "component" || (existing.component_id ?? null) === (componentId ?? null));

      if (!sameWorkspaceScope) {
        const skRes = createSkillRecord(nextSkillsStore, {
          ...skillPipe.skillCandidate,
          source_references: [sourceRef],
          source_task_id: task?.task_id ?? null,
          created_by: "centralized-learning",
          status: "candidate",
        });
        if (skRes.ok && !skRes.duplicate) {
          nextSkillsStore = skRes.store;
          persistedSkillIds.push(skRes.skill.skill_id);
          skillDecision = SKILL_DECISIONS.CREATE_SKILL;
          persistenceStatus = "persisted";
          registryStatus = "registered_candidate";
        }
      } else {
        const upd = updateSkillWithNewVersion(nextSkillsStore, existing.skill_id, {
          instructions: skillPipe.skillCandidate.instructions,
          change_reason: `Consolidated improvement from ${sourceRef}`,
          source_evidence: sourceRef,
          author: "centralized-learning",
          activate: false,
        });
        if (upd.ok) {
          nextSkillsStore = upd.store;
          persistedSkillIds.push(existing.skill_id);
          skillDecision = SKILL_DECISIONS.UPDATE_SKILL;
          persistenceStatus = "persisted";
          registryStatus = "updated_version";
        }
      }
    } else if (skillPipe.decision === SKILL_DECISIONS.DISCARD) {
      skillDecision = SKILL_DECISIONS.NO_NEW_KNOWLEDGE;
      rejectionReason = skillPipe.quality?.reasons?.[0] ?? "No new procedural knowledge.";
    } else if (skillPipe.decision === SKILL_DECISIONS.QUARANTINE) {
      skillDecision = SKILL_DECISIONS.POLICY_REJECTED;
      rejectionReason = skillPipe.quality?.reasons?.[0] ?? "Quarantined by security policy.";
    } else if (skillPipe.decision === SKILL_DECISIONS.REJECT) {
      const rText = skillPipe.quality?.reasons?.[0] ?? "Rejected by quality gate.";
      skillDecision = /unverified/i.test(rText)
        ? SKILL_DECISIONS.INSUFFICIENT_EVIDENCE
        : /duplicate/i.test(rText)
          ? SKILL_DECISIONS.DUPLICATE_SKILL
          : SKILL_DECISIONS.QUALITY_REJECTED;
      rejectionReason = rText;
    } else {
      skillDecision = skillPipe.decision;
      rejectionReason = skillPipe.quality?.reasons?.[0] ?? null;
    }
  }

  const memoryDecision =
    persistedMemoryIds.length > 0 ? MEMORY_DECISIONS.SAVE : MEMORY_DECISIONS.NO_KNOWLEDGE_TO_SAVE;

  const trace = makeTrace({
    pipeline_stage: "skill_decision",
    extracted_knowledge_count: extracted.items.length + (persistedSkillIds.length > 0 ? 1 : 0),
    knowledge_classification: skillClassification,
    skill_candidate: skillCandidateName,
    quality_evaluation_result: qualityResult,
    decision: skillDecision,
    rejection_reason: rejectionReason ? redactSensitive(rejectionReason) : null,
    persistence_status: persistenceStatus,
    registry_status: registryStatus,
  });

  return {
    ok: true,
    skipped: false,
    decision: skillDecision,
    memoryDecision,
    items: extracted.items,
    persistedMemoryIds,
    persistedSkillIds,
    trace,
    memoryStore: nextMemStore,
    skillsStore: nextSkillsStore,
    learningStore,
  };
}

/**
 * Retrieves verified, non-stale project knowledge & memory for an agent before starting a task.
 */
export function retrieveRelevantProjectKnowledge({
  workspace,
  components = [],
  role,
  task = null,
  memoryStore,
  maxChars = 2500,
} = {}) {
  // Filter out stale records first so agents never treat invalidated facts as fresh
  const freshStore = memoryStore
    ? {
        ...memoryStore,
        records: (memoryStore.records ?? []).filter((r) => !r.stale),
      }
    : memoryStore;

  const ctx = buildAgentExecutionContext({
    memoryStore: freshStore,
    workspace,
    components,
    role,
    task,
    maxChars,
  });

  const staleCount = (memoryStore?.records ?? []).filter(
    (r) => !r.archived && r.stale && r.workspace_id === workspace?.workspace_id,
  ).length;

  return {
    ...ctx,
    staleCount,
  };
}
