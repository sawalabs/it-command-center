# Upgrade & Uninstallation Guide

## 1. Upgrading an Existing Installation

1. Download and extract the newer `herdr-it-command-center-v<version>.zip`.
2. Run `update.ps1` from the extracted folder:
   ```powershell
   .\update.ps1
   ```
3. What `update.ps1` does:
   - Detects the currently installed version from `data\itcc\install-meta.v1.json`.
   - Backs up existing `mods\itcc`, `layouts\it-command-center.*`, `keys.json`, and `data\itcc` to `<HerdrHome>\backups\pre-upgrade-<timestamp>\`.
   - Replaces **only** ITCC-owned layouts, mods, and `"layout:it-command-center"` keybindings.
   - Preserves all user workspaces, tasks, memory, skills, history, and unrelated Herdr mods.
   - Runs `herdr-app check` and **automatically rolls back** on validation failure.

---

## 2. Uninstalling IT Command Center

Run `uninstall.ps1`:
```powershell
.\uninstall.ps1
```
- Removes **only** ITCC-owned files (`mods\itcc`, `layouts\it-command-center.json`, `layouts\it-command-center.svg`) and the `"layout:it-command-center"` keybinding section.
- **Preserves** all user data in `data\itcc` by default.
- **Never** uninstalls Herdr Desktop or unrelated mods/layouts.
- To also delete user data (requires explicit confirmation):
  ```powershell
  .\uninstall.ps1 -RemoveData
  ```
