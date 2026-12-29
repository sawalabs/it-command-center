// MVP 11 — Security & Risk Center Validation Suite (SEC-01 through SEC-16).
import test from "node:test";
import assert from "node:assert/strict";

import {
  createDefaultSecurityStore,
  migrateSecurityStore,
  scanSourceContent,
  recordSecurityFindings,
  classifyCommandRisk,
  recordCommandAudit,
  transitionFindingStatus,
  acceptFindingRisk,
  evaluateSecurityGate,
  resolveEffectiveSecurityPolicy,
} from "../mods/itcc/security-center-service.js";
import {
  createUnavailableMetric,
  evaluateResourceThresholds,
  collectSystemMetrics,
} from "../mods/itcc/resource-monitor.js";

test("SEC-01 & SEC-02: Source code security scanning + secret detection & redaction", () => {
  const sample = [
    'const apiKey = "sk-1234567890abcdef123456";',
    'db.query(`SELECT * FROM users WHERE id = ${req.params.id}`);',
    'execSync("ls " + userInput);',
    'el.innerHTML = userBio;',
    'https.request({ rejectUnauthorized: false });',
  ].join("\n");

  const findings = scanSourceContent({
    workspaceId: "ws-sec",
    file: "src/app.js",
    content: sample,
  });

  const cats = new Set(findings.map((f) => f.category));
  assert.equal(cats.has("exposed_secret"), true);
  assert.equal(cats.has("sql_injection"), true);
  assert.equal(cats.has("command_injection"), true);
  assert.equal(cats.has("xss"), true);
  assert.equal(cats.has("insecure_config"), true);

  const secretFinding = findings.find((f) => f.category === "exposed_secret");
  assert.equal(secretFinding.severity, "critical");
  assert.equal(secretFinding.evidence.includes("sk-1234567890"), false, "Secret must be redacted");
});

test("SEC-04: Command risk classification & enforcement scope disclosure", () => {
  const crit = classifyCommandRisk("rm -rf /", { workspaceRoot: "C:/repo", executionPath: "itcc_controlled" });
  assert.equal(crit.risk_level, "critical");
  assert.equal(crit.requires_approval, true);
  assert.equal(crit.enforcement_scope, "itcc_controlled");

  const highOutside = classifyCommandRisk("cat C:\\Windows\\System32\\drivers\\etc\\hosts", {
    workspaceRoot: "C:/repo",
    executionPath: "provider_direct",
  });
  assert.equal(highOutside.risk_level, "high");
  assert.equal(highOutside.enforcement_scope, "provider_post_audit");

  let store = createDefaultSecurityStore();
  store = recordCommandAudit(store, {
    workspaceId: "ws-sec",
    agentId: "programmer",
    classification: crit,
    approved: false,
  }).store;
  assert.equal(store.commandAudit.length, 1);
});

test("SEC-06, SEC-10 & SEC-13: Security gates, verification requirement, risk acceptance, false positive & reopen", () => {
  let store = createDefaultSecurityStore();
  const f1 = scanSourceContent({
    workspaceId: "ws-sec",
    taskId: "TSK-1",
    file: "auth.js",
    content: 'const token = "ghp_1234567890abcdefghijklmnop";',
  });
  store = recordSecurityFindings(store, f1).store;
  const id = store.findings[0].finding_id;

  // Critical finding blocks PO approval
  const gate1 = evaluateSecurityGate(store, { workspaceId: "ws-sec", taskId: "TSK-1" });
  assert.equal(gate1.allowed, false);

  // Cannot resolve without verification evidence
  const badResolve = transitionFindingStatus(store, id, "resolved");
  assert.equal(badResolve.ok, false);

  // Resolve with verification evidence -> gate passes
  const goodResolve = transitionFindingStatus(store, id, "resolved", {
    verificationEvidence: "Removed hardcoded token and rotated secret; re-scan clean.",
  });
  assert.equal(goodResolve.ok, true);
  store = goodResolve.store;
  assert.equal(evaluateSecurityGate(store, { workspaceId: "ws-sec", taskId: "TSK-1" }).allowed, true);

  // Reappears in next scan -> automatically reopened
  const reopened = recordSecurityFindings(store, f1);
  assert.equal(reopened.reopenedCount, 1);
  assert.equal(reopened.store.findings[0].status, "reopened");

  // Explicit risk acceptance requires reason and clears gate
  const acc = acceptFindingRisk(reopened.store, id, {
    actor: "product-owner",
    reason: "Test fixture only, isolated",
    revision: 2,
  });
  assert.equal(acc.ok, true);
  assert.equal(acc.finding.risk_acceptance.actor, "product-owner");
  assert.equal(evaluateSecurityGate(acc.store, { workspaceId: "ws-sec", taskId: "TSK-1" }).allowed, true);

  // False positive stays suppressed on rescan
  const fp = transitionFindingStatus(acc.store, id, "false_positive", { reason: "Placeholder" }).store;
  const rescanFp = recordSecurityFindings(fp, f1);
  assert.equal(rescanFp.reopenedCount, 0);
});

test("SEC-07 & SEC-08: Resource monitoring, unavailable metrics, sustained thresholds & scheduler deferral", async () => {
  const gpu = createUnavailableMetric("GPU", "%");
  assert.equal(gpu.display, "Unavailable");
  assert.equal(gpu.available, false);

  // Single CPU spike does NOT trigger sustained alert (sustained_samples = 3)
  const snapHighCpu = {
    cpu: { available: true, value: 95 },
    ram: { available: true, value: 60 },
    disk: { available: true, value: 50 },
  };
  const thresholds = { cpu_pct: 92, ram_pct: 90, disk_pct: 95, sustained_samples: 3, defer_scheduler_on_exceeded: true };
  const s1 = evaluateResourceThresholds(snapHighCpu, thresholds, {});
  assert.equal(s1.exceeded, false);
  const s2 = evaluateResourceThresholds(snapHighCpu, thresholds, s1.breachState);
  assert.equal(s2.exceeded, false);
  const s3 = evaluateResourceThresholds(snapHighCpu, thresholds, s2.breachState);
  assert.equal(s3.exceeded, true);
  assert.equal(s3.shouldDeferScheduler, true);

  // Live Windows metric collection probe
  const { exec } = await import("node:child_process");
  const execFn = (cmd, args) =>
    new Promise((resolve) => {
      import("node:child_process").then(({ execFile }) => {
        execFile(cmd, args, { encoding: "utf8" }, (err, stdout, stderr) => {
          resolve({ ok: !err, stdout, stderr });
        });
      });
    });
  const liveSnap = await collectSystemMetrics(execFn, "windows");
  assert.equal(liveSnap.cpu.available, true);
  assert.equal(liveSnap.ram.available, true);
  assert.equal(liveSnap.gpu.display, "Unavailable");
});

test("SEC-11 & SEC-12: Workspace isolation, policy inheritance & persistence migration", () => {
  let store = createDefaultSecurityStore();
  store = recordSecurityFindings(store, [
    { workspace_id: "ws-a", category: "xss", severity: "high", file: "a.js", line: 1, evidence: "x" },
  ]).store;

  assert.equal(evaluateSecurityGate(store, { workspaceId: "ws-a" }).allowed, false);
  assert.equal(evaluateSecurityGate(store, { workspaceId: "ws-b" }).allowed, true);

  store.policies.byWorkspace["ws-a"] = { required_security_review: true };
  const polA = resolveEffectiveSecurityPolicy(store, { workspaceId: "ws-a" });
  const polB = resolveEffectiveSecurityPolicy(store, { workspaceId: "ws-b" });
  assert.equal(polA.required_security_review, true);
  assert.equal(polB.required_security_review, false);

  const migrated = migrateSecurityStore(JSON.parse(JSON.stringify(store)));
  assert.equal(migrated.findings.length, 1);
});
