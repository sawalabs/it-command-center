# Incident Management (MVP 9)

## Incident Model & Persistence
Incidents are persisted in `<appHome>/data/itcc/health.v1.json` via `LocalStore` and survive application restarts.

Each incident records: `incident_id`, `workspace_id`, `component_id`, `agent_id`, `session_id`, `task_id`, `execution_id`, `category`, `severity`, `detected_at`, `last_observed_at`, `occurrence_count`, `description`, `supporting_evidence` (redacted), `probable_cause`, `confidence` (`suspected` | `confirmed`), `state`, `recovery_attempts`, `restart_attempts`, `recovery_outcome`, `recommended_action`, `assigned_coordinator`, and `resolved_at`.

## Deduplication & Notifications
- `recordOrUpdateIncident` groups recurring observations for the same `(workspace_id, agent_id, category, task_id)` into the active incident, incrementing `occurrence_count` and merging evidence.
- Notification cooldown (`notificationCooldownMs: 60000`) prevents notification storms while immediately escalating `critical` severity changes.
- Significant incidents notify the workspace's configured `primary_coordinator_id` via Inbox and emit Notification Center alerts.
