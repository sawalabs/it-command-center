# Execution Queue (MVP 10)

Implemented in [scheduler-service.js](file:///C:/Users/man/it-command-center/mods/itcc/scheduler-service.js):
- **Queue States**: `queued`, `ready`, `scheduled`, `waiting_dependency`, `waiting_agent`, `waiting_resource`, `running`, `paused`, `blocked`, `recovering`, `completed`, `failed`, `cancelled`.
- **Priority & Starvation Prevention**: Supports `P0`–`P3` with age-based effective priority boosting (`starvationBoostMs: 120000`) while never bypassing dependencies, security, or mandatory approvals.
- **Persistence & Restart Recovery**: Persisted to `scheduler.v1.json`; `reconcileSchedulerOnRestart` transitions interrupted `running` entries to `recovering` and releases stale locks.
