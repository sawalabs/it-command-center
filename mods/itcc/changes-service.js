// MVP 6.1 — Local Changes Attribution, Diff Viewer Helpers, Review Findings,
// Local Checkpoints & Safe Selective Revert Service.
// Operates 100% locally (Git and non-Git components) with zero external hosting dependency.

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";

export const CHANGE_TYPES = ["created", "modified", "deleted", "renamed", "untracked"];
export const ATTRIBUTION_STATES = {
  ATTRIBUTED: "attributed",
  UNATTRIBUTED: "unattributed",
  PRE_EXISTING: "pre_existing",
  SHARED_UNCERTAIN: "shared_uncertain",
};
export const REVIEW_STATUSES = [
  "pending_review",
  "reviewing",
  "approved",
  "changes_requested",
  "blocked",
];
export const FINDING_SEVERITIES = ["low", "medium", "high", "critical"];

const SECRET_FILE_RX = /(^|\/)(\.env(\..+)?|.*\.(pem|key|p12|pfx|jks)|id_rsa|credentials\.json|secrets?\.(json|ya?ml|toml))$/i;
const MAX_DIFF_CHARS = 8000;

let chgSeq = 0;
let findSeq = 0;
let chkSeq = 0;

export function createChangeId(ts = Date.now()) {
  chgSeq = (chgSeq + 1) % 100000;
  return `chg-${ts.toString(36)}-${String(chgSeq).padStart(5, "0")}`;
}

export function createFindingId(ts = Date.now()) {
  findSeq = (findSeq + 1) % 100000;
  return `fnd-${ts.toString(36)}-${String(findSeq).padStart(5, "0")}`;
}

export function createCheckpointId(ts = Date.now()) {
  chkSeq = (chkSeq + 1) % 100000;
  return `chk-${ts.toString(36)}-${String(chkSeq).padStart(5, "0")}`;
}

export function isSensitiveFilePath(filePath) {
  return SECRET_FILE_RX.test(String(filePath ?? "").replace(/\\/g, "/"));
}

export function createDefaultChangesStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    changes: [],
    findings: [],
    checkpoints: [],
    revertLog: [],
  };
}

export function migrateChangesStore(raw) {
  const defaults = createDefaultChangesStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    changes: Array.isArray(raw.changes) ? raw.changes : [],
    findings: Array.isArray(raw.findings) ? raw.findings : [],
    checkpoints: Array.isArray(raw.checkpoints) ? raw.checkpoints : [],
    revertLog: Array.isArray(raw.revertLog) ? raw.revertLog : [],
  };
}

/**
 * Parses `git diff --numstat` into a Map of path -> { additions, deletions, binary }.
 */
export function parseGitNumstat(stdout = "") {
  const map = new Map();
  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const [addRaw, delRaw, filePath] = parts;
    const binary = addRaw === "-" || delRaw === "-";
    map.set(filePath.trim(), {
      additions: binary ? 0 : Number.parseInt(addRaw, 10) || 0,
      deletions: binary ? 0 : Number.parseInt(delRaw, 10) || 0,
      binary,
    });
  }
  return map;
}

/**
 * Converts a Git status entry into a canonical change record.
 */
export function buildChangeRecord(input) {
  const ts = input?.detected_at ?? new Date().toISOString();
  const type = CHANGE_TYPES.includes(input?.change_type) ? input.change_type : "modified";
  return {
    change_id: input?.change_id ?? createChangeId(Date.parse(ts) || Date.now()),
    workspace_id: String(input?.workspace_id ?? "default"),
    component_id: input?.component_id ? String(input.component_id) : null,
    repo_id: input?.repo_id ? String(input.repo_id) : null,
    task_id: input?.task_id ? String(input.task_id) : null,
    agent_id: input?.agent_id ? String(input.agent_id) : null,
    session_id: input?.session_id ? String(input.session_id) : null,
    file_path: String(input?.file_path ?? "").trim(),
    change_type: type,
    additions: Number.isFinite(input?.additions) ? input.additions : null,
    deletions: Number.isFinite(input?.deletions) ? input.deletions : null,
    binary: Boolean(input?.binary),
    attribution: Object.values(ATTRIBUTION_STATES).includes(input?.attribution)
      ? input.attribution
      : ATTRIBUTION_STATES.UNATTRIBUTED,
    review_status: REVIEW_STATUSES.includes(input?.review_status)
      ? input.review_status
      : "pending_review",
    evidence_reference: input?.evidence_reference ? redactSensitive(input.evidence_reference) : null,
    detected_at: ts,
  };
}

/**
 * Evidence-based Change Attribution:
 * Compares baseline file state (captured before agent execution) against final file state.
 * - Pre-existing unchanged dirty files are marked `pre_existing` (NOT attributed to the agent).
 * - Files newly created/modified/deleted during the execution are marked `attributed` (or `shared_uncertain`
 *   when concurrentSessions > 1 on the same repo/working dir).
 */
export function attributeExecutionChanges({
  baselineFiles = [], // [{ path, fingerprint }]
  finalFiles = [], // [{ path, fingerprint, change_type, additions, deletions, binary }]
  workspaceId,
  componentId = null,
  repoId = null,
  taskId = null,
  agentId = null,
  sessionId = null,
  concurrentSessions = 1,
}) {
  const baseMap = new Map(baselineFiles.map((f) => [f.path, f.fingerprint ?? ""]));
  const attributed = [];
  const preExisting = [];

  for (const f of finalFiles) {
    const hadBaseline = baseMap.has(f.path);
    const sameAsBaseline = hadBaseline && baseMap.get(f.path) === (f.fingerprint ?? "");

    if (sameAsBaseline) {
      preExisting.push(
        buildChangeRecord({
          workspace_id: workspaceId,
          component_id: componentId,
          repo_id: repoId,
          file_path: f.path,
          change_type: f.change_type ?? "modified",
          additions: f.additions,
          deletions: f.deletions,
          binary: f.binary,
          attribution: ATTRIBUTION_STATES.PRE_EXISTING,
          evidence_reference: "baseline-preexisting",
        }),
      );
      continue;
    }

    const attribution =
      concurrentSessions > 1
        ? ATTRIBUTION_STATES.SHARED_UNCERTAIN
        : agentId
          ? ATTRIBUTION_STATES.ATTRIBUTED
          : ATTRIBUTION_STATES.UNATTRIBUTED;

    attributed.push(
      buildChangeRecord({
        workspace_id: workspaceId,
        component_id: componentId,
        repo_id: repoId,
        task_id: taskId,
        agent_id: attribution === ATTRIBUTION_STATES.ATTRIBUTED ? agentId : null,
        session_id: attribution === ATTRIBUTION_STATES.ATTRIBUTED ? sessionId : null,
        file_path: f.path,
        change_type: f.change_type ?? "modified",
        additions: f.additions,
        deletions: f.deletions,
        binary: f.binary,
        attribution,
        evidence_reference: sessionId ? `session:${sessionId}` : "git:diff",
      }),
    );
  }

  return { attributed, preExisting, all: [...attributed, ...preExisting] };
}

/**
 * Formats raw unified diff text into structured, redacted, searchable lines
 * with safe handling for binary files and truncation.
 */
export function parseUnifiedDiff(rawDiff = "", { search = "", maxChars = MAX_DIFF_CHARS } = {}) {
  const raw = String(rawDiff ?? "");
  if (!raw.trim()) {
    return { lines: [], binary: false, truncated: false, totalLines: 0 };
  }
  if (/Binary files .* differ|GIT binary patch/i.test(raw)) {
    return {
      lines: [{ kind: "meta", text: "[Binary file changed — diff preview omitted]" }],
      binary: true,
      truncated: false,
      totalLines: 1,
    };
  }

  const truncated = raw.length > maxChars;
  const safeText = redactSensitive(truncated ? raw.slice(0, maxChars) : raw);
  const q = String(search ?? "").trim().toLowerCase();

  const allLines = safeText.split(/\r?\n/).map((line) => {
    let kind = "context";
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git") || line.startsWith("index ")) {
      kind = "meta";
    } else if (line.startsWith("@@")) {
      kind = "hunk";
    } else if (line.startsWith("+")) {
      kind = "added";
    } else if (line.startsWith("-")) {
      kind = "removed";
    }
    return { kind, text: line };
  });

  const filtered = q
    ? allLines.filter((l) => l.kind === "meta" || l.kind === "hunk" || l.text.toLowerCase().includes(q))
    : allLines;

  if (truncated) {
    filtered.push({
      kind: "meta",
      text: `... [TRUNCATED at ${maxChars} chars to preserve terminal readability]`,
    });
  }

  return { lines: filtered, binary: false, truncated, totalLines: allLines.length };
}

// ---------------------------------------------------------------------------
// Structured Review Findings (linked to original task_id, never duplicate cards)
// ---------------------------------------------------------------------------

export function createReviewFinding(store, input) {
  if (!input?.task_id) return { ok: false, error: "Review finding requires a task_id.", store };
  if (!String(input?.description ?? "").trim()) {
    return { ok: false, error: "Finding description is required.", store };
  }
  const finding = {
    finding_id: input.finding_id ?? createFindingId(),
    workspace_id: String(input.workspace_id ?? "default"),
    component_id: input.component_id ? String(input.component_id) : null,
    task_id: String(input.task_id),
    reviewer_id: String(input.reviewer_id ?? "qa-reviewer"),
    file_path: String(input.file_path ?? "").trim(),
    line_ref: input.line_ref ? String(input.line_ref) : null,
    severity: FINDING_SEVERITIES.includes(input.severity) ? input.severity : "medium",
    description: redactSensitive(input.description),
    suggested_change: redactSensitive(input.suggested_change ?? ""),
    evidence: input.evidence ? redactSensitive(input.evidence) : null,
    status: "open",
    created_at: new Date().toISOString(),
    resolved_at: null,
  };
  return {
    ok: true,
    finding,
    store: { ...store, findings: [finding, ...(store?.findings ?? [])] },
  };
}

export function resolveReviewFinding(store, findingId, resolved = true) {
  let found = null;
  const next = (store?.findings ?? []).map((f) => {
    if (f.finding_id !== findingId) return f;
    found = {
      ...f,
      status: resolved ? "resolved" : "open",
      resolved_at: resolved ? new Date().toISOString() : null,
    };
    return found;
  });
  if (!found) return { ok: false, error: `Finding ${findingId} not found.`, store };
  return { ok: true, finding: found, store: { ...store, findings: next } };
}

// ---------------------------------------------------------------------------
// Local Checkpoints & Safe Selective Revert (never resets entire repo)
// ---------------------------------------------------------------------------

/**
 * Creates a non-mutating local checkpoint from file content snapshots (excluding secret files).
 * Does NOT create unexpected Git commits or stashes.
 */
export function createLocalCheckpoint(store, input) {
  const files = Array.isArray(input?.files) ? input.files : [];
  const safeFiles = {};
  const skippedSecrets = [];

  for (const f of files) {
    if (!f?.path) continue;
    if (isSensitiveFilePath(f.path)) {
      skippedSecrets.push(f.path);
      continue;
    }
    safeFiles[f.path] = {
      existed: f.existed !== false,
      content: f.existed === false ? null : redactSensitive(String(f.content ?? "")),
    };
  }

  const checkpoint = {
    checkpoint_id: input?.checkpoint_id ?? createCheckpointId(),
    workspace_id: String(input?.workspace_id ?? "default"),
    component_id: input?.component_id ? String(input.component_id) : null,
    repo_id: input?.repo_id ? String(input.repo_id) : null,
    task_id: input?.task_id ? String(input.task_id) : null,
    owner_id: String(input?.owner_id ?? "product-owner"),
    description: redactSensitive(input?.description ?? "Local recoverable checkpoint"),
    created_at: new Date().toISOString(),
    file_count: Object.keys(safeFiles).length,
    files: safeFiles,
    skipped_secrets: skippedSecrets,
  };

  return {
    ok: true,
    checkpoint,
    store: {
      ...store,
      checkpoints: [checkpoint, ...(store?.checkpoints ?? [])],
    },
  };
}

/**
 * Previews a selective revert against current file contents, detecting any unrelated
 * files and any subsequent modifications that would conflict.
 */
export function previewSelectiveRevert(checkpoint, selectedPaths, currentFilesMap = {}) {
  if (!checkpoint) return { ok: false, error: "Checkpoint not found." };
  const paths = Array.isArray(selectedPaths) ? selectedPaths : Object.keys(checkpoint.files ?? {});
  const toRestore = [];
  const conflicts = [];
  const unchanged = [];

  for (const filePath of paths) {
    const snap = checkpoint.files?.[filePath];
    if (!snap) {
      conflicts.push({ path: filePath, reason: "File not present in checkpoint." });
      continue;
    }
    const cur = currentFilesMap[filePath];
    if (cur?.modifiedByUserAfterCheckpoint) {
      conflicts.push({
        path: filePath,
        reason: "Subsequent unrelated user modification detected; aborting selective restore for this file.",
      });
      continue;
    }
    const curContent = cur?.existed ? cur.content : null;
    if (curContent === snap.content && Boolean(cur?.existed) === Boolean(snap.existed)) {
      unchanged.push(filePath);
      continue;
    }
    toRestore.push({
      path: filePath,
      action: snap.existed ? "restore_content" : "remove_created_file",
      targetContent: snap.content,
    });
  }

  return {
    ok: conflicts.length === 0,
    checkpoint_id: checkpoint.checkpoint_id,
    toRestore,
    unchanged,
    conflicts,
    requiresApproval: true,
  };
}

/**
 * Executes a selective revert ONLY when explicitly approved and conflict-free.
 * Restores ONLY the approved file list via injectable `applyFileFn`, preserving all unrelated files.
 */
export async function executeSelectiveRevert({
  store,
  checkpointId,
  selectedPaths,
  currentFilesMap,
  approved = false,
  applyFileFn,
}) {
  if (!approved) {
    return {
      ok: false,
      requiresApproval: true,
      error: "Explicit user approval is required before executing a revert.",
      store,
    };
  }
  const checkpoint = (store?.checkpoints ?? []).find((c) => c.checkpoint_id === checkpointId);
  if (!checkpoint) return { ok: false, error: `Checkpoint ${checkpointId} not found.`, store };

  const preview = previewSelectiveRevert(checkpoint, selectedPaths, currentFilesMap);
  if (!preview.ok) {
    return {
      ok: false,
      conflicts: preview.conflicts,
      error: `Revert aborted safely due to ${preview.conflicts.length} conflict(s).`,
      store,
    };
  }

  const restored = [];
  for (const item of preview.toRestore) {
    await applyFileFn(item);
    restored.push(item.path);
  }

  const logEntry = {
    revert_id: `rev-${Date.now().toString(36)}`,
    checkpoint_id: checkpointId,
    workspace_id: checkpoint.workspace_id,
    task_id: checkpoint.task_id,
    restored_files: restored,
    executed_at: new Date().toISOString(),
    status: "restored",
  };

  return {
    ok: true,
    restored,
    logEntry,
    store: { ...store, revertLog: [logEntry, ...(store?.revertLog ?? [])] },
  };
}

export function filterChanges(changes, filters = {}) {
  return (changes ?? []).filter((c) => {
    if (filters.workspace_id && filters.workspace_id !== "all" && c.workspace_id !== filters.workspace_id) {
      return false;
    }
    if (filters.component_id && filters.component_id !== "all" && c.component_id !== filters.component_id) {
      return false;
    }
    if (filters.repo_id && filters.repo_id !== "all" && c.repo_id !== filters.repo_id) {
      return false;
    }
    if (filters.task_id && filters.task_id !== "all" && c.task_id !== filters.task_id) {
      return false;
    }
    if (filters.agent_id && filters.agent_id !== "all" && c.agent_id !== filters.agent_id) {
      return false;
    }
    if (filters.session_id && filters.session_id !== "all" && c.session_id !== filters.session_id) {
      return false;
    }
    return true;
  });
}
