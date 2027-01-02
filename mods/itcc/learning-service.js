// MVP 7 — Learning Eligibility Gate, Bug Resolution Verification, Optional PO Rejection,
// High-Value Learning Engine, Skill Resolver & Persistent Context Manifest.

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";
import {
  createMemoryRecord,
  buildAgentExecutionContext,
  MEMORY_EVIDENCE_TYPES,
} from "./memory-service.js";
import {
  createSkillRecord,
  updateSkillWithNewVersion,
  recordSkillUsage,
} from "./skill-service.js";
import {
  SKILL_DECISIONS,
  runAutoSkillPipeline,
} from "./autoskill-pipeline.js";
import {
  LEARNING_TRIGGERS,
  extractMultiItemKnowledge,
  retrieveRelevantProjectKnowledge,
} from "./knowledge-extractor.js";
import { evaluateSecurityGate } from "./security-center-service.js";

export const BUG_RESOLUTION_STATES = [
  "reported",
  "reproduced",
  "investigating",
  "fix_implemented",
  "verification_pending",
  "verification_failed",
  "awaiting_po_acceptance",
  "resolved",
  "reopened",
  "unable_to_reproduce",
  "blocked",
];

export const LEARNING_OUTCOMES = {
  NO_LEARNING_REQUIRED: "no_learning_required",
  CREATE_MEMORY: "create_memory",
  UPDATE_MEMORY: "update_memory",
  CREATE_SKILL_DRAFT: "create_skill_draft",
  UPDATE_SKILL_DRAFT: "update_skill_draft",
  CREATE_MEMORY_AND_SKILL: "create_memory_and_skill",
  CONFLICT_REQUIRES_REVIEW: "conflict_requires_review",
};

export const LEARNING_MODES = ["manual", "assisted", "automatic"];

const TRIVIAL_TASK_RX = /\b(typo|label|rename\s+button|single\s+color|simple\s+text\s+file|hello\.txt|notes\.txt|trivial|minor\s+copy|whitespace)\b/i;
const HIGH_VALUE_SKILL_RX = /\b(recurring\s+bug|root\s+cause|architecture|authentication|jwt|workflow|testing\s+strategy|integration|refactor|security|migration|checkpoint|isolation|deduplication|prevent\s+duplicate)\b/i;

let lrnSeq = 0;
let rejSeq = 0;
let manSeq = 0;

export function createLearningId(ts = Date.now()) {
  lrnSeq = (lrnSeq + 1) % 100000;
  return `lrn-${ts.toString(36)}-${String(lrnSeq).padStart(5, "0")}`;
}

export function createRejectionId(ts = Date.now()) {
  rejSeq = (rejSeq + 1) % 100000;
  return `rej-${ts.toString(36)}-${String(rejSeq).padStart(5, "0")}`;
}

export function createManifestId(ts = Date.now()) {
  manSeq = (manSeq + 1) % 100000;
  return `cmf-${ts.toString(36)}-${String(manSeq).padStart(5, "0")}`;
}

export function createDefaultMetrics() {
  return {
    totalEvents: 0,
    classifications: {},
    createdSkills: 0,
    updatedSkills: 0,
    rejectedCandidates: 0,
    quarantinedCandidates: 0,
    duplicateDetections: 0,
    qualityScores: [],
    rejectionReasons: [],
  };
}

export function createDefaultLearningStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    policy: {
      mode: "automatic",
      auto_activate_low_risk: false, // Pending review unless explicitly enabled
    },
    evaluations: [],
    rejections: [],
    manifests: [],
    traces: [],
    metrics: createDefaultMetrics(),
  };
}

export function migrateLearningStore(raw) {
  const defaults = createDefaultLearningStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    policy: {
      mode: LEARNING_MODES.includes(raw.policy?.mode) ? raw.policy.mode : "automatic",
      auto_activate_low_risk: Boolean(raw.policy?.auto_activate_low_risk),
    },
    evaluations: Array.isArray(raw.evaluations) ? raw.evaluations : [],
    rejections: Array.isArray(raw.rejections) ? raw.rejections : [],
    manifests: Array.isArray(raw.manifests) ? raw.manifests : [],
    traces: Array.isArray(raw.traces) ? raw.traces.slice(0, 100) : [],
    metrics: {
      ...createDefaultMetrics(),
      ...(raw.metrics && typeof raw.metrics === "object" ? raw.metrics : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Bug Resolution Verification Gate
// ---------------------------------------------------------------------------

export function evaluateBugResolutionGate(task) {
  if (!task || task.task_type !== "bug") {
    return { eligible: true, reasons: [] };
  }
  const bug = task.bug_resolution ?? {};
  const reasons = [];

  if (!bug.reproduction_evidence && !bug.reproduction_steps) {
    reasons.push("Missing bug reproduction evidence or steps.");
  }
  if (!bug.verification_evidence) {
    reasons.push("Missing actual verification evidence after fix.");
  }
  if (bug.regression_passed !== true) {
    reasons.push("Relevant regression verification has not passed.");
  }
  if (task.review_status !== "passed") {
    reasons.push("QA technical verification has not passed.");
  }
  if (task.approval_status !== "approved") {
    reasons.push("Product Owner acceptance is required before marking bug Resolved.");
  }
  return { eligible: reasons.length === 0, reasons };
}

// ---------------------------------------------------------------------------
// 2. Optional Product Owner Rejection Recording (never invents feedback)
// ---------------------------------------------------------------------------

export function recordProductOwnerRejection(
  learningStore,
  {
    task,
    workspaceId = null,
    approvalId = null,
    reason = "",
    decisionMaker = "product-owner",
  },
) {
  if (!task) return { ok: false, error: "Task is required.", store: learningStore };
  const trimmed = String(reason ?? "").trim();
  const reasonSupplied = trimmed.length > 0;
  const revision = (task.revision_history?.length ?? 0) + 1;

  const rejection = {
    rejection_id: createRejectionId(),
    task_id: task.task_id,
    workspace_id: workspaceId ?? task.workspace_id ?? task.project_id ?? "default",
    implementation_revision: revision,
    decision_maker: decisionMaker,
    timestamp: new Date().toISOString(),
    reason: reasonSupplied ? redactSensitive(trimmed) : null,
    reason_supplied: reasonSupplied,
    previous_qa_result: task.review_status ?? null,
    approval_id: approvalId ? String(approvalId) : null,
  };

  return {
    ok: true,
    rejection,
    store: {
      ...learningStore,
      rejections: [rejection, ...(learningStore?.rejections ?? [])],
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Mandatory Learning Eligibility Gate (enforced at service/persistence level)
// ---------------------------------------------------------------------------

export function checkLearningEligibility(
  task,
  {
    learningStore = null,
    acceptanceRevision = null,
    supportingEvidence = null,
    securityStore = null,
    securityGate = null,
    workspaceId = null,
  } = {},
) {
  const reasons = [];
  if (!task) {
    return { eligible: false, statusLabel: "Learning Blocked — Missing Task", reasons: ["Task not found."] };
  }

  const currentRev = (task.revision_history?.length ?? 0) + 1;
  const effRev = acceptanceRevision ?? currentRev;

  if (task.approval_status === "rejected") {
    reasons.push("Task was rejected by Product Owner.");
    return { eligible: false, statusLabel: "Learning Blocked — Rejected", reasons };
  }
  if (task.status !== "done") {
    if (task.status === "in_review") {
      reasons.push("QA technical review pending.");
      return { eligible: false, statusLabel: "Learning Blocked — QA Pending", reasons };
    }
    if (task.status === "awaiting_approval") {
      reasons.push("Product Owner final acceptance pending.");
      return { eligible: false, statusLabel: "Learning Blocked — Product Owner Acceptance Pending", reasons };
    }
    reasons.push(`Task status is "${task.status}" (must be "done").`);
    return { eligible: false, statusLabel: "Learning Blocked — Implementation Pending", reasons };
  }
  if (task.review_status !== "passed") {
    reasons.push("Applicable QA technical review has not passed.");
  }
  if (task.approval_status !== "approved") {
    reasons.push("Explicit Product Owner acceptance is required.");
  }
  if (effRev !== currentRev) {
    reasons.push(`Approval applies to revision ${effRev}, not current revision ${currentRev}.`);
  }
  if (task.blocker) {
    reasons.push(`Unresolved blocker remains: ${task.blocker}`);
  }
  const hasEvidence = Boolean(
    supportingEvidence || task.execution_result || task.review_result || (task.execution_records?.length ?? 0) > 0,
  );
  if (!hasEvidence) {
    reasons.push("Insufficient supporting execution or review evidence.");
  }

  if (task.task_type === "bug") {
    const bugGate = evaluateBugResolutionGate(task);
    if (!bugGate.eligible) {
      reasons.push(...bugGate.reasons);
    }
  }

  const secGate =
    securityGate ??
    (securityStore
      ? evaluateSecurityGate(securityStore, {
          workspaceId: workspaceId ?? task.workspace_id ?? task.project_id,
          taskId: task.task_id,
          componentId: task.component_id ?? null,
        })
      : null);
  if (secGate && !secGate.allowed) {
    reasons.push(...secGate.blockers);
  }

  // Idempotency: prevent duplicate learning for the same (task_id, implementation_revision).
  const alreadyEvaluated = (learningStore?.evaluations ?? []).find(
    (e) => e.task_id === task.task_id && e.implementation_revision === currentRev,
  );
  if (alreadyEvaluated) {
    return {
      eligible: false,
      duplicate: true,
      existingEvaluation: alreadyEvaluated,
      statusLabel: `Accepted — ${alreadyEvaluated.outcome.replace(/_/g, " ")}`,
      reasons: ["Learning evaluation already completed for this task revision."],
    };
  }

  if (reasons.length > 0) {
    return {
      eligible: false,
      statusLabel: "Learning Blocked — Acceptance Gate Unmet",
      reasons,
    };
  }

  return {
    eligible: true,
    revision: currentRev,
    statusLabel: "Accepted — Learning Evaluation Ready",
    reasons: [],
  };
}

// ---------------------------------------------------------------------------
// 4. High-Value Learning Engine (triggered ONLY after eligible PO acceptance)
// ---------------------------------------------------------------------------

export function evaluateAcceptedTaskForLearning({
  task,
  workspaceId,
  componentId = null,
  acceptanceRef = null,
  learningStore,
  memoryStore,
  skillsStore,
  workRecord = null,
  securityStore = null,
  securityGate = null,
}) {
  const gate = checkLearningEligibility(task, {
    learningStore,
    supportingEvidence: workRecord?.final_result ?? task?.execution_result,
    securityStore,
    securityGate,
    workspaceId,
  });

  if (!gate.eligible) {
    return {
      ok: false,
      blocked: true,
      duplicate: Boolean(gate.duplicate),
      statusLabel: gate.statusLabel,
      reasons: gate.reasons,
      learningStore,
      memoryStore,
      skillsStore,
    };
  }

  const mode = learningStore?.policy?.mode ?? "automatic";
  let outcome = LEARNING_OUTCOMES.NO_LEARNING_REQUIRED;
  let reason = "Routine/trivial task with no transferable reusable knowledge.";
  const generatedMemoryIds = [];
  const generatedSkillIds = [];
  let nextMemStore = memoryStore;
  let nextSkillsStore = skillsStore;
  let pipelineResult = null;

  if (mode === "manual") {
    outcome = LEARNING_OUTCOMES.NO_LEARNING_REQUIRED;
    reason = "Learning policy is set to Manual; automatic extraction skipped.";
  } else {
    pipelineResult = runAutoSkillPipeline({
      task,
      workRecord,
      verified: true,
      workspaceId,
      componentId,
      skillsStore: nextSkillsStore,
    });

    if (pipelineResult.decision === SKILL_DECISIONS.CREATE_MEMORY && nextMemStore && pipelineResult.memoryCandidate) {
      const memRes = createMemoryRecord(nextMemStore, {
        ...pipelineResult.memoryCandidate,
        source_reference: `task:${task.task_id}@rev${gate.revision}`,
        evidence_type: MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION,
      });
      if (memRes.ok && !memRes.duplicate) {
        nextMemStore = memRes.store;
        generatedMemoryIds.push(memRes.record.memory_id);
        outcome = LEARNING_OUTCOMES.CREATE_MEMORY;
        reason = `Classified as ${pipelineResult.classification}; saved to scoped Memory.`;
      }
    } else if (pipelineResult.decision === SKILL_DECISIONS.CREATE_SKILL && nextSkillsStore && pipelineResult.skillCandidate) {
      const skRes = createSkillRecord(nextSkillsStore, {
        ...pipelineResult.skillCandidate,
        role_assignments: [task.assigned_agent ?? "programmer", task.reviewer ?? "qa-reviewer"].filter(Boolean),
        source_references: [`task:${task.task_id}@rev${gate.revision}`],
        source_task_id: task.task_id,
        source_revision: gate.revision,
        created_by: "autoskill-pipeline",
        status: "candidate",
      });
      if (skRes.ok && !skRes.duplicate) {
        nextSkillsStore = skRes.store;
        generatedSkillIds.push(skRes.skill.skill_id);
        outcome = LEARNING_OUTCOMES.CREATE_SKILL_DRAFT;
        reason = `AutoSkill candidate created (score ${pipelineResult.quality?.score ?? 0}/100).`;
      }
    } else if (
      pipelineResult.decision === SKILL_DECISIONS.UPDATE_SKILL &&
      nextSkillsStore &&
      pipelineResult.discovery?.existingSkill &&
      pipelineResult.skillCandidate
    ) {
      const existing = pipelineResult.discovery.existingSkill;
      const targetScope = pipelineResult.skillCandidate.ownership_scope ?? "workspace";
      const sameWorkspaceScope =
        (existing.ownership_scope ?? "workspace") === targetScope &&
        (targetScope === "global" || existing.workspace_id === workspaceId) &&
        (targetScope !== "component" || (existing.component_id ?? null) === (componentId ?? null));

      if (!sameWorkspaceScope) {
        const skRes = createSkillRecord(nextSkillsStore, {
          ...pipelineResult.skillCandidate,
          role_assignments: [task.assigned_agent ?? "programmer", task.reviewer ?? "qa-reviewer"].filter(Boolean),
          source_references: [`task:${task.task_id}@rev${gate.revision}`],
          source_task_id: task.task_id,
          source_revision: gate.revision,
          created_by: "autoskill-pipeline",
          status: "candidate",
        });
        if (skRes.ok && !skRes.duplicate) {
          nextSkillsStore = skRes.store;
          generatedSkillIds.push(skRes.skill.skill_id);
          outcome = LEARNING_OUTCOMES.CREATE_SKILL_DRAFT;
          reason = `AutoSkill candidate created (score ${pipelineResult.quality?.score ?? 0}/100).`;
        }
      } else {
        const upd = updateSkillWithNewVersion(nextSkillsStore, existing.skill_id, {
          instructions: pipelineResult.skillCandidate.instructions,
          change_reason: `Consolidated verified improvement from ${task.task_id} (score ${pipelineResult.quality?.score ?? 0}/100).`,
          source_evidence: `task:${task.task_id}@rev${gate.revision}`,
          author: "autoskill-pipeline",
          activate: false,
        });
        if (upd.ok) {
          nextSkillsStore = upd.store;
          generatedSkillIds.push(existing.skill_id);
          outcome = LEARNING_OUTCOMES.UPDATE_SKILL_DRAFT;
          reason = `Updated existing skill "${existing.name}" (${existing.skill_id}) with verified improvement.`;
        }
      }
    } else if (pipelineResult.decision === SKILL_DECISIONS.REVIEW) {
      outcome = LEARNING_OUTCOMES.CONFLICT_REQUIRES_REVIEW;
      reason = pipelineResult.quality?.reasons?.[0] || "Conflicts with existing skill; requires review.";
    } else {
      outcome = LEARNING_OUTCOMES.NO_LEARNING_REQUIRED;
      reason = pipelineResult.quality?.reasons?.[0] || `Classified as ${pipelineResult.classification}; discarded.`;
    }

    // Multi-item extraction for non-skill knowledge (PROJECT_KNOWLEDGE, EPISODIC_MEMORY, etc.)
    if (nextMemStore) {
      const multi = extractMultiItemKnowledge({
        trigger: LEARNING_TRIGGERS.TASK_COMPLETED,
        task,
        observations: workRecord?.actions?.map((a) => a.description) ?? [],
        rawText: workRecord?.final_result ?? "",
        verified: true,
        securityAllowed: true,
        existingRecords: nextMemStore.records ?? [],
        workspaceId,
      });
      for (const item of multi.items) {
        const scope =
          item.classification === "EPISODIC_MEMORY" && task?.task_id
            ? "task"
            : componentId
              ? "component"
              : "workspace";
        const memRes = createMemoryRecord(nextMemStore, {
          scope,
          workspace_id: workspaceId,
          component_id: scope === "component" || scope === "task" ? componentId : null,
          agent_id: scope === "task" ? task.assigned_agent ?? null : null,
          task_id: scope === "task" ? task.task_id : null,
          title: item.title,
          content: item.content,
          category: item.category,
          category_label: item.category_label ?? null,
          structured_fields: item.structured_fields ?? null,
          knowledge_type: item.classification,
          source_reference: `task:${task.task_id}@rev${gate.revision}`,
          evidence_type: item.evidence_type ?? MEMORY_EVIDENCE_TYPES.VERIFIED_EXECUTION,
        });
        if (memRes.ok && !memRes.duplicate) {
          nextMemStore = memRes.store;
          generatedMemoryIds.push(memRes.record.memory_id);
        }
      }
      if (generatedMemoryIds.length > 0 && outcome === LEARNING_OUTCOMES.NO_LEARNING_REQUIRED) {
        outcome = LEARNING_OUTCOMES.CREATE_MEMORY;
        reason = "Extracted verified project/episodic knowledge to scoped Memory.";
      }
    }
  }

  const prevMetrics = learningStore?.metrics ?? createDefaultMetrics();
  const clsKey = pipelineResult?.classification ?? "MANUAL_SKIPPED";
  const nextMetrics = {
    ...prevMetrics,
    totalEvents: (prevMetrics.totalEvents ?? 0) + 1,
    classifications: {
      ...(prevMetrics.classifications ?? {}),
      [clsKey]: (prevMetrics.classifications?.[clsKey] ?? 0) + 1,
    },
    createdSkills:
      (prevMetrics.createdSkills ?? 0) + (outcome === LEARNING_OUTCOMES.CREATE_SKILL_DRAFT ? 1 : 0),
    updatedSkills:
      (prevMetrics.updatedSkills ?? 0) + (outcome === LEARNING_OUTCOMES.UPDATE_SKILL_DRAFT ? 1 : 0),
    rejectedCandidates:
      (prevMetrics.rejectedCandidates ?? 0) + (pipelineResult?.decision === SKILL_DECISIONS.REJECT ? 1 : 0),
    quarantinedCandidates:
      (prevMetrics.quarantinedCandidates ?? 0) + (pipelineResult?.decision === SKILL_DECISIONS.QUARANTINE ? 1 : 0),
    duplicateDetections:
      (prevMetrics.duplicateDetections ?? 0) +
      (pipelineResult?.discovery?.matchType === "exact" || pipelineResult?.discovery?.matchType === "semantic" ? 1 : 0),
    qualityScores:
      typeof pipelineResult?.quality?.score === "number"
        ? [pipelineResult.quality.score, ...(prevMetrics.qualityScores ?? [])].slice(0, 50)
        : prevMetrics.qualityScores ?? [],
    rejectionReasons:
      pipelineResult?.decision === SKILL_DECISIONS.REJECT || pipelineResult?.decision === SKILL_DECISIONS.QUARANTINE
        ? [redactSensitive(reason), ...(prevMetrics.rejectionReasons ?? [])].slice(0, 30)
        : prevMetrics.rejectionReasons ?? [],
  };

  const evaluation = {
    learning_id: createLearningId(),
    workspace_id: workspaceId,
    component_id: componentId,
    task_id: task.task_id,
    implementation_revision: gate.revision,
    acceptance_ref: acceptanceRef ?? `po-approval:${task.task_id}`,
    original_objective: redactSensitive(task.title),
    verified_root_cause: task.bug_resolution?.root_cause_verified
      ? redactSensitive(task.bug_resolution.root_cause_verified)
      : null,
    outcome,
    reason,
    generated_memory_ids: generatedMemoryIds,
    generated_skill_ids: generatedSkillIds,
    evidence_classification: "verified_accepted_task",
    validation_status: generatedSkillIds.length > 0 ? "pending_review" : "completed",
    timestamp: new Date().toISOString(),
  };

  return {
    ok: true,
    evaluation,
    learningStore: {
      ...learningStore,
      updatedAt: new Date().toISOString(),
      evaluations: [evaluation, ...(learningStore?.evaluations ?? [])],
      metrics: nextMetrics,
    },
    memoryStore: nextMemStore,
    skillsStore: nextSkillsStore,
  };
}

// ---------------------------------------------------------------------------
// 5. Skill Resolver & Persistent Context Manifest
// ---------------------------------------------------------------------------

/**
 * Resolves ONLY eligible `active` skills for the given workspace, component, role, and task,
 * combines them with budgeted scoped Memory, and produces a traceable Context Manifest.
 */
export function resolveExecutionContextWithSkills({
  workspace,
  components = [],
  role,
  task = null,
  provider = "unknown",
  model = null,
  memoryStore,
  skillsStore,
  learningStore,
  maxSkills = 4,
  maxMemoryChars = 2500,
  maxSkillChars = 3000,
  alreadyInjectedSlugs = [],
  deliveryMethod = "task_context",
  deliveryStatus = "prepared",
}) {
  const wsId = workspace?.workspace_id ?? "default";
  const compIds = new Set(components.map((c) => c.component_id));
  const roleId = role?.id ?? null;
  const injectedSet = new Set((alreadyInjectedSlugs ?? []).map((x) => String(x)));

  // 1. Retrieve budgeted, non-stale scoped Memory
  const memCtx = retrieveRelevantProjectKnowledge({
    memoryStore,
    workspace,
    components,
    role,
    task,
    maxChars: maxMemoryChars,
  });

  // 2. Filter strictly active, isolated, assigned skills
  const eligible = (skillsStore?.skills ?? []).filter((s) => {
    if (s.status !== "active" || s.revalidation_required) return false;
    if (injectedSet.has(s.slug)) return false;
    if (s.ownership_scope === "workspace" && s.workspace_id !== wsId) return false;
    if (s.ownership_scope === "component") {
      if (s.workspace_id !== wsId) return false;
      if (!compIds.has(s.component_id)) return false;
    }
    if (roleId && (s.agent_exclusions ?? []).includes(roleId)) return false;

    const roleMatch =
      (s.role_assignments ?? []).length === 0 ||
      (roleId && (s.role_assignments ?? []).includes(roleId)) ||
      (roleId && (s.agent_assignments ?? []).includes(roleId));
    return roleMatch;
  });

  // Rank: component > workspace > global
  const scopeRank = { component: 30, workspace: 20, global: 10 };
  eligible.sort((a, b) => (scopeRank[b.ownership_scope] ?? 0) - (scopeRank[a.ownership_scope] ?? 0));

  const selectedSkills = [];
  const skillBlocks = [];
  let skillChars = 0;

  for (const s of eligible) {
    if (selectedSkills.length >= maxSkills) break;
    if (injectedSet.has(s.slug)) continue;
    const block = `[SKILL ${s.slug}@v${s.version} | ${s.ownership_scope}]\n${s.instructions}`;
    if (s.slug !== "caveman" && skillChars + block.length > maxSkillChars && selectedSkills.length > 0) continue;
    injectedSet.add(s.slug);
    selectedSkills.push({
      skill_id: s.skill_id,
      slug: s.slug,
      name: s.name,
      version: s.version,
      scope: s.ownership_scope,
      reason: `Matched ${s.ownership_scope} scope & role ${roleId ?? "all"}`,
    });
    skillBlocks.push(block);
    skillChars += block.length;
  }

  let nextSkillsStore = skillsStore;
  for (const sel of selectedSkills) {
    nextSkillsStore = recordSkillUsage(nextSkillsStore, {
      skill_id: sel.skill_id,
      version: sel.version,
      agent_id: roleId ?? "unknown",
      workspace_id: wsId,
      component_id: components[0]?.component_id ?? null,
      task_id: task?.task_id ?? null,
      delivery_status: deliveryStatus,
    }).store;
  }

  const fullContextText = [
    memCtx.text,
    skillBlocks.length > 0 ? "\n--- APPLICABLE ACTIVE SKILLS ---\n" + skillBlocks.join("\n\n") : "",
  ]
    .filter(Boolean)
    .join("\n");

  const manifest = {
    manifest_id: createManifestId(),
    workspace_id: wsId,
    component_id: components[0]?.component_id ?? null,
    task_id: task?.task_id ?? null,
    agent_id: roleId ?? "unknown",
    provider,
    model,
    memory_ids: memCtx.included.map((m) => m.memory_id),
    skills: selectedSkills,
    context_chars: fullContextText.length,
    truncated_memory_count: memCtx.truncatedCount,
    delivery_method: deliveryMethod,
    delivery_status: deliveryStatus,
    timestamp: new Date().toISOString(),
  };

  const nextLearningStore = learningStore
    ? {
        ...learningStore,
        manifests: [manifest, ...(learningStore.manifests ?? [])].slice(0, 200),
      }
    : learningStore;

  return {
    text: fullContextText,
    manifest,
    skillsStore: nextSkillsStore,
    learningStore: nextLearningStore,
  };
}
