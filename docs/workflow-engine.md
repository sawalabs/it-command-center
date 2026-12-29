# Workflow Execution Engine (MVP 10)

Implemented in [scheduler-service.js](file:///C:/Users/man/it-command-center/mods/itcc/scheduler-service.js):
- **Execution Instances**: `createWorkflowExecutionInstance` pins exact `workflow_id` and `workflow_version` at task start so template edits never silently alter running tasks.
- **Sequential & Parallel Stages**: Enqueues stages with unmet dependencies as `waiting_dependency`; parallel read-only stages (`code_review`, `security_review`, `documentation`) can become `ready` concurrently once prerequisites complete.
- **Conditional Stages**: `evaluateStageCondition` uses structured predicates (`eq`, `neq`, `contains_any`, `truthy`) without arbitrary script evaluation, recording inclusion/skip reasons.
- **Review & Revision Loops**: `completeStageExecution` with `changes_requested` resets implementation and review stages on the same original `task_id` without creating duplicate Kanban cards.
