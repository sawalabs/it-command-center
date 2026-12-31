# Unified Approval Center & Smart Permission Queue — Implementation & Verification Report

## 1. Executive Summary

Implemented the **Unified Approval Center & Smart Permission Queue** for `herdr-it-command-center` while preserving all existing MVP 1–15 functionality and both themes (`Slate Terminal` and `Darcula`).

- **Automated Verification**: `63/63` Node unit/integration tests pass (`tests/*.test.mjs`, including 5 new suites in `tests/unified-approval.test.mjs`).
- **Mod Validation**: `herdr-app check D:\herdr\it-command-center\mods\itcc` passed with `0` errors.
- **Live Window Verification**: `herdr-app do itcc.nav-approvals` succeeded (`{"ok": true}`), `herdr-app status` reported `"errors": []`, and before/after screenshots were captured (`docs/ui-approval-before.png`, `docs/ui-approval-after.png`).

---

## 2. Runtime & Provider Capability Matrix

Investigated via `hc schema`, `hc --help`, `agy --help`, `where.exe`, and `mods/itcc/` inspection:

| Provider / Layer | Permission Detection | Exact Command Extraction | Programmatic Approval | Programmatic Rejection | Resolution Detection | Terminal Focusing |
|---|---|---|---|---|---|---|
| **Antigravity CLI (`agy`)** | `osc_7501_and_terminal` (`status: "blocked"`) | `terminal_text_best_effort` (`terminalRows` / `hc read`) | **No** (`false`) | **No** (`false`) | `osc_7501_and_terminal` | **Yes** (`pane.focus` / `tab.select` / `space.select` / `terminal.keep`) |
| **Claude Code (`claude`)** | `terminal_text` | `terminal_text_best_effort` | **No** (`false`) | **No** (`false`) | `terminal_text` | **Yes** |
| **OpenAI Codex CLI (`codex`)** | `terminal_text` | `terminal_text_best_effort` | **No** (`false`) | **No** (`false`) | `terminal_text` | **Yes** |
| **Gemini CLI (`gemini`)** | `terminal_text` | `terminal_text_best_effort` | **No** (`false`) | **No** (`false`) | `terminal_text` | **Yes** |
| **OpenCode (`opencode`)** | `terminal_text` | `terminal_text_best_effort` | **No** (`false`) | **No** (`false`) | `terminal_text` | **Yes** |
| **Custom CLI (`custom`)** | `terminal_text` | `terminal_text_best_effort` | **No** (`false`) | **No** (`false`) | `terminal_text` | **Yes** |
| **ITCC Internal (`itcc_internal`)** | `native_store` | `exact` | **Yes** (`true`) | **Yes** (`true`) | `direct` | N/A (`false`) |

### Key Findings
- **Direct Approval Availability**: `hc` OpenRPC schema exposes `terminal.list`, `terminal.read`, `terminal.send`, `terminal.keys`, and `events.subscribe`, but **no** structured `terminal.approve` / `terminal.reject` RPC bound to a request ID.
- **Fallback Behavior**: For all CLI providers (`provider_permission`), ITCC **never** injects `Enter`, numeric selections, or simulated keystrokes. Instead, it presents `[ REVIEW ]` and `[ FOCUS TERMINAL ]` so the Product Owner responds natively in the provider's terminal, and then verifies resolution via `verifyNativeTerminalResolution()` (checking OSC 7501 state transition + prompt disappearance, or marking `resolution_unknown` if unverifiable).
- **ITCC Internal Approvals**: Platform Workflow, Product Owner Task Acceptance, Security Approval, and Agent Recovery approvals are managed directly by ITCC and support direct `[ APPROVE ]`, `[ REJECT ]`, and `[ REQ CHANGES ]`.

---

## 3. Implemented Components

1. **Provider Capability Matrix (`mods/itcc/providers.js`)**: `PROVIDER_CAPABILITY_MATRIX` and `getProviderCapabilities()`.
2. **Unified Approval Registry & Detection (`mods/itcc/approval-service.js`)**:
   - Full registry schema (`approval_id`, `workspace_id`, `component_id`, `requesting_agent_id`, `agent_role`, `provider`, `session_id`, `task_id`, `request_type`, `requested_operation`, `command_arguments`, `working_directory`, `created_at`, `risk_level`, `risk_reason`, `detection_confidence`, `status`, `resolution_evidence`, `skip_count`, `skipped_at`) with `Unknown` / `Unavailable` defaults.
   - `detectPendingTerminalRequest()` separating `command_execution`, `file_modification`, `workspace_trust`, `clarification_request` (routed to Inbox, not Approval Queue), and `unknown_input`.
   - `classifyApprovalRisk()` reusing `classifyCommandRisk()` from `security-center-service.js` to inspect arguments, working directory, and workspace boundaries.
   - `verifyNativeTerminalResolution()`, `skipApprovalRequest()`, `sortApprovalsForQueue()`, `supportsDirectApproval()`, and `reconcileInterruptedApprovals()`.
3. **Runtime Sync, Resolution Verification & Focus Restoration (`mods/itcc/controller.js`)**:
   - `verifyPendingProviderApprovals()` checks live `terminals()` and screen text during runtime sync, updates approval status, resolves notifications (`resolveApprovalNotifications()`), logs to Work History, and advances Auto Focus Next when active.
   - `captureTerminalFocusContext()`, `restoreTerminalFocusContext()`, `focusApprovalTerminalAction()`, `skipCentralApprovalAction()`.
4. **Global Button, Quick Approval Sidebar, Indicators & Settings (`mods/itcc/main.js`, `mods/itcc/ui.js`, `mods/itcc/task-detail.js`)**:
   - Top nav `[APPROVAL N]` button between `[BELL N]` and `[+ TASK]`.
   - Right-side `APPROVAL QUEUE (N)` sidebar showing up to 3 sorted items, waiting duration, risk, `[ REVIEW ]` / `[ FOCUS ]` (or `[ APPROVE ]` / `[ REJECT ]` when directly supported), `[ REVIEW ALL REQUESTS ]`, and compact empty state.
   - Muted amber `!N` indicators in IT Division, Agents view, Terminal Tabs, and Kanban task details.
   - Settings -> `APPROVAL & QUEUE SETTINGS` (`Auto Focus Next`, `Restore Terminal`, `Approval Sound`, `Show Pending Count`, `Queue Sort`, `All Workspaces`, and shortcut summary).
   - `keys.json` updated with `alt-shift-r` (`itcc.start-sequential-review`).
5. **Approval Center & Sequential Review Mode (`mods/itcc/approvals-view.js`)**:
   - Tabs: `All`, `Permissions`, `Product Acceptance`, `Security`, `Recovery`, `History`.
   - Filters: `Ws`, `Agent`, `Prov`, `Type`, `Risk`, `Status`, `Wait`.
   - Expandable long command display (`[ EXPAND FULL ]` / `[ COLLAPSE ]`).
   - Sequential Review Mode (`REVIEW REQUEST X OF N`) with `[ PREVIOUS ]`, `[ SKIP ]`, `[ NEXT ]`, `[ FOCUS TERMINAL ]`, `[ EXIT QUEUE ]`, and automatic view/terminal restoration on completion.
6. **Health Monitor & Notification Integration (`mods/itcc/health-service.js`, `mods/itcc/notification-service.js`)**:
   - `evaluateStallSignal()` treats `awaiting_input` / `hasPendingApproval` as `awaitingApproval: true` (never misclassified as stalled, no repeated clarification spam).
   - `resolveApprovalNotifications()` marks approval notifications read and appends resolution status.

---

## 4. Runtime & Test Evidence

### Automated Tests (`node --test tests/*.test.mjs`)
- **Total**: `63` tests, `63` passed, `0` failed.
- Covered Scenarios A–K:
  - Single & multi-agent permission detection, sequential queue sorting, skip, and Auto Focus Next restoration.
  - Rejection flow (`REJECTED`) and `RESOLUTION_UNKNOWN` when terminal outcome is ambiguous.
  - Agent crash/kill (`EXPIRED`) and command mutation (`EXPIRED`) stale protection.
  - Provider without direct approval (`supportsDirectApproval === false`) using Focus Terminal fallback.
  - Clarification request routed to Inbox rather than command permission queue.
  - Cross-workspace isolation and Product Owner Task Acceptance independence.

### Live `hc` Runtime Verification
- Spawned 3 isolated `hc run --bg` sessions (`apr-test-prog`, `apr-test-qa`, `apr-test-clarif`) under `itcc.workspace=ws-itcc-e2e-validation`.
- Verified `hc read` captured exact prompt strings (`Allow command: npm run build\n[y/N]`, `Allow command: npm test\n[y/N]`, `Which option would you like for the config?`).
- Verified `hc kill` transitioned `apr-test-prog` to `state: finished, reason: killed` for stale-request invalidation, and cleaned up all test sessions.

---

## 5. Discovered Defects, Applied Fixes & Remaining Limitations

- **Defect Found & Fixed**: During `herdr-app check`, `mods/itcc/approval-service.js` had a duplicate `const risk` lexical declaration in `normalizeApprovalRecord()`. Removed the duplicate declaration; `herdr-app check` subsequently passed with exit code `0`.
- **Defect Found & Fixed**: `tests/unified-approval.test.mjs` initially asserted `n2.deduplicated` instead of `n2.duplicate` (the actual property returned by `appendNotification`). Updated assertion; `63/63` tests pass.
- **Remaining Limitations**:
  1. None of the installed CLI providers (`agy`, `claude`, `opencode`) or `hc` expose a programmatic permission-approval RPC; therefore, provider permissions always use the Native Terminal Focus fallback.
  2. Exact command extraction from CLI providers relies on terminal screen text (`terminalRows` / `hc read`), so custom/unformatted prompts fall back to `Unknown` / `Unavailable` rather than guessing.
