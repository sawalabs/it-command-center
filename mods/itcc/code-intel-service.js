// MVP 12 — Code Intelligence, Workspace Indexing, Symbol Graph & Impact Analysis.
// Pure domain logic (unit-tested independently of GPUI/Herdr runtime).

import { redactSensitive } from "./security.js";
import { SCHEMA_VERSION } from "./storage.js";

export const DEFAULT_EXCLUDED_PATTERNS = [
  "node_modules",
  ".git",
  "dist",
  "backups",
  ".env",
  ".pem",
  ".key",
  ".pfx",
  "id_rsa",
  "id_ed25519",
  "credentials",
];

export const LANGUAGE_BY_EXT = {
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".ts": "typescript",
  ".tsx": "tsx",
  ".jsx": "jsx",
  ".py": "python",
  ".java": "java",
  ".kt": "kotlin",
  ".go": "go",
  ".rs": "rust",
  ".html": "html",
  ".css": "css",
  ".json": "json",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".sql": "sql",
  ".md": "markdown",
  ".tex": "latex",
};

export function createDefaultCodeIntelStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    indexesByWorkspace: {}, // wsId -> { status, lastIndexedAt, fileCount, files: { path -> FileEntry }, excluded }
    reports: [],
  };
}

export function migrateCodeIntelStore(raw) {
  const defaults = createDefaultCodeIntelStore();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: raw.updatedAt ?? defaults.updatedAt,
    indexesByWorkspace:
      raw.indexesByWorkspace && typeof raw.indexesByWorkspace === "object"
        ? { ...raw.indexesByWorkspace }
        : {},
    reports: Array.isArray(raw.reports) ? raw.reports.slice(0, 100) : [],
  };
}

export function isSensitiveOrExcludedPath(filePath, extraExclusions = []) {
  const norm = String(filePath ?? "").replace(/\\/g, "/").toLowerCase();
  const patterns = [...DEFAULT_EXCLUDED_PATTERNS, ...(extraExclusions ?? [])];
  return patterns.some((p) => norm.includes(String(p).toLowerCase()));
}

export function detectLanguage(filePath) {
  const m = String(filePath ?? "").toLowerCase().match(/(\.[a-z0-9]+)$/);
  return m ? LANGUAGE_BY_EXT[m[1]] ?? "text_fallback" : "text_fallback";
}

export function parseFileSymbols(filePath, content) {
  const lang = detectLanguage(filePath);
  const lines = String(content ?? "").split(/\r?\n/);
  const symbols = [];
  const imports = [];
  const exportsList = [];
  const endpoints = [];

  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    const lineNo = i + 1;

    if (lang === "javascript" || lang === "typescript" || lang === "jsx" || lang === "tsx") {
      const imp = ln.match(/^\s*import\s+[\s\S]*?from\s+["']([^"']+)["']/);
      if (imp) imports.push(imp[1]);

      const fn = ln.match(/^\s*(?:export\s+(?:async\s+)?)?function\s+([A-Za-z_$][\w$]*)/);
      if (fn) {
        symbols.push({ name: fn[1], kind: "function", line: lineNo, mode: "language_aware" });
        if (/^\s*export\b/.test(ln)) exportsList.push(fn[1]);
      }

      const cls = ln.match(/^\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/);
      if (cls) {
        symbols.push({ name: cls[1], kind: "class", line: lineNo, mode: "language_aware" });
        if (/^\s*export\b/.test(ln)) exportsList.push(cls[1]);
      }

      const cnst = ln.match(/^\s*export\s+(?:const|let)\s+([A-Za-z_$][\w$]*)/);
      if (cnst) {
        symbols.push({ name: cnst[1], kind: "const", line: lineNo, mode: "language_aware" });
        exportsList.push(cnst[1]);
      }

      const ep = ln.match(/\b(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*["']([^"']+)["']/i);
      if (ep) endpoints.push({ method: ep[1].toUpperCase(), path: ep[2], line: lineNo });
    } else if (lang === "python") {
      const imp = ln.match(/^\s*(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.]+))/);
      if (imp) imports.push(imp[1] || imp[2]);
      const fn = ln.match(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/);
      if (fn) symbols.push({ name: fn[1], kind: "function", line: lineNo, mode: "language_aware" });
      const cls = ln.match(/^\s*class\s+([A-Za-z_]\w*)/);
      if (cls) symbols.push({ name: cls[1], kind: "class", line: lineNo, mode: "language_aware" });
      const ep = ln.match(/@(?:app|router)\.(?:route|get|post|put|delete)\s*\(\s*["']([^"']+)["']/i);
      if (ep) endpoints.push({ method: "ROUTE", path: ep[1], line: lineNo });
    } else if (lang === "go" || lang === "rust" || lang === "java" || lang === "kotlin") {
      const fn = ln.match(/\b(?:func|fn|fun)\s+([A-Za-z_]\w*)/);
      if (fn) symbols.push({ name: fn[1], kind: "function", line: lineNo, mode: "language_aware" });
      const cls = ln.match(/\b(?:class|struct|interface|enum)\s+([A-Za-z_]\w*)/);
      if (cls) symbols.push({ name: cls[1], kind: "type", line: lineNo, mode: "language_aware" });
    } else if (lang === "sql") {
      const tbl = ln.match(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_]\w*)/i);
      if (tbl) symbols.push({ name: tbl[1], kind: "table", line: lineNo, mode: "language_aware" });
    }
  }

  return {
    language: lang,
    parseMode: lang === "text_fallback" ? "text_fallback" : "language_aware",
    symbols,
    imports: [...new Set(imports)],
    exports: [...new Set(exportsList)],
    endpoints,
  };
}

/**
 * Incrementally indexes workspace files while respecting exclusions and size limits.
 */
export function indexWorkspaceFiles(
  store,
  workspaceId,
  fileEntries = [],
  { maxFileBytes = 256_000, exclusions = [] } = {},
) {
  const now = new Date().toISOString();
  const prevIdx = store?.indexesByWorkspace?.[workspaceId] ?? {
    status: "idle",
    lastIndexedAt: null,
    fileCount: 0,
    files: {},
  };
  const nextFiles = { ...(prevIdx.files ?? {}) };
  let updatedCount = 0;
  let skippedSensitive = 0;
  let skippedLarge = 0;

  for (const entry of fileEntries) {
    const rel = String(entry.path ?? "").replace(/\\/g, "/");
    if (!rel) continue;
    if (isSensitiveOrExcludedPath(rel, exclusions)) {
      skippedSensitive += 1;
      continue;
    }
    const content = String(entry.content ?? "");
    if (content.length > maxFileBytes) {
      skippedLarge += 1;
      continue;
    }

    const fingerprint = `${entry.mtimeMs ?? ""}:${content.length}`;
    if (nextFiles[rel]?.fingerprint === fingerprint) {
      continue; // Incremental skip unchanged file
    }

    const parsed = parseFileSymbols(rel, content);
    nextFiles[rel] = {
      path: rel,
      fingerprint,
      size: content.length,
      ...parsed,
      previewLines: redactSensitive(content.split(/\r?\n/).slice(0, 120).join("\n")),
      indexedAt: now,
    };
    updatedCount += 1;
  }

  const nextIdx = {
    status: "ready",
    stale: false,
    lastIndexedAt: now,
    fileCount: Object.keys(nextFiles).length,
    updatedCount,
    skippedSensitive,
    skippedLarge,
    files: nextFiles,
  };

  return {
    ok: true,
    updatedCount,
    skippedSensitive,
    index: nextIdx,
    store: {
      ...store,
      updatedAt: now,
      indexesByWorkspace: {
        ...(store?.indexesByWorkspace ?? {}),
        [workspaceId]: nextIdx,
      },
    },
  };
}

export function searchCodeIndex(store, workspaceId, query) {
  const idx = store?.indexesByWorkspace?.[workspaceId];
  if (!idx) return { files: [], symbols: [], endpoints: [], matches: [] };
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) {
    return {
      files: Object.keys(idx.files ?? {}),
      symbols: [],
      endpoints: [],
      matches: [],
    };
  }

  const files = [];
  const symbols = [];
  const endpoints = [];
  const matches = [];

  for (const [p, info] of Object.entries(idx.files ?? {})) {
    if (p.toLowerCase().includes(q)) files.push(p);
    for (const s of info.symbols ?? []) {
      if (s.name.toLowerCase().includes(q)) symbols.push({ file: p, ...s });
    }
    for (const ep of info.endpoints ?? []) {
      if (ep.path.toLowerCase().includes(q)) endpoints.push({ file: p, ...ep });
    }
    if ((info.previewLines ?? "").toLowerCase().includes(q)) {
      matches.push({ file: p, language: info.language, parseMode: info.parseMode });
    }
  }

  return { files, symbols, endpoints, matches };
}

/**
 * Computes direct and transitive reverse dependents and related tests for a target file.
 */
export function analyzeChangeImpact(store, workspaceId, targetFile, { securityFindings = [] } = {}) {
  const idx = store?.indexesByWorkspace?.[workspaceId];
  if (!idx) return { ok: false, error: "Workspace is not indexed yet." };

  const normTarget = String(targetFile ?? "").replace(/\\/g, "/");
  const targetBase = normTarget.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "";
  const allFiles = Object.values(idx.files ?? {});

  const directDependents = [];
  for (const f of allFiles) {
    if (f.path === normTarget) continue;
    const importsTarget = (f.imports ?? []).some(
      (imp) => imp.includes(targetBase) && (normTarget.includes(imp.replace(/^\.\//, "")) || imp.endsWith(targetBase)),
    );
    if (importsTarget) directDependents.push(f.path);
  }

  // Transitive dependents (BFS)
  const transitive = new Set(directDependents);
  const queue = [...directDependents];
  while (queue.length > 0) {
    const cur = queue.shift();
    const curBase = cur.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "";
    for (const f of allFiles) {
      if (f.path === normTarget || transitive.has(f.path)) continue;
      if ((f.imports ?? []).some((imp) => imp.includes(curBase))) {
        transitive.add(f.path);
        queue.push(f.path);
      }
    }
  }

  const relatedTests = allFiles
    .filter((f) => /test|spec/i.test(f.path) && (transitive.has(f.path) || (f.imports ?? []).some((i) => i.includes(targetBase))))
    .map((f) => f.path);

  const affectedEndpoints = idx.files?.[normTarget]?.endpoints ?? [];
  const relatedSecurity = securityFindings.filter((sf) => sf.file === normTarget);

  return {
    ok: true,
    workspace_id: workspaceId,
    target_file: normTarget,
    direct_dependents: directDependents,
    transitive_dependents: [...transitive],
    related_tests: relatedTests,
    affected_endpoints: affectedEndpoints,
    related_security_findings: relatedSecurity.length,
    analysis_mode: idx.files?.[normTarget]?.parseMode ?? "text_fallback",
  };
}

export function buildCodeIntelContext({
  store,
  workspaceId,
  query = "",
  targetFile = null,
  acknowledgedIds = [],
} = {}) {
  const search = query ? searchCodeIndex(store, workspaceId, query) : { files: [], symbols: [], endpoints: [] };
  const impact = targetFile ? analyzeChangeImpact(store, workspaceId, targetFile) : null;
  const availableCount = Object.keys(store?.indexesByWorkspace?.[workspaceId]?.files ?? {}).length;
  const selectedFiles = [...new Set([...(search.files ?? []).slice(0, 6), ...(impact?.direct_dependents ?? []).slice(0, 4)])];

  return {
    available_count: availableCount,
    selected_files: selectedFiles,
    delivered_files: selectedFiles,
    acknowledged_ids: acknowledgedIds,
    symbols: (search.symbols ?? []).slice(0, 8),
    endpoints: (search.endpoints ?? []).slice(0, 6),
    impact,
  };
}
