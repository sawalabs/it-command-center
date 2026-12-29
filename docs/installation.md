# Installation Guide (Windows)

## 1. System Requirements

- **OS:** Windows 10 / 11 (x64)
- **Herdr Desktop:** `herdr-app >= 0.1.20` (tested on `0.1.21`)
- **Herdr Core:** `hc >= 0.1.20` (tested on `0.1.23`)
- **PowerShell:** `>= 5.1` (built into Windows)
- **Optional Tools:** `git` (for local diff/checkpoints), `node` (for JS/Node Build & Test), and your preferred coding agent CLIs (`agy`, `claude`, `codex`, `opencode`, `gemini`).

> GitHub, Bitbucket, or GitLab authentication is **not** required.

---

## 2. Fresh Installation Steps (Another Windows Laptop)

1. Copy `herdr-it-command-center-v0.1.0.zip` and `herdr-it-command-center-v0.1.0.zip.sha256` to the target laptop.
2. Verify the SHA-256 checksum (optional but recommended):
   ```powershell
   Get-FileHash .\herdr-it-command-center-v0.1.0.zip -Algorithm SHA256
   ```
3. Extract the ZIP to any folder (paths with spaces are supported).
4. Open PowerShell inside the extracted folder and run:
   ```powershell
   .\install.ps1
   ```
   *(No Administrator privileges required. To target a custom Herdr home directory, pass `-HerdrHome "D:\Custom\herdr-app"`.)*

---

## 3. Activating IT Command Center

1. Launch **Herdr Desktop** (`herdr-app`).
2. Switch layout via Command Palette (`Ctrl+Shift+P` → **Switch to IT Command Center**) or CLI:
   ```powershell
   herdr-app do layout.switch --name it-command-center
   ```
3. Open **Workspaces** and click **`[ + CREATE WORKSPACE ]`** to add your first project.

---

## 4. What Fresh Installation Creates

- Clean empty `workspaces.v1.json`, `tasks.v1.json`, `messages.v1.json`, `notifications.v1.json`, `approvals.v1.json`, `memory.v1.json`, and `learning.v1.json` (zero personal data or mock fixtures).
- `install-meta.v1.json` recording installed version (`0.1.0`) and Herdr compatibility metadata.
- Scoped `"layout:it-command-center"` shortcuts merged into `keys.json` without overwriting existing `"global"` or `"terminal"` bindings.
- Existing unrelated Herdr mods and layouts remain untouched.
