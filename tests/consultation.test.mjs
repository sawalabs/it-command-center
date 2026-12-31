import test from "node:test";
import assert from "node:assert/strict";
import {
  CONSULTATION_STATES,
  createDefaultConsultationsStore,
  resolveConsultationTarget,
  requestConsultation,
  transitionConsultation,
  expireTimedOutConsultations,
  buildConsultationRuntimeMessage,
} from "../mods/itcc/consultation-service.js";

test("Consultation lifecycle, dynamic role matching, safeguards, and advisory boundary", () => {
  const roles = [
    { id: "it-command-center-tech-leader", name: "Tech Leader", capabilities: ["coordination"], enabled: true },
    { id: "it-command-center-programmer", name: "Programmer", capabilities: ["coding"], enabled: true },
    { id: "it-command-center-security-engineer", name: "Security Engineer", capabilities: ["security", "owasp"], enabled: true },
  ];

  // Dynamic capability selection
  const target = resolveConsultationTarget({
    roles,
    requiredCapability: "security",
    requestingAgentId: "it-command-center-programmer",
  });
  assert.equal(target.id, "it-command-center-security-engineer");

  let store = createDefaultConsultationsStore();
  const req1 = requestConsultation(store, {
    workspace_id: "ws-it-command-center",
    project_id: "it-command-center",
    related_task_id: "CMD-01",
    requesting_agent: "it-command-center-programmer",
    target_agent: target.id,
    question: "Should token refresh use PKCE?",
    relevant_context: "OAuth flow in auth.js",
    availability_state: "live",
  });
  assert.equal(req1.ok, true);
  assert.equal(req1.consultation.advisory_only, true);
  assert.equal(req1.consultation.status, CONSULTATION_STATES.REQUESTED);
  store = req1.store;

  const msg = buildConsultationRuntimeMessage(req1.consultation);
  assert.ok(msg.includes("advisory_only:true"));

  // Lifecycle transitions
  const acc = transitionConsultation(store, req1.consultation.consultation_id, CONSULTATION_STATES.ACCEPTED);
  assert.equal(acc.ok, true);
  const inv = transitionConsultation(acc.store, req1.consultation.consultation_id, CONSULTATION_STATES.INVESTIGATING);
  assert.equal(inv.ok, true);
  const ans = transitionConsultation(inv.store, req1.consultation.consultation_id, CONSULTATION_STATES.ANSWERED, {
    response: "Yes, use PKCE with S256.",
    evidence: ["auth.js#L10-L40"],
  });
  assert.equal(ans.ok, true);
  const cls = transitionConsultation(ans.store, req1.consultation.consultation_id, CONSULTATION_STATES.CLOSED);
  assert.equal(cls.ok, true);
  store = cls.store;

  // Depth safeguard
  const tooDeep = requestConsultation(store, {
    workspace_id: "ws-it-command-center",
    requesting_agent: "it-command-center-programmer",
    target_agent: target.id,
    question: "Nested?",
    depth: 5,
  });
  assert.equal(tooDeep.ok, false);

  // Max attempts safeguard
  const req2 = requestConsultation(store, {
    workspace_id: "ws-it-command-center",
    related_task_id: "CMD-01",
    requesting_agent: "it-command-center-programmer",
    target_agent: target.id,
    question: "Follow up 2",
  }, { maxAttempts: 2 });
  assert.equal(req2.ok, true);
  const req3 = requestConsultation(req2.store, {
    workspace_id: "ws-it-command-center",
    related_task_id: "CMD-01",
    requesting_agent: "it-command-center-programmer",
    target_agent: target.id,
    question: "Follow up 3",
  }, { maxAttempts: 2 });
  assert.equal(req3.ok, false);

  // Timeout check
  const reqOpen = requestConsultation(req2.store, {
    workspace_id: "ws-it-command-center",
    related_task_id: "CMD-02",
    requesting_agent: "it-command-center-programmer",
    target_agent: target.id,
    question: "Timeout test",
  });
  const expired = expireTimedOutConsultations(reqOpen.store, Date.now() + 9999999);
  assert.equal(expired.changed, true);
  assert.equal(expired.store.consultations[0].status, CONSULTATION_STATES.TIMED_OUT);
});
