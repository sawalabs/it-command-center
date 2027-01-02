// Deliverable Center Service (QoL-1 Feature 4).
// Collects and verifies actual files produced by agents without fabricating paths/metadata.
// Preserves QA and Product Owner gates; removing registration never deletes actual files.

import { redactSensitive } from "./security.js";

export const DELIVERABLE_CATEGORIES = [
  "Documents",
  "Markdown",
  "PDF",
  "LaTeX",
  "Images",
  "Screenshots",
  "Source code exports",
  "ZIP archives",
  "Installers",
  "Build artifacts",
  "Test reports",
  "Other files",
];

export const DELIVERABLE_STATUSES = {
  DRAFT: "Draft",
  UNDER_REVIEW: "Under Review",
  QA_VERIFIED: "QA Verified",
  PO_ACCEPTED: "Product Owner Accepted",
  SUPERSEDED: "Superseded",
  MISSING_FILE: "Missing File",
  VERIFICATION_STALE: "Verification Stale",
};

const SENSITIVE_PATTERNS = [
  /(^|[\\/])\.env(\.|$)/i,
  /(^|[\\/])\.git([\\/]|$)/i,
  /id_rsa|id_ed25519|\.pem$|\.key$|\.pfx$|\.p12$/i,
  /credentials|secret|token.*\.json$/i,
];

const DEPENDENCY_DIR_RX = /(?:^|\/)(?:node_modules|target|\.venv|venv|vendor)(?:\/|$)/i;
const TEMP_CACHE_RX = /(?:^|\/)(?:scratch|\.cache|tmp)(?:\/|$)|\.(?:tmp|bak|log|cache)$/i;
const ROUTINE_SOURCE_RX =
  /\.(?:js|mjs|cjs|ts|tsx|jsx|py|rs|kt|kts|java|go|c|cpp|cc|h|hpp|css|scss|html|htm|json|yaml|yml|toml|lock)$/i;
const MEANINGFUL_ARTIFACT_RX =
  /(?:\.(?:md|markdown|pdf|tex|bib|docx?|odt|rtf|txt|png|jpe?g|gif|webp|svg|zip|tar\.gz|tgz|7z|rar|apk|aab|exe|msi|dmg|pkg|deb|rpm|whl|jar|patch|diff|junit\.xml)|report[^/]*\.[a-z0-9]+)$/i;

export function isMeaningfulArtifactPath(filePath) {
  const raw = String(filePath ?? "").trim();
  if (!raw) return false;
  if (isSensitiveFilePath(raw)) return false;
  const norm = raw.replace(/\\/g, "/");
  if (DEPENDENCY_DIR_RX.test(norm)) return false;
  if (TEMP_CACHE_RX.test(norm)) return false;
  if (ROUTINE_SOURCE_RX.test(norm) && !/\.junit\.xml$/i.test(norm)) return false;
  return MEANINGFUL_ARTIFACT_RX.test(norm);
}

export function extractArtifactPathsFromReport(text) {
  const raw = String(text ?? "");
  if (!raw.trim()) return [];
  const matches = raw.match(/(?:[a-zA-Z]:[\\/]|(?:\.{1,2}[\\/])?[\w.-]+[\\/])*[\w.-]+\.[a-zA-Z0-9]{1,10}(?:\.gz)?/g) ?? [];
  const seen = new Set();
  const out = [];
  for (const m of matches) {
    const clean = m.replace(/^[`"'([{]+|[`"')\]}.,;:]+$/g, "").trim();
    if (!clean || seen.has(clean)) continue;
    if (!isMeaningfulArtifactPath(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function isSensitiveFilePath(filePath) {
  const p = String(filePath ?? "");
  return SENSITIVE_PATTERNS.some((re) => re.test(p));
}

function normalizePath(p) {
  const raw = String(p ?? "").trim().replace(/\\/g, "/");
  if (!raw) return "";
  const parts = raw.split("/");
  const resolved = [];
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg || seg === ".") {
      if (i === 0 && raw.startsWith("/")) resolved.push("");
      continue;
    }
    if (seg === "..") {
      if (resolved.length > 1 || (resolved.length === 1 && !/^[a-z]:$/i.test(resolved[0]) && resolved[0] !== "")) {
        resolved.pop();
      }
      continue;
    }
    resolved.push(seg);
  }
  return resolved.join("/").replace(/\/+$/, "").toLowerCase();
}

export function resolveWorkspaceFilePath(filePath, workspace = null) {
  const raw = String(filePath ?? "").trim();
  if (!raw) return "";
  if (/^(?:[a-zA-Z]:[\\/]|\\\\|\/\/|\/)/.test(raw)) {
    return raw;
  }
  const baseRaw =
    workspace?.root_dir ||
    (workspace?.components ?? []).find((c) => c?.working_dir)?.working_dir ||
    (workspace?.repositories ?? []).find((r) => r?.repo_root)?.repo_root ||
    "";
  const base = String(baseRaw ?? "").trim().replace(/[\\/]+$/, "");
  if (!base) return raw;
  const sep = base.includes("\\") ? "\\" : "/";
  const rel = raw.replace(/^(?:\.[\\/])+/, "").replace(/[\\/]+/g, sep);
  return rel ? `${base}${sep}${rel}` : base;
}

export function isPathWithinWorkspace(filePath, workspace) {
  if (!filePath) return false;
  if (!workspace) return false;
  const normFile = normalizePath(filePath);
  if (!normFile) return false;
  const roots = [
    workspace.root_dir,
    ...(workspace.components ?? []).map((c) => c.working_dir),
    ...(workspace.repositories ?? []).map((r) => r.repo_root),
  ]
    .map(normalizePath)
    .filter(Boolean);
  if (roots.length === 0) return false;
  return roots.some((root) => normFile === root || normFile.startsWith(`${root}/`));
}

export function inferDeliverableCategory(fileName) {
  const lower = String(fileName ?? "").toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "Markdown";
  if (lower.endsWith(".pdf")) return "PDF";
  if (lower.endsWith(".tex") || lower.endsWith(".bib")) return "LaTeX";
  if (lower.includes("screenshot") && /\.(png|jpe?g|webp)$/.test(lower)) return "Screenshots";
  if (/\.(png|jpe?g|gif|svg|webp|bmp|ico)$/.test(lower)) return "Images";
  if (/\.(zip|tar|gz|7z|rar)$/.test(lower)) return "ZIP archives";
  if (/\.(exe|msi|dmg|pkg|deb|rpm|appimage|apk|aab)$/.test(lower)) return "Installers";
  if (/\.(docx?|odt|rtf|txt)$/.test(lower)) return "Documents";
  if (lower.includes("test") || lower.includes("report") || lower.endsWith(".junit.xml")) return "Test reports";
  if (/\.(js|ts|py|rs|kt|java|go|c|cpp|h|patch|diff)$/.test(lower)) return "Source code exports";
  if (/\.(jar|whl|dll|so|dylib|wasm|bin)$/.test(lower)) return "Build artifacts";
  return "Other files";
}

export function createDefaultDeliverablesStore() {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    deliverables: [],
  };
}

export function migrateDeliverablesStore(raw) {
  const defaults = createDefaultDeliverablesStore();
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.deliverables)) {
    return defaults;
  }
  return {
    schemaVersion: 1,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    deliverables: raw.deliverables.filter((d) => d && typeof d === "object" && d.deliverable_id),
  };
}

export function registerDeliverable(store, input, { statFn, workspace = null } = {}) {
  const base = store ?? createDefaultDeliverablesStore();
  const filePath = resolveWorkspaceFilePath(input?.file_path, workspace);
  if (!filePath) return { ok: false, error: "File path is required.", store: base };
  if (isSensitiveFilePath(filePath)) {
    return { ok: false, error: "Refusing to register sensitive/credential file.", store: base };
  }
  if (workspace && !isPathWithinWorkspace(filePath, workspace)) {
    return { ok: false, error: "File path is outside the active workspace boundaries.", store: base };
  }

  let stat = null;
  if (typeof statFn === "function") {
    try {
      stat = statFn(filePath);
    } catch {
      stat = null;
    }
  }
  if (!stat || stat.exists === false) {
    return { ok: false, error: `File does not exist on disk: ${filePath}`, store: base };
  }

  const fileName = filePath.split(/[\\/]/).pop() || filePath;
  const now = new Date().toISOString();
  const existingSame = (base.deliverables ?? []).filter(
    (d) =>
      d.workspace_id === (input?.workspace_id ?? null) &&
      normalizePath(d.file_path) === normalizePath(filePath) &&
      d.status !== DELIVERABLE_STATUSES.SUPERSEDED,
  );
  const maxVer = existingSame.reduce((m, d) => Math.max(m, Number(d.version) || 1), 0);
  const nextVersion = maxVer + 1;

  const updatedExisting = (base.deliverables ?? []).map((d) =>
    existingSame.some((e) => e.deliverable_id === d.deliverable_id)
      ? { ...d, status: DELIVERABLE_STATUSES.SUPERSEDED, updated_at: now }
      : d,
  );

  const deliverable = {
    deliverable_id: `del-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    workspace_id: input?.workspace_id ?? workspace?.workspace_id ?? null,
    project_id: input?.project_id ?? workspace?.name ?? null,
    component_id: input?.component_id ?? null,
    related_task_id: input?.related_task_id ?? null,
    producing_agent: input?.producing_agent ?? "unknown",
    file_name: fileName,
    file_path: filePath,
    category: DELIVERABLE_CATEGORIES.includes(input?.category)
      ? input.category
      : inferDeliverableCategory(fileName),
    file_size: Number.isFinite(Number(stat.size)) ? Number(stat.size) : 0,
    file_mtime_ms: Number.isFinite(Number(stat.mtimeMs)) ? Number(stat.mtimeMs) : null,
    registered_at: now,
    updated_at: now,
    description: redactSensitive(String(input?.description ?? "").trim()),
    version: nextVersion,
    revision_round: Number.isFinite(Number(input?.revision_round)) ? Math.max(1, Number(input.revision_round)) : 1,
    auto_registered: Boolean(input?.auto_registered),
    qa_verified_by: null,
    qa_verified_at: null,
    qa_evidence: null,
    po_accepted_by: null,
    po_accepted_at: null,
    status: DELIVERABLE_STATUSES.DRAFT,
  };

  return {
    ok: true,
    deliverable,
    store: {
      ...base,
      updatedAt: now,
      deliverables: [deliverable, ...updatedExisting],
    },
  };
}

export function verifyDeliverableFile(store, deliverableId, { statFn } = {}) {
  const base = store ?? createDefaultDeliverablesStore();
  const list = base.deliverables ?? [];
  const idx = list.findIndex((d) => d.deliverable_id === deliverableId);
  if (idx < 0) return { ok: false, error: "Deliverable not found.", store: base };
  const prev = list[idx];
  let stat = null;
  if (typeof statFn === "function") {
    try {
      stat = statFn(prev.file_path);
    } catch {
      stat = null;
    }
  }
  const now = new Date().toISOString();
  let nextStatus = prev.status;
  let nextSize = prev.file_size;
  let nextMtime = prev.file_mtime_ms;

  if (!stat || stat.exists === false) {
    nextStatus = DELIVERABLE_STATUSES.MISSING_FILE;
  } else {
    nextSize = Number.isFinite(Number(stat.size)) ? Number(stat.size) : prev.file_size;
    nextMtime = Number.isFinite(Number(stat.mtimeMs)) ? Number(stat.mtimeMs) : prev.file_mtime_ms;
    const changed =
      (prev.file_mtime_ms !== null && nextMtime !== null && nextMtime !== prev.file_mtime_ms) ||
      nextSize !== prev.file_size;
    if (
      changed &&
      (prev.status === DELIVERABLE_STATUSES.QA_VERIFIED ||
        prev.status === DELIVERABLE_STATUSES.PO_ACCEPTED)
    ) {
      nextStatus = DELIVERABLE_STATUSES.VERIFICATION_STALE;
    } else if (prev.status === DELIVERABLE_STATUSES.MISSING_FILE) {
      nextStatus = DELIVERABLE_STATUSES.DRAFT;
    }
  }

  const next = {
    ...prev,
    file_size: nextSize,
    file_mtime_ms: nextMtime,
    status: nextStatus,
    updated_at: now,
  };
  return {
    ok: true,
    deliverable: next,
    store: {
      ...base,
      updatedAt: now,
      deliverables: list.map((d, i) => (i === idx ? next : d)),
    },
  };
}

const VALID_STATUS_TRANSITIONS = {
  [DELIVERABLE_STATUSES.DRAFT]: new Set([DELIVERABLE_STATUSES.UNDER_REVIEW, DELIVERABLE_STATUSES.SUPERSEDED]),
  [DELIVERABLE_STATUSES.UNDER_REVIEW]: new Set([DELIVERABLE_STATUSES.QA_VERIFIED, DELIVERABLE_STATUSES.DRAFT, DELIVERABLE_STATUSES.SUPERSEDED]),
  [DELIVERABLE_STATUSES.QA_VERIFIED]: new Set([DELIVERABLE_STATUSES.PO_ACCEPTED, DELIVERABLE_STATUSES.VERIFICATION_STALE, DELIVERABLE_STATUSES.UNDER_REVIEW]),
  [DELIVERABLE_STATUSES.PO_ACCEPTED]: new Set([DELIVERABLE_STATUSES.VERIFICATION_STALE, DELIVERABLE_STATUSES.SUPERSEDED]),
  [DELIVERABLE_STATUSES.VERIFICATION_STALE]: new Set([DELIVERABLE_STATUSES.UNDER_REVIEW, DELIVERABLE_STATUSES.DRAFT]),
  [DELIVERABLE_STATUSES.MISSING_FILE]: new Set([DELIVERABLE_STATUSES.DRAFT]),
  [DELIVERABLE_STATUSES.SUPERSEDED]: new Set([]),
};

export function updateDeliverableStatus(store, deliverableId, status, { actor = null, evidence = null } = {}) {
  const base = store ?? createDefaultDeliverablesStore();
  if (!Object.values(DELIVERABLE_STATUSES).includes(status)) {
    return { ok: false, error: `Invalid deliverable status "${status}".`, store: base };
  }
  const list = base.deliverables ?? [];
  const idx = list.findIndex((d) => d.deliverable_id === deliverableId);
  if (idx < 0) return { ok: false, error: "Deliverable not found.", store: base };
  const prev = list[idx];
  if (prev.status !== status) {
    const allowed = VALID_STATUS_TRANSITIONS[prev.status] ?? new Set();
    if (!allowed.has(status)) {
      return {
        ok: false,
        error: `Invalid deliverable transition: ${prev.status} -> ${status}.`,
        store: base,
      };
    }
  }
  const cleanActor = String(actor ?? "").trim();
  const cleanEvidence = String(evidence ?? "").trim();
  if (status === DELIVERABLE_STATUSES.QA_VERIFIED && (!cleanActor || !cleanEvidence)) {
    return {
      ok: false,
      error: "QA Verified status requires QA actor and verification evidence.",
      store: base,
    };
  }
  if (status === DELIVERABLE_STATUSES.PO_ACCEPTED && cleanActor !== "product-owner") {
    return {
      ok: false,
      error: "Product Owner acceptance requires actor 'product-owner'.",
      store: base,
    };
  }
  const now = new Date().toISOString();
  const next = {
    ...prev,
    status,
    updated_at: now,
    ...(status === DELIVERABLE_STATUSES.QA_VERIFIED
      ? {
          qa_verified_by: cleanActor,
          qa_verified_at: now,
          qa_evidence: redactSensitive(cleanEvidence),
        }
      : {}),
    ...(status === DELIVERABLE_STATUSES.PO_ACCEPTED
      ? {
          po_accepted_by: "product-owner",
          po_accepted_at: now,
        }
      : {}),
  };
  return {
    ok: true,
    deliverable: next,
    store: { ...base, updatedAt: now, deliverables: list.map((d, i) => (i === idx ? next : d)) },
  };
}

export function syncDeliverablesForTaskLifecycle(store, task, { event, actor = null, evidence = null } = {}) {
  const base = store ?? createDefaultDeliverablesStore();
  if (!task?.task_id) return { ok: true, updatedCount: 0, store: base };
  const now = new Date().toISOString();
  let updatedCount = 0;

  const nextDeliverables = (base.deliverables ?? []).map((d) => {
    if (d.related_task_id !== task.task_id) return d;
    if (d.status === DELIVERABLE_STATUSES.SUPERSEDED || d.status === DELIVERABLE_STATUSES.MISSING_FILE) return d;

    if (event === "submitted_for_review" && d.status === DELIVERABLE_STATUSES.DRAFT) {
      updatedCount++;
      return { ...d, status: DELIVERABLE_STATUSES.UNDER_REVIEW, updated_at: now };
    }
    if (
      event === "qa_passed" &&
      (d.status === DELIVERABLE_STATUSES.DRAFT || d.status === DELIVERABLE_STATUSES.UNDER_REVIEW)
    ) {
      updatedCount++;
      return {
        ...d,
        status: DELIVERABLE_STATUSES.QA_VERIFIED,
        qa_verified_by: String(actor || task.reviewer || "qa-reviewer"),
        qa_verified_at: now,
        qa_evidence: redactSensitive(String(evidence || task.review_result || "QA passed")),
        updated_at: now,
      };
    }
    if (
      event === "qa_changes_requested" &&
      (d.status === DELIVERABLE_STATUSES.UNDER_REVIEW || d.status === DELIVERABLE_STATUSES.QA_VERIFIED)
    ) {
      updatedCount++;
      return { ...d, status: DELIVERABLE_STATUSES.DRAFT, updated_at: now };
    }
    if (event === "po_accepted" && d.status === DELIVERABLE_STATUSES.QA_VERIFIED) {
      updatedCount++;
      return {
        ...d,
        status: DELIVERABLE_STATUSES.PO_ACCEPTED,
        po_accepted_by: String(actor || "product-owner"),
        po_accepted_at: now,
        updated_at: now,
      };
    }
    return d;
  });

  if (updatedCount === 0) return { ok: true, updatedCount: 0, store: base };
  return {
    ok: true,
    updatedCount,
    store: {
      ...base,
      updatedAt: now,
      deliverables: nextDeliverables,
    },
  };
}

/**
 * Removes registration metadata only. NEVER deletes the actual file on disk.
 */
export function removeDeliverableRegistration(store, deliverableId) {
  const base = store ?? createDefaultDeliverablesStore();
  const list = base.deliverables ?? [];
  if (!list.some((d) => d.deliverable_id === deliverableId)) {
    return { ok: false, error: "Deliverable not found.", store: base };
  }
  return {
    ok: true,
    store: {
      ...base,
      updatedAt: new Date().toISOString(),
      deliverables: list.filter((d) => d.deliverable_id !== deliverableId),
    },
  };
}
