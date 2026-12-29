// Persistent, deduplicated, redacted Activity Tracking Engine.

import { redactSensitive, redactObject } from "./security.js";
import { DEFAULT_RETENTION } from "./storage.js";

export const ACTIVITY_TYPES = [
  "agent_started",
  "agent_stopped",
  "status_changed",
  "task_assigned",
  "task_acknowledged",
  "task_started",
  "task_completed",
  "task_failed",
  "analysis_performed",
  "file_created",
  "file_modified",
  "file_deleted",
  "command_executed",
  "test_executed",
  "review_requested",
  "review_completed",
  "message_sent",
  "message_received",
  "approval_requested",
  "blocker_reported",
  "error_occurred",
];

export const EVIDENCE_TYPES = {
  VERIFIED_RUNTIME: "verified_runtime",
  AGENT_REPORTED: "agent_reported",
  SYSTEM_ORCHESTRATION: "system_orchestration",
};

const VALID_TYPE_SET = new Set(ACTIVITY_TYPES);
let eventCounter = 0;

export function createEventId(ts = Date.now()) {
  eventCounter = (eventCounter + 1) % 100000;
  return `evt-${ts}-${String(eventCounter).padStart(5, "0")}`;
}

export function buildActivityEvent(input) {
  const eventType = VALID_TYPE_SET.has(input.event_type)
    ? input.event_type
    : "status_changed";
  const ts = input.timestamp ?? new Date().toISOString();
  const evidenceType = Object.values(EVIDENCE_TYPES).includes(input.evidence_type)
    ? input.evidence_type
    : EVIDENCE_TYPES.SYSTEM_ORCHESTRATION;

  return {
    event_id: input.event_id ?? createEventId(Date.parse(ts) || Date.now()),
    project_id: String(input.project_id ?? "default"),
    agent_id: String(input.agent_id ?? "system"),
    session_id: input.session_id ? String(input.session_id) : null,
    task_id: input.task_id ? String(input.task_id) : null,
    event_type: eventType,
    timestamp: ts,
    description: redactSensitive(input.description ?? eventType),
    execution_status: String(input.execution_status ?? "ok"),
    source_reference: input.source_reference
      ? redactSensitive(input.source_reference)
      : null,
    evidence_type: evidenceType,
    metadata: input.metadata ? redactObject(input.metadata) : {},
  };
}

function fingerprint(evt) {
  return [
    evt.project_id,
    evt.agent_id,
    evt.session_id ?? "",
    evt.task_id ?? "",
    evt.event_type,
    evt.execution_status,
    evt.description,
  ].join("|");
}

/**
 * Appends an activity event with duplicate suppression (same fingerprint within 3s or same event_id)
 * and enforces retention policy (maxEvents + maxAgeDays).
 */
export function appendActivityEvent(events, input, retention = DEFAULT_RETENTION) {
  const list = Array.isArray(events) ? [...events] : [];
  const evt = buildActivityEvent(input);
  const evtMs = Date.parse(evt.timestamp) || Date.now();
  const fp = fingerprint(evt);

  // Deduplicate by event_id or near-identical recent event.
  const isDup = list.some((existing) => {
    if (existing.event_id === evt.event_id) return true;
    const diff = Math.abs(evtMs - (Date.parse(existing.timestamp) || 0));
    return diff <= 3000 && fingerprint(existing) === fp;
  });
  if (isDup) return { added: false, event: evt, events: list };

  list.unshift(evt);
  return {
    added: true,
    event: evt,
    events: applyRetention(list, retention, evtMs),
  };
}

export function applyRetention(events, retention = DEFAULT_RETENTION, nowMs = Date.now()) {
  const maxEvents = retention?.maxEvents ?? DEFAULT_RETENTION.maxEvents;
  const maxAgeDays = retention?.maxAgeDays ?? DEFAULT_RETENTION.maxAgeDays;
  const cutoffMs = nowMs - maxAgeDays * 86400000;

  return (Array.isArray(events) ? events : [])
    .filter((evt) => {
      const ms = Date.parse(evt.timestamp);
      return !Number.isFinite(ms) || ms >= cutoffMs;
    })
    .slice(0, maxEvents);
}

/**
 * Filters chronological activity records by project, agent, task, event_type, status, and date.
 */
export function filterActivities(events, filters = {}) {
  const list = Array.isArray(events) ? events : [];
  const todayIso = new Date().toISOString().slice(0, 10);

  return list.filter((evt) => {
    if (filters.project_id && filters.project_id !== "all" && evt.project_id !== filters.project_id) {
      return false;
    }
    if (filters.agent_id && filters.agent_id !== "all" && evt.agent_id !== filters.agent_id) {
      return false;
    }
    if (filters.task_id && filters.task_id !== "all" && evt.task_id !== filters.task_id) {
      return false;
    }
    if (filters.event_type && filters.event_type !== "all" && evt.event_type !== filters.event_type) {
      return false;
    }
    if (
      filters.execution_status &&
      filters.execution_status !== "all" &&
      evt.execution_status !== filters.execution_status
    ) {
      return false;
    }
    if (filters.date && filters.date !== "all") {
      const evtDay = String(evt.timestamp ?? "").slice(0, 10);
      const targetDay = filters.date === "today" ? todayIso : filters.date;
      if (evtDay !== targetDay) return false;
    }
    return true;
  });
}

export function formatActivityTime(iso) {
  if (!iso) return "--:--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}
