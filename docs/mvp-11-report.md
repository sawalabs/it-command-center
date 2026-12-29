# MVP 11 — Security & Risk Center Report

## 1. Architecture Changes
- **[security-center-service.js](file:///C:/Users/man/it-command-center/mods/itcc/security-center-service.js)**: Static source code & secret scanning (`scanSourceContent`), finding deduplication & automatic reopen (`recordSecurityFindings`), command risk classification with explicit enforcement scope disclosure (`classifyCommandRisk`), finding lifecycle & verification-gated resolution (`transitionFindingStatus`), explicit risk acceptance (`acceptFindingRisk`), security gates (`evaluateSecurityGate`), and policy inheritance (`resolveEffectiveSecurityPolicy`).
- **[resource-monitor.js](file:///C:/Users/man/it-command-center/mods/itcc/resource-monitor.js)**: Real Windows CPU/RAM/Disk sampling via CIM (`Win32_Processor`, `Win32_OperatingSystem`, `Win32_LogicalDisk`), explicit `Unavailable` reporting for unsupported metrics (GPU, Temperature, Disk I/O), and sustained-duration threshold evaluation (`evaluateResourceThresholds`).
- **[security-view.js](file:///C:/Users/man/it-command-center/mods/itcc/security-view.js)**, **[nav.js](file:///C:/Users/man/it-command-center/mods/itcc/nav.js)**, **[state.js](file:///C:/Users/man/it-command-center/mods/itcc/state.js)**, **[keys.json](file:///C:/Users/man/it-command-center/keys.json)**, **[main.js](file:///C:/Users/man/it-command-center/mods/itcc/main.js)**, **[controller.js](file:///C:/Users/man/it-command-center/mods/itcc/controller.js)**: Added `Security` navigation (`alt-shift-9`), 6-tab Security & Risk Center UI, `security.v1.json` persistence, security gate enforcement before PO acceptance, scheduler resource deferral, and BELL notifications.

## 2. Test Results & Evidence
- `node --test tests/mvp11-security-center.test.mjs tests/mvp10-workflow-scheduler.test.mjs tests/autoskill-e2e-persistence.test.mjs tests/knowledge-extraction-persistence.test.mjs tests/autoskill-pipeline.test.mjs tests/mvp9-health-recovery.test.mjs`: **36 / 36 passed** (0 failed, 0 skipped), including live Windows `collectSystemMetrics` probing CPU & RAM and reporting GPU as `Unavailable`.
- `node --check` passed on all modified/created modules.
- `.\update.ps1` (`herdr-app check`) passed and deployed cleanly.

## 3. Discovered Defects & Applied Fixes
1. `command_injection` rule missed `execSync("ls " + userInput)` where the first operand is a quoted string literal -> updated regex in `CODE_RULES`.
2. `classifyCommandRisk("rm -rf /")` failed trailing `\b` after `/` -> replaced with `(?:\s|$)`.

## 4. Platform Limitations & Unverified Functionality
- **Provider-Direct Commands**: Commands launched directly by provider agents outside ITCC execution wrappers are classified as `provider_post_audit` (observed/audited, not intercepted before execution).
- **Hardware Metrics**: GPU utilization, Disk I/O, and Temperature are reported as `Unavailable` on systems where WMI/CIM does not expose them.
- **Interactive GPUI Click-Through**: Not directly clicked inside the live Herdr Desktop GUI window from this CLI session (verified via `herdr-app check`, `node --check`, `node --test`, and live CIM probe).

## 5. Remaining Risks & Release Readiness Verdict
- **Verdict**: **Ready for MVP 11 review** (all automated gates, security boundaries, secret redaction, and `herdr-app check` passed; awaiting interactive UI review before MVP 12).
