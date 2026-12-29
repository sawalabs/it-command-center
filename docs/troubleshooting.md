# Troubleshooting Guide

| Issue | Cause | Resolution |
|---|---|---|
| `herdr-app was not found on PATH` | Herdr Desktop CLI is not installed or not in `PATH` | Install Herdr Desktop `>= 0.1.20`, restart PowerShell, and re-run `.\install.ps1`. |
| `PowerShell script execution is disabled` | Windows `ExecutionPolicy` blocks local unsigned `.ps1` scripts | Run for a single session without weakening system policy: `powershell -ExecutionPolicy Bypass -File .\install.ps1`. |
| `Naming conflict: mods\itcc exists` | A non-ITCC folder exists at `mods\itcc` | Back it up manually or re-run `.\install.ps1 -Force` (an automatic backup is still created). |
| Custom workspace name not updating | Older version before `0.1.0` | Run `.\update.ps1` to upgrade to `v0.1.0`. |
| Offline agent delivery fails in Inbox | Target agent session is not running | Start the agent in **Agents** (`[ START ]`) and click `[ RETRY ]` in Inbox. |
| Revert to default Herdr layout | Want original Herdr layout back | Click **`[ DEFAULT LAYOUT ]`** in **Settings**, or run `herdr-app do layout.switch --name main`. |
