// Agent Consultation Service (QoL-1 Feature 2).
// Advisory-only agent-to-agent consultation without creating unnecessary Kanban tasks
// or transferring task ownership. Enforces depth, attempt, timeout, and context limits.

import { redactSensitive } from "./security.js";

export const CONSULTATION_STATES = {
  REQUESTED: "Requested",
  ACCEPTED: "Accepted",
  INVESTIGATING: "Investigating",
  ANSWERED: "Answered",
  CLOSED: "Closed",
  BLOCKED: "Blocked",
  CANCELLED: "Cancelled",
  TIMED_OUT: "Timed Out",
};

export const DEFAULT_CONSULTATION_POLICY = {
  maxDepth: 2,
  maxAttempts: 3,
  timeoutMs: 300000,
  maxContextChars: 4000,
};

const VALID_TRANSITIONS = {
  [CONSULTATION_STATES.REQUESTED]: new Set([
    CONSULTATION_STATES.ACCEPTED,
    CONSULTATION_STATES.ANSWERED,
    CONSULTATION_STATES.BLOCKED,
    CONSULTATION_STATES.CANCELLED,
    CONSULTATION_STATES.TIMED_OUT,
  ]),
  [CONSULTATION_STATES.ACCEPTED]: new Set([
    CONSULTATION_STATES.INVESTIGATING,
    CONSULTATION_STATES.ANSWERED,
    CONSULTATION_STATES.BLOCKED,
    CONSULTATION_STATES.CANCELLED,
    CONSULTATION_STATES.TIMED_OUT,
  ]),
  [CONSULTATION_STATES.INVESTIGATING]: new Set([
    CONSULTATION_STATES.ANSWERED,
    CONSULTATION_STATES.BLOCKED,
    CONSULTATION_STATES.CANCELLED,
    CONSULTATION_STATES.TIMED_OUT,
  ]),
  [CONSULTATION_STATES.ANSWERED]: new Set([CONSULTATION_STATES.CLOSED]),
  [CONSULTATION_STATES.BLOCKED]: new Set([
    CONSULTATION_STATES.INVESTIGATING,
    CONSULTATION_STATES.ANSWERED,
    CONSULTATION_STATES.CANCELLED,
    CONSULTATION_STATES.TIMED_OUT,
  ]),
  [CONSULTATION_STATES.CLOSED]: new Set([]),
  [CONSULTATION_STATES.CANCELLED]: new Set([]),
  [CONSULTATION_STATES.TIMED_OUT]: new Set([]),
};

export function createDefaultConsultationsStore() {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    policy: { ...DEFAULT_CONSULTATION_POLICY },
    consultations: [],
  };
}

export function migrateConsultationsStore(raw) {
  const defaults = createDefaultConsultationsStore();
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.consultations)) {
    return defaults;
  }
  return {
    schemaVersion: 1,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    policy: {
      ...DEFAULT_CONSULTATION_POLICY,
      ...(raw.policy && typeof raw.policy === "object" ? raw.policy : {}),
    },
    consultations: raw.consultations.filter((c) => c && typeof c === "object" && c.consultation_id),
  };
}

/**
 * Resolves consultation target dynamically from active workspace roles:
 * supports direct role ID, capability/role matching, or coordinator fallback.
 */
export function resolveConsultationTarget({
  roles = [],
  targetRoleId = null,
  requiredCapability = null,
  coordinatorId = null,
  requestingAgentId = null,
} = {}) {
  const enabled = (roles ?? []).filter((r) => r && !r.archived && r.enabled !== false);
  if (targetRoleId) {
    const direct = enabled.find((r) => r.id === targetRoleId);
    if (direct) return direct;
  }
  if (requiredCapability) {
    const cap = String(requiredCapability).trim().toLowerCase();
    const byCap = enabled.find(
      (r) =>
        r.id !== requestingAgentId &&
        ((r.capabilities ?? []).some((c) => String(c).toLowerCase() === cap) ||
          String(r.role ?? "").toLowerCase().includes(cap) ||
          String(r.name ?? "").toLowerCase().includes(cap)),
    );
    if (byCap) return byCap;
  }
  if (coordinatorId) {
    const coord = enabled.find((r) => r.id === coordinatorId && r.id !== requestingAgentId);
    if (coord) return coord;
  }
  return enabled.find((r) => r.id !== requestingAgentId) ?? enabled[0] ?? null;
}

export function requestConsultation(store, input, policyOverrides = {}) {
  const base = store ?? createDefaultConsultationsStore();
  const policy = { ...DEFAULT_CONSULTATION_POLICY, ...(base.policy ?? {}), ...policyOverrides };

  const requestingAgent = String(input?.requesting_agent ?? "").trim();
  const targetAgent = String(input?.target_agent ?? "").trim();
  const question = redactSensitive(String(input?.question ?? "").trim());
  if (!requestingAgent || !targetAgent) {
    return { ok: false, error: "Requesting agent and target agent are required.", store: base };
  }
  if (requestingAgent === targetAgent) {
    return { ok: false, error: "An agent cannot consult itself.", store: base };
  }
  if (!question) {
    return { ok: false, error: "Consultation question is required.", store: base };
  }

  const depth = Number.isFinite(Number(input?.depth)) ? Math.max(1, Number(input.depth)) : 1;
  if (depth > policy.maxDepth) {
    return {
      ok: false,
      error: `Consultation depth ${depth} exceeds max depth (${policy.maxDepth}).`,
      store: base,
    };
  }

  const relatedTaskId = input?.related_task_id ? String(input.related_task_id) : null;
  const priorAttempts = (base.consultations ?? []).filter(
    (c) =>
      c.workspace_id === (input?.workspace_id ?? null) &&
      c.related_task_id === relatedTaskId &&
      c.requesting_agent === requestingAgent &&
      c.target_agent === targetAgent &&
      c.status !== CONSULTATION_STATES.CANCELLED,
  ).length;
  if (priorAttempts >= policy.maxAttempts) {
    return {
      ok: false,
      error: `Max consultation attempts (${policy.maxAttempts}) reached for ${targetAgent} on task ${relatedTaskId || "general"}.`,
      store: base,
    };
  }

  let context = redactSensitive(String(input?.relevant_context ?? "").trim());
  let contextTruncated = false;
  if (context.length > policy.maxContextChars) {
    context = context.slice(0, policy.maxContextChars);
    contextTruncated = true;
  }

  const now = new Date().toISOString();
  const consultation = {
    consultation_id: `cns-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    workspace_id: input?.workspace_id ?? null,
    project_id: input?.project_id ?? null,
    related_task_id: relatedTaskId,
    requesting_agent: requestingAgent,
    target_agent: targetAgent,
    question,
    relevant_context: context,
    context_truncated: contextTruncated,
    response: null,
    evidence: [],
    timestamp: now,
    updated_at: now,
    status: CONSULTATION_STATES.REQUESTED,
    depth,
    availability_state: input?.availability_state ?? "queued_offline",
    advisory_only: true,
    timeout_ms: policy.timeoutMs,
  };

  return {
    ok: true,
    consultation,
    store: {
      ...base,
      updatedAt: now,
      consultations: [consultation, ...(base.consultations ?? [])],
    },
  };
}

export function transitionConsultation(store, consultationId, nextStatus, { response = null, evidence = null } = {}) {
  const base = store ?? createDefaultConsultationsStore();
  const list = base.consultations ?? [];
  const idx = list.findIndex((c) => c.consultation_id === consultationId);
  if (idx < 0) return { ok: false, error: `Consultation "${consultationId}" not found.`, store: base };

  const prev = list[idx];
  const allowed = VALID_TRANSITIONS[prev.status] ?? new Set();
  if (!allowed.has(nextStatus)) {
    return {
      ok: false,
      error: `Invalid consultation transition: ${prev.status} -> ${nextStatus}.`,
      store: base,
    };
  }

  const now = new Date().toISOString();
  const next = {
    ...prev,
    status: nextStatus,
    response: response !== null ? redactSensitive(String(response)) : prev.response,
    evidence: Array.isArray(evidence)
      ? evidence.map((e) => redactSensitive(String(e)))
      : prev.evidence,
    updated_at: now,
  };
  return {
    ok: true,
    consultation: next,
    store: {
      ...base,
      updatedAt: now,
      consultations: list.map((c, i) => (i === idx ? next : c)),
    },
  };
}

export function expireTimedOutConsultations(store, nowMs = Date.now()) {
  const base = store ?? createDefaultConsultationsStore();
  let changed = false;
  const openStates = new Set([
    CONSULTATION_STATES.REQUESTED,
    CONSULTATION_STATES.ACCEPTED,
    CONSULTATION_STATES.INVESTIGATING,
  ]);
  const nextList = (base.consultations ?? []).map((c) => {
    if (!openStates.has(c.status)) return c;
    const timeoutMs = c.timeout_ms ?? DEFAULT_CONSULTATION_POLICY.timeoutMs;
    const started = Date.parse(c.timestamp);
    if (Number.isFinite(started) && nowMs - started > timeoutMs) {
      changed = true;
      return {
        ...c,
        status: CONSULTATION_STATES.TIMED_OUT,
        updated_at: new Date(nowMs).toISOString(),
      };
    }
    return c;
  });
  if (!changed) return { changed: false, store: base };
  return {
    changed: true,
    store: { ...base, updatedAt: new Date(nowMs).toISOString(), consultations: nextList },
  };
}

export function buildConsultationRuntimeMessage(consultation) {
  if (!consultation) return "";
  return [
    `[ITCC CONSULTATION | id:${consultation.consultation_id} | task:${consultation.related_task_id || "none"} | from:${consultation.requesting_agent} | advisory_only:true]`,
    `Question: ${consultation.question}`,
    consultation.relevant_context ? `Context: ${consultation.relevant_context}` : "",
    "Reply with advisory guidance only; do not modify files or create/transfer Kanban tasks.",
  ]
    .filter(Boolean)
    .join(" ");
}
