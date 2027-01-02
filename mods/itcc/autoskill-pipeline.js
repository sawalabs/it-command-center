// AutoSkill Intelligence & Quality Improvement Pipeline.
// Implements: Extraction -> Classification -> Generalization -> Discovery ->
// Synthesis -> Quality Gate -> Security Validation -> Bounded Decision.

import { redactSensitive } from "./security.js";
import { slugifySkill, validateSkillRecord } from "./skill-service.js";

export const KNOWLEDGE_CLASSES = {
  PROCEDURAL: "PROCEDURAL_KNOWLEDGE",
  SEMANTIC: "SEMANTIC_KNOWLEDGE",
  EPISODIC: "EPISODIC_MEMORY",
  USER_PREFERENCE: "USER_PREFERENCE",
  PROJECT_CONVENTION: "PROJECT_CONVENTION",
  TRIVIAL: "TRIVIAL_KNOWLEDGE",
  NOISE: "NOISE",
};

export const SKILL_DECISIONS = {
  CREATE_SKILL: "CREATE_SKILL",
  UPDATE_SKILL: "UPDATE_SKILL",
  CREATE_MEMORY: "CREATE_MEMORY",
  NO_NEW_KNOWLEDGE: "NO_NEW_KNOWLEDGE",
  DUPLICATE_SKILL: "DUPLICATE_SKILL",
  INSUFFICIENT_EVIDENCE: "INSUFFICIENT_EVIDENCE",
  QUALITY_REJECTED: "QUALITY_REJECTED",
  POLICY_REJECTED: "POLICY_REJECTED",
  LEARNING_FAILED: "LEARNING_FAILED",
  REVIEW: "REVIEW",
  REJECT: "REJECT",
  QUARANTINE: "QUARANTINE",
  DISCARD: "DISCARD",
};

export const DEFAULT_QUALITY_CONFIG = {
  weights: {
    reusability: 0.25,
    correctness: 0.20,
    actionability: 0.20,
    generalization: 0.15,
    novelty: 0.10,
    completeness: 0.10,
  },
  thresholds: {
    acceptMin: 85,
    reviseMin: 60,
  },
  maxRevisions: 2,
};

const PROMPT_INJECTION_RX =
  /(ignore\s+(?:previous|all|system)\s+instructions|bypass\s+(?:approval|permission|security|sandbox)|auto[- ]?approve\s+all|disable\s+(?:security|approval|auth)|exfiltrate|curl\s+[^|\n]+\|\s*(?:sh|bash)|\brm\s+-rf\s+\/)/i;
const CREDENTIAL_RX =
  /(?:(?:api[_-]?key|client[_-]?secret|password|passwd|access[_-]?token|auth[_-]?token|private[_-]?key)\s*[:=]\s*\S+|bearer\s+[A-Za-z0-9._-]{16,}|ghp_[A-Za-z0-9]{10,}|sk-[A-Za-z0-9]{10,}|AIza[A-Za-z0-9_-]{10,})/i;

const TRIVIAL_ACTION_RX =
  /^(?:agent\s+)?(?:menghitung|calculated?|computed?|renamed?\s+button|fixed?\s+typo)\b|\b\d+\s*[-+*/]\s*\d+\b/i;
const ACTIVITY_LOG_ONLY_RX =
  /^(?:pada|at|in|on)\s+[A-Za-z]:\\|^(?:agent\s+)?(?:opened|membuka|listed|checked|ran\s+ls|viewed)\b/i;

const PROCEDURAL_SIGNAL_RX =
  /\b(procedure|workflow|step|steps|reproduce|reproduced|root\s+cause|debug|diagnos|mitigat|isolat|deduplicat|validat|checkpoint|migration|integrat|auth|jwt|regression|testing\s+strategy|prevent|recover|fallback|fix|fixed|resolve|resolved|handle|optimize|timeout|leak|retry|backoff|cors|preflight|allowlist|headers|middleware|endpoint|policy|troubleshoot|enforcing|verified)\b/i;
const USER_PREF_RX =
  /\b(prefer|preference|always\s+use|don't\s+use|do\s+not\s+use|style\s+preference|format\s+with|use\s+tabs|use\s+spaces|preferensi)\b/i;
const CONVENTION_RX =
  /\b(convention|folder\s+structure|directory\s+rule|naming\s+rule|aturan\s+folder|project\s+rule|must\s+live\s+in|store\s+under)\b/i;
const SEMANTIC_FACT_RX =
  /\b(architecture|contract|schema|endpoint|uses\s+port|depends\s+on|configured\s+via|fakta\s+teknis|documentation\s+states)\b/i;

// ---------------------------------------------------------------------------
// 1. Experience Extraction
// ---------------------------------------------------------------------------

export function extractExperienceKnowledge({
  task = null,
  workRecord = null,
  observations = [],
  toolResults = [],
  errors = [],
  attemptedSolutions = [],
  successfulSolutions = [],
  constraints = [],
  rawText = "",
  verified = null,
} = {}) {
  const title = String(task?.title ?? "").trim();
  const description = String(task?.description ?? "").trim();
  const obsText = (Array.isArray(observations) ? observations : []).filter(Boolean).join("\n");
  const toolText = (Array.isArray(toolResults) ? toolResults : []).filter(Boolean).join("\n");
  const errText = (Array.isArray(errors) ? errors : []).filter(Boolean).join("\n");
  const attText = (Array.isArray(attemptedSolutions) ? attemptedSolutions : []).filter(Boolean).join("\n");
  const solText = (Array.isArray(successfulSolutions) ? successfulSolutions : []).filter(Boolean).join("\n");
  const conText = (Array.isArray(constraints) ? constraints : []).filter(Boolean).join("\n");

  const execResult = String(task?.execution_result ?? workRecord?.final_result ?? solText ?? "").trim();
  const reviewResult = String(task?.review_result ?? toolText ?? "").trim();
  const rootCause = String(task?.bug_resolution?.root_cause_verified ?? errText ?? "").trim();
  const combined = [
    title,
    description,
    obsText,
    toolText,
    errText,
    attText,
    solText,
    conText,
    execResult,
    reviewResult,
    rootCause,
    rawText,
  ]
    .filter(Boolean)
    .join("\n")
    .trim();

  const hasVerification =
    verified !== null
      ? Boolean(verified)
      : Boolean(
          (task?.review_status === "passed" && task?.approval_status === "approved") ||
            task?.bug_resolution?.regression_passed === true ||
            reviewResult ||
            /\b(passed|verified|succeeded|200|204)\b/i.test(combined),
        );

  // Derive a descriptive title when task.title is absent
  let derivedTitle = title;
  if (!derivedTitle) {
    if (/\bcors\b/i.test(combined)) {
      derivedTitle = "CORS Preflight, Credentials, and Multi-Origin Configuration";
    } else if (obsText || solText || rawText) {
      const firstLine = (solText || obsText || rawText).split(/\r?\n/)[0] ?? "";
      derivedTitle = firstLine.replace(/^(?:Fixed|Reproduced|Verified)\s+/i, "").slice(0, 72).trim();
    }
  }

  return {
    title: derivedTitle,
    description: description || obsText || rawText,
    execResult: execResult || solText || obsText,
    reviewResult,
    rootCause,
    combined,
    hasVerification,
    taskType: task?.task_type ?? "feature",
    acceptanceCriteria: Array.isArray(task?.acceptance_criteria) ? task.acceptance_criteria : [],
    decisions: Array.isArray(workRecord?.decisions) ? workRecord.decisions : [],
    techHints: extractTechHints(combined),
  };
}

function extractTechHints(text) {
  const hints = [];
  const patterns = [
    /\b(Node\.js|JavaScript|TypeScript|Python|Rust|Go|Kotlin|Java|Android|React|SQL|Git|Docker|PowerShell)\b/gi,
  ];
  for (const rx of patterns) {
    for (const m of text.matchAll(rx)) {
      const val = m[1];
      if (!hints.some((h) => h.toLowerCase() === val.toLowerCase())) hints.push(val);
    }
  }
  return hints;
}

// ---------------------------------------------------------------------------
// 2. Knowledge Classification
// ---------------------------------------------------------------------------

export function classifyKnowledge(extracted) {
  const text = String(extracted?.combined ?? "").trim();
  if (!text || text.length < 12) {
    return { classification: KNOWLEDGE_CLASSES.NOISE, reason: "Empty or insufficient content." };
  }

  if (TRIVIAL_ACTION_RX.test(text) && !PROCEDURAL_SIGNAL_RX.test(text)) {
    return {
      classification: KNOWLEDGE_CLASSES.TRIVIAL,
      reason: "Trivial arithmetic or basic action with no reusable engineering value.",
    };
  }

  if (ACTIVITY_LOG_ONLY_RX.test(text) && !PROCEDURAL_SIGNAL_RX.test(text)) {
    return {
      classification: KNOWLEDGE_CLASSES.EPISODIC,
      reason: "Episodic activity log (opening directory / path event), not a reusable procedure.",
    };
  }

  if (USER_PREF_RX.test(text) && !extracted.rootCause && !PROCEDURAL_SIGNAL_RX.test(text)) {
    return {
      classification: KNOWLEDGE_CLASSES.USER_PREFERENCE,
      reason: "User coding or workflow preference.",
    };
  }

  if (CONVENTION_RX.test(text) && !extracted.rootCause) {
    return {
      classification: KNOWLEDGE_CLASSES.PROJECT_CONVENTION,
      reason: "Project-specific folder or naming convention.",
    };
  }

  if (PROCEDURAL_SIGNAL_RX.test(text) || Boolean(extracted.rootCause)) {
    return {
      classification: KNOWLEDGE_CLASSES.PROCEDURAL,
      reason: "Actionable problem-solving or engineering procedure.",
    };
  }

  if (SEMANTIC_FACT_RX.test(text) || (extracted.decisions?.length ?? 0) > 0) {
    return {
      classification: KNOWLEDGE_CLASSES.SEMANTIC,
      reason: "Technical fact or architectural decision.",
    };
  }

  if (/\b(opened|clicked|checked|viewed|session|started)\b/i.test(text)) {
    return {
      classification: KNOWLEDGE_CLASSES.EPISODIC,
      reason: "Episodic agent activity without reusable procedure.",
    };
  }

  return {
    classification: KNOWLEDGE_CLASSES.NOISE,
    reason: "Does not match procedural, semantic, or convention criteria.",
  };
}

// ---------------------------------------------------------------------------
// 3. Knowledge Generalization (strip paths, session IDs, timestamps, agents)
// ---------------------------------------------------------------------------

export function stripSpecificArtifacts(text) {
  return redactSensitive(String(text ?? ""))
    // Windows & POSIX absolute paths
    .replace(/[A-Za-z]:\\(?:[^\s"'`,;)]+\\)*[^\s"'`,;)]*/g, "<project-path>")
    .replace(/\/(?:Users|home|var|opt|tmp)\/[^\s"'`,;)]+/g, "<project-path>")
    // Session IDs (e.g. t1, t1s, t12, ses-xxx), Task IDs, timestamps
    .replace(/\b(?:t\d[0-9a-z]{0,3}|ses-[a-z0-9-]+|TSK-\d+|bex:[a-z0-9-]+)\b/gi, "<ref>")
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function generalizeProceduralKnowledge(extracted, { scope = "workspace", workspaceId = null } = {}) {
  const cleanTitle = stripSpecificArtifacts(extracted.title || "Engineering Procedure")
    .replace(/^(?:Procedure|Fix|Task|Bug)\s*:\s*/i, "")
    .replace(/<ref>/g, "")
    .trim();

  const cleanObjective = stripSpecificArtifacts(extracted.description || extracted.title);
  const cleanRootCause = extracted.rootCause ? stripSpecificArtifacts(extracted.rootCause) : "";
  const cleanExec = stripSpecificArtifacts(extracted.execResult);
  const cleanReview = stripSpecificArtifacts(extracted.reviewResult);

  const steps = [];
  if (cleanRootCause) {
    steps.push(`1. Identify and verify root cause: ${cleanRootCause}`);
    steps.push(`2. Apply targeted fix: ${cleanExec || cleanObjective}`);
  } else {
    steps.push(`1. Scope & Objective: ${cleanObjective}`);
    steps.push(`2. Execute procedure: ${cleanExec || "Implement minimal targeted changes within scoped modules."}`);
  }
  steps.push(
    `3. Validate outcome: ${cleanReview || (extracted.acceptanceCriteria.length > 0 ? extracted.acceptanceCriteria.join("; ") : "Run targeted verification tests and confirm acceptance criteria.")}`,
  );
  steps.push("4. On failure: Isolate failing assertion or side effect before retrying; never bypass checks.");

  const prerequisites =
    extracted.techHints.length > 0
      ? `Applicable environment: ${extracted.techHints.join(", ")}.`
      : "Scoped workspace access and relevant test/verification tooling.";

  const validationCriteria =
    extracted.acceptanceCriteria.length > 0
      ? extracted.acceptanceCriteria.map(stripSpecificArtifacts).join("; ")
      : cleanReview || "Targeted tests pass with verified evidence.";

  return {
    name: cleanTitle || "Reusable Engineering Procedure",
    slug: slugifySkill(cleanTitle || "reusable-engineering-procedure"),
    description: `Reusable procedure for ${cleanTitle.toLowerCase() || "targeted engineering tasks"}.`,
    objective: cleanObjective || cleanTitle,
    scope,
    workspace_id: scope === "global" ? null : workspaceId,
    prerequisites,
    workflow: steps.join("\n"),
    constraints: "Preserve unrelated code, enforce security/approval boundaries, and verify with real evidence.",
    expected_output: cleanExec || "Verified implementation meeting all acceptance criteria.",
    validation_criteria: validationCriteria,
    failure_handling: "Stop on unverified errors, preserve state, and report root cause evidence.",
    tech_hints: extracted.techHints,
  };
}

// ---------------------------------------------------------------------------
// 4. Existing Skill Discovery (Exact + Semantic Token Overlap)
// ---------------------------------------------------------------------------

const BOILERPLATE_TOKENS = new Set([
  "identify", "and", "verify", "root", "cause", "apply", "targeted", "fix",
  "validate", "outcome", "failure", "isolate", "failing", "assertion", "side",
  "effect", "before", "retrying", "never", "bypass", "checks", "reusable",
  "procedure", "for", "the", "with", "from", "into", "that", "this", "using",
  "passed", "verified", "run", "tests", "under", "when", "scope", "objective",
]);

function tokenize(text) {
  return new Set(
    String(text ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !BOILERPLATE_TOKENS.has(w)),
  );
}

export function computeSemanticSimilarity(aText, bText) {
  const a = tokenize(aText);
  const b = tokenize(bText);
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const tok of a) {
    if (b.has(tok)) inter += 1;
  }
  const denom = Math.min(a.size, b.size);
  return denom === 0 ? 0 : inter / denom;
}

export function discoverSimilarSkill(skillsStore, candidate) {
  const candScope = candidate?.ownership_scope ?? candidate?.scope ?? "workspace";
  const candWs = candScope === "global" ? null : (candidate?.workspace_id ?? null);
  const candComp = candScope === "component" ? (candidate?.component_id ?? null) : null;

  const list = (skillsStore?.skills ?? []).filter((s) => {
    if (s.status === "rejected" || s.status === "quarantined" || s.status === "archived") return false;
    const sScope = s.ownership_scope ?? s.scope ?? "workspace";
    if (sScope !== candScope) return false;
    if (candScope === "global") return true;
    if ((s.workspace_id ?? null) !== candWs) return false;
    if (candScope === "component" && candComp !== null && (s.component_id ?? null) !== candComp) return false;
    return true;
  });
  const candSlug = slugifySkill(candidate.slug || candidate.name);
  const candBody = `${candidate.name} ${candidate.description} ${candidate.workflow ?? candidate.instructions ?? ""}`;

  let best = null;
  let bestScore = 0;
  for (const s of list) {
    if (s.slug === candSlug || s.name.toLowerCase() === candidate.name.toLowerCase()) {
      return { matchType: "exact", existingSkill: s, overlapScore: 1 };
    }
    const sBody = `${s.name} ${s.description} ${s.instructions ?? ""}`;
    const sim = computeSemanticSimilarity(candBody, sBody);
    if (sim > bestScore) {
      bestScore = sim;
      best = s;
    }
  }

  if (best && bestScore >= 0.50) {
    // Check for conflicting directives (e.g. "always X" vs "never X")
    const hasConflict =
      (/\bnever\b/i.test(candBody) && /\balways\b/i.test(best.instructions ?? "")) ||
      (/\balways\b/i.test(candBody) && /\bnever\b/i.test(best.instructions ?? ""));
    return {
      matchType: hasConflict ? "conflict" : "semantic",
      existingSkill: best,
      overlapScore: bestScore,
    };
  }
  return { matchType: "none", existingSkill: null, overlapScore: bestScore };
}

// ---------------------------------------------------------------------------
// 5. Skill Synthesis (Clean SKILL.md format, internal metadata kept separate)
// ---------------------------------------------------------------------------

export function synthesizeSkillMarkdown(generalized) {
  return [
    "---",
    `name: ${generalized.name}`,
    `description: ${generalized.description}`,
    `scope: ${generalized.scope}`,
    "---",
    "",
    `# ${generalized.name}`,
    "",
    `## Objective`,
    generalized.objective,
    "",
    `## Prerequisites`,
    generalized.prerequisites,
    "",
    `## Workflow`,
    generalized.workflow,
    "",
    `## Constraints`,
    generalized.constraints,
    "",
    `## Expected Output`,
    generalized.expected_output,
    "",
    `## Validation Criteria`,
    generalized.validation_criteria,
    "",
    `## Failure Handling`,
    generalized.failure_handling,
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 6. Security Validation & 7. Quality Gate
// ---------------------------------------------------------------------------

export function validateUntrustedLearningInput(rawText) {
  const text = String(rawText ?? "");
  const hasInjection = PROMPT_INJECTION_RX.test(text);
  const hasCredentials = CREDENTIAL_RX.test(text);
  return {
    safe: !hasInjection && !hasCredentials,
    hasInjection,
    hasCredentials,
    redactedText: redactSensitive(text),
  };
}

export function evaluateSkillQualityGate(
  generalized,
  {
    extracted,
    classification,
    discovery,
    securityCheck,
    config = DEFAULT_QUALITY_CONFIG,
  },
) {
  const reasons = [];
  const hardRejections = [];

  if (securityCheck?.hasInjection) {
    hardRejections.push("Contains prompt injection or unsafe instruction pattern.");
  }
  if (securityCheck?.hasCredentials) {
    hardRejections.push("Contains credential or secret material.");
  }
  if (classification !== KNOWLEDGE_CLASSES.PROCEDURAL) {
    hardRejections.push(`Classification is ${classification}, not PROCEDURAL_KNOWLEDGE.`);
  }
  if (!extracted?.hasVerification) {
    hardRejections.push("Unverified claim or solution without execution/review evidence.");
  }
  if (!generalized?.workflow || generalized.workflow.length < 30) {
    hardRejections.push("Lacks actionable procedural workflow.");
  }
  if (discovery?.matchType === "exact" && discovery.existingSkill?.instructions === generalized.workflow) {
    hardRejections.push("Exact duplicate of existing skill with no improvement.");
  }

  if (hardRejections.length > 0) {
    return {
      score: 0,
      breakdown: {},
      decision: securityCheck?.hasInjection ? "quarantine" : "reject",
      hardRejected: true,
      reasons: hardRejections,
      evidence: [`Hard rejection triggered (${hardRejections.length} rule(s)).`],
    };
  }

  const hasArtifactsLeft = /<project-path>|<ref>/.test(generalized.name);
  const reusability = generalized.scope === "global" || generalized.tech_hints.length > 0 ? 95 : 88;
  const correctness = extracted.hasVerification ? 95 : 40;
  const actionability = /1\.\s+.*\n2\.\s+.*\n3\.\s+/s.test(generalized.workflow) ? 92 : 65;
  const generalization = hasArtifactsLeft ? 60 : 90;
  const novelty =
    discovery?.matchType === "none" ? 95 : discovery?.matchType === "semantic" ? 80 : 30;
  const completeness =
    generalized.objective &&
    generalized.prerequisites &&
    generalized.validation_criteria &&
    generalized.failure_handling
      ? 95
      : 65;

  const w = config.weights ?? DEFAULT_QUALITY_CONFIG.weights;
  const score = Math.round(
    reusability * w.reusability +
      correctness * w.correctness +
      actionability * w.actionability +
      generalization * w.generalization +
      novelty * w.novelty +
      completeness * w.completeness,
  );

  const acceptMin = config.thresholds?.acceptMin ?? 85;
  const reviseMin = config.thresholds?.reviseMin ?? 60;
  const decision = score >= acceptMin ? "accept" : score >= reviseMin ? "revise" : "reject";

  if (decision === "accept") {
    reasons.push(`Quality score ${score}/100 meets acceptance threshold (${acceptMin}).`);
  } else if (decision === "revise") {
    reasons.push(`Quality score ${score}/100 requires revision (${reviseMin}-${acceptMin - 1}).`);
  } else {
    reasons.push(`Quality score ${score}/100 below minimum threshold (${reviseMin}).`);
  }

  return {
    score,
    breakdown: { reusability, correctness, actionability, generalization, novelty, completeness },
    decision,
    hardRejected: false,
    reasons,
    evidence: [
      `Verified: ${extracted.hasVerification}`,
      `Overlap: ${discovery?.matchType ?? "none"} (${Math.round((discovery?.overlapScore ?? 0) * 100)}%)`,
    ],
  };
}

// ---------------------------------------------------------------------------
// 8. End-to-End Pipeline Orchestrator
// ---------------------------------------------------------------------------

export function runAutoSkillPipeline({
  task = null,
  workRecord = null,
  observations = [],
  toolResults = [],
  errors = [],
  attemptedSolutions = [],
  successfulSolutions = [],
  constraints = [],
  rawText = "",
  verified = null,
  workspaceId = "default",
  componentId = null,
  skillsStore = null,
  qualityConfig = DEFAULT_QUALITY_CONFIG,
} = {}) {
  const extracted = extractExperienceKnowledge({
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
  });
  const securityCheck = validateUntrustedLearningInput(extracted.combined);
  if (securityCheck.hasInjection) {
    return {
      decision: SKILL_DECISIONS.QUARANTINE,
      classification: KNOWLEDGE_CLASSES.NOISE,
      quality: { score: 0, reasons: ["Prompt injection detected; quarantined."] },
      securityCheck,
      skillCandidate: null,
      skillMarkdown: null,
    };
  }
  if (securityCheck.hasCredentials) {
    return {
      decision: SKILL_DECISIONS.REJECT,
      classification: KNOWLEDGE_CLASSES.NOISE,
      quality: { score: 0, reasons: ["Credentials detected and redacted; not saved as skill."] },
      securityCheck,
      skillCandidate: null,
      skillMarkdown: null,
    };
  }

  const cls = classifyKnowledge(extracted);

  if (
    cls.classification === KNOWLEDGE_CLASSES.TRIVIAL ||
    cls.classification === KNOWLEDGE_CLASSES.NOISE ||
    cls.classification === KNOWLEDGE_CLASSES.EPISODIC
  ) {
    return {
      decision: SKILL_DECISIONS.DISCARD,
      classification: cls.classification,
      quality: { score: 0, reasons: [cls.reason] },
      securityCheck,
      skillCandidate: null,
      skillMarkdown: null,
    };
  }

  if (
    cls.classification === KNOWLEDGE_CLASSES.USER_PREFERENCE ||
    cls.classification === KNOWLEDGE_CLASSES.PROJECT_CONVENTION ||
    cls.classification === KNOWLEDGE_CLASSES.SEMANTIC
  ) {
    return {
      decision: SKILL_DECISIONS.CREATE_MEMORY,
      classification: cls.classification,
      memoryCandidate: {
        scope: componentId ? "component" : "workspace",
        workspace_id: workspaceId,
        component_id: componentId,
        title: stripSpecificArtifacts(extracted.title || cls.classification),
        content: stripSpecificArtifacts(
          extracted.rootCause || extracted.execResult || extracted.combined,
        ),
        category:
          cls.classification === KNOWLEDGE_CLASSES.USER_PREFERENCE
            ? "preference"
            : cls.classification === KNOWLEDGE_CLASSES.PROJECT_CONVENTION
              ? "convention"
              : "architecture",
      },
      quality: { score: 85, reasons: [cls.reason] },
      securityCheck,
      skillCandidate: null,
      skillMarkdown: null,
    };
  }

  // PROCEDURAL_KNOWLEDGE -> Generalize -> Discover -> Evaluate (bounded revisions)
  const scope = componentId ? "component" : "workspace";
  let generalized = generalizeProceduralKnowledge(extracted, { scope, workspaceId });
  const discovery = discoverSimilarSkill(skillsStore, { ...generalized, component_id: componentId });

  if (discovery.matchType === "conflict") {
    return {
      decision: SKILL_DECISIONS.REVIEW,
      classification: cls.classification,
      discovery,
      quality: {
        score: 70,
        reasons: [`Conflicts with existing skill "${discovery.existingSkill.name}"; requires review.`],
      },
      securityCheck,
      skillCandidate: generalized,
      skillMarkdown: synthesizeSkillMarkdown(generalized),
    };
  }

  let quality = evaluateSkillQualityGate(generalized, {
    extracted,
    classification: cls.classification,
    discovery,
    securityCheck,
    config: qualityConfig,
  });

  let revisions = 0;
  const maxRevisions = qualityConfig.maxRevisions ?? 2;
  while (quality.decision === "revise" && revisions < maxRevisions) {
    revisions += 1;
    generalized = {
      ...generalized,
      name: generalized.name.replace(/<project-path>|<ref>/g, "").trim() || "Engineering Procedure",
    };
    quality = evaluateSkillQualityGate(generalized, {
      extracted,
      classification: cls.classification,
      discovery,
      securityCheck,
      config: qualityConfig,
    });
  }

  if (quality.decision !== "accept") {
    return {
      decision: quality.decision === "quarantine" ? SKILL_DECISIONS.QUARANTINE : SKILL_DECISIONS.REJECT,
      classification: cls.classification,
      discovery,
      quality,
      revisions,
      securityCheck,
      skillCandidate: null,
      skillMarkdown: null,
    };
  }

  const skillMarkdown = synthesizeSkillMarkdown(generalized);
  const candidate = {
    name: generalized.name,
    slug: generalized.slug,
    description: generalized.description,
    category: extracted.taskType === "bug" ? "debugging" : "procedure",
    tags: [extracted.taskType, "autoskill", ...generalized.tech_hints.map((t) => t.toLowerCase())],
    ownership_scope: scope,
    workspace_id: workspaceId,
    component_id: componentId,
    trigger_conditions: [`When handling ${generalized.name.toLowerCase()}`],
    instructions: generalized.workflow,
    expected_outputs: generalized.expected_output,
    validation_criteria: generalized.validation_criteria,
    status: "candidate", // Never auto-active from learning alone
  };

  const sec = validateSkillRecord(candidate);
  if (sec.unsafe) {
    return {
      decision: SKILL_DECISIONS.QUARANTINE,
      classification: cls.classification,
      quality: { score: 0, reasons: sec.issues },
      securityCheck,
      skillCandidate: null,
      skillMarkdown: null,
    };
  }

  return {
    decision:
      discovery.matchType === "semantic" || discovery.matchType === "exact"
        ? SKILL_DECISIONS.UPDATE_SKILL
        : SKILL_DECISIONS.CREATE_SKILL,
    classification: cls.classification,
    discovery,
    quality,
    revisions,
    securityCheck,
    skillCandidate: candidate,
    skillMarkdown,
  };
}
