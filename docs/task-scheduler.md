# Task Scheduler (MVP 10)

Implemented in [scheduler-service.js](file:///C:/Users/man/it-command-center/mods/itcc/scheduler-service.js) and [controller.js](file:///C:/Users/man/it-command-center/mods/itcc/controller.js):
- **Modes**: `manual`, `automatic`, `scheduled` (with missed-schedule policies: `run_when_available`, `wait_confirmation`, `skip_occurrence`).
- **Agent Selection & MVP 9 Health Integration**: `selectEligibleAgent` filters by workspace ownership, enabled/non-archived status, capabilities, provider availability, active executions, and excludes agents in `critical` or `recovering` health or `awaiting_input`.
- **Controls**: `toggleSchedulerPausedAction`, `setSchedulerModeAction`, `dispatchSchedulerTickAction`.
- **Availability**: Runs while Herdr Desktop is open; does not execute scheduled jobs while the application or machine is offline.
