# MVP 9 — Agent Health Monitor & Automated Recovery Report

## Implemented Components
- [health-service.js](file:///C:/Users/man/it-command-center/mods/itcc/health-service.js): Health model, heartbeat tracking, stall evaluation, provider error classification, incident deduplication, workspace health summary.
- [recovery-service.js](file:///C:/Users/man/it-command-center/mods/itcc/recovery-service.js): Policy hierarchy, bounded recovery planning, anti-loop limits/cooldowns, safe restart context bundle.
- [controller.js](file:///C:/Users/man/it-command-center/mods/itcc/controller.js): `health.v1.json` persistence, throttled `runHealthMonitorCycle`, coordinator notifications, Approval Center recovery authorization hook, UI actions.
- [incident-modal.js](file:///C:/Users/man/it-command-center/mods/itcc/incident-modal.js) & [main.js](file:///C:/Users/man/it-command-center/mods/itcc/main.js): Overview Health Summary, Agents health badges/actions, IT Division `Health / Runtime` indicators, Incident Detail & Policy modal.

## Targeted Live Runtime Validation Results
- **Live `hc` Crash Probe (`t1s`)**: Launched a real disposable `pwsh` session via `hc run --bg` (`Start-Sleep -Seconds 2; exit 1`), observed live snapshot (`sessionId: "t1s", status: "unknown"`), observed post-crash snapshot (`sessionId: null, status: "offline"`), verified `detectRuntimeTransitions` (`agent_stopped`), `evaluateAgentHealth` (`critical`), `unexpected_exit` incident creation, and `planRecoveryAction` (`restart_agent`, `requiresApproval: true`).
- **Defects Found & Fixed During Validation**:
  1. `runHealthMonitorCycle` throttling (`5000ms`) could drop crash transitions occurring between poll intervals -> fixed by passing `{ force: emitted.length > 0 }` from `syncRuntimeTransitions`.
  2. `unexpected_exit` previously only fired for `working`/`starting` with an `in_progress` task, missing crashes of `idle`/`unknown` sessions -> fixed to detect any unexpected disappearance of a live session (`prevRt.sessionId && !rt.sessionId && prevRt.status !== "completed"`).
  3. Added `intentionalStops` tracking in `stopRole` so user-initiated `[ STOP ]` does not trigger false `unexpected_exit` incidents.

## Automated Validation Results
Executed `node --test tests/mvp9-health-recovery.test.mjs`:
- **8 / 8 tests passed** (0 failed, 0 skipped) covering Scenarios A–H (Healthy Agent, Unexpected Exit + Deduplication, Evidence-Based Stall Detection, Provider Error Classification, Interrupted Task Recovery Context, Recovery Limits & Cooldown, Workspace Isolation, Approval Protection & Policy Hierarchy).
- Syntax verification (`node --check`) passed on `health-service.js`, `recovery-service.js`, `incident-modal.js`, `controller.js`, and `main.js`.
- Deployment & Herdr mod validation (`.\update.ps1` / `herdr-app check`) passed.

## MVP 10 Readiness
- **Ready for MVP 10 (core health, incident, and bounded recovery)**: Core domain logic, persistence (`health.v1.json`), live `hc` crash detection, approval boundaries, and UI integration are verified and deployed.
- **Known Limitations & Unverified Areas**:
  - **Continuous Background Monitoring**: Monitoring operates while Herdr Desktop is open; it does not run after application closure, machine restart, or OS sleep.
  - **Interactive GPUI Click-Through**: Not directly clicked inside the Herdr Desktop GUI window from this CLI session; verified via `herdr-app check`, `node --check`, `node --test`, and live `hc` runtime probing.
  - **Provider-Specific Signals**: Signals not exposed by a provider's native runtime are reported as `unknown` or `not_supported`.
