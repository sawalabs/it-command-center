// Structured Inter-Agent Communication Bus with duplicate & loop prevention.

import { redactSensitive } from "./security.js";

export const MESSAGE_TYPES = [
  "task_assignment",
  "acknowledgement",
  "clarification_request",
  "progress_update",
  "result_report",
  "review_request",
  "revision_request",
  "blocker_report",
  "completion_report",
];

export const MAX_TASK_MESSAGES = 24;
const VALID_MSG_TYPES = new Set(MESSAGE_TYPES);
let msgCounter = 0;

export function createMessageId(ts = Date.now()) {
  msgCounter = (msgCounter + 1) % 100000;
  return `msg-${ts}-${String(msgCounter).padStart(5, "0")}`;
}

export function buildMessageRecord(input) {
  const ts = input.timestamp ?? new Date().toISOString();
  const type = VALID_MSG_TYPES.has(input.message_type)
    ? input.message_type
    : "progress_update";

  return {
    message_id: input.message_id ?? createMessageId(Date.parse(ts) || Date.now()),
    sender_agent: String(input.sender_agent ?? "tech-leader"),
    recipient_agent: String(input.recipient_agent ?? "tech-leader"),
    project_id: String(input.project_id ?? "default"),
    task_id: input.task_id ? String(input.task_id) : null,
    message_type: type,
    timestamp: ts,
    content: redactSensitive(input.content ?? ""),
    delivery_status: String(input.delivery_status ?? "pending"),
  };
}

/**
 * Validates against self-delegation loops, runaway task message counts, and duplicates.
 */
export function checkCommunicationGuard(messages, candidate) {
  if (
    candidate.sender_agent === candidate.recipient_agent &&
    (candidate.message_type === "task_assignment" ||
      candidate.message_type === "review_request")
  ) {
    return {
      allowed: false,
      reason: "Blocked self-assignment loop: sender and recipient cannot be the same agent.",
    };
  }

  const list = Array.isArray(messages) ? messages : [];
  if (candidate.task_id) {
    const taskCount = list.filter((m) => m.task_id === candidate.task_id).length;
    if (taskCount >= MAX_TASK_MESSAGES) {
      return {
        allowed: false,
        reason: `Blocked runaway communication loop: task ${candidate.task_id} reached ${MAX_TASK_MESSAGES} messages.`,
      };
    }
  }

  const candMs = Date.parse(candidate.timestamp) || Date.now();
  const isDuplicate = list.some((m) => {
    if (m.message_id === candidate.message_id) return true;
    const diff = Math.abs(candMs - (Date.parse(m.timestamp) || 0));
    return (
      diff <= 10000 &&
      m.sender_agent === candidate.sender_agent &&
      m.recipient_agent === candidate.recipient_agent &&
      m.task_id === candidate.task_id &&
      m.message_type === candidate.message_type &&
      m.content === candidate.content
    );
  });

  if (isDuplicate) {
    return { allowed: false, reason: "Duplicate message suppressed." };
  }

  return { allowed: true, reason: null };
}

/**
 * Formats a concise, structured wire message delivered to a live Herdr terminal via `hc send`.
 */
export function formatWireMessage(record, replyAddress = null, { concise = true } = {}) {
  const header = `[ITCC ${record.message_type.toUpperCase()} | task:${record.task_id ?? "none"} | from:${record.sender_agent}]`;
  const replyHint = replyAddress
    ? concise
      ? ` -> hc send ${replyAddress} "[RESULT_REPORT] ..."`
      : ` When done or blocked, report back via: hc send ${replyAddress} "<concise result or blocker>"`
    : "";
  return `${header} ${record.content}${replyHint}`.trim();
}

/**
 * Formats an automatic system completion relay sent to the active coordinator
 * when a worker session transitions to completed/idle without sending an explicit report.
 */
export function buildCompletionRelayMessage({
  agentId,
  agentName = null,
  sessionId,
  projectId,
  taskId = null,
  executionStatus = "completed",
  outputSnippet = "",
}) {
  const label = agentName && agentName !== agentId ? `${agentName} (${agentId})` : agentId;
  const cleanedSnippet = redactSensitive(String(outputSnippet ?? ""))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 280);
  const tail = cleanedSnippet
    ? ` Latest output: ${cleanedSnippet}`
    : " Inspect its terminal or Kanban task to verify results.";
  return `[ITCC AGENT_COMPLETED | agent:${agentId} | session:${sessionId ?? "unknown"} | task:${taskId ?? "none"} | project:${projectId}] ${label} finished (${executionStatus}).${tail}`;
}

/**
 * Sends a structured message to a live Herdr terminal using the `hc` CLI adapter.
 * Never uses `--force` so blocked/approval-waiting terminals are respected.
 */
export async function deliverInterAgentMessage({
  messages,
  input,
  targetAddress,
  replyAddress = null,
  hcFn,
}) {
  const record = buildMessageRecord(input);
  const guard = checkCommunicationGuard(messages, record);
  if (!guard.allowed) {
    const blocked = { ...record, delivery_status: "blocked_loop" };
    return {
      ok: false,
      reason: guard.reason,
      record: blocked,
      messages: [blocked, ...(messages ?? [])],
    };
  }

  if (!targetAddress || !hcFn) {
    const failed = { ...record, delivery_status: "failed" };
    return {
      ok: false,
      reason: targetAddress
        ? "No hc adapter available."
        : `Recipient ${record.recipient_agent} has no active Herdr terminal session.`,
      record: failed,
      messages: [failed, ...(messages ?? [])],
    };
  }

  const wireText = formatWireMessage(record, replyAddress);
  try {
    const res = await hcFn(["send", targetAddress, wireText]);
    if (res && res.code === 0) {
      const delivered = { ...record, delivery_status: "delivered" };
      return {
        ok: true,
        reason: null,
        record: delivered,
        messages: [delivered, ...(messages ?? [])],
      };
    }
    const errText = (res?.stderr || res?.stdout || `hc send exited ${res?.code}`).trim();
    const failed = { ...record, delivery_status: "failed" };
    return {
      ok: false,
      reason: redactSensitive(errText),
      record: failed,
      messages: [failed, ...(messages ?? [])],
    };
  } catch (err) {
    const failed = { ...record, delivery_status: "failed" };
    return {
      ok: false,
      reason: redactSensitive(err?.message ?? String(err)),
      record: failed,
      messages: [failed, ...(messages ?? [])],
    };
  }
}
