# Herdr IT Command Center (`herdr-it-command-center`)

**Version:** `0.1.0` | **Target Platform:** Windows 10/11 + Herdr Desktop `>= 0.1.20` (`herdr-app 0.1.21`, `hc 0.1.23`)

A local-first, Soft Retro Terminal AI Software Development Management Platform built as a portable Herdr Desktop layout & JavaScript mod extension.

![Herdr IT Command Center Preview](preview.png)

---

## Quick Start (Portable ZIP Installation)

1. Extract `herdr-it-command-center-v0.1.0.zip` to any folder on your Windows laptop.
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
- [docs/troubleshooting.md](docs/troubleshooting.md) — Common issues and recovery steps.
- [docs/release-readiness.md](docs/release-readiness.md) — Full validation & platform boundaries.

---

## Keyboard Shortcuts (`layout:it-command-center`)

| Shortcut | View |
|---|---|
| `Alt+Shift+1` | Overview |
| `Alt+Shift+2` | Workspaces |
| `Alt+Shift+3` | Agents |
| `Alt+Shift+4` | Kanban |
| `Alt+Shift+5` | Inbox |
| `Alt+Shift+6` | Approvals |
| `Alt+Shift+7` | Changes |
| `Alt+Shift+8` | Memory & Skills |
| `Alt+Shift+9` | Build & Test |
| `Alt+Shift+0` | Settings |
