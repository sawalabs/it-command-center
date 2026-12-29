# Concurrency Management & Execution Locks (MVP 10)

Implemented in [scheduler-service.js](file:///C:/Users/man/it-command-center/mods/itcc/scheduler-service.js):
- **Multi-Level Limits**: `globalMax` (3), `perWorkspaceMax` (3), `perComponentMax` (2), `perRoleMax` (2), `perAgentSessionMax` (1).
- **Logical Execution Locks**: `canAcquireExecutionLocks` prevents multiple active locks on the same agent session and prevents concurrent write locks on the same `working_dir`, while permitting parallel read-only stages (`analysis`, `code_review`, `security_review`, `documentation`).
- **Note**: Application-level logical locks coordinate ITCC dispatches and are not OS-level filesystem sandboxes.
