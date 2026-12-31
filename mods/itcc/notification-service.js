// MVP 4 — Notification Center & Configurable Preferences Service.
// Generates deduplicated notifications from actual runtime and workflow events.
// Never suppresses pending approvals or critical blockers from their management UIs,
// and never auto-approves anything based on notification preferences.

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";

export const NOTIFICATION_TYPES = [
  "agent_started",
  "agent_failed",
  "agent_requires_input",
  "task_assigned",
  "task_completed",
  "task_blocked",
  "clarification_requested",
  "review_completed",
  "changes_requested",
  "approval_requested",
  "message_received",
  "execution_error",
];

export const NOTIFICATION_SEVERITIES = ["info", "warning", "critical"];

const SEVERITY_RANK = { info: 0, warning: 1, critical: 2 };
const VALID_TYPES = new Set(NOTIFICATION_TYPES);
const VALID_SEVERITIES = new Set(NOTIFICATION_SEVERITIES);

export const MAX_NOTIFICATIONS = 300;
const DEDUP_WINDOW_MS = 30_000;

let notifSeq = 0;

export function createNotificationId(ts = Date.now()) {
  notifSeq = (notifSeq + 1) % 100000;
  return `ntf-${ts.toString(36)}-${String(notifSeq).padStart(5, "0")}`;
}

export function createDefaultNotificationPreferences() {
  return {
    disabled_projects: [],
    disabled_agents: [],
    disabled_types: [],
    min_severity: "info",
    in_app_alerts: true,
    desktop_notifications: false,
    sound_enabled: true,
  };
}

export function createDefaultNotificationsStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    notifications: [],
    preferences: createDefaultNotificationPreferences(),
  };
}

export function migrateNotificationsStore(raw) {
  const defaults = createDefaultNotificationsStore();
  if (!raw || typeof raw !== "object") return defaults;
  const rawPrefs = raw.preferences ?? {};
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    notifications: Array.isArray(raw.notifications)
      ? raw.notifications.map(normalizeNotification)
      : [],
    preferences: {
      disabled_projects: Array.isArray(rawPrefs.disabled_projects)
        ? [...new Set(rawPrefs.disabled_projects.map(String))]
        : [],
      disabled_agents: Array.isArray(rawPrefs.disabled_agents)
        ? [...new Set(rawPrefs.disabled_agents.map(String))]
        : [],
      disabled_types: Array.isArray(rawPrefs.disabled_types)
        ? [...new Set(rawPrefs.disabled_types.map(String))]
        : [],
      min_severity: VALID_SEVERITIES.has(rawPrefs.min_severity)
        ? rawPrefs.min_severity
        : "info",
      in_app_alerts:
        typeof rawPrefs.in_app_alerts === "boolean" ? rawPrefs.in_app_alerts : true,
      desktop_notifications:
        typeof rawPrefs.desktop_notifications === "boolean"
          ? rawPrefs.desktop_notifications
          : false,
      sound_enabled:
        typeof rawPrefs.sound_enabled === "boolean" ? rawPrefs.sound_enabled : true,
    },
  };
}

export function normalizeNotification(input) {
  const ts = input?.timestamp ?? new Date().toISOString();
  const eventType = VALID_TYPES.has(input?.event_type)
    ? input.event_type
    : "message_received";
  const severity = VALID_SEVERITIES.has(input?.severity)
    ? input.severity
    : defaultSeverityForType(eventType);
  const projectId = String(input?.project_id ?? "default");
  const agentId = input?.source_agent_id ? String(input.source_agent_id) : "system";
  const taskId = input?.task_id ? String(input.task_id) : null;
  const messageId = input?.message_id ? String(input.message_id) : null;
  const approvalId = input?.approval_id ? String(input.approval_id) : null;
  const title = redactSensitive(input?.title ?? eventType.replace(/_/g, " "));
  const description = redactSensitive(input?.description ?? "");

  return {
    notification_id: input?.notification_id ?? createNotificationId(Date.parse(ts) || Date.now()),
    project_id: projectId,
    source_agent_id: agentId,
    task_id: taskId,
    message_id: messageId,
    approval_id: approvalId,
    event_type: eventType,
    severity,
    title,
    description,
    timestamp: ts,
    read: Boolean(input?.read),
    source_reference: input?.source_reference ? String(input.source_reference) : null,
    dedup_key:
      input?.dedup_key ??
      `${projectId}|${eventType}|${agentId}|${taskId ?? ""}|${approvalId ?? ""}|${messageId ?? ""}|${title}`,
  };
}

export function defaultSeverityForType(eventType) {
  if (
    eventType === "approval_requested" ||
    eventType === "agent_failed" ||
    eventType === "execution_error" ||
    eventType === "task_blocked"
  ) {
    return "critical";
  }
  if (
    eventType === "agent_requires_input" ||
    eventType === "clarification_requested" ||
    eventType === "changes_requested"
  ) {
    return "warning";
  }
  return "info";
}

export function appendNotification(store, input) {
  const record = normalizeNotification(input);
  const existing = store?.notifications ?? [];
  const recMs = Date.parse(record.timestamp) || Date.now();

  const duplicate = existing.some((n) => {
    if (n.notification_id === record.notification_id) return true;
    const diff = Math.abs(recMs - (Date.parse(n.timestamp) || 0));
    return diff <= DEDUP_WINDOW_MS && n.dedup_key === record.dedup_key;
  });

  if (duplicate) {
    return { added: false, duplicate: true, record, store };
  }

  const nextList = [record, ...existing].slice(0, MAX_NOTIFICATIONS);
  return {
    added: true,
    duplicate: false,
    record,
    store: {
      ...store,
      notifications: nextList,
    },
  };
}

export function markNotificationRead(store, notificationId, read = true) {
  const next = (store?.notifications ?? []).map((n) =>
    n.notification_id === notificationId ? { ...n, read: Boolean(read) } : n,
  );
  return { ...store, notifications: next };
}

export function markAllNotificationsRead(store, projectId = null) {
  const next = (store?.notifications ?? []).map((n) => {
    if (projectId && projectId !== "all" && n.project_id !== projectId) return n;
    return { ...n, read: true };
  });
  return { ...store, notifications: next };
}

export function updateNotificationPreferences(store, patch) {
  const cur = store?.preferences ?? createDefaultNotificationPreferences();
  const next = {
    ...cur,
    ...patch,
    disabled_projects: Array.isArray(patch?.disabled_projects)
      ? [...new Set(patch.disabled_projects.map(String))]
      : cur.disabled_projects,
    disabled_agents: Array.isArray(patch?.disabled_agents)
      ? [...new Set(patch.disabled_agents.map(String))]
      : cur.disabled_agents,
    disabled_types: Array.isArray(patch?.disabled_types)
      ? [...new Set(patch.disabled_types.map(String))]
      : cur.disabled_types,
    min_severity: VALID_SEVERITIES.has(patch?.min_severity)
      ? patch.min_severity
      : cur.min_severity,
  };
  return { ...store, preferences: next };
}

/**
 * Evaluates whether an in-app toast / sound alert should fire for this notification.
 * Note: Even when suppressed, the notification is still persisted in the store,
 * and pending approvals / critical blockers remain visible in Approval Center and Kanban.
 */
export function shouldDeliverAlert(notification, preferences) {
  const prefs = preferences ?? createDefaultNotificationPreferences();
  if (!prefs.in_app_alerts) return { toast: false, sound: false };
  if (prefs.disabled_projects.includes(notification.project_id)) {
    return { toast: false, sound: false };
  }
  if (prefs.disabled_agents.includes(notification.source_agent_id)) {
    return { toast: false, sound: false };
  }
  if (prefs.disabled_types.includes(notification.event_type)) {
    return { toast: false, sound: false };
  }
  const minRank = SEVERITY_RANK[prefs.min_severity] ?? 0;
  const curRank = SEVERITY_RANK[notification.severity] ?? 0;
  if (curRank < minRank) {
    return { toast: false, sound: false };
  }
  return {
    toast: true,
    sound: Boolean(prefs.sound_enabled) && curRank >= SEVERITY_RANK.warning,
  };
}

export function filterNotifications(notifications, filters = {}) {
  return (notifications ?? []).filter((n) => {
    if (filters.project_id && filters.project_id !== "all" && n.project_id !== filters.project_id) {
      return false;
    }
    if (filters.agent_id && filters.agent_id !== "all" && n.source_agent_id !== filters.agent_id) {
      return false;
    }
    if (filters.event_type && filters.event_type !== "all" && n.event_type !== filters.event_type) {
      return false;
    }
    if (filters.severity && filters.severity !== "all" && n.severity !== filters.severity) {
      return false;
    }
    if (filters.unreadOnly && n.read) {
      return false;
    }
    return true;
  });
}

export function getUnreadNotificationCount(store, projectId = null) {
  return (store?.notifications ?? []).filter((n) => {
    if (n.read) return false;
    if (projectId && projectId !== "all" && n.project_id !== projectId) return false;
    return true;
  }).length;
}

export function resolveApprovalNotifications(store, approvalId, resolutionStatus, nowMs = Date.now()) {
  if (!approvalId) return { changed: false, store };
  let changed = false;
  const next = (store?.notifications ?? []).map((n) => {
    if (n.approval_id === approvalId && !n.read) {
      changed = true;
      return {
        ...n,
        read: true,
        description: `${n.description ? `${n.description} — ` : ""}Resolved: ${String(resolutionStatus).toUpperCase()}`,
      };
    }
    return n;
  });
  return {
    changed,
    store: changed
      ? { ...store, updatedAt: new Date(nowMs).toISOString(), notifications: next }
      : store,
  };
}
