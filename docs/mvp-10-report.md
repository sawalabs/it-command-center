# MVP 10 — Dynamic Workflow Builder, Task Queue & Intelligent Scheduler Report

## Implemented Components
- [workflow-service.js](file:///C:/Users/man/it-command-center/mods/itcc/workflow-service.js): Workflow registry, 5 editable templates, 14 stage types, builder mutations, versioning, graph validator, conditional evaluator, and task resolver.
- [scheduler-service.js](file:///C:/Users/man/it-command-center/mods/itcc/scheduler-service.js): Execution instances, persistent queue, priority/starvation prevention, concurrency limits, logical locks, MVP 9 health-aware agent selection, and restart reconciliation.
- [workflow-modal.js](file:///C:/Users/man/it-command-center/mods/itcc/workflow-modal.js), [controller.js](file:///C:/Users/man/it-command-center/mods/itcc/controller.js), [main.js](file:///C:/Users/man/it-command-center/mods/itcc/main.js): Persistence (`workflows.v1.json`, `scheduler.v1.json`), Overview `[ WORKFLOWS & QUEUE ]` entry, structured Workflow Builder & Execution Queue modal.

## Validation Results
- **MVP 9 Preflight**: `node --test tests/mvp9-health-recovery.test.mjs` — **8 / 8 passed**.
- **Full Regression & MVP 10 Suite**: `node --test tests/mvp10-workflow-scheduler.test.mjs tests/autoskill-e2e-persistence.test.mjs tests/knowledge-extraction-persistence.test.mjs tests/autoskill-pipeline.test.mjs tests/mvp9-health-recovery.test.mjs` — **31 / 31 passed** (covering Scenarios A–H).
- **Herdr Check & Deploy**: `.\update.ps1` (`herdr-app check`) passed.

## Known Limitations
- Interactive GPUI click-through inside the running Herdr Desktop window was not directly exercised from this CLI session (verified via `herdr-app check`, `node --check`, and `node --test`).
- Scheduled execution runs only while Herdr Desktop is open (no OS background daemon).
