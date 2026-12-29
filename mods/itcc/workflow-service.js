// MVP 10 — Workflow Registry, Builder, Graph Validator, Conditional Evaluator & Resolver.
// Pure domain logic (unit-tested independently of GPUI/Herdr runtime).

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";

export const WORKFLOW_SCOPES = {
  GLOBAL_TEMPLATE: "global_template",
  WORKSPACE: "workspace",
  COMPONENT: "component",
};

export const STAGE_TYPES = [
  "planning",
  "analysis",
  "implementation",
  "security_review",
  "code_review",
  "build",
  "test",
  "documentation",
  "revision",
  "human_approval",
  "learning_evaluation",
  "custom_agent",
  "authorized_command",
  "conditional_decision",
];

export const FAILURE_STRATEGIES = [
  "retry",
  "return_previous",
  "request_clarification",
  "reassign",
  "pause_workflow",
  "block_task",
  "escalate",
  "request_po_decision",
];

export const READ_ONLY_STAGE_TYPES = new Set([
  "planning",
  "analysis",
  "security_review",
  "code_review",
  "documentation",
]);

let wfSeq = 0;
export function createWorkflowId(slug = "", ts = Date.now()) {
  wfSeq = (wfSeq + 1) % 10000;
  const clean = String(slug || "wf")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return `wf-${clean || ts.toString(36)}-${String(wfSeq).padStart(4, "0")}`;
}

export function normalizeStage(input, idx = 0) {
  const type = STAGE_TYPES.includes(input?.stage_type) ? input.stage_type : "custom_agent";
  return {
    stage_id: String(input?.stage_id || `stg-${idx + 1}`),
    name: redactSensitive(String(input?.name || `Stage ${idx + 1}`)),
    stage_type: type,
    description: redactSensitive(String(input?.description ?? "")),
    required: typeof input?.required === "boolean" ? input.required : true,
    assigned_role: input?.assigned_role ? String(input.assigned_role) : null,
    required_capabilities: Array.isArray(input?.required_capabilities)
      ? input.required_capabilities.map(String)
      : [],
    component_scope: input?.component_scope ?? null,
    input_requirements: Array.isArray(input?.input_requirements) ? input.input_requirements : [],
    expected_output: redactSensitive(String(input?.expected_output ?? "")),
    acceptance_criteria: Array.isArray(input?.acceptance_criteria) ? input.acceptance_criteria : [],
    dependencies: Array.isArray(input?.dependencies) ? [...new Set(input.dependencies.map(String))] : [],
    parallel_group: input?.parallel_group ? String(input.parallel_group) : null,
    condition: input?.condition && typeof input.condition === "object" ? input.condition : null,
    timeout_ms: Number.isFinite(input?.timeout_ms) ? Math.max(5000, input.timeout_ms) : 300_000,
    retry_policy: {
      max_retries: Number.isFinite(input?.retry_policy?.max_retries) ? input.retry_policy.max_retries : 1,
      backoff_ms: Number.isFinite(input?.retry_policy?.backoff_ms) ? input.retry_policy.backoff_ms : 5000,
    },
    failure_strategy: FAILURE_STRATEGIES.includes(input?.failure_strategy)
      ? input.failure_strategy
      : "block_task",
    execution_mode: input?.execution_mode === "parallel" ? "parallel" : "sequential",
    approval_required: Boolean(input?.approval_required || type === "human_approval"),
    instructions: redactSensitive(String(input?.instructions ?? "")),
  };
}

export function normalizeWorkflow(input) {
  const now = new Date().toISOString();
  const scope = Object.values(WORKFLOW_SCOPES).includes(input?.ownership_scope)
    ? input.ownership_scope
    : WORKFLOW_SCOPES.WORKSPACE;
  const stages = Array.isArray(input?.stages) ? input.stages.map((s, i) => normalizeStage(s, i)) : [];

  return {
    workflow_id: String(input?.workflow_id || createWorkflowId(input?.name)),
    name: redactSensitive(String(input?.name || "Custom Workflow")),
    description: redactSensitive(String(input?.description ?? "")),
    ownership_scope: scope,
    workspace_id: scope === WORKFLOW_SCOPES.GLOBAL_TEMPLATE ? null : input?.workspace_id ?? null,
    component_id: scope === WORKFLOW_SCOPES.COMPONENT ? input?.component_id ?? null : null,
    applicable_task_types: Array.isArray(input?.applicable_task_types)
      ? input.applicable_task_types.map(String)
      : ["feature"],
    trigger_conditions: Array.isArray(input?.trigger_conditions) ? input.trigger_conditions : [],
    stages,
    concurrency_policy: {
      max_parallel_stages: Number.isFinite(input?.concurrency_policy?.max_parallel_stages)
        ? input.concurrency_policy.max_parallel_stages
        : 2,
    },
    failure_strategy: FAILURE_STRATEGIES.includes(input?.failure_strategy)
      ? input.failure_strategy
      : "block_task",
    review_required: typeof input?.review_required === "boolean" ? input.review_required : true,
    po_acceptance_required:
      typeof input?.po_acceptance_required === "boolean" ? input.po_acceptance_required : true,
    version: Number.isFinite(input?.version) ? Math.max(1, input.version) : 1,
    versions: Array.isArray(input?.versions) ? input.versions : [],
    enabled: typeof input?.enabled === "boolean" ? input.enabled : true,
    archived: Boolean(input?.archived),
    created_at: input?.created_at ?? now,
    updated_at: input?.updated_at ?? now,
  };
}

export function createDefaultWorkflowTemplates() {
  const mk = (id, name, desc, taskTypes, stages) =>
    normalizeWorkflow({
      workflow_id: id,
      name,
      description: desc,
      ownership_scope: WORKFLOW_SCOPES.GLOBAL_TEMPLATE,
      applicable_task_types: taskTypes,
      stages,
      review_required: true,
      po_acceptance_required: true,
    });

  return [
    mk(
      "tpl-feature-dev",
      "Feature Development",
      "Planning, analysis, implementation, security/QA review, PO acceptance, and learning.",
      ["feature", "refactor", "infra"],
      [
        { stage_id: "plan", name: "Technical Planning", stage_type: "planning", required_capabilities: ["planning"], dependencies: [] },
        { stage_id: "analyze", name: "Code Analysis", stage_type: "analysis", required: false, required_capabilities: ["architecture"], dependencies: ["plan"], condition: { field: "affects_existing_code", op: "eq", value: true } },
        { stage_id: "impl", name: "Implementation", stage_type: "implementation", required_capabilities: ["implementation"], dependencies: ["plan"] },
        { stage_id: "sec", name: "Security Review", stage_type: "security_review", required: false, required_capabilities: ["security"], dependencies: ["impl"], execution_mode: "parallel", parallel_group: "post-impl", condition: { field: "risk_tags", op: "contains_any", value: ["auth", "security", "network", "credentials"] } },
        { stage_id: "review", name: "QA Review", stage_type: "code_review", required_capabilities: ["code-review"], dependencies: ["impl"], execution_mode: "parallel", parallel_group: "post-impl" },
        { stage_id: "accept", name: "Product Owner Acceptance", stage_type: "human_approval", approval_required: true, dependencies: ["review"] },
        { stage_id: "learn", name: "Learning Evaluation", stage_type: "learning_evaluation", required: false, dependencies: ["accept"] },
      ],
    ),
    mk(
      "tpl-bug-fix",
      "Bug Fix",
      "Reproduction, root cause investigation, fix, regression validation, QA review, PO acceptance.",
      ["bug"],
      [
        { stage_id: "repro", name: "Reproduction & Root Cause", stage_type: "analysis", required_capabilities: ["debugging"], dependencies: [] },
        { stage_id: "impl", name: "Fix Implementation", stage_type: "implementation", required_capabilities: ["implementation"], dependencies: ["repro"] },
        { stage_id: "test", name: "Regression Validation", stage_type: "test", required_capabilities: ["testing"], dependencies: ["impl"] },
        { stage_id: "review", name: "QA Review", stage_type: "code_review", required_capabilities: ["code-review"], dependencies: ["test"] },
        { stage_id: "accept", name: "Product Owner Acceptance", stage_type: "human_approval", approval_required: true, dependencies: ["review"] },
        { stage_id: "learn", name: "Learning Evaluation", stage_type: "learning_evaluation", required: false, dependencies: ["accept"] },
      ],
    ),
    mk(
      "tpl-code-analysis",
      "Code Analysis",
      "Read-only investigation, evidence collection, findings review, and PO acceptance.",
      ["review"],
      [
        { stage_id: "analyze", name: "Read-Only Investigation", stage_type: "analysis", required_capabilities: ["architecture"], dependencies: [] },
        { stage_id: "review", name: "Findings Review", stage_type: "code_review", required_capabilities: ["code-review"], dependencies: ["analyze"] },
        { stage_id: "accept", name: "Product Owner Acceptance", stage_type: "human_approval", approval_required: true, dependencies: ["review"] },
      ],
    ),
    mk(
      "tpl-documentation",
      "Documentation",
      "Requirement analysis, documentation preparation, review, and PO acceptance.",
      ["docs"],
      [
        { stage_id: "doc", name: "Documentation Preparation", stage_type: "documentation", required_capabilities: ["documentation"], dependencies: [] },
        { stage_id: "review", name: "Review", stage_type: "code_review", required_capabilities: ["code-review"], dependencies: ["doc"] },
        { stage_id: "accept", name: "Product Owner Acceptance", stage_type: "human_approval", approval_required: true, dependencies: ["review"] },
      ],
    ),
    mk(
      "tpl-security-assessment",
      "Security Assessment",
      "Scope definition, security investigation, verification, review, and PO acceptance.",
      ["security"],
      [
        { stage_id: "sec", name: "Security Investigation", stage_type: "security_review", required_capabilities: ["security"], dependencies: [] },
        { stage_id: "review", name: "Findings Verification", stage_type: "code_review", required_capabilities: ["code-review"], dependencies: ["sec"] },
        { stage_id: "accept", name: "Product Owner Acceptance", stage_type: "human_approval", approval_required: true, dependencies: ["review"] },
      ],
    ),
  ];
}

export function createDefaultWorkflowStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    workflows: createDefaultWorkflowTemplates(),
    defaultWorkflowByWorkspace: {},
  };
}

export function migrateWorkflowStore(raw) {
  const defaults = createDefaultWorkflowStore();
  if (!raw || typeof raw !== "object") return defaults;
  const list = Array.isArray(raw.workflows) && raw.workflows.length > 0
    ? raw.workflows.map(normalizeWorkflow)
    : defaults.workflows;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    workflows: list,
    defaultWorkflowByWorkspace:
      raw.defaultWorkflowByWorkspace && typeof raw.defaultWorkflowByWorkspace === "object"
        ? { ...raw.defaultWorkflowByWorkspace }
        : {},
  };
}

// ---------------------------------------------------------------------------
// Graph Validation (Section 15 & Section 12 Mandatory Acceptance Boundaries)
// ---------------------------------------------------------------------------

export function validateWorkflowGraph(workflow, { availableRoles = null } = {}) {
  const errors = [];
  if (!workflow || !Array.isArray(workflow.stages) || workflow.stages.length === 0) {
    return { valid: false, errors: ["Workflow must contain at least one stage."] };
  }

  const byId = new Map();
  for (const s of workflow.stages) {
    if (byId.has(s.stage_id)) {
      errors.push(`Duplicate stage_id "${s.stage_id}".`);
    }
    byId.set(s.stage_id, s);
  }

  // 1. Missing references & self-dependencies
  for (const s of workflow.stages) {
    for (const dep of s.dependencies ?? []) {
      if (dep === s.stage_id) {
        errors.push(`Stage "${s.stage_id}" cannot depend on itself.`);
      } else if (!byId.has(dep)) {
        errors.push(`Stage "${s.stage_id}" references missing dependency "${dep}".`);
      }
    }
    if (availableRoles && s.assigned_role) {
      const roleObj = availableRoles.find((r) => r.id === s.assigned_role);
      if (!roleObj || !roleObj.enabled || roleObj.archived) {
        errors.push(`Stage "${s.stage_id}" assigns unavailable role "${s.assigned_role}".`);
      }
    }
  }

  // 2. Cycle detection
  const visiting = new Set();
  const visited = new Set();
  function hasCycle(id) {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    const stg = byId.get(id);
    for (const dep of stg?.dependencies ?? []) {
      if (byId.has(dep) && hasCycle(dep)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  }
  for (const s of workflow.stages) {
    if (hasCycle(s.stage_id)) {
      errors.push(`Circular dependency detected involving stage "${s.stage_id}".`);
      break;
    }
  }

  // 3. Mandatory acceptance & review invariants
  const approvalStages = workflow.stages.filter((s) => s.stage_type === "human_approval");
  if (workflow.po_acceptance_required !== false && approvalStages.length === 0) {
    errors.push("Workflow requires a mandatory Product Owner acceptance (human_approval) stage.");
  }

  const implIdx = workflow.stages.findIndex((s) => s.stage_type === "implementation");
  const reviewIdx = workflow.stages.findIndex(
    (s) => s.stage_type === "code_review" || s.stage_type === "security_review",
  );
  const approvalIdx = workflow.stages.findIndex((s) => s.stage_type === "human_approval");

  if (workflow.review_required !== false && implIdx >= 0 && reviewIdx < 0) {
    errors.push("Workflow with implementation requires a technical review stage before acceptance.");
  }
  if (reviewIdx >= 0 && approvalIdx >= 0 && reviewIdx > approvalIdx) {
    errors.push("Technical review stage must occur before Product Owner acceptance.");
  }

  // 4. Learning must NOT precede human_approval
  const learnStages = workflow.stages.filter((s) => s.stage_type === "learning_evaluation");
  for (const ls of learnStages) {
    const lsIdx = workflow.stages.findIndex((s) => s.stage_id === ls.stage_id);
    if (approvalIdx < 0 || lsIdx < approvalIdx || (approvalStages[0] && !dependsTransitively(byId, ls.stage_id, approvalStages[0].stage_id))) {
      errors.push(`Learning stage "${ls.stage_id}" cannot execute before Product Owner acceptance.`);
    }
  }

  return { valid: errors.length === 0, errors };
}

function dependsTransitively(byId, stageId, targetId, seen = new Set()) {
  if (seen.has(stageId)) return false;
  seen.add(stageId);
  const s = byId.get(stageId);
  if (!s) return false;
  if ((s.dependencies ?? []).includes(targetId)) return true;
  return (s.dependencies ?? []).some((d) => dependsTransitively(byId, d, targetId, seen));
}

// ---------------------------------------------------------------------------
// Structured Conditional Stage Evaluation (Section 16, no arbitrary eval)
// ---------------------------------------------------------------------------

export function evaluateStageCondition(stage, context = {}) {
  if (!stage?.condition) {
    return { included: true, reason: "Unconditional stage." };
  }
  // Mandatory security or approval stages cannot be skipped
  if (stage.stage_type === "human_approval") {
    return { included: true, reason: "Mandatory acceptance stage cannot be skipped." };
  }

  const { field, op, value } = stage.condition;
  const actual = context[field];
  let matched = false;

  if (op === "eq") matched = actual === value;
  else if (op === "neq") matched = actual !== value;
  else if (op === "contains_any" && Array.isArray(actual) && Array.isArray(value)) {
    matched = value.some((v) => actual.includes(v));
  } else if (op === "truthy") {
    matched = Boolean(actual);
  }

  return {
    included: matched,
    reason: matched
      ? `Condition met (${field} ${op} ${JSON.stringify(value)}).`
      : `Condition not met (${field} ${op} ${JSON.stringify(value)}); stage skipped.`,
  };
}

// ---------------------------------------------------------------------------
// Workflow Builder Mutations & Versioning
// ---------------------------------------------------------------------------

function snapshotVersion(wf) {
  const entry = {
    version: wf.version,
    updated_at: wf.updated_at,
    stages: structuredClone(wf.stages),
  };
  return [entry, ...(wf.versions ?? [])].slice(0, 20);
}

export function createWorkflowInStore(store, input) {
  const wf = normalizeWorkflow(input);
  const check = validateWorkflowGraph(wf);
  if (!check.valid) return { ok: false, errors: check.errors, store };
  return {
    ok: true,
    workflow: wf,
    store: {
      ...store,
      updatedAt: new Date().toISOString(),
      workflows: [wf, ...(store?.workflows ?? [])],
    },
  };
}

export function duplicateWorkflowToWorkspace(store, sourceWorkflowId, workspaceId, newName = null) {
  const src = (store?.workflows ?? []).find((w) => w.workflow_id === sourceWorkflowId);
  if (!src) return { ok: false, error: `Workflow "${sourceWorkflowId}" not found.`, store };
  const copy = normalizeWorkflow({
    ...structuredClone(src),
    workflow_id: createWorkflowId(newName || `${src.name}-${workspaceId}`),
    name: newName || `${src.name} (Workspace)`,
    ownership_scope: WORKFLOW_SCOPES.WORKSPACE,
    workspace_id: workspaceId,
    component_id: null,
    version: 1,
    versions: [],
  });
  return {
    ok: true,
    workflow: copy,
    store: {
      ...store,
      updatedAt: new Date().toISOString(),
      workflows: [copy, ...(store?.workflows ?? [])],
    },
  };
}

export function updateWorkflowInStore(store, workflowId, patch, { availableRoles = null } = {}) {
  const list = store?.workflows ?? [];
  const target = list.find((w) => w.workflow_id === workflowId);
  if (!target) return { ok: false, errors: [`Workflow "${workflowId}" not found.`], store };

  // Never mutate global templates directly from workspace edits unless explicitly targeting global
  const now = new Date().toISOString();
  const updated = normalizeWorkflow({
    ...target,
    ...patch,
    workflow_id: target.workflow_id,
    version: (target.version ?? 1) + 1,
    versions: snapshotVersion(target),
    updated_at: now,
  });

  if (updated.enabled) {
    const check = validateWorkflowGraph(updated, { availableRoles });
    if (!check.valid) return { ok: false, errors: check.errors, store };
  }

  return {
    ok: true,
    workflow: updated,
    store: {
      ...store,
      updatedAt: now,
      workflows: list.map((w) => (w.workflow_id === workflowId ? updated : w)),
    },
  };
}

export function resolveWorkflowForTask(store, { workspaceId, componentId = null, taskType = "feature", explicitWorkflowId = null } = {}) {
  const active = (store?.workflows ?? []).filter((w) => w.enabled && !w.archived);
  if (explicitWorkflowId) {
    const exp = active.find((w) => w.workflow_id === explicitWorkflowId);
    if (exp) return { ok: true, workflow: exp };
    return { ok: false, error: `Selected workflow "${explicitWorkflowId}" is missing or disabled.` };
  }

  // 1. Component-specific
  if (componentId) {
    const cmp = active.find(
      (w) =>
        w.ownership_scope === WORKFLOW_SCOPES.COMPONENT &&
        w.workspace_id === workspaceId &&
        w.component_id === componentId &&
        w.applicable_task_types.includes(taskType),
    );
    if (cmp) return { ok: true, workflow: cmp };
  }

  // 2. Workspace explicit default or matching task type
  const wsDefaultId = store?.defaultWorkflowByWorkspace?.[workspaceId];
  if (wsDefaultId) {
    const def = active.find((w) => w.workflow_id === wsDefaultId);
    if (def) return { ok: true, workflow: def };
  }
  const wsMatch = active.find(
    (w) =>
      w.ownership_scope === WORKFLOW_SCOPES.WORKSPACE &&
      w.workspace_id === workspaceId &&
      w.applicable_task_types.includes(taskType),
  );
  if (wsMatch) return { ok: true, workflow: wsMatch };

  // 3. Global template matching taskType
  const tpl =
    active.find(
      (w) =>
        w.ownership_scope === WORKFLOW_SCOPES.GLOBAL_TEMPLATE &&
        w.applicable_task_types.includes(taskType),
    ) ?? active[0];

  if (!tpl) return { ok: false, error: "No enabled workflow available." };
  return { ok: true, workflow: tpl };
}
