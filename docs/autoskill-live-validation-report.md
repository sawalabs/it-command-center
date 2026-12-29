# AutoSkill Live Runtime Validation Report

## 1. Real Runtime Testing (`hc` Session Probe)
- Executed a real disposable `hc run --bg --keep` session (`t1t`) running PowerShell that printed a verified troubleshooting outcome and exited cleanly.
- **Observed Runtime Behavior**:
  - `hc read t1t` captured the full terminal output (`"Reproduced async race condition in Promise cache; serialized in-flight promises by key; verified with concurrent tests passing."`).
  - `buildRuntimeSnapshot` mapped the live session (`status: "unknown", sessionId: "t1t"`) and after exit mapped it to `offline`.
  - **Gap Found**: For CLI processes that do not emit OSC 7501 `"done"`, `detectRuntimeTransitions` emits `agent_stopped` rather than `agent_completed`, whereas `syncRuntimeTransitions` in `controller.js` only invokes `triggerAutomaticLearningAction` on `agent_completed` and `error_occurred`. Thus, OSC 7501-capable agents (`agy`, `claude`) trigger learning automatically on completion, while plain CLI processes without OSC 7501 do not trigger on `agent_stopped`.

## 2. Learning Context Integrity (`readTerminalSnippet` Truncation)
- Inspected `readTerminalSnippet(sessionId)` in [controller.js](file:///C:/Users/man/it-command-center/mods/itcc/controller.js#L845-L858):
  - Calls `terminalRows(sessionId, 0, 24)` -> `.slice(-12)` (last 12 rows) -> `.slice(0, 600)` (600 chars max).
- **Finding**: Yes, terminal snippet truncation **can** lose earlier problem statements, failed attempts, and full verification output when `task` / `workRecord` is not attached. When a Kanban `task` and `workRecord` are linked, `triggerAutomaticLearningAction` enriches the payload with `task.description`, `task.execution_result`, `task.review_result`, and `task.bug_resolution.root_cause_verified`.

## 3. Defects Found & Fixed During 6-Domain Generalization Testing
1. **`stripSpecificArtifacts` corrupted English words**: `\bt[0-9a-z]{1,4}\b` matched normal words starting with `t` (`to`, `true`, `the`, `test`, `tests`, `types`, `third`) and replaced them with `<ref>`. Fixed to `\bt\d[0-9a-z]{0,3}\b` so only actual session IDs (`t1`, `t1s`, `t12`) are redacted.
2. **Boilerplate dilution collapsed unrelated skills**: `discoverSimilarSkill` compared workflow boilerplate (`"Identify and verify root cause... Apply targeted fix..."`) across skills, causing unrelated domains (async race, DB concurrency, circular dependency, Docker networking, memory leak) to falsely match the CORS skill as `UPDATE_SKILL`. Fixed by filtering `BOILERPLATE_TOKENS` in `tokenize()`.

## 4. Generated `SKILL.md` Contents Across 6 Domains (Verbatim Output)

### Domain 1 — CORS Troubleshooting (Score: 92, `CREATE_SKILL`)
```markdown
---
name: CORS Preflight, Credentials, and Multi-Origin Configuration
slug: cors-preflight-credentials-and-multi-origin-conf
description: Reusable procedure for cors preflight, credentials, and multi-origin configuration.
category: procedure
ownership_scope: workspace
version: 1
roles: []
---

# CORS Preflight, Credentials, and Multi-Origin Configuration

1. Identify and verify root cause: Access to fetch blocked by CORS policy: credentials mode is include while ACAO is *.
2. Apply targeted fix: Echo exact allowlisted origin, set Access-Control-Allow-Credentials: true, Vary: Origin, and respond 204 to OPTIONS with allowed headers.
3. Validate outcome: Verified 204 preflight and 200 POST from localhost:3000 and 403 from untrusted origin.
4. On failure: Isolate failing assertion or side effect before retrying; never bypass checks.

## Expected Outputs
Echo exact allowlisted origin, set Access-Control-Allow-Credentials: true, Vary: Origin, and respond 204 to OPTIONS with allowed headers.

## Validation Criteria
Verified 204 preflight and 200 POST from localhost:3000 and 403 from untrusted origin.
```

### Domain 2 — JavaScript Async Race Condition (Score: 92, `CREATE_SKILL`)
```markdown
---
name: Store in-flight Promise per cache key and clear on settlement so concurr
slug: store-in-flight-promise-per-cache-key-and-clear-
description: Reusable procedure for store in-flight promise per cache key and clear on settlement so concurr.
category: procedure
ownership_scope: workspace
version: 1
roles: []
---

# Store in-flight Promise per cache key and clear on settlement so concurr

1. Identify and verify root cause: Race condition in shared async cache loader under concurrent requests.
2. Apply targeted fix: Store in-flight Promise per cache key and clear on settlement so concurrent callers await the same operation.
3. Validate outcome: Concurrency stress test passed with 1 execution for 20 parallel callers.
4. On failure: Isolate failing assertion or side effect before retrying; never bypass checks.

## Expected Outputs
Store in-flight Promise per cache key and clear on settlement so concurrent callers await the same operation.

## Validation Criteria
Concurrency stress test passed with 1 execution for 20 parallel callers.
```

### Domain 3 — Database Concurrency (Score: 92, `CREATE_SKILL`)
```markdown
---
name: Use optimistic locking with version column check in WHERE clause or SERI
slug: use-optimistic-locking-with-version-column-check
description: Reusable procedure for use optimistic locking with version column check in where clause or seri.
category: procedure
ownership_scope: workspace
version: 1
roles: []
---

# Use optimistic locking with version column check in WHERE clause or SERI

1. Identify and verify root cause: SQLITE_BUSY / lost update under parallel transactions.
2. Apply targeted fix: Use optimistic locking with version column check in WHERE clause or SERIALIZABLE transaction with bounded retry.
3. Validate outcome: Parallel transaction test passed with zero lost updates.
4. On failure: Isolate failing assertion or side effect before retrying; never bypass checks.

## Expected Outputs
Use optimistic locking with version column check in WHERE clause or SERIALIZABLE transaction with bounded retry.

## Validation Criteria
Parallel transaction test passed with zero lost updates.
```

### Domain 4 — Circular Dependency (Score: 92, `CREATE_SKILL`)
```markdown
---
name: Extract shared pure types and helpers into a third leaf module and inver
slug: extract-shared-pure-types-and-helpers-into-a-thi
description: Reusable procedure for extract shared pure types and helpers into a third leaf module and inver.
category: procedure
ownership_scope: workspace
version: 1
roles: []
---

# Extract shared pure types and helpers into a third leaf module and inver

1. Identify and verify root cause: TypeError: imported function is not a function due to circular import.
2. Apply targeted fix: Extract shared pure types and helpers into a third leaf module and invert dependency direction.
3. Validate outcome: Module load and unit tests passed cleanly.
4. On failure: Isolate failing assertion or side effect before retrying; never bypass checks.

## Expected Outputs
Extract shared pure types and helpers into a third leaf module and invert dependency direction.

## Validation Criteria
Module load and unit tests passed cleanly.
```

### Domain 5 — Docker Networking (Score: 94, `CREATE_SKILL`)
```markdown
---
name: Attach both services to a user-defined Docker bridge network and connect
slug: attach-both-services-to-a-user-defined-docker-br
description: Reusable procedure for attach both services to a user-defined docker bridge network and connect.
category: procedure
ownership_scope: workspace
version: 1
roles: []
---

# Attach both services to a user-defined Docker bridge network and connect

1. Identify and verify root cause: ECONNREFUSED 127.0.0.1:5432 inside container.
2. Apply targeted fix: Attach both services to a user-defined Docker bridge network and connect using the service DNS name.
3. Validate outcome: Container healthcheck and DB connection test passed.
4. On failure: Isolate failing assertion or side effect before retrying; never bypass checks.

## Expected Outputs
Attach both services to a user-defined Docker bridge network and connect using the service DNS name.

## Validation Criteria
Container healthcheck and DB connection test passed.
```

### Domain 6 — Resource Cleanup & Memory Leak (Score: 92, `CREATE_SKILL`)
```markdown
---
name: Register cleanup disposers in finally/drop lifecycle and remove listener
slug: register-cleanup-disposers-in-finally-drop-lifec
description: Reusable procedure for register cleanup disposers in finally/drop lifecycle and remove listener.
category: procedure
ownership_scope: workspace
version: 1
roles: []
---

# Register cleanup disposers in finally/drop lifecycle and remove listener

1. Identify and verify root cause: MaxListenersExceededWarning and growing RSS heap.
2. Apply targeted fix: Register cleanup disposers in finally/drop lifecycle and remove listeners on teardown.
3. Validate outcome: 1000-cycle leak test showed stable heap and 0 remaining listeners.
4. On failure: Isolate failing assertion or side effect before retrying; never bypass checks.

## Expected Outputs
Register cleanup disposers in finally/drop lifecycle and remove listeners on teardown.

## Validation Criteria
1000-cycle leak test showed stable heap and 0 remaining listeners.
```

## 5. Session Termination & Regex Generalization Assessment
- **Session Termination**: Because `triggerAutomaticLearningAction` executes inside the Herdr Desktop host process (not inside the agent's child terminal), agent session termination does **not** cancel an in-flight learning job. During stages 1–3 (extraction, evaluation, generation), no disk write occurs; at stage 4 (persistence), `saveSkills` retries up to 3 times and records `LEARNING_FAILED` on failure. Pending unstarted jobs are not queued across Herdr Desktop app closure.
- **Regex Generalization Limit**: `PROCEDURAL_SIGNAL_RX` is regex-based and therefore limited when encountering novel procedural descriptions that lack any of its ~30 trigger verbs/nouns (unless `task.bug_resolution.root_cause_verified` is present). Additionally, auto-derived titles without `task.title` are sliced at 72 chars and can truncate mid-word (seen in Domains 2–6).
- **Regression Suite**: `node --test tests/autoskill-e2e-persistence.test.mjs tests/knowledge-extraction-persistence.test.mjs tests/autoskill-pipeline.test.mjs tests/mvp9-health-recovery.test.mjs` — **25 / 25 passed**, and `.\update.ps1` (`herdr-app check`) passed.
