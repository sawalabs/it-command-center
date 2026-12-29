# Backup, Restore & Laptop Migration Guide

## 1. Exporting User Data (`backup.ps1`)

Run from the extracted package directory:
```powershell
.\backup.ps1 -OutFile .\my-itcc-backup.zip
```
**Included:** Workspaces, components, team & agent configs, Kanban tasks, Work History, conversations, notifications, approvals/rejections, Project Memory, generated Skills & versions, learning policies/history, changes metadata, and Build & Test configs.

**Automatically Excluded / Stripped:**
- API keys, OAuth tokens, passwords, and sensitive environment variables (`[REDACTED]`).
- Machine-specific live terminal session references (`sessionId` / `session_id` cleared).
- Source code and temporary/log files.

A `backup-manifest.json` with SHA-256 hashes of every exported JSON store is embedded inside the ZIP.

---

## 2. Restoring on Another Laptop (`restore.ps1`)

```powershell
.\restore.ps1 -BackupZip .\my-itcc-backup.zip -OldRoot "C:\Users\old\projects" -NewRoot "D:\Work\projects" -ConflictStrategy Skip
```

### Options
- `-OldRoot` / `-NewRoot`: Remaps workspace/component/repository directory paths to the new laptop's folder structure.
- `-ConflictStrategy`:
  - `Skip` *(default)*: Never overwrites existing store files.
  - `Merge`: Merges workspaces, tasks, messages, notifications, approvals, memory, and skills by primary ID without duplicates.
  - `Overwrite`: Replaces existing store files (a pre-restore backup is always saved to `<HerdrHome>\backups\pre-restore-<timestamp>\`).
