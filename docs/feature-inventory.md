# Complete Feature Inventory (MVP 1–15)

| Feature | Implemented | Automated Tests | Interactive GUI | Persistence |
|---|---|---|---|---|
| Overview, Agents, Dynamic Roles, Config | Yes | Yes | Not verified from CLI | `config.v1.json` |
| Work History, Conversations, Executions, Logs | Yes | Yes | Not verified from CLI | `worklog.v1.json`, `activity.v1.json` |
| Kanban, Task Creation/Assignment/Transitions | Yes | Yes | Not verified from CLI | `tasks.v1.json` |
| MSG, BELL, Inbox, Notifications | Yes | Yes | Not verified from CLI | `messages.v1.json`, `notifications.v1.json` |
| Approvals & Optional Rejection Reason | Yes | Yes | Not verified from CLI | `approvals.v1.json` |
| Workspaces, Components, Memory, Skills | Yes | Yes | Not verified from CLI | `workspaces.v1.json`, `memory.v1.json`, `skills.v1.json` |
| AutoSkill & Automatic Knowledge Extraction | Yes | Yes (16 tests) | Not verified from CLI | `learning.v1.json`, `skills.v1.json`, `memory.v1.json` |
| Health Monitoring & Automated Recovery (MVP 9) | Yes | Yes (8 tests + live `hc`) | Not verified from CLI | `health.v1.json` |
| Workflow Builder, Queue & Scheduler (MVP 10) | Yes | Yes (6 tests) | Not verified from CLI | `workflows.v1.json`, `scheduler.v1.json` |
| Security & Risk Center + Resource Monitor (MVP 11) | Yes | Yes (5 tests + live CIM) | Not verified from CLI | `security.v1.json` |
| Code Intelligence & Impact Analysis (MVP 12) | Yes | Yes (1 suite) | Not verified from CLI | `code-intel.v1.json` |
| Agent Performance & Usage Analytics (MVP 13) | Yes | Yes (1 suite) | Not verified from CLI | `analytics.v1.json` |
| Checkpoints & Recovery Center (MVP 14) | Yes | Yes (1 suite) | Not verified from CLI | `checkpoints.v1.json` |
| Installer, Updater, Backup & Restore | Yes | `update.ps1` + `herdr-app check` | N/A | `install-meta.v1.json` |
