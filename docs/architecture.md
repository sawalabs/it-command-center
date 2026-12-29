# Architecture — Herdr IT Command Center (MVP 4)

## Overview

`herdr-it-command-center` separates window layout (`layouts/it-command-center.json`), UI rendering (`mods/itcc/main.js`, `detail.js`, `kanban.js`, `task-detail.js`, `team-modal.js`, `inbox-view.js`, `notifications-view.js`, `approvals-view.js`, `history-views.js`, `ui.js`), Herdr runtime/storage adapters (`controller.js`, `runtime.js`, `storage.js`, `providers.js`), and pure domain logic (`roles.js`, `team-service.js`, `orchestrator.js`, `comms.js`, `message-service.js`, `notification-service.js`, `approval-service.js`, `workflow.js`, `task-repository.js`, `task-service.js`, `work-history.js`, `collector.js`, `activity.js`, `security.js`, `state.js`).

## Layout Tree

```text
root (column, 8px padding/gap, #1c1e1d bg, JetBrains Mono 13px)
├── topbar (block, 44px)                      -> mod: itcc { part: "topbar" }
└── body (row, weight 1, 8px gap)
    ├── left-sidebar (block, 184px)           -> mod: itcc { part: "sidebar" }
    ├── center-column (column, w: 1, resizable divider)
    │   ├── main-module (block, w: 1)         -> mod: itcc { part: "main" }
    │   └── terminal-box (column, 250px, 1px #525951 border)
    │       ├── term-tabs (block, 36px)       -> mod: itcc { part: "term-tabs" }
    │       └── live-terminal (block, w: 1)   -> { tab: "active" } (native Herdr terminal)
    └── right-sidebar (block, 276px)          -> mod: itcc { part: "right" }
```

## Module Responsibilities (`mods/itcc/`)

| Module | Responsibility |
|---|---|
| `security.js` | Secret redaction (`redactSensitive`, `redactObject`), env sanitization, config validation, consequential-action approval policy |
| `roles.js` | 5 default role definitions (`tech-leader`, `programmer`, `qa-reviewer`, `devops`, `cicd-engineer`) |
| `providers.js` | Provider adapters (`agy`, `claude`, `codex`, `gemini`, `opencode`, `custom`), argv builder, PATH availability probe |
| `storage.js` | `LocalStore` atomic versioned JSON persistence under `<appHome>/data/itcc/*.v1.json` with schema migration |
| `activity.js` | 21 activity types, deduplication, configurable retention, evidence typing, multi-dimensional filters |
| `comms.js` | 9 inter-agent message types, loop/duplicate prevention, `hc send` wire delivery |
| `runtime.js` | Live Herdr `terminals()`/`agents()`/`panes()` -> 8-status mapping, transition detection, `hc` start/stop/focus lifecycle |
| `orchestrator.js` | Structured tasks, dependency gating, file-overlap/worktree protection, anti-recursion, timeouts, cancellation, approval gates |
| `workflow.js` | Kanban workflow state machine, circular dependency guard, start/completion gates |
| `task-repository.js` | Adapter-based `LocalTaskRepository` over `LocalStore` (`tasks.v1.json`) |
| `task-service.js` | Pure task CRUD, Tech Leader breakdown, review & approval outcomes, filtering |
| `kanban.js` | Persistent 6-column retro Kanban board UI with search, filters, and sync |
| `task-detail.js` | Create Task modal and Task Detail dialog (workflow controls, subtasks, Work History) |
| `work-history.js` / `collector.js` / `history-views.js` | 4-category Work/Conversation/Execution/Runtime history & real evidence collector |
| `message-service.js` | Threaded Inbox persistence (`messages.v1.json`), delivery/retry/cancel guards, active-approval-prompt protection |
| `notification-service.js` | Real runtime/workflow notifications (`notifications.v1.json`), 30s deduplication, configurable preferences |
| `approval-service.js` | Central Approval System (`approvals.v1.json`), 3-layer governance, action fingerprinting, anti-replay/expiry/restart reconciliation |
| `inbox-view.js` / `notifications-view.js` / `approvals-view.js` | Soft Retro Terminal UI views for Inbox, Notification Center overlay, and Approval Center |
| `team-service.js` / `team-modal.js` | Dynamic project-specific IT Division team management |
| `health-service.js` / `recovery-service.js` / `incident-modal.js` | MVP 9 Agent Health Monitor, incident deduplication, bounded recovery engine, and Incident Detail modal |
| `workflow-service.js` / `scheduler-service.js` / `workflow-modal.js` | MVP 10 Dynamic Workflow Builder, graph validator, persistent execution queue, concurrency/locks, and scheduler |
| `security-center-service.js` / `resource-monitor.js` / `security-view.js` | MVP 11 Security & Risk Center, static/secret scanner, command risk audit, security gates, and system resource monitor |
| `code-intel-service.js` / `code-intel-modal.js` | MVP 12 Code Intelligence, incremental indexing, symbol search, and impact analysis |
| `analytics-service.js` / `analytics-modal.js` | MVP 13 Agent Performance, Task Analytics, Provider Usage, and Knowledge Effectiveness |
| `checkpoint-service.js` / `recovery-modal.js` | MVP 14 Task Checkpoints, non-destructive restore preview, agent handoff, and restart reconciliation |
| `controller.js` | Bridges `LocalStore`, Herdr `shared()` reactive state, runtime sync, and UI actions |
| `detail.js` | Agent Detail View overlay (`OVERVIEW`, `ACTIVITY HISTORY`, `CONFIGURATION`) |
| `main.js` | Dispatches layout parts (`topbar`, `sidebar`, `main`, `term-tabs`, `right`, `detail`) and observes live runtime transitions |
| `ui.js` | Reusable Soft Retro Terminal primitives (0px square corners, muted palette, pixel avatars, evidence badges) |
| `state.js` | Pure navigation & selector helpers |
| `mock.js` | Static mock data for views deferred to MVPs 3–5 |

## Local Persistence Files (Not Committed to Repo)

Stored in `<appHome>/data/itcc/`:
- `config.v1.json` — Project-specific dynamic team configurations and retention settings.
- `tasks.v1.json` — Persistent Kanban tasks, subtasks, dependencies, review/approval state, and execution records.
- `messages.v1.json` — Persistent threaded Inbox messages and archived thread state.
- `notifications.v1.json` — Deduplicated notifications and user notification preferences.
- `approvals.v1.json` — Central approval requests, decisions, feedback, and execution outcomes.
- `worklog.v1.json` — Meaningful Work History, Conversation History, and Execution History.
- `activity.v1.json` — Persistent redacted runtime activity log.
- `health.v1.json` — Agent heartbeats, active/historical incidents, recovery logs, and recovery policies.
- `workflows.v1.json` — Versioned workflow templates and workspace/component workflows.
- `scheduler.v1.json` — Persistent execution queue, workflow execution instances, and logical execution locks.
- `security.v1.json` — Security findings, command audit log, scan summaries, policies, and risk history.
- `code-intel.v1.json` — Workspace code indexes and impact analysis reports.
- `analytics.v1.json` — Deduplicated analytics and provider usage telemetry events.
- `checkpoints.v1.json` — Task checkpoints and agent handoff records.
- `orchestration.v1.json` — Legacy/auxiliary orchestration records.
