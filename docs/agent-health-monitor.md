# Agent Health Monitor (MVP 9)

## Overview
The Agent Health Monitor (`mods/itcc/health-service.js`) separates **Runtime Status**, **Health Status**, and **Task Status**:
- **Runtime Status**: `offline`, `starting`, `idle`, `working`, `awaiting_input`, `completed`, `error`, `unknown`.
- **Health Status**: `healthy`, `warning`, `critical`, `recovering`, `unknown`, `monitoring_disabled`.
- **Task Status**: Managed by Kanban (`backlog`, `todo`, `in_progress`, `in_review`, `awaiting_approval`, `done`, `blocked`, `cancelled`).

## Monitoring Signals & Availability
- Polls live Herdr runtime snapshots (`terminals()`, `agents()`, `panes()`) at a configurable interval (default `5000ms`), throttled in `runHealthMonitorCycle`.
- Tracks per-workspace, per-agent heartbeats (`last_observed_activity`, `last_runtime_update`, `last_progress_report`, `last_successful_sync`, `execution_start_time`, `monitoring_source`, `stall_observations`, `poll_failures`).
- Unavailable signals are reported as `unknown` or `not_supported` and never fabricated.
- **Availability**: Operational while Herdr Desktop is open (including across detached terminals and background workspaces). Does **not** run when Herdr Desktop is closed, after machine restart, or during OS sleep.

## Stall Detection
- Uses `evaluateStallSignal` with operation-specific timeouts (`file_edit`: 120s, `code_review`: 180s, `unit_test`: 240s, `build`: 600s, `android_build`: 900s, `default`: 300s).
- Requires multiple observations (`minStallObservations: 2`) and classifies as `possible_stall` (`confidence: "suspected"`) rather than an automatic confirmed failure.
