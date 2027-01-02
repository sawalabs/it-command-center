// MVP 10 — Workflow Execution Engine, Persistent Task Queue, Concurrency, Locks & Scheduler.
// Pure domain logic (unit-tested independently of GPUI/Herdr runtime).

import { SCHEMA_VERSION } from "./storage.js";
import { redactSensitive } from "./security.js";
import { HEALTH_STATUSES } from "./health-service.js";
import { READ_ONLY_STAGE_TYPES, evaluateStageCondition } from "./workflow-service.js";

export const QUEUE_STATES = {
  QUEUED: "queued",
  READY: "ready",
  SCHEDULED: "scheduled",
  WAITING_DEPENDENCY: "waiting_dependency",
  WAITING_AGENT: "waiting_agent",
  WAITING_RESOURCE: "waiting_resource",
  RUNNING: "running",
  PAUSED: "paused",
  BLOCKED: "blocked",
  RECOVERING: "recovering",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
};

export const SCHEDULER_MODES = {
  MANUAL: "manual",
  AUTOMATIC: "automatic",
  SCHEDULED: "scheduled",
};

export const MISSED_SCHEDULE_POLICIES = {
  RUN_WHEN_AVAILABLE: "run_when_available",
  WAIT_CONFIRMATION: "wait_confirmation",
  SKIP_OCCURRENCE: "skip_occurrence",
};

export const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };

let seq = 0;
function nextId(prefix, ts = Date.now()) {
  seq = (seq + 1) % 100000;
  return `${prefix}-${ts.toString(36)}-${String(seq).padStart(5, "0")}`;
}

export function createDefaultSchedulerStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    config: {
      mode: SCHEDULER_MODES.AUTOMATIC,
      paused: false,
      timezone: "local",
      missedSchedulePolicy: MISSED_SCHEDULE_POLICIES.WAIT_CONFIRMATION,
      starvationBoostMs: 120_000,
      maxRevisionLoops: 3,
      concurrency: {
        globalMax: 3,
        perWorkspaceMax: 3,
        perComponentMax: 2,
        perRoleMax: 2,
        perAgentSessionMax: 1,
      },
    },
    executions: [], // Workflow execution instances
    queue: [],      // Persistent queue entries
    locks: [],      // Logical execution locks
  };
}

export function migrateSchedulerStore(raw) {
  const defaults = createDefaultSchedulerStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    config: {
      ...defaults.config,
      ...(raw.config && typeof raw.config === "object" ? raw.config : {}),
      concurrency: {
        ...defaults.config.concurrency,
        ...(raw.config?.concurrency ?? {}),
      },
    },
    executions: Array.isArray(raw.executions) ? raw.executions : [],
    queue: Array.isArray(raw.queue) ? raw.queue : [],
    locks: Array.isArray(raw.locks) ? raw.locks : [],
  };
}

// ---------------------------------------------------------------------------
// 1. Workflow Execution Instance & Stage Enqueueing
// ---------------------------------------------------------------------------

export function createWorkflowExecutionInstance(
  schedulerStore,
  { workflow, task, workspaceId, componentId = null, conditionContext = {} },
) {
  const now = new Date().toISOString();
  const existing = (schedulerStore?.executions ?? []).find(
    (e) => e.task_id === task.task_id && e.state !== "completed" && e.state !== "cancelled",
  );
  if (existing) {
    return { ok: true, duplicate: true, execution: existing, store: schedulerStore };
  }

  const wfExecId = nextId("wfx");
  const stageExecutions = [];
  const skippedStages = [];

  for (const stg of workflow.stages ?? []) {
    const cond = evaluateStageCondition(stg, conditionContext);
    if (!cond.included) {
      skippedStages.push({ stage_id: stg.stage_id, reason: cond.reason });
      continue;
    }
    stageExecutions.push({
      stage_execution_id: nextId("stx"),
      task_id: task.task_id,
      workflow_execution_id: wfExecId,
      stage_id: stg.stage_id,
      stage_name: stg.name,
      stage_type: stg.stage_type,
      execution_mode: stg.execution_mode ?? "sequential",
      parallel_group: stg.parallel_group ?? null,
      assigned_role: stg.assigned_role ?? null,
      required_capabilities: stg.required_capabilities ?? [],
      dependencies: stg.dependencies ?? [],
      required: stg.required !== false,
      assigned_agent: null,
      session_id: null,
      attempt: 0,
      status: "pending",
      started_at: null,
      completed_at: null,
      input_context: null,
      output: null,
      evidence: null,
      review_result: null,
      error: null,
      condition_reason: cond.reason,
    });
  }

  const execution = {
    workflow_execution_id: wfExecId,
    workflow_id: workflow.workflow_id,
    workflow_version: workflow.version, // Pinned exact version!
    workspace_id: workspaceId,
    component_id: componentId,
    task_id: task.task_id,
    current_stage_id: stageExecutions[0]?.stage_id ?? null,
    stage_executions: stageExecutions,
    skipped_stages: skippedStages,
    revision_loops: 0,
    started_at: now,
    completed_at: null,
    state: "active",
    active_agents: [],
    blockers: [],
  };

  // Enqueue initial eligible stages (those with no unmet dependencies)
  const newQueueEntries = [];
  for (const stx of stageExecutions) {
    const hasPendingDeps = (stx.dependencies ?? []).some((d) =>
      stageExecutions.some((x) => x.stage_id === d && x.status !== "completed"),
    );
    newQueueEntries.push({
      queue_entry_id: nextId("que"),
      workspace_id: workspaceId,
      component_id: componentId,
      task_id: task.task_id,
      workflow_execution_id: wfExecId,
      stage_execution_id: stx.stage_execution_id,
      stage_id: stx.stage_id,
      stage_type: stx.stage_type,
      assigned_role: stx.assigned_role,
      required_capabilities: stx.required_capabilities,
      assigned_agent: null,
      priority: task.priority ?? "P2",
      dependencies: stx.dependencies ?? [],
      earliest_execution_at: task.scheduled_at ?? null,
      queued_at: now,
      dispatched_at: null,
      state: hasPendingDeps
        ? QUEUE_STATES.WAITING_DEPENDENCY
        : task.scheduled_at
          ? QUEUE_STATES.SCHEDULED
          : QUEUE_STATES.READY,
      attempt_count: 0,
      block_reason: hasPendingDeps ? `Waiting dependencies: ${stx.dependencies.join(", ")}` : null,
      scheduling_policy: schedulerStore?.config?.mode ?? SCHEDULER_MODES.AUTOMATIC,
    });
  }

  return {
    ok: true,
    duplicate: false,
    execution,
    store: {
      ...schedulerStore,
      updatedAt: now,
      executions: [execution, ...(schedulerStore?.executions ?? [])],
      queue: [...(schedulerStore?.queue ?? []), ...newQueueEntries],
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Priority, Starvation Prevention, Concurrency, Locks & Agent Selection
// ---------------------------------------------------------------------------

export function computeEffectivePriority(entry, nowMs = Date.now(), starvationBoostMs = 120_000) {
  const base = PRIORITY_RANK[entry.priority] ?? 2;
  const waitMs = Math.max(0, nowMs - Date.parse(entry.queued_at || new Date(nowMs).toISOString()));
  const boost = starvationBoostMs > 0 ? Math.floor(waitMs / starvationBoostMs) : 0;
  return base - Math.min(2, boost);
}

export function selectEligibleAgent({
  entry,
  roles = [],
  runtime = {},
  healthByRole = {},
  providerProbes = {},
  runningQueueEntries = [],
}) {
  const candidates = roles.filter((r) => {
    if (!r.enabled || r.archived) return false;
    if (entry.assigned_role && r.id !== entry.assigned_role) return false;
    if ((entry.required_capabilities ?? []).length > 0) {
      const caps = new Set((r.capabilities ?? []).map((c) => c.toLowerCase()));
      const hasCap = entry.required_capabilities.some((c) => caps.has(String(c).toLowerCase()));
      if (!hasCap && !entry.assigned_role) return false;
    }
    return true;
  });

  if (candidates.length === 0) {
    return { ok: false, reason: `No enabled role matches "${entry.assigned_role || entry.required_capabilities?.join(",") || "any"}".` };
  }

  for (const role of candidates) {
    const rt = runtime[role.id] ?? { status: "offline", sessionId: null };
    const health = healthByRole[role.id];
    const probe = providerProbes[role.provider];

    if (probe && probe.available === false) continue;
    if (health?.healthStatus === HEALTH_STATUSES.CRITICAL || health?.healthStatus === HEALTH_STATUSES.RECOVERING) {
      continue;
    }
    if (rt.status === "awaiting_input") continue;

    // Never dispatch multiple unrelated tasks into the same interactive agent session
    const busyCount = runningQueueEntries.filter(
      (q) => q.assigned_agent === role.id && q.workspace_id === entry.workspace_id,
    ).length;
    if (busyCount >= 1) continue;

    return { ok: true, agent: role, sessionId: rt.sessionId ?? null };
  }

  return {
    ok: false,
    reason: "Eligible agent(s) are currently busy, unhealthy, awaiting approval, or unavailable.",
  };
}

export function canAcquireExecutionLocks(locks = [], { workspaceId, componentId, agentId, workingDir, stageType }) {
  const isReadOnly = READ_ONLY_STAGE_TYPES.has(stageType);
  for (const lk of locks) {
    if (lk.agent_id && lk.agent_id === agentId && lk.workspace_id === workspaceId) {
      return { ok: false, reason: `Agent ${agentId} already holds an active execution lock.` };
    }
    if (!isReadOnly && !lk.read_only && workingDir && lk.working_dir === workingDir) {
      return { ok: false, reason: `Write lock held on working directory ${workingDir}.` };
    }
  }
  return { ok: true };
}

/**
 * Evaluates ready queue entries and returns the next dispatchable entry (if capacity & locks allow).
 */
export function selectNextDispatch(
  schedulerStore,
  {
    rolesByWorkspace = {},
    runtimeByWorkspace = {},
    healthByWorkspace = {},
    providerProbes = {},
    workingDirByWorkspace = {},
    nowMs = Date.now(),
  } = {},
) {
  const cfg = schedulerStore?.config ?? createDefaultSchedulerStore().config;
  if (cfg.paused || cfg.mode === SCHEDULER_MODES.MANUAL) {
    return { ok: false, reason: cfg.paused ? "Scheduler is paused." : "Scheduler is in Manual mode." };
  }

  const queue = schedulerStore?.queue ?? [];
  const running = queue.filter((q) => q.state === QUEUE_STATES.RUNNING);
  if (running.length >= (cfg.concurrency?.globalMax ?? 3)) {
    return { ok: false, reason: `Global concurrency limit (${cfg.concurrency?.globalMax ?? 3}) reached.` };
  }

  const eligible = queue
    .filter((q) => {
      if (q.state === QUEUE_STATES.READY || q.state === QUEUE_STATES.RECOVERING) return true;
      if (q.state === QUEUE_STATES.SCHEDULED && q.earliest_execution_at) {
        return Date.parse(q.earliest_execution_at) <= nowMs;
      }
      return false;
    })
    .sort((a, b) => {
      const pa = computeEffectivePriority(a, nowMs, cfg.starvationBoostMs);
      const pb = computeEffectivePriority(b, nowMs, cfg.starvationBoostMs);
      if (pa !== pb) return pa - pb;
      return Date.parse(a.queued_at) - Date.parse(b.queued_at);
    });

  for (const entry of eligible) {
    const wsRunning = running.filter((r) => r.workspace_id === entry.workspace_id).length;
    if (wsRunning >= (cfg.concurrency?.perWorkspaceMax ?? 3)) continue;

    if (entry.component_id) {
      const cmpRunning = running.filter(
        (r) => r.workspace_id === entry.workspace_id && r.component_id === entry.component_id,
      ).length;
      if (cmpRunning >= (cfg.concurrency?.perComponentMax ?? 2)) continue;
    }

    const roles = rolesByWorkspace[entry.workspace_id] ?? [];
    const runtime = runtimeByWorkspace[entry.workspace_id] ?? {};
    const healthByRole = healthByWorkspace[entry.workspace_id] ?? {};
    const sel = selectEligibleAgent({
      entry,
      roles,
      runtime,
      healthByRole,
      providerProbes,
      runningQueueEntries: running,
    });
    if (!sel.ok) continue;

    const lockCheck = canAcquireExecutionLocks(schedulerStore.locks, {
      workspaceId: entry.workspace_id,
      componentId: entry.component_id,
      agentId: sel.agent.id,
      workingDir: workingDirByWorkspace[entry.workspace_id] ?? null,
      stageType: entry.stage_type,
    });
    if (!lockCheck.ok) continue;

    return { ok: true, entry, agent: sel.agent, sessionId: sel.sessionId };
  }

  return { ok: false, reason: "No eligible queue entries ready for dispatch." };
}

export function markQueueDispatched(schedulerStore, queueEntryId, { agentId, sessionId = null, workingDir = null } = {}) {
  const now = new Date().toISOString();
  let targetEntry = null;
  const queue = (schedulerStore?.queue ?? []).map((q) => {
    if (q.queue_entry_id !== queueEntryId) return q;
    targetEntry = {
      ...q,
      state: QUEUE_STATES.RUNNING,
      assigned_agent: agentId,
      session_id: sessionId,
      dispatched_at: now,
      attempt_count: (q.attempt_count ?? 0) + 1,
      block_reason: null,
    };
    return targetEntry;
  });
  if (!targetEntry) return { ok: false, store: schedulerStore };

  const executions = (schedulerStore?.executions ?? []).map((ex) => {
    if (ex.workflow_execution_id !== targetEntry.workflow_execution_id) return ex;
    return {
      ...ex,
      current_stage_id: targetEntry.stage_id,
      active_agents: [...new Set([...(ex.active_agents ?? []), agentId])],
      stage_executions: ex.stage_executions.map((stx) =>
        stx.stage_execution_id === targetEntry.stage_execution_id
          ? { ...stx, status: "running", assigned_agent: agentId, session_id: sessionId, attempt: (stx.attempt ?? 0) + 1, started_at: now }
          : stx,
      ),
    };
  });

  const lock = {
    lock_id: nextId("lck"),
    queue_entry_id: queueEntryId,
    workspace_id: targetEntry.workspace_id,
    component_id: targetEntry.component_id,
    agent_id: agentId,
    working_dir: workingDir,
    read_only: READ_ONLY_STAGE_TYPES.has(targetEntry.stage_type),
    acquired_at: now,
  };

  return {
    ok: true,
    entry: targetEntry,
    store: {
      ...schedulerStore,
      updatedAt: now,
      executions,
      queue,
      locks: [...(schedulerStore?.locks ?? []), lock],
    },
  };
}

/**
 * Completes or fails a stage execution, unlocks dependencies, and handles review revision loops.
 */
export function completeStageExecution(
  schedulerStore,
  queueEntryId,
  { outcome = "completed", output = "", reviewResult = null, error = null } = {},
) {
  const now = new Date().toISOString();
  const entry = (schedulerStore?.queue ?? []).find((q) => q.queue_entry_id === queueEntryId);
  if (!entry) return { ok: false, error: "Queue entry not found.", store: schedulerStore };

  const locks = (schedulerStore?.locks ?? []).filter((l) => l.queue_entry_id !== queueEntryId);
  const maxRevLoops = schedulerStore?.config?.maxRevisionLoops ?? 3;
  const isRevision = outcome === "changes_requested";
  let maxLoopsExceeded = false;
  let targetExec = null;
  const resetStageIds = new Set();

  const executions = (schedulerStore?.executions ?? []).map((ex) => {
    if (ex.workflow_execution_id !== entry.workflow_execution_id) return ex;
    const nextRevLoops = isRevision ? (ex.revision_loops ?? 0) + 1 : ex.revision_loops ?? 0;
    maxLoopsExceeded = isRevision && nextRevLoops > maxRevLoops;

    const nextStages = ex.stage_executions.map((stx) => {
      const isCurrent = stx.stage_execution_id === entry.stage_execution_id;
      const shouldResetForRevision =
        isRevision &&
        !maxLoopsExceeded &&
        (isCurrent || stx.stage_type === "implementation" || stx.stage_type === "code_review");

      if (shouldResetForRevision) {
        resetStageIds.add(stx.stage_id);
        return {
          ...stx,
          status: "pending",
          assigned_agent: null,
          session_id: null,
          started_at: null,
          completed_at: null,
          output: isCurrent ? redactSensitive(String(output ?? "")) : stx.output,
          review_result: isCurrent ? reviewResult : stx.review_result,
          error: isCurrent && error ? redactSensitive(String(error)) : null,
        };
      }

      if (isCurrent) {
        return {
          ...stx,
          status: outcome === "completed" ? "completed" : "failed",
          completed_at: now,
          output: redactSensitive(String(output ?? "")),
          review_result: reviewResult,
          error: error
            ? redactSensitive(String(error))
            : maxLoopsExceeded
              ? `Exceeded max revision loops (${maxRevLoops}).`
              : null,
        };
      }
      return stx;
    });

    const allDone = nextStages.every((s) => s.status === "completed" || !s.required);
    const blockers = maxLoopsExceeded
      ? [...(ex.blockers ?? []), `Exceeded max revision loops (${maxRevLoops}).`]
      : ex.blockers ?? [];

    targetExec = {
      ...ex,
      revision_loops: nextRevLoops,
      stage_executions: nextStages,
      active_agents: (ex.active_agents ?? []).filter((a) => a !== entry.assigned_agent),
      blockers,
      state: allDone ? "completed" : outcome === "failed" || maxLoopsExceeded ? "blocked" : "active",
      completed_at: allDone ? now : null,
    };
    return targetExec;
  });

  const satisfiedStageIds = new Set([
    ...(targetExec?.stage_executions ?? []).filter((s) => s.status === "completed").map((s) => s.stage_id),
    ...(targetExec?.skipped_stages ?? []).map((s) => s.stage_id),
  ]);

  const queue = (schedulerStore?.queue ?? []).map((q) => {
    if (q.workflow_execution_id !== entry.workflow_execution_id) return q;

    if (isRevision && !maxLoopsExceeded && resetStageIds.has(q.stage_id)) {
      const unmet = (q.dependencies ?? []).filter((d) => !satisfiedStageIds.has(d));
      const depsMet = unmet.length === 0;
      return {
        ...q,
        state: depsMet ? QUEUE_STATES.READY : QUEUE_STATES.WAITING_DEPENDENCY,
        assigned_agent: null,
        session_id: null,
        dispatched_at: null,
        block_reason: depsMet ? null : `Waiting dependencies: ${unmet.join(", ")}`,
      };
    }

    if (q.queue_entry_id === queueEntryId) {
      return {
        ...q,
        state:
          outcome === "completed"
            ? QUEUE_STATES.COMPLETED
            : maxLoopsExceeded
              ? QUEUE_STATES.BLOCKED
              : QUEUE_STATES.FAILED,
        block_reason: error
          ? redactSensitive(String(error))
          : maxLoopsExceeded
            ? `Exceeded max revision loops (${maxRevLoops}).`
            : null,
      };
    }

    if (q.state === QUEUE_STATES.WAITING_DEPENDENCY) {
      const depsMet = (q.dependencies ?? []).every((d) => satisfiedStageIds.has(d));
      if (depsMet && outcome === "completed") {
        return { ...q, state: QUEUE_STATES.READY, block_reason: null };
      }
    }
    return q;
  });

  return {
    ok: true,
    execution: targetExec,
    store: {
      ...schedulerStore,
      updatedAt: now,
      executions,
      queue,
      locks,
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Scheduler Controls & Restart Reconciliation
// ---------------------------------------------------------------------------

export function setSchedulerPaused(store, paused) {
  return {
    ...store,
    updatedAt: new Date().toISOString(),
    config: { ...store.config, paused: Boolean(paused) },
  };
}

export function setQueueEntryState(store, queueEntryId, nextState, reason = null) {
  const now = new Date().toISOString();
  const queue = (store?.queue ?? []).map((q) =>
    q.queue_entry_id === queueEntryId ? { ...q, state: nextState, block_reason: reason } : q,
  );
  const locks =
    nextState === QUEUE_STATES.CANCELLED || nextState === QUEUE_STATES.PAUSED
      ? (store?.locks ?? []).filter((l) => l.queue_entry_id !== queueEntryId)
      : store?.locks ?? [];
  return { ...store, updatedAt: now, queue, locks };
}

export function setQueueEntryPriority(store, queueEntryId, priority) {
  if (!PRIORITY_RANK.hasOwnProperty(priority)) return store;
  return {
    ...store,
    updatedAt: new Date().toISOString(),
    queue: (store?.queue ?? []).map((q) =>
      q.queue_entry_id === queueEntryId ? { ...q, priority } : q,
    ),
  };
}

export function reconcileSchedulerOnRestart(store, liveSessionIds = new Set()) {
  let changed = false;
  const now = new Date().toISOString();
  const liveSet = liveSessionIds instanceof Set ? liveSessionIds : new Set(liveSessionIds ?? []);
  const stxSessionById = new Map();
  for (const ex of store?.executions ?? []) {
    for (const stx of ex.stage_executions ?? []) {
      if (stx.stage_execution_id && stx.session_id) {
        stxSessionById.set(stx.stage_execution_id, stx.session_id);
      }
    }
  }

  // Reconcile running entries whose sessions exited while app was closed -> recovering;
  // keep entries whose session_id is still in liveSessionIds.
  const queue = (store?.queue ?? []).map((q) => {
    const sid = q.session_id ?? stxSessionById.get(q.stage_execution_id) ?? null;
    if (q.state === QUEUE_STATES.RUNNING) {
      if (sid && liveSet.has(sid)) {
        return q;
      }
      changed = true;
      return {
        ...q,
        state: QUEUE_STATES.RECOVERING,
        block_reason: "Interrupted by application restart; awaiting reconciliation.",
      };
    }
    return q;
  });

  // Release stale locks whose queue entry is no longer running
  const activeQueueIds = new Set(
    queue.filter((q) => q.state === QUEUE_STATES.RUNNING).map((q) => q.queue_entry_id),
  );
  const locks = (store?.locks ?? []).filter((l) => {
    const keep = activeQueueIds.has(l.queue_entry_id);
    if (!keep) changed = true;
    return keep;
  });

  return {
    changed,
    store: changed ? { ...store, updatedAt: now, queue, locks } : store,
  };
}

export function summarizeScheduler(store, workspaceId = null) {
  const queue = (store?.queue ?? []).filter((q) => !workspaceId || q.workspace_id === workspaceId);
  const running = queue.filter((q) => q.state === QUEUE_STATES.RUNNING).length;
  const queued = queue.filter(
    (q) =>
      q.state === QUEUE_STATES.READY ||
      q.state === QUEUE_STATES.QUEUED ||
      q.state === QUEUE_STATES.SCHEDULED ||
      q.state === QUEUE_STATES.WAITING_DEPENDENCY ||
      q.state === QUEUE_STATES.WAITING_AGENT ||
      q.state === QUEUE_STATES.RECOVERING,
  ).length;
  const blocked = queue.filter(
    (q) => q.state === QUEUE_STATES.BLOCKED || q.state === QUEUE_STATES.FAILED,
  ).length;
  const max = store?.config?.concurrency?.globalMax ?? 3;
  return {
    running,
    queued,
    blocked,
    availableCapacity: Math.max(0, max - running),
    paused: Boolean(store?.config?.paused),
    mode: store?.config?.mode ?? SCHEDULER_MODES.AUTOMATIC,
  };
}
