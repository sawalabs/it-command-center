# Automated Recovery Engine (MVP 9)

## Supported Recovery Actions
Implemented in `mods/itcc/recovery-service.js` and `mods/itcc/controller.js`:
- **Low-risk automatic actions** (`automatic_safe_recovery`): `refresh_status`, `reconcile_session`, `reconnect_session`, `retry_message`, `restore_context`.
- **Authorization-required actions** (routed through Approval Center): `restart_agent`, `reassign_task`, `provider_fallback`.
- **Clarification / Escalation**: `request_clarification`, `escalate`.

## Safety & Continuity Guarantees
- Never auto-approves native provider permission prompts (`pending_native_permission`).
- Never auto-retries against `auth_failure` or active `rate_limit`.
- Safe agent restart (`buildRecoveryContextBundle`) preserves original `task_id`, acceptance criteria, partial changes, approved workspace memory, and active skills.
- Approving a recovery action in Approval Center never marks a Kanban task `done` and never triggers MVP 7 learning.
