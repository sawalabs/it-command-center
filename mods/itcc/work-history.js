// MVP 2.1 — Meaningful Agent Work History, Conversation History, and Execution History models.
// Keeps low-level runtime status transitions separated in Runtime Log (activity.js).

import { redactSensitive, redactObject } from "./security.js";
import { EVIDENCE_TYPES } from "./activity.js";

export const HISTORY_VIEWS = [
  { id: "work", label: "WORK HISTORY" },
  { id: "conversations", label: "CONVERSATIONS" },
  { id: "execution", label: "EXECUTION" },
  { id: "runtime", label: "RUNTIME LOG" },
];

export const CONVERSATION_KINDS = [
  "user_prompt",
  "agent_response",
  "task_delegation",
  "agent_to_agent",
  "clarification_request",
  "progress_report",
  "final_report",
];

export const EXECUTION_KINDS = [
  "command",
  "file_change",
  "test_result",
  "error",
  "approval_request",
  "approval_decision",
];

let seq = 0;
function nextId(prefix, ts = Date.now()) {
  seq = (seq + 1) % 100000;
  return `${prefix}-${ts.toString(36)}-${String(seq).padStart(5, "0")}`;
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return `${min}m ${String(sec).padStart(2, "0")}s`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${hr}h ${String(remMin).padStart(2, "0")}m`;
}

export function computeWorkDurationMs(work, nowMs = Date.now()) {
  const start = Date.parse(work?.started_at ?? "");
  if (!Number.isFinite(start)) return null;
  if (work?.completed_at) {
    const end = Date.parse(work.completed_at);
    if (Number.isFinite(end) && end >= start) return end - start;
  }
  return Math.max(0, nowMs - start);
}

/**
 * Creates a structured Work History record grouped by task / work session.
 * Never fabricates summaries, file changes, or results.
 */
export function createWorkRecord(input) {
  const nowIso = input.started_at ?? new Date().toISOString();
  return {
    work_id: input.work_id ?? nextId("work", Date.parse(nowIso) || Date.now()),
    task_id: input.task_id ? String(input.task_id) : nextId("task"),
    project_id: String(input.project_id ?? "default"),
    title: redactSensitive(input.title ?? "Untitled work session"),
    objective: redactSensitive(input.objective ?? input.title ?? ""),
    instruction: redactSensitive(input.instruction ?? input.objective ?? ""),
    agent_id: String(input.agent_id ?? "tech-leader"),
    assigned_by: String(input.assigned_by ?? "product-owner"),
    session_id: input.session_id ? String(input.session_id) : null,
    cwd: input.cwd ? String(input.cwd) : null,
    started_at: nowIso,
    completed_at: input.completed_at ?? null,
    status: String(input.status ?? "assigned"),
    summary: input.summary ? redactSensitive(input.summary) : null,
    actions: Array.isArray(input.actions) ? [...input.actions] : [],
    files_changed: Array.isArray(input.files_changed) ? [...input.files_changed] : [],
    test_review_results: Array.isArray(input.test_review_results)
      ? [...input.test_review_results]
      : [],
    decisions: Array.isArray(input.decisions) ? [...input.decisions] : [],
    blockers: Array.isArray(input.blockers) ? [...input.blockers] : [],
    final_result: input.final_result ? redactSensitive(input.final_result) : null,
    evidence_type: input.evidence_type ?? EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
  };
}

export function upsertWorkRecord(workItems, record) {
  const list = Array.isArray(workItems) ? [...workItems] : [];
  const idx = list.findIndex(
    (w) => w.work_id === record.work_id || (record.task_id && w.task_id === record.task_id),
  );
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...record };
    return list;
  }
  return [record, ...list];
}

export function appendWorkAction(workItems, taskId, action) {
  const clean = {
    timestamp: action.timestamp ?? new Date().toISOString(),
    kind: String(action.kind ?? "action"),
    description: redactSensitive(action.description ?? ""),
    evidence_type: action.evidence_type ?? EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
    source_reference: action.source_reference ? redactSensitive(action.source_reference) : null,
  };
  return (workItems ?? []).map((w) => {
    if (w.task_id !== taskId && w.work_id !== taskId) return w;
    const dup = w.actions.some(
      (a) => a.kind === clean.kind && a.description === clean.description,
    );
    if (dup) return w;
    return { ...w, actions: [...w.actions, clean] };
  });
}

export function mergeWorkEvidence(workItems, taskId, evidence) {
  return (workItems ?? []).map((w) => {
    if (w.task_id !== taskId && w.work_id !== taskId) return w;

    // Deduplicate files_changed by path + change_type
    const fileMap = new Map(
      (w.files_changed ?? []).map((f) => [`${f.path}|${f.change_type}`, f]),
    );
    for (const f of evidence.files_changed ?? []) {
      const key = `${f.path}|${f.change_type}`;
      // Verified evidence upgrades reported evidence for the same file.
      const prev = fileMap.get(key);
      if (!prev || f.evidence_type === EVIDENCE_TYPES.VERIFIED_RUNTIME) {
        fileMap.set(key, {
          path: redactSensitive(f.path),
          change_type: String(f.change_type ?? "modified"),
          evidence_type: f.evidence_type ?? EVIDENCE_TYPES.AGENT_REPORTED,
        });
      }
    }

    const actions = [...(w.actions ?? [])];
    for (const act of evidence.actions ?? []) {
      const desc = redactSensitive(act.description ?? "");
      if (!actions.some((a) => a.description === desc && a.kind === act.kind)) {
        actions.push({
          timestamp: act.timestamp ?? new Date().toISOString(),
          kind: String(act.kind ?? "action"),
          description: desc,
          evidence_type: act.evidence_type ?? EVIDENCE_TYPES.AGENT_REPORTED,
          source_reference: act.source_reference ? redactSensitive(act.source_reference) : null,
        });
      }
    }

    const tests = [...(w.test_review_results ?? [])];
    for (const tr of evidence.test_review_results ?? []) {
      const sum = redactSensitive(tr.summary ?? "");
      if (!tests.some((t) => t.summary === sum && t.kind === tr.kind)) {
        tests.push({
          kind: String(tr.kind ?? "test"),
          status: String(tr.status ?? "unknown"),
          summary: sum,
          evidence_type: tr.evidence_type ?? EVIDENCE_TYPES.AGENT_REPORTED,
        });
      }
    }

    const blockers = [...(w.blockers ?? [])];
    for (const bl of evidence.blockers ?? []) {
      const desc = redactSensitive(bl.description ?? "");
      if (desc && !blockers.some((b) => b.description === desc)) {
        blockers.push({
          timestamp: bl.timestamp ?? new Date().toISOString(),
          description: desc,
          resolved: Boolean(bl.resolved),
        });
      }
    }

    const decisions = [...(w.decisions ?? [])];
    for (const dec of evidence.decisions ?? []) {
      const text = redactSensitive(dec.decision ?? "");
      if (text && !decisions.some((d) => d.decision === text)) {
        decisions.push({
          timestamp: dec.timestamp ?? new Date().toISOString(),
          decision: text,
          by: String(dec.by ?? "tech-leader"),
        });
      }
    }

    const nextStatus = evidence.status ?? w.status;
    const completedAt =
      evidence.completed_at ??
      (nextStatus === "completed" || nextStatus === "failed" || nextStatus === "cancelled"
        ? w.completed_at ?? new Date().toISOString()
        : w.completed_at);

    return {
      ...w,
      session_id: evidence.session_id ?? w.session_id,
      status: nextStatus,
      completed_at: completedAt,
      summary: evidence.summary ? redactSensitive(evidence.summary) : w.summary,
      final_result: evidence.final_result
        ? redactSensitive(evidence.final_result)
        : w.final_result,
      files_changed: [...fileMap.values()],
      actions,
      test_review_results: tests,
      blockers,
      decisions,
    };
  });
}

export function createConversationRecord(input) {
  const ts = input.timestamp ?? new Date().toISOString();
  const kind = CONVERSATION_KINDS.includes(input.kind) ? input.kind : "agent_to_agent";
  return {
    conv_id: input.conv_id ?? nextId("conv", Date.parse(ts) || Date.now()),
    project_id: String(input.project_id ?? "default"),
    agent_id: String(input.agent_id ?? "tech-leader"),
    session_id: input.session_id ? String(input.session_id) : null,
    task_id: input.task_id ? String(input.task_id) : null,
    kind,
    sender: String(input.sender ?? "product-owner"),
    recipient: String(input.recipient ?? input.agent_id ?? "tech-leader"),
    timestamp: ts,
    content: redactSensitive(input.content ?? ""),
    delivery_status: String(input.delivery_status ?? "recorded"),
    evidence_type: input.evidence_type ?? EVIDENCE_TYPES.SYSTEM_ORCHESTRATION,
    source_reference: input.source_reference ? redactSensitive(input.source_reference) : null,
  };
}

export function appendConversationRecord(list, input, maxItems = 400) {
  const items = Array.isArray(list) ? [...list] : [];
  const rec = createConversationRecord(input);
  const dup = items.some(
    (c) =>
      c.conv_id === rec.conv_id ||
      (c.task_id === rec.task_id &&
        c.kind === rec.kind &&
        c.sender === rec.sender &&
        c.content === rec.content),
  );
  if (dup) return { added: false, record: rec, conversations: items };
  return { added: true, record: rec, conversations: [rec, ...items].slice(0, maxItems) };
}

export function createExecutionRecord(input) {
  const ts = input.timestamp ?? new Date().toISOString();
  const kind = EXECUTION_KINDS.includes(input.kind) ? input.kind : "command";
  return {
    exec_id: input.exec_id ?? nextId("exec", Date.parse(ts) || Date.now()),
    project_id: String(input.project_id ?? "default"),
    agent_id: String(input.agent_id ?? "tech-leader"),
    session_id: input.session_id ? String(input.session_id) : null,
    task_id: input.task_id ? String(input.task_id) : null,
    kind,
    timestamp: ts,
    summary: redactSensitive(input.summary ?? ""),
    status: String(input.status ?? "ok"),
    source_reference: input.source_reference ? redactSensitive(input.source_reference) : null,
    evidence_type: input.evidence_type ?? EVIDENCE_TYPES.VERIFIED_RUNTIME,
    metadata: input.metadata ? redactObject(input.metadata) : {},
  };
}

export function appendExecutionRecord(list, input, maxItems = 500) {
  const items = Array.isArray(list) ? [...list] : [];
  const rec = createExecutionRecord(input);
  const dup = items.some(
    (e) =>
      e.exec_id === rec.exec_id ||
      (e.agent_id === rec.agent_id &&
        e.task_id === rec.task_id &&
        e.kind === rec.kind &&
        e.summary === rec.summary),
  );
  if (dup) return { added: false, record: rec, executions: items };
  return { added: true, record: rec, executions: [rec, ...items].slice(0, maxItems) };
}

export function filterRecords(records, filters = {}) {
  const list = Array.isArray(records) ? records : [];
  const todayIso = new Date().toISOString().slice(0, 10);
  return list.filter((rec) => {
    if (filters.project_id && filters.project_id !== "all" && rec.project_id !== filters.project_id) {
      return false;
    }
    if (filters.agent_id && filters.agent_id !== "all" && rec.agent_id !== filters.agent_id) {
      return false;
    }
    if (filters.task_id && filters.task_id !== "all" && rec.task_id !== filters.task_id) {
      return false;
    }
    if (filters.status && filters.status !== "all" && rec.status !== filters.status) {
      return false;
    }
    if (filters.kind && filters.kind !== "all" && rec.kind !== filters.kind) {
      return false;
    }
    if (filters.date && filters.date !== "all") {
      const ts = rec.timestamp ?? rec.started_at ?? "";
      const day = String(ts).slice(0, 10);
      const target = filters.date === "today" ? todayIso : filters.date;
      if (day !== target) return false;
    }
    return true;
  });
}
