// Acceptance Tests — Inbox Message Store Merge & Conflict Preservation (ITCC-014).
import test from "node:test";
import assert from "node:assert/strict";

import {
  createDefaultMessagesStore,
  appendInboxMessage,
  updateInboxMessage,
  archiveThread,
  mergeMessagesStores,
  DELIVERY_STATES,
} from "../mods/itcc/message-service.js";

test("ITCC-014 — mergeMessagesStores preserves concurrent external messages and newly sent/updated local messages", () => {
  const base0 = createDefaultMessagesStore();
  const initialMsg = appendInboxMessage(base0, {
    message_id: "imsg-1",
    project_id: "it-command-center",
    sender_id: "tech-leader",
    recipient_ids: ["programmer"],
    content: "Initial task assignment",
    created_at: "2027-01-01T10:00:00.000Z",
    delivery_status: DELIVERY_STATES.PENDING,
  }).store;

  // Concurrent external process wrote imsg-ext to disk
  const baseStore = appendInboxMessage(initialMsg, {
    message_id: "imsg-ext",
    project_id: "it-command-center",
    sender_id: "qa-tester",
    recipient_ids: ["tech-leader"],
    content: "Concurrent external QA message",
    created_at: "2027-01-01T10:02:00.000Z",
    delivery_status: DELIVERY_STATES.DELIVERED,
  }).store;

  // Local process updated imsg-1, sent imsg-local, and archived thr-old
  let incomingStore = updateInboxMessage(initialMsg, "imsg-1", {
    delivery_status: DELIVERY_STATES.DELIVERED,
    read: true,
  });
  incomingStore = appendInboxMessage(incomingStore, {
    message_id: "imsg-local",
    project_id: "it-command-center",
    sender_id: "product-owner",
    recipient_ids: ["tech-leader"],
    content: "Newly sent PO message",
    created_at: "2027-01-01T10:03:00.000Z",
    delivery_status: DELIVERY_STATES.DELIVERED,
  }).store;
  incomingStore = archiveThread(incomingStore, "thr-old");

  const merged = mergeMessagesStores(baseStore, incomingStore);
  const ids = merged.messages.map((m) => m.message_id);

  assert.equal(ids.includes("imsg-ext"), true, "External concurrent message must be preserved");
  assert.equal(ids.includes("imsg-local"), true, "Newly sent local message must be preserved");
  assert.equal(ids.includes("imsg-1"), true, "Existing message must be preserved");
  assert.equal(merged.messages.length, 3);

  const updated1 = merged.messages.find((m) => m.message_id === "imsg-1");
  assert.equal(updated1.delivery_status, DELIVERY_STATES.DELIVERED);
  assert.equal(updated1.read, true);
  assert.equal(merged.archivedThreads.includes("thr-old"), true);
});
