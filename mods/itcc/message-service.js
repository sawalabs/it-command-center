// MVP 4 — Persistent Message Center & Thread Service.
// Extends comms.js with threaded Inbox persistence, read/unread state,
// archive/restore, retry/cancel delivery controls, and active-prompt protection.

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";
import { formatWireMessage } from "./comms.js";

export const INBOX_MESSAGE_TYPES = [
  "general_message",
  "requirement",
  "task_assignment",
  "clarification_request",
  "progress_update",
  "result_report",
  "review_feedback",
  "blocker_report",
  "decision_request",
  // Legacy MVP 2 comms.js types preserved for seamless compatibility:
  "acknowledgement",
  "review_request",
  "revision_request",
  "completion_report",
];

export const DELIVERY_STATES = {
  PENDING: "pending",
  DELIVERED: "delivered",
  FAILED: "failed",
  CANCELLED: "cancelled",
};

export const MESSAGE_SOURCE_KINDS = {
  DIRECT_USER: "direct_user",
  AGENT_REPORTED: "agent_reported",
  SYSTEM_GENERATED: "system_generated",
};

export const MAX_MESSAGE_RETRIES = 3;
export const MAX_THREAD_MESSAGES = 200;

const VALID_TYPES = new Set(INBOX_MESSAGE_TYPES);
const VALID_DELIVERY = new Set(Object.values(DELIVERY_STATES));

let msgSeq = 0;
let threadSeq = 0;

export function createInboxMessageId(ts = Date.now()) {
  msgSeq = (msgSeq + 1) % 100000;
  return `imsg-${ts.toString(36)}-${String(msgSeq).padStart(5, "0")}`;
}

export function createThreadId({ project_id, task_id, participants = [] } = {}) {
  if (task_id) {
    return `thr-task-${String(task_id).replace(/[^a-zA-Z0-9_-]/g, "")}`;
  }
  const clean = [...new Set(participants.map((p) => String(p).trim()).filter(Boolean))].sort();
  if (clean.length > 0) {
    return `thr-${String(project_id ?? "default").replace(/[^a-zA-Z0-9_-]/g, "").toLowerCase()}-${clean.join("__")}`;
  }
  threadSeq = (threadSeq + 1) % 10000;
  return `thr-${Date.now().toString(36)}-${String(threadSeq).padStart(4, "0")}`;
}

export function createDefaultMessagesStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    messages: [],
    archivedThreads: [],
  };
}

export function migrateMessagesStore(raw) {
  const defaults = createDefaultMessagesStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    messages: Array.isArray(raw.messages) ? raw.messages.map(normalizeInboxMessage) : [],
    archivedThreads: Array.isArray(raw.archivedThreads)
      ? [...new Set(raw.archivedThreads.map(String))]
      : [],
  };
}

export function classifyMessageSource(senderId, explicitKind = null) {
  if (explicitKind && Object.values(MESSAGE_SOURCE_KINDS).includes(explicitKind)) {
    return explicitKind;
  }
  if (senderId === "product-owner" || senderId === "user") {
    return MESSAGE_SOURCE_KINDS.DIRECT_USER;
  }
  if (senderId === "system" || senderId === "itcc") {
    return MESSAGE_SOURCE_KINDS.SYSTEM_GENERATED;
  }
  return MESSAGE_SOURCE_KINDS.AGENT_REPORTED;
}

export function normalizeInboxMessage(input) {
  const ts = input?.created_at ?? input?.timestamp ?? new Date().toISOString();
  const senderId = String(input?.sender_id ?? input?.sender_agent ?? "system");
  const recipients = Array.isArray(input?.recipient_ids)
    ? input.recipient_ids.map(String).filter(Boolean)
    : input?.recipient_agent
      ? [String(input.recipient_agent)]
      : ["product-owner"];
  const msgType = VALID_TYPES.has(input?.message_type)
    ? input.message_type
    : "general_message";
  const delivery = VALID_DELIVERY.has(input?.delivery_status)
    ? input.delivery_status
    : DELIVERY_STATES.PENDING;
  const projectId = String(input?.project_id ?? "default");
  const taskId = input?.task_id ? String(input.task_id) : null;
  const threadId =
    input?.thread_id ??
    createThreadId({
      project_id: projectId,
      task_id: taskId,
      participants: [senderId, ...recipients],
    });

  return {
    message_id: input?.message_id ?? createInboxMessageId(Date.parse(ts) || Date.now()),
    thread_id: String(threadId),
    project_id: projectId,
    task_id: taskId,
    sender_id: senderId,
    recipient_ids: recipients,
    message_type: msgType,
    source_kind: classifyMessageSource(senderId, input?.source_kind ?? null),
    content: redactSensitive(input?.content ?? ""),
    created_at: ts,
    delivery_status: delivery,
    delivery_error: input?.delivery_error ? redactSensitive(input.delivery_error) : null,
    retry_count: Number.isFinite(input?.retry_count) ? Math.max(0, input.retry_count) : 0,
    read: typeof input?.read === "boolean" ? input.read : senderId === "product-owner",
    reply_to_id: input?.reply_to_id ? String(input.reply_to_id) : null,
    session_id: input?.session_id ? String(input.session_id) : null,
  };
}

export function isDuplicateInboxMessage(messages, candidate) {
  const candMs = Date.parse(candidate.created_at) || Date.now();
  const candRecip = candidate.recipient_ids.slice().sort().join(",");
  return (messages ?? []).some((m) => {
    if (m.message_id === candidate.message_id) return true;
    const diff = Math.abs(candMs - (Date.parse(m.created_at) || 0));
    const mRecip = (m.recipient_ids ?? []).slice().sort().join(",");
    return (
      diff <= 10000 &&
      m.project_id === candidate.project_id &&
      m.sender_id === candidate.sender_id &&
      mRecip === candRecip &&
      m.task_id === candidate.task_id &&
      m.message_type === candidate.message_type &&
      m.content === candidate.content
    );
  });
}

export function appendInboxMessage(store, input) {
  const record = normalizeInboxMessage(input);
  const existing = store?.messages ?? [];
  if (isDuplicateInboxMessage(existing, record)) {
    return { added: false, duplicate: true, record, store };
  }
  const threadMsgs = existing.filter((m) => m.thread_id === record.thread_id);
  if (threadMsgs.length >= MAX_THREAD_MESSAGES) {
    return {
      added: false,
      duplicate: false,
      error: `Thread ${record.thread_id} reached max message cap (${MAX_THREAD_MESSAGES}).`,
      record,
      store,
    };
  }
  return {
    added: true,
    duplicate: false,
    record,
    store: {
      ...store,
      messages: [record, ...existing],
    },
  };
}

export function updateInboxMessage(store, messageId, patch) {
  const next = (store?.messages ?? []).map((m) =>
    m.message_id === messageId
      ? {
          ...m,
          ...patch,
          content: patch.content !== undefined ? redactSensitive(patch.content) : m.content,
          delivery_error:
            patch.delivery_error !== undefined
              ? patch.delivery_error
                ? redactSensitive(patch.delivery_error)
                : null
              : m.delivery_error,
        }
      : m,
  );
  return { ...store, messages: next };
}

export function markMessageRead(store, messageId, read = true) {
  return updateInboxMessage(store, messageId, { read: Boolean(read) });
}

export function markThreadRead(store, threadId, read = true) {
  const next = (store?.messages ?? []).map((m) =>
    m.thread_id === threadId ? { ...m, read: Boolean(read) } : m,
  );
  return { ...store, messages: next };
}

export function archiveThread(store, threadId) {
  const set = new Set(store?.archivedThreads ?? []);
  set.add(String(threadId));
  return { ...store, archivedThreads: [...set] };
}

export function restoreThread(store, threadId) {
  const next = (store?.archivedThreads ?? []).filter((id) => id !== String(threadId));
  return { ...store, archivedThreads: next };
}

export function cancelPendingMessage(store, messageId) {
  const target = (store?.messages ?? []).find((m) => m.message_id === messageId);
  if (!target) return { ok: false, error: `Message ${messageId} not found.`, store };
  if (target.delivery_status !== DELIVERY_STATES.PENDING && target.delivery_status !== DELIVERY_STATES.FAILED) {
    return { ok: false, error: `Cannot cancel message in state "${target.delivery_status}".`, store };
  }
  return {
    ok: true,
    store: updateInboxMessage(store, messageId, {
      delivery_status: DELIVERY_STATES.CANCELLED,
      delivery_error: "Cancelled by user.",
    }),
  };
}

/**
 * Delivers an Inbox message to a live Herdr agent session via `hc send`.
 * Guards:
 * - Refuses delivery to disabled/archived or offline agents (marks failed, never fabricates).
 * - Refuses to inject ordinary messages into an active approval prompt (`awaiting_input` / blocked).
 * - Enforces retry cap (`MAX_MESSAGE_RETRIES`) so retries never loop indefinitely.
 */
export async function deliverMessageToAgent({
  store,
  messageId,
  recipientRole,
  recipientRuntime,
  replySessionId = null,
  hcFn,
}) {
  const msg = (store?.messages ?? []).find((m) => m.message_id === messageId);
  if (!msg) {
    return { ok: false, error: `Message ${messageId} not found.`, store };
  }
  if (msg.delivery_status === DELIVERY_STATES.DELIVERED) {
    return { ok: true, alreadyDelivered: true, record: msg, store };
  }
  if (msg.delivery_status === DELIVERY_STATES.CANCELLED) {
    return { ok: false, error: "Message was cancelled.", record: msg, store };
  }
  if (msg.retry_count >= MAX_MESSAGE_RETRIES) {
    const nextStore = updateInboxMessage(store, messageId, {
      delivery_status: DELIVERY_STATES.FAILED,
      delivery_error: `Max retries (${MAX_MESSAGE_RETRIES}) reached.`,
    });
    return { ok: false, error: `Max retries (${MAX_MESSAGE_RETRIES}) reached.`, store: nextStore };
  }

  if (recipientRole && (recipientRole.archived || !recipientRole.enabled)) {
    const reason = `Recipient "${recipientRole.name ?? recipientRole.id}" is ${recipientRole.archived ? "archived" : "disabled"}.`;
    const nextStore = updateInboxMessage(store, messageId, {
      delivery_status: DELIVERY_STATES.FAILED,
      delivery_error: reason,
    });
    return { ok: false, error: reason, store: nextStore };
  }

  const targetSession = recipientRuntime?.sessionId ?? null;
  if (!targetSession || !hcFn) {
    const reason = targetSession
      ? "No hc adapter available."
      : `Recipient "${recipientRole?.name ?? msg.recipient_ids[0]}" is offline (no active Herdr session).`;
    const nextStore = updateInboxMessage(store, messageId, {
      delivery_status: DELIVERY_STATES.FAILED,
      delivery_error: reason,
      retry_count: msg.retry_count + 1,
    });
    return { ok: false, error: reason, store: nextStore };
  }

  // CRITICAL GUARD: Do not inject ordinary messages into an active approval prompt.
  if (recipientRuntime?.status === "awaiting_input" || recipientRuntime?.rawStatus === "blocked") {
    const reason = `Agent "${recipientRole?.name ?? msg.recipient_ids[0]}" has an active approval/input prompt (${targetSession}). Message held as pending to avoid injecting into the prompt.`;
    const nextStore = updateInboxMessage(store, messageId, {
      delivery_status: DELIVERY_STATES.PENDING,
      delivery_error: reason,
      session_id: targetSession,
    });
    return { ok: false, heldForApproval: true, error: reason, store: nextStore };
  }

  const wire = formatWireMessage(
    {
      message_type: msg.message_type,
      task_id: msg.task_id,
      project_id: msg.project_id,
      sender_agent: msg.sender_id,
      content: msg.content,
    },
    replySessionId,
  );

  try {
    const res = await hcFn(["send", targetSession, wire]);
    if (res && res.code === 0) {
      const nextStore = updateInboxMessage(store, messageId, {
        delivery_status: DELIVERY_STATES.DELIVERED,
        delivery_error: null,
        session_id: targetSession,
      });
      return {
        ok: true,
        record: nextStore.messages.find((m) => m.message_id === messageId),
        store: nextStore,
      };
    }
    const errText = redactSensitive((res?.stderr || res?.stdout || `hc send exited ${res?.code}`).trim());
    const nextStore = updateInboxMessage(store, messageId, {
      delivery_status: DELIVERY_STATES.FAILED,
      delivery_error: errText,
      retry_count: msg.retry_count + 1,
      session_id: targetSession,
    });
    return { ok: false, error: errText, store: nextStore };
  } catch (err) {
    const errText = redactSensitive(err?.message ?? String(err));
    const nextStore = updateInboxMessage(store, messageId, {
      delivery_status: DELIVERY_STATES.FAILED,
      delivery_error: errText,
      retry_count: msg.retry_count + 1,
      session_id: targetSession,
    });
    return { ok: false, error: errText, store: nextStore };
  }
}

export function groupMessagesIntoThreads(store, filters = {}) {
  const archivedSet = new Set(store?.archivedThreads ?? []);
  const msgs = store?.messages ?? [];
  const byThread = new Map();

  for (const m of msgs) {
    if (filters.project_id && filters.project_id !== "all" && m.project_id !== filters.project_id) {
      continue;
    }
    if (filters.task_id && filters.task_id !== "all" && m.task_id !== filters.task_id) {
      continue;
    }
    if (filters.message_type && filters.message_type !== "all" && m.message_type !== filters.message_type) {
      continue;
    }
    if (filters.agent_id && filters.agent_id !== "all") {
      const involved =
        m.sender_id === filters.agent_id || (m.recipient_ids ?? []).includes(filters.agent_id);
      if (!involved) continue;
    }
    if (filters.search && filters.search.trim()) {
      const q = filters.search.trim().toLowerCase();
      const hay = `${m.content} ${m.task_id ?? ""} ${m.sender_id} ${(m.recipient_ids ?? []).join(" ")} ${m.message_type}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    if (!byThread.has(m.thread_id)) {
      byThread.set(m.thread_id, []);
    }
    byThread.get(m.thread_id).push(m);
  }

  const threads = [];
  for (const [threadId, list] of byThread.entries()) {
    const isArchived = archivedSet.has(threadId);
    if (filters.onlyArchived) {
      if (!isArchived) continue;
    } else if (!filters.includeArchived && isArchived) {
      continue;
    }

    // Sort messages chronologically (oldest -> newest) inside the thread.
    const sorted = [...list].sort(
      (a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0),
    );
    const latest = sorted[sorted.length - 1];
    const participants = [
      ...new Set(
        sorted.flatMap((m) => [m.sender_id, ...(m.recipient_ids ?? [])]).filter(Boolean),
      ),
    ];
    const unreadCount = sorted.filter((m) => !m.read).length;

    threads.push({
      thread_id: threadId,
      project_id: latest.project_id,
      task_id: sorted.find((m) => m.task_id)?.task_id ?? null,
      participants,
      primary_agent_id:
        participants.find((p) => p !== "product-owner" && p !== "system") ?? latest.sender_id,
      messages: sorted,
      latest_message: latest,
      last_message_at: latest.created_at,
      unread_count: unreadCount,
      archived: isArchived,
      session_id: [...sorted].reverse().find((m) => m.session_id)?.session_id ?? null,
    });
  }

  // Sort threads newest-activity first.
  threads.sort(
    (a, b) => (Date.parse(b.last_message_at) || 0) - (Date.parse(a.last_message_at) || 0),
  );
  return threads;
}

export function getUnreadMessageCount(store, projectId = null) {
  const archivedSet = new Set(store?.archivedThreads ?? []);
  return (store?.messages ?? []).filter((m) => {
    if (m.read) return false;
    if (archivedSet.has(m.thread_id)) return false;
    if (projectId && projectId !== "all" && m.project_id !== projectId) return false;
    return true;
  }).length;
}

/**
 * Merges baseStore (e.g. fresh disk state) with incomingStore (local mutation),
 * preserving concurrent external messages while appending/updating local changes.
 */
export function mergeMessagesStores(baseStore, incomingStore) {
  const base = migrateMessagesStore(baseStore);
  const incoming = migrateMessagesStore(incomingStore);

  const byId = new Map();
  for (const m of base.messages) {
    byId.set(m.message_id, m);
  }
  for (const m of incoming.messages) {
    if (byId.has(m.message_id)) {
      const prev = byId.get(m.message_id);
      byId.set(m.message_id, {
        ...prev,
        ...m,
        read: Boolean(prev.read || m.read),
      });
    } else {
      byId.set(m.message_id, m);
    }
  }

  const messages = [...byId.values()].sort(
    (a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0),
  );
  const archivedThreads = [
    ...new Set([...(base.archivedThreads ?? []), ...(incoming.archivedThreads ?? [])].map(String)),
  ];

  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    messages,
    archivedThreads,
  };
}
