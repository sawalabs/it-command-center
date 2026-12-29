// Centralized Multi-Item Knowledge Extraction, Routing, Persistence & Retrieval Engine.
// Reuses autoskill-pipeline.js for procedural skills and memory-service.js for scoped persistence.

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";
import {
  MEMORY_EVIDENCE_TYPES,
  upsertMemoryRecord,
  buildAgentExecutionContext,
} from "./memory-service.js";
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
  /\b(architecture|contract|schema|endpoint|persists?\s+in|uses\s+port|depends\s+on|fakta\s+teknis|root\s+cause|penyebab|diperbaiki|implemented|verified|lulus|passed)\b/i;
const TRIVIAL_SEG_RX =
  /^(?:agent\s+)?(?:menghitung|calculated?|computed?)\b|\b\d+\s*[-+*/]\s*\d+\b/i;

/**
 * Splits multi-source experience (task, observations, tool results, user feedback, raw text)
 * into zero, one, or multiple distinct knowledge items with independent classifications.
 */
export function extractMultiItemKnowledge({
  trigger = LEARNING_TRIGGERS.SESSION_COMPLETED,
  task = null,
  observations = [],
  toolResults = [],
  userFeedback = "",
  rawText = "",
  verified = true,
} = {}) {
  const items = [];
  const seenKeys = new Set();

  const pushItem = (item) => {
    const key = `${item.classification}::${item.title.toLowerCase()}::${item.content.slice(0, 80).toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    items.push(item);
  };

  // Combine verified observation + tool results + task outputs
  const sources = [
    ...(Array.isArray(observations) ? observations : []),
    ...(Array.isArray(toolResults) ? toolResults : []),
    task?.description,
    task?.execution_result,
    task?.review_result,
    task?.bug_resolution?.root_cause_verified,
    rawText,
  ]
    .filter((s) => typeof s === "string" && s.trim().length > 0)
    .map((s) => s.trim());

  const fullText = sources.join("\n");

  // 1. Check security on untrusted input first
  const sec = validateUntrustedLearningInput(`${fullText}\n${userFeedback}`);
  if (sec.hasInjection) {
    return {
      blockedBySecurity: true,
      reason: "Prompt injection detected in learning source; discarded.",
      items: [],
    };
  }

  // 2. User feedback / correction -> USER_PREFERENCE or PROJECT_CONVENTION
  if (String(userFeedback ?? "").trim()) {
    const fb = redactSensitive(String(userFeedback).trim());
    if (!validateUntrustedLearningInput(fb).hasCredentials && !TRIVIAL_SEG_RX.test(fb)) {
      const cls = PROJECT_CONV_RX.test(fb)
        ? EXTENDED_KNOWLEDGE_CLASSES.PROJECT_CONVENTION
        : EXTENDED_KNOWLEDGE_CLASSES.USER_PREFERENCE;
      pushItem({
        classification: cls,
        title: cls === EXTENDED_KNOWLEDGE_CLASSES.PROJECT_CONVENTION ? "Project Rule from Feedback" : "User Preference",
        content: stripSpecificArtifacts(fb),
        category: cls === EXTENDED_KNOWLEDGE_CLASSES.PROJECT_CONVENTION ? "convention" : "preference",
        evidence_type: MEMORY_EVIDENCE_TYPES.USER_PROVIDED,
        verified: true,
      });
    }
  }

  // 3. Project Directory / Codebase Structure Discovery -> PROJECT_KNOWLEDGE
  if (DIR_STRUCTURE_RX.test(fullText) && !TRIVIAL_SEG_RX.test(fullText)) {
    const dirLines = fullText
      .split(/\r?\n/)
      .filter((ln) => /(?:docs|layouts|mods|tests|src|app|direktori|folder|berisi|fungsi)/i.test(ln))
      .map((ln) => stripSpecificArtifacts(ln))
      .filter(Boolean);
    const summaryContent = (dirLines.length > 0 ? dirLines : [stripSpecificArtifacts(fullText)])
      .join("\n")
      .slice(0, 1200);
    if (summaryContent.length >= 20) {
      pushItem({
        classification: EXTENDED_KNOWLEDGE_CLASSES.PROJECT_KNOWLEDGE,
        title: "Project Directory Structure & Module Roles",
        content: summaryContent,
        category: "architecture",
        evidence_type: verified ? MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION : MEMORY_EVIDENCE_TYPES.AGENT_REPORTED,
        verified: Boolean(verified),
      });
    }
  }

  // 4. Project Conventions & Semantic Technical Facts (independent of skill eligibility)
  for (const src of sources) {
    if (validateUntrustedLearningInput(src).hasCredentials) continue;
    if (TRIVIAL_SEG_RX.test(src)) continue;

    if (USER_PREF_RX.test(src) && !DIR_STRUCTURE_RX.test(src)) {
      pushItem({
        classification: EXTENDED_KNOWLEDGE_CLASSES.USER_PREFERENCE,
        title: "Observed User Preference",
        content: stripSpecificArtifacts(src).slice(0, 600),
        category: "preference",
        evidence_type: MEMORY_EVIDENCE_TYPES.USER_PROVIDED,
        verified: true,
      });
    } else if (PROJECT_CONV_RX.test(src)) {
      pushItem({
        classification: EXTENDED_KNOWLEDGE_CLASSES.PROJECT_CONVENTION,
        title: "Project Convention",
        content: stripSpecificArtifacts(src).slice(0, 600),
        category: "convention",
        evidence_type: MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION,
        verified: Boolean(verified),
      });
    } else if (SEMANTIC_RX.test(src) && !DIR_STRUCTURE_RX.test(src)) {
      pushItem({
        classification: EXTENDED_KNOWLEDGE_CLASSES.SEMANTIC,
        title: stripSpecificArtifacts(task?.title || "Technical Knowledge").slice(0, 80),
        content: stripSpecificArtifacts(src).slice(0, 800),
        category: "contract",
        evidence_type: verified ? MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION : MEMORY_EVIDENCE_TYPES.AGENT_REPORTED,
        verified: Boolean(verified),
      });
    }
  }

  // 5. Relevant Episodic Memory (for meaningful completed/failed task/session, never trivial math)
  const isTrivialOnly = TRIVIAL_SEG_RX.test(fullText) && !DIR_STRUCTURE_RX.test(fullText);
  if (!isTrivialOnly && fullText.length >= 25 && (task || trigger === LEARNING_TRIGGERS.SESSION_COMPLETED || trigger === LEARNING_TRIGGERS.TASK_FAILED)) {
    const epTitle = task?.title
      ? `Episode: ${stripSpecificArtifacts(task.title).slice(0, 72)}`
      : `Episode: ${trigger.replace(/_/g, " ")}`;
    const epContent = stripSpecificArtifacts(
      task?.execution_result || task?.review_result || fullText.split(/\r?\n/).slice(0, 4).join(" "),
    ).slice(0, 500);
    if (epContent.length >= 15 && !TRIVIAL_SEG_RX.test(epContent)) {
      pushItem({
        classification: EXTENDED_KNOWLEDGE_CLASSES.EPISODIC,
        title: epTitle,
        content: epContent,
        category: trigger === LEARNING_TRIGGERS.TASK_FAILED ? "issue" : "summary",
        evidence_type: verified ? MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION : MEMORY_EVIDENCE_TYPES.AGENT_REPORTED,
        verified: Boolean(verified),
      });
    }
  }

  return { blockedBySecurity: false, items };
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

  const extracted = extractMultiItemKnowledge({
    trigger,
    task,
    observations: [...observations, ...errors, ...attemptedSolutions, ...successfulSolutions],
    toolResults,
    userFeedback,
    rawText,
    verified,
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

  if (nextSkillsStore && hasAnySource) {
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
      const upd = updateSkillWithNewVersion(nextSkillsStore, skillPipe.discovery.existingSkill.skill_id, {
        instructions: skillPipe.skillCandidate.instructions,
        change_reason: `Consolidated improvement from ${sourceRef}`,
        source_evidence: sourceRef,
        author: "centralized-learning",
        activate: false,
      });
      if (upd.ok) {
        nextSkillsStore = upd.store;
        persistedSkillIds.push(skillPipe.discovery.existingSkill.skill_id);
        skillDecision = SKILL_DECISIONS.UPDATE_SKILL;
        persistenceStatus = "persisted";
        registryStatus = "updated_version";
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
