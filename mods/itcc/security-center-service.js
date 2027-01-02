// MVP 11 — Security & Risk Center Domain Service.
// Pure domain logic (unit-tested independently of GPUI/Herdr runtime).

import { redactSensitive, SENSITIVE_PATTERNS } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";

export const FINDING_SEVERITIES = ["critical", "high", "medium", "low"];

export const FINDING_STATUSES = [
  "open",
  "investigating",
  "fixing",
  "pending_verification",
  "verified",
  "resolved",
  "false_positive",
  "accepted_risk",
  "reopened",
];

export const ACTIVE_FINDING_STATUSES = new Set([
  "open",
  "investigating",
  "fixing",
  "pending_verification",
  "verified",
  "reopened",
]);

export const COMMAND_RISK_LEVELS = ["low", "medium", "high", "critical", "unknown"];

let secSeq = 0;
function nextSecId(prefix, ts = Date.now()) {
  secSeq = (secSeq + 1) % 100000;
  return `${prefix}-${ts.toString(36)}-${String(secSeq).padStart(5, "0")}`;
}

export function createDefaultSecurityPolicy() {
  return {
    required_security_review: false,
    severity_gates: {
      critical: "block_approval",
      high: "require_remediation_or_acceptance",
      medium: "notify",
      low: "info",
    },
    restricted_commands: ["rm -rf /", "format", "shutdown", "git push --force"],
    allowed_workspace_paths: [],
    resource_thresholds: {
      cpu_pct: 92,
      ram_pct: 90,
      disk_pct: 95,
      sustained_samples: 3,
      defer_scheduler_on_exceeded: true,
    },
    scan_exclusions: ["node_modules", ".git", "dist", "backups"],
    dependency_audit_required: false,
    notifications_enabled: true,
  };
}

export function createDefaultSecurityStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    findings: [],
    commandAudit: [],
    scans: [],
    riskHistory: [],
    policies: {
      global: createDefaultSecurityPolicy(),
      byWorkspace: {},
      byComponent: {},
    },
  };
}

export function migrateSecurityStore(raw) {
  const defaults = createDefaultSecurityStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    findings: Array.isArray(raw.findings) ? raw.findings.map(normalizeFinding) : [],
    commandAudit: Array.isArray(raw.commandAudit) ? raw.commandAudit.slice(0, 300) : [],
    scans: Array.isArray(raw.scans) ? raw.scans.slice(0, 100) : [],
    riskHistory: Array.isArray(raw.riskHistory) ? raw.riskHistory.slice(0, 300) : [],
    policies: {
      global: { ...defaults.policies.global, ...(raw.policies?.global ?? {}) },
      byWorkspace:
        raw.policies?.byWorkspace && typeof raw.policies.byWorkspace === "object"
          ? { ...raw.policies.byWorkspace }
          : {},
      byComponent:
        raw.policies?.byComponent && typeof raw.policies.byComponent === "object"
          ? { ...raw.policies.byComponent }
          : {},
    },
  };
}

export function normalizeFinding(input) {
  const now = new Date().toISOString();
  const sev = FINDING_SEVERITIES.includes(input?.severity) ? input.severity : "medium";
  const status = FINDING_STATUSES.includes(input?.status) ? input.status : "open";
  return {
    finding_id: String(input?.finding_id || nextSecId("sec")),
    workspace_id: String(input?.workspace_id || "default"),
    component_id: input?.component_id ?? null,
    task_id: input?.task_id ?? null,
    revision: Number.isFinite(input?.revision) ? input.revision : null,
    agent_id: input?.agent_id ?? null,
    category: String(input?.category || "insecure_config"),
    title: redactSensitive(String(input?.title || "Security Finding")),
    severity: sev,
    confidence: input?.confidence === "verified" ? "verified" : "suspected",
    file: input?.file ? String(input.file) : null,
    line: Number.isFinite(input?.line) ? input.line : null,
    evidence: redactSensitive(String(input?.evidence ?? "")),
    remediation: redactSensitive(String(input?.remediation ?? "")),
    verification_evidence: input?.verification_evidence
      ? redactSensitive(String(input.verification_evidence))
      : null,
    status,
    risk_acceptance: input?.risk_acceptance ?? null,
    created_at: input?.created_at ?? now,
    updated_at: input?.updated_at ?? now,
    resolved_at: input?.resolved_at ?? null,
  };
}

// ---------------------------------------------------------------------------
// 1. Static Source Code & Secret Scanning
// ---------------------------------------------------------------------------

const CODE_RULES = [
  {
    category: "sql_injection",
    severity: "high",
    confidence: "suspected",
    rx: /\b(?:query|execute)\s*\(\s*`[^`]*\$\{[^}]+\}[^`]*`|\bSELECT\b.+\+\s*[a-zA-Z_$]/i,
    title: "Potential SQL injection via string interpolation/concatenation",
    remediation: "Use parameterized queries or prepared statements instead of interpolating variables.",
  },
  {
    category: "command_injection",
    severity: "critical",
    confidence: "suspected",
    rx: /\b(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{|["'][^"']*["']\s*\+|[a-zA-Z_$][\w.]*\s*\+)|shell\s*:\s*true/i,
    title: "Potential command injection via shell execution or interpolated command",
    remediation: "Use execFile/spawn with explicit argument arrays and shell: false; validate inputs.",
  },
  {
    category: "xss",
    severity: "high",
    confidence: "suspected",
    rx: /\.innerHTML\s*=|dangerouslySetInnerHTML/i,
    title: "Potential Cross-Site Scripting (DOM HTML injection)",
    remediation: "Use safe text rendering or sanitize HTML with a trusted sanitizer.",
  },
  {
    category: "path_traversal",
    severity: "high",
    confidence: "suspected",
    rx: /\b(?:readFile|readFileSync|writeFile|writeFileSync|createReadStream)\s*\(\s*(?:path\.join\([^)]*req\.|[a-zA-Z_$]*user[a-zA-Z_$]*)/i,
    title: "Potential path traversal in file system operation",
    remediation: "Resolve and verify the canonical path stays within the allowed base directory.",
  },
  {
    category: "insecure_config",
    severity: "high",
    confidence: "verified",
    rx: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0/i,
    title: "TLS certificate verification disabled",
    remediation: "Remove rejectUnauthorized: false and configure proper trusted CA certificates.",
  },
];

export function scanSourceContent({
  workspaceId = "default",
  componentId = null,
  taskId = null,
  file = "unknown",
  content = "",
} = {}) {
  const lines = String(content ?? "").split(/\r?\n/);
  const found = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const lineNo = idx + 1;

    // 1. Secret detection (always verified pattern match, always redacted!)
    let secretMatched = false;
    for (const rx of SENSITIVE_PATTERNS) {
      const cloned = new RegExp(rx.source, rx.flags.replace("g", ""));
      if (cloned.test(line) && !/\[REDACTED\]|\$[A-Z0-9_]+|placeholder/i.test(line)) {
        secretMatched = true;
        break;
      }
    }
    if (secretMatched) {
      found.push(
        normalizeFinding({
          workspace_id: workspaceId,
          component_id: componentId,
          task_id: taskId,
          category: "exposed_secret",
          title: `Potential hardcoded secret or credential in ${file}`,
          severity: "critical",
          confidence: "verified",
          file,
          line: lineNo,
          evidence: redactSensitive(line.trim().slice(0, 160)),
          remediation: "Remove hardcoded secret, rotate credential, and use environment/secret manager references.",
        }),
      );
    }

    // 2. Code security rules
    for (const rule of CODE_RULES) {
      if (rule.rx.test(line)) {
        found.push(
          normalizeFinding({
            workspace_id: workspaceId,
            component_id: componentId,
            task_id: taskId,
            category: rule.category,
            title: rule.title,
            severity: rule.severity,
            confidence: rule.confidence,
            file,
            line: lineNo,
            evidence: redactSensitive(line.trim().slice(0, 160)),
            remediation: rule.remediation,
          }),
        );
      }
    }
  }

  return found;
}

/**
 * Upserts findings into store with deduplication and automatic reopen if a resolved finding reappears.
 */
export function recordSecurityFindings(store, newFindings = [], { scanMeta = null } = {}) {
  const now = new Date().toISOString();
  let findings = [...(store?.findings ?? [])];
  const history = [...(store?.riskHistory ?? [])];
  let addedCount = 0;
  let reopenedCount = 0;

  for (const raw of newFindings) {
    const f = normalizeFinding(raw);
    const existingIdx = findings.findIndex(
      (x) =>
        x.workspace_id === f.workspace_id &&
        x.category === f.category &&
        x.file === f.file &&
        x.line === f.line,
    );

    if (existingIdx >= 0) {
      const cur = findings[existingIdx];
      if (cur.status === "false_positive" || cur.status === "accepted_risk") {
        continue;
      }
      if (cur.status === "resolved") {
        findings[existingIdx] = {
          ...cur,
          status: "reopened",
          evidence: f.evidence,
          updated_at: now,
          resolved_at: null,
        };
        reopenedCount += 1;
        history.unshift({
          event_id: nextSecId("rh"),
          finding_id: cur.finding_id,
          workspace_id: cur.workspace_id,
          action: "reopened",
          actor: "scanner",
          detail: `Reopened ${cur.category} at ${cur.file}:${cur.line}`,
          timestamp: now,
        });
      }
    } else {
      findings.unshift(f);
      addedCount += 1;
      history.unshift({
        event_id: nextSecId("rh"),
        finding_id: f.finding_id,
        workspace_id: f.workspace_id,
        action: "detected",
        actor: "scanner",
        detail: `${f.severity.toUpperCase()} ${f.category} at ${f.file ?? "repo"}:${f.line ?? 0}`,
        timestamp: now,
      });
    }
  }

  const scans = scanMeta
    ? [{ scan_id: nextSecId("scn"), timestamp: now, ...scanMeta }, ...(store?.scans ?? [])].slice(0, 100)
    : store?.scans ?? [];

  return {
    addedCount,
    reopenedCount,
    store: {
      ...store,
      updatedAt: now,
      findings: findings.slice(0, 500),
      scans,
      riskHistory: history.slice(0, 300),
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Command Risk Classification & Audit
// ---------------------------------------------------------------------------

function canonicalizePath(rawPath) {
  let norm = String(rawPath ?? "").trim().replace(/\\/g, "/").toLowerCase();
  if (!norm) return "";
  let prefix = "";
  const winDrive = norm.match(/^([a-z]:\/)(.*)$/);
  if (winDrive) {
    prefix = winDrive[1];
    norm = winDrive[2];
  } else if (norm.startsWith("/")) {
    prefix = "/";
    norm = norm.slice(1);
  }
  const parts = [];
  for (const seg of norm.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (parts.length > 0 && parts[parts.length - 1] !== "..") {
        parts.pop();
      } else if (!prefix) {
        parts.push("..");
      }
      continue;
    }
    parts.push(seg);
  }
  const joined = `${prefix}${parts.join("/")}`;
  return joined.length > prefix.length ? joined.replace(/\/+$/, "") : joined;
}

function isPathWithinRoot(canonPath, canonRoot) {
  if (!canonPath || !canonRoot) return false;
  if (canonPath === canonRoot) return true;
  const rootPrefix = canonRoot.endsWith("/") ? canonRoot : `${canonRoot}/`;
  return canonPath.startsWith(rootPrefix);
}

export function classifyCommandRisk(command, { workspaceRoot = null, executionPath = "itcc_controlled" } = {}) {
  const cmd = redactSensitive(String(command ?? "").trim());
  const reasons = [];
  let risk = "low";

  if (!cmd) {
    return {
      command: "",
      risk_level: "unknown",
      requires_approval: false,
      enforcement_scope: executionPath === "itcc_controlled" ? "itcc_controlled" : "provider_post_audit",
      reasons: ["Empty command."],
    };
  }

  if (/\b(?:rm\s+-rf\s+\/(?:\s|$)|format\s+[a-z]:|diskpart\b|dd\s+if=|shutdown\b|restart-computer\b|bcdedit\b)/i.test(cmd)) {
    risk = "critical";
    reasons.push("Destructive disk, recursive deletion, or system shutdown/boot command.");
  } else if (/\b(git\s+push\s+--force|git\s+reset\s+--hard|git\s+clean\s+-fd|npm\s+publish|sudo\s+|runas\s+|Remove-Item\s+.*-Recurse)\b/i.test(cmd)) {
    risk = "high";
    reasons.push("Destructive Git operation, privilege escalation, recursive delete, or external publish.");
  } else if (/\b(git\s+push|git\s+merge|deploy|install\.ps1|update\.ps1|chmod|icacls|reg\s+add)\b/i.test(cmd)) {
    risk = "medium";
    reasons.push("Repository publish, system permission, or deployment script.");
  }

  // Check outside-workspace access if workspaceRoot is provided
  if (workspaceRoot) {
    const canonRoot = canonicalizePath(workspaceRoot);
    const pathMatches =
      cmd.match(/[A-Za-z]:[\\/][^\s"']+|(?:^|[\s"'=])(\/(?:Users|home|etc|var|tmp|opt|root|proc|dev|mnt|srv|usr|bin|sbin)\/[^\s"']*)/g) ?? [];
    for (const rawMatch of pathMatches) {
      const p = rawMatch.replace(/^[\s"'=]+/, "");
      const canonP = canonicalizePath(p);
      if (!isPathWithinRoot(canonP, canonRoot)) {
        if (risk === "low" || risk === "medium") risk = "high";
        reasons.push(`Accesses path outside workspace boundary: ${p}`);
      }
    }
    if (/(?:^|[\s"'=])\.\.[\\/]/.test(cmd)) {
      if (risk === "low" || risk === "medium") risk = "high";
      reasons.push("Command contains relative parent-directory traversal (..).");
    }
  }

  return {
    command: cmd,
    risk_level: risk,
    requires_approval: risk === "high" || risk === "critical",
    enforcement_scope: executionPath === "itcc_controlled" ? "itcc_controlled" : "provider_post_audit",
    reasons: reasons.length > 0 ? reasons : ["Standard workspace command."],
  };
}

export function recordCommandAudit(store, { workspaceId, agentId = null, taskId = null, classification, approved = false }) {
  const now = new Date().toISOString();
  const entry = {
    audit_id: nextSecId("aud"),
    workspace_id: workspaceId ?? "default",
    agent_id: agentId,
    task_id: taskId,
    command: redactSensitive(classification.command),
    risk_level: classification.risk_level,
    enforcement_scope: classification.enforcement_scope,
    requires_approval: Boolean(classification.requires_approval),
    approved: Boolean(approved),
    reasons: classification.reasons ?? [],
    timestamp: now,
  };
  return {
    entry,
    store: {
      ...store,
      updatedAt: now,
      commandAudit: [entry, ...(store?.commandAudit ?? [])].slice(0, 300),
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Finding Lifecycle, Risk Acceptance & Security Gates
// ---------------------------------------------------------------------------

export function transitionFindingStatus(
  store,
  findingId,
  nextStatus,
  { actor = "product-owner", verificationEvidence = null, reason = "" } = {},
) {
  if (!FINDING_STATUSES.includes(nextStatus)) {
    return { ok: false, error: `Invalid finding status "${nextStatus}".`, store };
  }
  const target = (store?.findings ?? []).find((f) => f.finding_id === findingId);
  if (!target) return { ok: false, error: "Finding not found.", store };

  if (nextStatus === "resolved" && !verificationEvidence && !target.verification_evidence) {
    return {
      ok: false,
      error: "Finding cannot become Resolved without actual verification evidence.",
      store,
    };
  }

  const now = new Date().toISOString();
  const updated = {
    ...target,
    status: nextStatus,
    verification_evidence: verificationEvidence
      ? redactSensitive(verificationEvidence)
      : target.verification_evidence,
    updated_at: now,
    resolved_at: nextStatus === "resolved" ? now : target.resolved_at,
  };

  return {
    ok: true,
    finding: updated,
    store: {
      ...store,
      updatedAt: now,
      findings: store.findings.map((f) => (f.finding_id === findingId ? updated : f)),
      riskHistory: [
        {
          event_id: nextSecId("rh"),
          finding_id: findingId,
          workspace_id: target.workspace_id,
          action: `status:${nextStatus}`,
          actor,
          detail: redactSensitive(reason || `Transitioned to ${nextStatus}`),
          timestamp: now,
        },
        ...(store?.riskHistory ?? []),
      ].slice(0, 300),
    },
  };
}

export function acceptFindingRisk(store, findingId, { actor = "product-owner", scope = "workspace", reason, revision = null } = {}) {
  if (!String(reason ?? "").trim()) {
    return { ok: false, error: "Risk acceptance requires an explicit reason.", store };
  }
  const target = (store?.findings ?? []).find((f) => f.finding_id === findingId);
  if (!target) return { ok: false, error: "Finding not found.", store };

  const now = new Date().toISOString();
  const acceptance = {
    actor,
    scope,
    reason: redactSensitive(reason),
    timestamp: now,
    revision,
  };
  const updated = {
    ...target,
    status: "accepted_risk",
    risk_acceptance: acceptance,
    updated_at: now,
  };

  return {
    ok: true,
    finding: updated,
    store: {
      ...store,
      updatedAt: now,
      findings: store.findings.map((f) => (f.finding_id === findingId ? updated : f)),
      riskHistory: [
        {
          event_id: nextSecId("rh"),
          finding_id: findingId,
          workspace_id: target.workspace_id,
          action: "accepted_risk",
          actor,
          detail: acceptance.reason,
          timestamp: now,
        },
        ...(store?.riskHistory ?? []),
      ].slice(0, 300),
    },
  };
}

export function resolveEffectiveSecurityPolicy(store, { workspaceId = null, componentId = null } = {}) {
  const g = store?.policies?.global ?? createDefaultSecurityPolicy();
  const w = workspaceId ? store?.policies?.byWorkspace?.[workspaceId] ?? {} : {};
  const c = componentId ? store?.policies?.byComponent?.[componentId] ?? {} : {};
  return {
    ...g,
    ...w,
    ...c,
    severity_gates: {
      ...(g.severity_gates ?? {}),
      ...(w.severity_gates ?? {}),
      ...(c.severity_gates ?? {}),
    },
    resource_thresholds: {
      ...(g.resource_thresholds ?? {}),
      ...(w.resource_thresholds ?? {}),
      ...(c.resource_thresholds ?? {}),
    },
  };
}

export function evaluateSecurityGate(store, { workspaceId, taskId = null, componentId = null } = {}) {
  const active = (store?.findings ?? []).filter(
    (f) =>
      ACTIVE_FINDING_STATUSES.has(f.status) &&
      f.workspace_id === workspaceId &&
      (!taskId || !f.task_id || f.task_id === taskId) &&
      (!componentId || !f.component_id || f.component_id === componentId),
  );

  const critical = active.filter((f) => f.severity === "critical");
  const high = active.filter((f) => f.severity === "high");
  const medium = active.filter((f) => f.severity === "medium");
  const low = active.filter((f) => f.severity === "low");

  const blockers = [];
  if (critical.length > 0) {
    blockers.push(`${critical.length} unresolved Critical security finding(s) block Product Owner approval.`);
  }
  if (high.length > 0) {
    blockers.push(`${high.length} unresolved High security finding(s) require remediation or explicit risk acceptance.`);
  }

  return {
    allowed: blockers.length === 0,
    blockers,
    counts: {
      critical: critical.length,
      high: high.length,
      medium: medium.length,
      low: low.length,
    },
  };
}

export function summarizeSecurityStore(store, workspaceId = null) {
  const list = (store?.findings ?? []).filter((f) => !workspaceId || f.workspace_id === workspaceId);
  return {
    critical: list.filter((f) => ACTIVE_FINDING_STATUSES.has(f.status) && f.severity === "critical").length,
    high: list.filter((f) => ACTIVE_FINDING_STATUSES.has(f.status) && f.severity === "high").length,
    medium: list.filter((f) => ACTIVE_FINDING_STATUSES.has(f.status) && f.severity === "medium").length,
    low: list.filter((f) => ACTIVE_FINDING_STATUSES.has(f.status) && f.severity === "low").length,
    resolved: list.filter((f) => f.status === "resolved").length,
    total: list.length,
  };
}
