// MVP 3 — Task Service: pure domain logic for Kanban tasks, single-task multi-execution
// review lifecycle, archive/unarchive, manual status transitions, duplicate review prevention,
// and safe consolidation of redundant review cards.

import { redactSensitive } from "./security.js";
import {
  TASK_STATUSES,
  TASK_TYPES,
  TASK_PRIORITIES,
  isValidTransition,
  hasCircularDependency,
  canStartTask,
  canCompleteTask,
} from "./workflow.js";

let execRecSeq = 0;

function createExecRecordId(ts = Date.now()) {
  execRecSeq = (execRecSeq + 1) % 100000;
  return `exr-${ts.toString(36)}-${String(execRecSeq).padStart(5, "0")}`;
}

export function generateTaskId(existingTasks = [], projectId = "default") {
  const prefix =
    String(projectId)
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 4)
      .toUpperCase() || "TASK";
  const existing = new Set((existingTasks ?? []).map((t) => t.task_id));
  let num = (existingTasks?.length ?? 0) + 1;
  while (existing.has(`${prefix}-${String(num).padStart(3, "0")}`)) {
    num += 1;
  }
  return `${prefix}-${String(num).padStart(3, "0")}`;
}

function normTitle(title) {
  return String(title ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function isReviewLikeTask(input) {
  if (input.task_type === "review") return true;
  const title = normTitle(input.title);
  return /^(?:review|verify|qa\s+review|qa\s+check|re-review)\b/.test(title);
}

/**
 * Prevents creating a redundant Kanban review task when an implementation task
 * already defines a reviewer (unless explicitly marked `is_standalone_review: true`).
 */
export function detectRedundantReviewTask(tasks, input) {
  if (input.is_standalone_review === true) return null;
  if (!isReviewLikeTask(input)) return null;

  const projectId = String(input.project_id ?? "default").trim() || "default";
  const depSet = new Set((input.dependencies ?? []).map(String));
  const stripped = normTitle(input.title)
    .replace(/^(?:review|verify|qa\s+review|qa\s+check|re-review)\s+/, "")
    .trim();

  for (const existing of tasks ?? []) {
    if (existing.archived || existing.project_id !== projectId) continue;
    if (!existing.reviewer) continue;

    // Case 1: Explicitly depends on an implementation task that already has a reviewer
    if (depSet.has(existing.task_id)) {
      return existing;
    }
    // Case 2: Same parent task and title references the implementation task's subject
    if (
      input.parent_task_id &&
      existing.parent_task_id === input.parent_task_id &&
      stripped &&
      (normTitle(existing.title).includes(stripped) ||
        stripped.includes(normTitle(existing.title).replace(/^(?:create|implement|add|build|fix)\s+/, "")))
    ) {
      return existing;
    }
    // Case 3: Title directly matches "Review <existing title / filename>"
    const baseExisting = normTitle(existing.title).replace(/^(?:create|implement|add|build|fix)\s+/, "").trim();
    if (stripped && baseExisting && (stripped === baseExisting || stripped.includes(baseExisting) || baseExisting.includes(stripped))) {
      return existing;
    }
  }
  return null;
}

/**
 * Scans existing active tasks to detect redundant review cards paired with an implementation task.
 */
export function detectExistingDuplicateReviewTasks(tasks, projectId = null) {
  const list = (tasks ?? []).filter(
    (t) => !t.archived && (!projectId || t.project_id === projectId),
  );
  const duplicates = [];
  for (const candidate of list) {
    if (candidate.is_standalone_review) continue;
    if (!isReviewLikeTask(candidate)) continue;
    const others = list.filter((t) => t.task_id !== candidate.task_id);
    const parentImpl = detectRedundantReviewTask(others, candidate);
    if (parentImpl) {
      duplicates.push({
        duplicateTask: candidate,
        originalTask: parentImpl,
        reason: `Redundant review task for ${parentImpl.task_id} ("${parentImpl.title}"), which already assigns reviewer "${parentImpl.reviewer}".`,
      });
    }
  }
  return duplicates;
}

/**
 * Safely consolidates a redundant review task into its original implementation task
 * and archives the redundant card after user confirmation (never deletes records).
 */
export function consolidateDuplicateReviewTask(tasks, duplicateTaskId, originalTaskId, confirmed = false) {
  if (!confirmed) {
    return {
      ok: false,
      needsConfirmation: true,
      error: "Confirm before consolidating and archiving this redundant review task.",
      tasks,
    };
  }
  const dup = (tasks ?? []).find((t) => t.task_id === duplicateTaskId);
  const orig = (tasks ?? []).find((t) => t.task_id === originalTaskId);
  if (!dup || !orig) {
    return { ok: false, error: "Original or duplicate task not found.", tasks };
  }

  const now = new Date().toISOString();
  const linkedRecord = {
    exec_record_id: createExecRecordId(),
    stage: "review",
    agent_id: dup.assigned_agent ?? orig.reviewer ?? "qa-reviewer",
    session_id: dup.session_id ?? null,
    status: dup.status === "done" ? "passed" : "consolidated",
    started_at: dup.started_at ?? dup.created_at,
    completed_at: dup.completed_at ?? now,
    summary: `Consolidated redundant review card ${dup.task_id} ("${dup.title}") into ${orig.task_id}.`,
    revision_round: orig.revision_history?.length ?? 0,
  };

  const nextTasks = tasks.map((t) => {
    if (t.task_id === originalTaskId) {
      return {
        ...t,
        reviewer: t.reviewer ?? dup.assigned_agent ?? "qa-reviewer",
        execution_records: [...(t.execution_records ?? []), linkedRecord],
        updated_at: now,
      };
    }
    if (t.task_id === duplicateTaskId) {
      return {
        ...t,
        archived: true,
        blocker: `Consolidated into ${originalTaskId}`,
        updated_at: now,
      };
    }
    return t;
  });

  return { ok: true, tasks: nextTasks, originalTaskId, archivedDuplicateId: duplicateTaskId };
}

function stageForStatus(status, hasRevisions = false) {
  if (status === "done") return "completed";
  if (status === "in_review") return hasRevisions ? "re_review" : "review";
  if (status === "awaiting_approval") return "approval";
  if (status === "in_progress") return hasRevisions ? "revision" : "implementation";
  if (status === "blocked") return "blocked";
  if (status === "cancelled") return "cancelled";
  return "planning";
}

/**
 * Creates a persistent Kanban task with duplicate & redundant-review prevention
 * and circular dependency checks.
 */
export function createKanbanTask(tasks, input) {
  const list = Array.isArray(tasks) ? [...tasks] : [];
  const title = redactSensitive(String(input.title ?? "").trim());
  if (!title) {
    return { ok: false, error: "Task title is required.", tasks: list };
  }

  const projectId = String(input.project_id ?? "default").trim() || "default";
  const parentId = input.parent_task_id ? String(input.parent_task_id) : null;

  // Prevent duplicate active tasks with the same title in the same project & parent.
  const duplicate = list.find(
    (t) =>
      !t.archived &&
      t.project_id === projectId &&
      (t.parent_task_id ?? null) === parentId &&
      normTitle(t.title) === normTitle(title),
  );
  if (duplicate) {
    return {
      ok: false,
      duplicate: true,
      existingTask: duplicate,
      error: `Duplicate task "${title}" already exists as ${duplicate.task_id} in project "${projectId}".`,
      tasks: list,
    };
  }

  // Prevent redundant review tasks when an implementation task already defines a reviewer.
  const redundantParent = detectRedundantReviewTask(list, { ...input, title, project_id: projectId, parent_task_id: parentId });
  if (redundantParent) {
    return {
      ok: false,
      redundantReview: true,
      existingTask: redundantParent,
      error: `Blocked redundant review task "${title}": ${redundantParent.task_id} already assigns reviewer "${redundantParent.reviewer}". Transition ${redundantParent.task_id} to In Review instead (or set is_standalone_review: true for standalone audits).`,
      tasks: list,
    };
  }

  const taskId = input.task_id ? String(input.task_id) : generateTaskId(list, projectId);
  if (list.some((t) => t.task_id === taskId)) {
    return { ok: false, duplicate: true, error: `Task ID ${taskId} already exists.`, tasks: list };
  }

  const dependencies = Array.isArray(input.dependencies)
    ? [...new Set(input.dependencies.map(String).filter(Boolean))]
    : [];
  if (hasCircularDependency(list, taskId, dependencies)) {
    return { ok: false, error: "Circular dependency detected.", tasks: list };
  }

  const now = new Date().toISOString();
  const status = TASK_STATUSES.includes(input.status)
    ? input.status
    : input.assigned_agent
      ? "todo"
      : "backlog";
  const assignedAgent = input.assigned_agent ? String(input.assigned_agent) : null;
  const reviewer = input.reviewer ? String(input.reviewer) : null;

  const task = {
    task_id: taskId,
    project_id: projectId,
    workspace_id: input.workspace_id ? String(input.workspace_id) : projectId,
    component_id: input.component_id ? String(input.component_id) : null,
    parent_task_id: parentId,
    title,
    description: redactSensitive(String(input.description ?? "")),
    acceptance_criteria: Array.isArray(input.acceptance_criteria)
      ? input.acceptance_criteria.map((c) => redactSensitive(String(c).trim())).filter(Boolean)
      : [],
    task_type: TASK_TYPES.includes(input.task_type) ? input.task_type : "feature",
    priority: TASK_PRIORITIES.includes(input.priority) ? input.priority : "P2",
    status,
    created_by: String(input.created_by ?? "product-owner"),
    assigned_agent: assignedAgent,
    reviewer,
    current_executing_agent: status === "in_review" ? reviewer ?? assignedAgent : assignedAgent,
    current_stage: stageForStatus(status, false),
    dependencies,
    labels: Array.isArray(input.labels)
      ? [...new Set(input.labels.map((l) => String(l).trim()).filter(Boolean))]
      : [],
    created_at: now,
    updated_at: now,
    assigned_at: assignedAgent ? now : null,
    started_at: status === "in_progress" ? now : null,
    completed_at: null,
    due_date: input.due_date ? String(input.due_date) : null,
    session_id: input.session_id ? String(input.session_id) : null,
    work_history_ids: Array.isArray(input.work_history_ids) ? [...input.work_history_ids] : [],
    execution_result: null,
    review_result: null,
    execution_records: [
      {
        exec_record_id: createExecRecordId(),
        stage: "planning",
        agent_id: String(input.created_by ?? "product-owner"),
        session_id: null,
        status: "completed",
        started_at: now,
        completed_at: now,
        summary: `Task created (${status}, implementer: ${assignedAgent ?? "unassigned"}, reviewer: ${reviewer ?? "none"}).`,
        revision_round: 0,
      },
    ],
    revision_history: [],
    review_dispatch_round: 0,
    is_standalone_review: Boolean(input.is_standalone_review),
    blocker: null,
    review_status: reviewer ? "pending" : "none",
    approval_status: input.require_approval ? "pending" : "not_required",
    approval_feedback: null,
    archived: false,
  };

  return { ok: true, task, tasks: [task, ...list] };
}

/**
 * Structured Tech Leader breakdown: creates a parent task and linked subtasks atomically.
 * Enforces duplicate review prevention on subtasks too!
 */
export function createTaskBreakdown(tasks, parentInput, subtaskInputs = []) {
  const parentRes = createKanbanTask(tasks, {
    ...parentInput,
    created_by: parentInput.created_by ?? "tech-leader",
    status: parentInput.status ?? "backlog",
  });
  if (!parentRes.ok) return parentRes;

  let current = parentRes.tasks;
  const createdSubtasks = [];

  for (const sub of subtaskInputs) {
    const resolvedDeps = [...(sub.dependencies ?? [])];
    for (const idx of sub.depends_on_index ?? []) {
      if (createdSubtasks[idx]) resolvedDeps.push(createdSubtasks[idx].task_id);
    }

    const subRes = createKanbanTask(current, {
      ...sub,
      project_id: parentRes.task.project_id,
      parent_task_id: parentRes.task.task_id,
      created_by: sub.created_by ?? "tech-leader",
      status: sub.status ?? "todo",
      dependencies: resolvedDeps,
    });
    if (!subRes.ok) {
      return { ok: false, error: `Subtask "${sub.title}" failed: ${subRes.error}`, tasks };
    }
    current = subRes.tasks;
    createdSubtasks.push(subRes.task);
  }

  return {
    ok: true,
    parent: parentRes.task,
    subtasks: createdSubtasks,
    tasks: current,
  };
}

export function editKanbanTask(tasks, taskId, patch) {
  const target = (tasks ?? []).find((t) => t.task_id === taskId);
  if (!target) return { ok: false, error: `Task ${taskId} not found.`, tasks };

  if (patch.dependencies !== undefined) {
    if (hasCircularDependency(tasks, taskId, patch.dependencies)) {
      return { ok: false, error: "Circular dependency rejected.", tasks };
    }
  }

  const now = new Date().toISOString();
  const updated = {
    ...target,
    title: patch.title !== undefined ? redactSensitive(String(patch.title).trim()) || target.title : target.title,
    description: patch.description !== undefined ? redactSensitive(String(patch.description)) : target.description,
    acceptance_criteria:
      patch.acceptance_criteria !== undefined
        ? patch.acceptance_criteria.map((c) => redactSensitive(String(c).trim())).filter(Boolean)
        : target.acceptance_criteria,
    task_type: TASK_TYPES.includes(patch.task_type) ? patch.task_type : target.task_type,
    priority: TASK_PRIORITIES.includes(patch.priority) ? patch.priority : target.priority,
    reviewer: patch.reviewer !== undefined ? (patch.reviewer || null) : target.reviewer,
    dependencies: patch.dependencies !== undefined ? [...new Set(patch.dependencies)] : target.dependencies,
    labels: patch.labels !== undefined ? [...new Set(patch.labels.filter(Boolean))] : target.labels,
    due_date: patch.due_date !== undefined ? (patch.due_date || null) : target.due_date,
    updated_at: now,
  };

  return {
    ok: true,
    task: updated,
    tasks: tasks.map((t) => (t.task_id === taskId ? updated : t)),
  };
}

export function assignKanbanTask(tasks, taskId, agentId, reviewerId = undefined) {
  const target = (tasks ?? []).find((t) => t.task_id === taskId);
  if (!target) return { ok: false, error: `Task ${taskId} not found.`, tasks };
  const now = new Date().toISOString();

  const nextImplementer = agentId || null;
  const nextReviewer = reviewerId !== undefined ? (reviewerId || null) : target.reviewer;
  const updated = {
    ...target,
    assigned_agent: nextImplementer,
    assigned_at: nextImplementer ? now : target.assigned_at,
    reviewer: nextReviewer,
    current_executing_agent:
      target.status === "in_review" ? nextReviewer ?? nextImplementer : nextImplementer,
    review_status:
      reviewerId !== undefined
        ? nextReviewer
          ? "pending"
          : "none"
        : target.review_status,
    updated_at: now,
  };

  return {
    ok: true,
    task: updated,
    tasks: tasks.map((t) => (t.task_id === taskId ? updated : t)),
  };
}

export function appendTaskExecutionRecord(tasks, taskId, record) {
  const now = new Date().toISOString();
  const rec = {
    exec_record_id: record.exec_record_id ?? createExecRecordId(),
    stage: String(record.stage ?? "implementation"),
    agent_id: String(record.agent_id ?? "programmer"),
    session_id: record.session_id ? String(record.session_id) : null,
    status: String(record.status ?? "in_progress"),
    started_at: record.started_at ?? now,
    completed_at: record.completed_at ?? null,
    summary: redactSensitive(String(record.summary ?? "")),
    revision_round: Number.isFinite(record.revision_round) ? record.revision_round : 0,
  };
  return (tasks ?? []).map((t) => {
    if (t.task_id !== taskId) return t;
    return {
      ...t,
      execution_records: [...(t.execution_records ?? []), rec],
      updated_at: now,
    };
  });
}

/**
 * Transitions task status while enforcing workflow rules, dependency gates, completion gates,
 * and updating `current_executing_agent` & `current_stage` without overwriting `assigned_agent`.
 */
export function transitionKanbanTask(tasks, taskId, nextStatus, opts = {}) {
  const target = (tasks ?? []).find((t) => t.task_id === taskId);
  if (!target) return { ok: false, error: `Task ${taskId} not found.`, tasks };

  if (!TASK_STATUSES.includes(nextStatus)) {
    return { ok: false, error: `Unknown status "${nextStatus}".`, tasks };
  }
  if (!isValidTransition(target.status, nextStatus)) {
    return {
      ok: false,
      error: `Invalid workflow transition: ${target.status} -> ${nextStatus}.`,
      tasks,
    };
  }

  if (nextStatus === "in_progress") {
    const startGate = canStartTask(tasks, target);
    if (!startGate.ok) return { ok: false, error: startGate.reason, tasks };
  }

  const candidate = {
    ...target,
    execution_result:
      opts.execution_result !== undefined
        ? redactSensitive(opts.execution_result)
        : target.execution_result,
    blocker: opts.blocker !== undefined ? (opts.blocker ? redactSensitive(opts.blocker) : null) : target.blocker,
    session_id: opts.session_id !== undefined ? opts.session_id : target.session_id,
    approval_status:
      nextStatus === "awaiting_approval"
        ? "pending"
        : opts.approval_status ?? target.approval_status,
  };

  if (nextStatus === "done") {
    const doneGate = canCompleteTask(candidate);
    if (!doneGate.ok) return { ok: false, error: doneGate.reason, tasks };
  }

  const now = new Date().toISOString();
  const hasRevisions = (target.revision_history?.length ?? 0) > 0;
  const nextStage = stageForStatus(nextStatus, hasRevisions);
  const nextExecutor =
    nextStatus === "in_review"
      ? target.reviewer ?? target.assigned_agent
      : target.assigned_agent;

  const execRecords = [...(target.execution_records ?? [])];
  if (nextStatus === "in_progress" && target.status !== "in_progress") {
    execRecords.push({
      exec_record_id: createExecRecordId(),
      stage: hasRevisions ? "revision" : "implementation",
      agent_id: target.assigned_agent ?? "unassigned",
      session_id: candidate.session_id ?? null,
      status: "in_progress",
      started_at: now,
      completed_at: null,
      summary: hasRevisions
        ? `Started revision round #${target.revision_history.length}.`
        : "Started implementation.",
      revision_round: target.revision_history?.length ?? 0,
    });
  } else if (nextStatus === "in_review" && target.status !== "in_review") {
    execRecords.push({
      exec_record_id: createExecRecordId(),
      stage: hasRevisions ? "re_review" : "review",
      agent_id: target.reviewer ?? "qa-reviewer",
      session_id: null,
      status: "in_progress",
      started_at: now,
      completed_at: null,
      summary: candidate.execution_result
        ? `Submitted for ${hasRevisions ? "re-review" : "review"}: ${candidate.execution_result}`
        : `Submitted for ${hasRevisions ? "re-review" : "review"}.`,
      revision_round: target.revision_history?.length ?? 0,
    });
  }

  const updated = {
    ...candidate,
    status: nextStatus,
    current_executing_agent: nextExecutor,
    current_stage: nextStage,
    execution_records: execRecords,
    started_at: nextStatus === "in_progress" ? target.started_at ?? now : target.started_at,
    completed_at:
      nextStatus === "done"
        ? now
        : nextStatus === "todo" || nextStatus === "in_progress"
          ? null
          : target.completed_at,
    blocker: nextStatus === "in_progress" || nextStatus === "done" ? null : candidate.blocker,
    updated_at: now,
  };

  return {
    ok: true,
    task: updated,
    tasks: tasks.map((t) => (t.task_id === taskId ? updated : t)),
  };
}

/**
 * Records a QA Review outcome on the original task: `passed` | `changes_requested` | `blocked`.
 * Preserves original implementer (`assigned_agent`), attaches `review_result`, and records
 * revision history when changes are requested.
 */
export function recordTaskReviewOutcome(tasks, taskId, outcome, notes = "") {
  const target = (tasks ?? []).find((t) => t.task_id === taskId);
  if (!target) return { ok: false, error: `Task ${taskId} not found.`, tasks };
  if (!["passed", "changes_requested", "blocked"].includes(outcome)) {
    return { ok: false, error: `Invalid review outcome "${outcome}".`, tasks };
  }

  const now = new Date().toISOString();
  const cleanNotes = notes ? redactSensitive(notes) : `QA review: ${outcome}`;
  let nextStatus = target.status;
  let blocker = target.blocker;
  let approvalStatus = target.approval_status;
  let nextExecutor = target.assigned_agent;
  let nextStage = target.current_stage;
  const revisions = [...(target.revision_history ?? [])];
  const execRecords = [...(target.execution_records ?? [])];
  const round = revisions.length;

  execRecords.push({
    exec_record_id: createExecRecordId(),
    stage: round > 0 ? "re_review" : "review",
    agent_id: target.reviewer ?? "qa-reviewer",
    session_id: null,
    status: outcome,
    started_at: now,
    completed_at: now,
    summary: cleanNotes,
    revision_round: round,
  });

  if (outcome === "passed") {
    nextStatus = "awaiting_approval";
    approvalStatus = "pending";
    blocker = null;
    nextStage = "approval";
    nextExecutor = target.assigned_agent;
    // Mark any prior revision findings resolved
    for (let i = 0; i < revisions.length; i += 1) {
      revisions[i] = { ...revisions[i], resolved: true };
    }
  } else if (outcome === "changes_requested") {
    nextStatus = "in_progress";
    blocker = `Review requested changes: ${cleanNotes}`;
    nextStage = "revision";
    nextExecutor = target.assigned_agent; // Return execution to original implementer!
    revisions.push({
      round: revisions.length + 1,
      timestamp: now,
      reviewer: target.reviewer ?? "qa-reviewer",
      findings: cleanNotes,
      resolved: false,
    });
  } else if (outcome === "blocked") {
    nextStatus = "blocked";
    blocker = `Review blocked: ${cleanNotes}`;
    nextStage = "blocked";
    nextExecutor = target.reviewer ?? target.assigned_agent;
  }

  const updated = {
    ...target,
    status: nextStatus,
    review_status: outcome,
    review_result: cleanNotes,
    approval_status: approvalStatus,
    current_executing_agent: nextExecutor,
    current_stage: nextStage,
    execution_records: execRecords,
    revision_history: revisions,
    blocker,
    execution_result: target.execution_result ?? cleanNotes,
    updated_at: now,
  };

  return {
    ok: true,
    task: updated,
    tasks: tasks.map((t) => (t.task_id === taskId ? updated : t)),
  };
}

/**
 * Records explicit Product Owner approval or rejection for a task.
 * Never grants blanket authorization for git push, merge, deploy, or unrelated commands.
 */
export function recordTaskApprovalDecision(tasks, taskId, decision, feedback = "") {
  const target = (tasks ?? []).find((t) => t.task_id === taskId);
  if (!target) return { ok: false, error: `Task ${taskId} not found.`, tasks };
  if (decision !== "approved" && decision !== "rejected") {
    return { ok: false, error: "Approval decision must be 'approved' or 'rejected'.", tasks };
  }

  const now = new Date().toISOString();
  const cleanFeedback = feedback ? redactSensitive(feedback) : null;

  if (decision === "rejected") {
    const updated = {
      ...target,
      status: "in_progress",
      current_executing_agent: target.assigned_agent,
      current_stage: "revision",
      approval_status: "rejected",
      approval_feedback: cleanFeedback,
      blocker: cleanFeedback ?? "Rejected by Product Owner.",
      updated_at: now,
    };
    return {
      ok: true,
      task: updated,
      tasks: tasks.map((t) => (t.task_id === taskId ? updated : t)),
    };
  }

  const approvedCandidate = {
    ...target,
    approval_status: "approved",
    approval_feedback: cleanFeedback,
    blocker: null,
  };
  const doneGate = canCompleteTask(approvedCandidate);
  const updated = {
    ...approvedCandidate,
    status: doneGate.ok ? "done" : target.status,
    current_stage: doneGate.ok ? "completed" : target.current_stage,
    completed_at: doneGate.ok ? now : target.completed_at,
    updated_at: now,
  };

  return {
    ok: true,
    completed: doneGate.ok,
    note: doneGate.ok ? null : doneGate.reason,
    task: updated,
    tasks: tasks.map((t) => (t.task_id === taskId ? updated : t)),
  };
}

export function archiveKanbanTask(tasks, taskId, confirmed = false) {
  if (!confirmed) {
    return { ok: false, needsConfirmation: true, error: "Confirm before archiving this task.", tasks };
  }
  const target = (tasks ?? []).find((t) => t.task_id === taskId);
  if (!target) return { ok: false, error: `Task ${taskId} not found.`, tasks };
  if (target.archived) return { ok: true, task: target, tasks };
  // Preserve workflow status and all metadata independently of archived flag.
  const updated = { ...target, archived: true, updated_at: new Date().toISOString() };
  return {
    ok: true,
    task: updated,
    tasks: tasks.map((t) => (t.task_id === taskId ? updated : t)),
  };
}

/**
 * Restores an archived task to its exact previous Kanban status, preserving
 * task_id, implementer, reviewer, dependencies, execution records, and Work History.
 */
export function unarchiveKanbanTask(tasks, taskId) {
  const target = (tasks ?? []).find((t) => t.task_id === taskId);
  if (!target) return { ok: false, error: `Task ${taskId} not found.`, tasks };
  if (!target.archived) return { ok: true, task: target, tasks };
  const updated = { ...target, archived: false, updated_at: new Date().toISOString() };
  return {
    ok: true,
    task: updated,
    tasks: tasks.map((t) => (t.task_id === taskId ? updated : t)),
  };
}

export function linkWorkHistoryToTask(tasks, taskId, workId) {
  return (tasks ?? []).map((t) => {
    if (t.task_id !== taskId) return t;
    if (t.work_history_ids.includes(workId)) return t;
    return {
      ...t,
      work_history_ids: [...t.work_history_ids, workId],
      updated_at: new Date().toISOString(),
    };
  });
}

export function getSubtasks(tasks, parentTaskId) {
  return (tasks ?? []).filter((t) => t.parent_task_id === parentTaskId && !t.archived);
}

/**
 * Project-isolated search and filtering for Kanban board.
 */
export function filterKanbanTasks(tasks, filters = {}) {
  const list = Array.isArray(tasks) ? tasks : [];
  const query = String(filters.search ?? "").trim().toLowerCase();
  const allowedProjects = new Set(
    [
      filters.project_id,
      filters.workspace_id,
      ...(Array.isArray(filters.project_aliases) ? filters.project_aliases : []),
    ]
      .filter((v) => v && v !== "all")
      .map((v) => String(v).trim().toLowerCase()),
  );

  return list.filter((t) => {
    if (allowedProjects.size > 0) {
      const tProj = String(t.project_id ?? "").trim().toLowerCase();
      const tWs = String(t.workspace_id ?? "").trim().toLowerCase();
      if (!allowedProjects.has(tProj) && (!tWs || !allowedProjects.has(tWs))) {
        return false;
      }
    }
    if (filters.component_id && filters.component_id !== "all") {
      if ((t.component_id ?? null) !== filters.component_id) return false;
    }
    if (!filters.includeArchived && t.archived) return false;
    if (filters.assigned_agent && filters.assigned_agent !== "all" && t.assigned_agent !== filters.assigned_agent) {
      return false;
    }
    if (filters.priority && filters.priority !== "all" && t.priority !== filters.priority) {
      return false;
    }
    if (filters.task_type && filters.task_type !== "all" && t.task_type !== filters.task_type) {
      return false;
    }
    if (query) {
      const hay = `${t.task_id} ${t.title} ${t.description}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

/**
 * Detects whether a newly loaded tasks store differs from the in-memory store,
 * including in-place task edits when root updatedAt and length are unchanged.
 */
export function hasTasksStoreChanged(nextStore, curStore) {
  if (!nextStore || !curStore) return nextStore !== curStore;
  if (nextStore.updatedAt !== curStore.updatedAt) return true;
  const nextTasks = nextStore.tasks ?? [];
  const curTasks = curStore.tasks ?? [];
  if (nextTasks.length !== curTasks.length) return true;
  return JSON.stringify(nextTasks) !== JSON.stringify(curTasks);
}
