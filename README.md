# Herdr IT Command Center (`herdr-it-command-center`)

**Version:** `0.3.0` | **Target Platform:** Windows 10/11 + Herdr Desktop `>= 0.1.20` (`herdr-app 0.1.21`, `hc 0.1.23`)

A local-first, Soft Retro Terminal AI Software Development Management Platform built as a portable Herdr Desktop layout & JavaScript mod extension.

![Herdr IT Command Center Preview](preview.png)

---

## What's New in v0.3.0 (QoL-1 & QoL-2)

### Quality of Life Update 1 (QoL-1)
- **Command Palette (`Ctrl+K` / `[CTRL+K]`):** Fast fuzzy, case-insensitive search across 10 categories (Pages, Agents, Workspaces, Components, Tasks, Approvals, Notes, Deliverables, Presets, Actions) with cross-workspace badges and keyboard navigation.
- **Agent Presets:** Starter presets (Web, Android, Fullstack, Reverse Engineering), custom preset CRUD, Save Current Team as Preset (strips secrets/cwd/session IDs), JSON import/export, and non-destructive workspace-aware `<workspace>-<agent-name>` application.
- **Scratchpad:** Dedicated `WORKSPACE` nav view for plain-text/Markdown notes with Markdown preview, autosave, scope isolation (`workspace`, `global_private`, `component`, `task`), tags, pin, archive, explicit agent share, and Note-to-Kanban-Task conversion.
- **Agent Consultation:** Advisory-only consultation lifecycle (`Requested -> Accepted -> Investigating -> Answered -> Closed`) routed via `hc send` (or honest offline queueing) with configurable depth, attempt, timeout, and context limits.
- **Deliverable Center:** `WORKSPACE` nav view with real file `stat` verification (`size`/`mtimeMs`), workspace boundary checks, version history, `Verification Stale` & `Missing File` detection, and safe registration removal (never deletes files on disk).
- **Task Watchdog:** Advisory-only scope deviation and repeated error/retry detection using real observable evidence, exempting legitimate QA activity and pending native approvals.
- **Agent ID Sync Fix:** Cross-workspace role copying cleanly strips source workspace prefixes and enforces the 48-character ID limit.

### Quality of Life Update 2 (QoL-2 — Execution Efficiency & Fast Orchestration)
- **Execution Modes (`FAST` / `STANDARD` / `STRICT`):** Configurable in Settings with automatic scope-based recommendation; security-sensitive tasks always enforce security gates and comprehensive validation even if `FAST` is selected.
- **Event-Driven Adaptive Polling & Deduplication:** Adaptive backoff (`2000ms` active → up to `15000ms` idle) with 15s transition deduplication.
- **Immediate Stage Handoff & Parallel Lock Safety:** Automatic QA stage handoff on verified completion with duplicate-dispatch guards and non-conflicting parallel task partitioning.
- **Concise Structured Comms & Smart Context:** Compact `[TASK_ASSIGNMENT]` / `[RESULT_REPORT]` / `[REVIEW_REPORT]` wire headers and 2,500-char task-scoped context filtering.
- **Healthy Session Reuse & Proportional Validation:** Reuses healthy same-workspace sessions without cross-workspace leakage and selects targeted tests for low-risk changes.
- **Detailed Orchestration Analytics:** Tracks total/implementation duration (`measured` vs `estimated`), coordination overhead, queue waiting, QA duration, permission waiting, PO approval waiting, and inter-agent message counts.

---

## Screenshots

### Main Workspace & Command Palette (`Ctrl+K`)
![Main Workspace](docs/screenshots/qol1-main.png)
![Command Palette](docs/screenshots/qol1-command-palette.png)

### Scratchpad & Deliverable Center
![Scratchpad](docs/screenshots/qol1-scratchpad.png)
![Deliverable Center](docs/screenshots/qol1-deliverables.png)

### Execution Efficiency Settings & Detailed Analytics (QoL-2)
![Execution Efficiency Settings](docs/screenshots/qol2-settings.png)
![Orchestration Analytics](docs/screenshots/qol2-analytics.png)

### Darcula Theme
![Darcula Theme](docs/screenshots/qol1-darcula.png)

---

## Quick Start (Portable ZIP Installation)

1. Extract `herdr-it-command-center-v0.3.0.zip` to any folder on your Windows laptop.
2. Run the installer in PowerShell:
   ```powershell
   .\install.ps1
   ```
3. Open **Herdr Desktop** and switch layout (`Ctrl+Shift+P` → **Switch to IT Command Center**, or `herdr-app do layout.switch --name it-command-center`).
4. Open **Workspaces** → **`[ + CREATE WORKSPACE ]`** to configure your first project and IT Division.

---

## Included Scripts & Documentation

- `install.ps1` — Fresh portable installer with Herdr version check, config backup, safe `keys.json` merge, empty initial stores, and `herdr-app check` validation ([docs/installation.md](docs/installation.md)).
- `update.ps1` — Safe upgrader preserving user data and unrelated Herdr mods, with automatic rollback on failure ([docs/upgrade.md](docs/upgrade.md)).
- `uninstall.ps1` — Cleanly removes ITCC-owned files and keybindings while preserving user data by default ([docs/upgrade.md](docs/upgrade.md)).
- `backup.ps1` / `restore.ps1` — Secret-free, SHA-256 verified backup and cross-laptop restore with project directory remapping ([docs/backup-and-restore.md](docs/backup-and-restore.md)).
- [docs/qol-1-report.md](docs/qol-1-report.md) — QoL Update 1 implementation, verification, and platform boundaries report.
- [docs/orchestration-performance-report.md](docs/orchestration-performance-report.md) — QoL Update 2 before/after performance benchmarks and scenario matrix.
- [docs/troubleshooting.md](docs/troubleshooting.md) — Common issues and recovery steps.
- [docs/release-readiness.md](docs/release-readiness.md) — Full validation & platform boundaries.

---

## Keyboard Shortcuts (`layout:it-command-center`)

| Shortcut | Action / View |
|---|---|
| `Ctrl+K` | Command Palette |
| `Alt+Shift+1` | Overview |
| `Alt+Shift+3` | Agents |
| `Alt+Shift+4` | Kanban |
| `Alt+Shift+5` | Inbox |
| `Alt+Shift+6` | Approvals |
| `Alt+Shift+8` | Memory & Skills |
| `Alt+Shift+9` | Security & Risk Center |
| `Alt+Shift+0` | Settings |
