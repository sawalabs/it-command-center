// MVP 12 — Code Intelligence & Impact Analysis Acceptance Tests (CODE-01 through CODE-12).
import test from "node:test";
import assert from "node:assert/strict";

import {
  createDefaultCodeIntelStore,
  migrateCodeIntelStore,
  indexWorkspaceFiles,
  searchCodeIndex,
  analyzeChangeImpact,
  buildCodeIntelContext,
} from "../mods/itcc/code-intel-service.js";

test("CODE-01..CODE-11: Indexing, incremental skip, symbol/API lookup, impact analysis, secret exclusion & context", () => {
  let store = createDefaultCodeIntelStore();

  const files = [
    { path: "src/auth.js", mtimeMs: 100, content: 'export function verifyJwt(t) { return Boolean(t); }\napp.post("/api/login", () => {});' },
    { path: "src/routes.js", mtimeMs: 100, content: 'import { verifyJwt } from "./auth.js";\nexport function handleReq() { return verifyJwt("x"); }' },
    { path: "tests/auth.test.js", mtimeMs: 100, content: 'import { verifyJwt } from "../src/auth.js";' },
    { path: ".env", mtimeMs: 100, content: "SECRET_KEY=supersecret" },
    { path: "node_modules/pkg/index.js", mtimeMs: 100, content: "module.exports = 1;" },
    { path: "notes.unknownext", mtimeMs: 100, content: "plain text fallback note" },
  ];

  const r1 = indexWorkspaceFiles(store, "ws-1", files);
  assert.equal(r1.index.fileCount, 4); // .env and node_modules excluded
  assert.equal(r1.index.skippedSensitive, 2);
  assert.equal(r1.index.files["notes.unknownext"].parseMode, "text_fallback");
  store = r1.store;

  // Incremental re-index skips unchanged files
  const r2 = indexWorkspaceFiles(store, "ws-1", files);
  assert.equal(r2.updatedCount, 0);

  // Symbol & API endpoint search
  const s = searchCodeIndex(store, "ws-1", "verifyJwt");
  assert.equal(s.symbols.length, 1);
  assert.equal(s.symbols[0].file, "src/auth.js");
  const ep = searchCodeIndex(store, "ws-1", "/api/login");
  assert.equal(ep.endpoints.length, 1);

  // Impact analysis
  const imp = analyzeChangeImpact(store, "ws-1", "src/auth.js");
  assert.equal(imp.ok, true);
  assert.equal(imp.direct_dependents.includes("src/routes.js"), true);
  assert.equal(imp.related_tests.includes("tests/auth.test.js"), true);

  // Workspace isolation
  assert.equal(searchCodeIndex(store, "ws-2", "verifyJwt").symbols.length, 0);

  // Context delivery tracking
  const ctx = buildCodeIntelContext({ store, workspaceId: "ws-1", query: "verifyJwt", targetFile: "src/auth.js" });
  assert.ok(ctx.delivered_files.length >= 1);
  assert.equal(ctx.acknowledged_ids.length, 0);

  // Persistence migration
  const mig = migrateCodeIntelStore(JSON.parse(JSON.stringify(store)));
  assert.equal(mig.indexesByWorkspace["ws-1"].fileCount, 4);
});
