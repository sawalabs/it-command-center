# Recovery Policies & Limits (MVP 9)

## Policy Modes
- `detect_only`: Monitor and record incidents without automated recovery.
- `assisted_recovery`: Propose recovery actions requiring Product Owner approval.
- `automatic_safe_recovery` (default): Automatically execute explicitly allowed low-risk actions; require approval for consequential actions (`restart_agent`, `reassign_task`, `provider_fallback`).

## Policy Hierarchy
Resolved in order: `agent` -> `role` -> `category` -> `workspace` -> `global`.

## Bounded Limits (Defaults)
- `maxRecoveryAttemptsPerIncident`: `3`
- `maxRetriesPerOperation`: `2`
- `retryBackoffMs`: `5000`
- `recoveryCooldownMs`: `15000`
- `maxAgentRestarts`: `2`
- `maxInvestigationDurationMs`: `600000`
- `maxConcurrentRecoveries`: `2`
- `providerFallback.enabled`: `false` (disabled by default)
