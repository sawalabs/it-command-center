# IT Command Center — QoL Update 1 Report

**Project:** `herdr-it-command-center` (`it-command-center`)  
**Date:** 2026-12-31  
**Status:** Ready for Product Owner Acceptance  

---

## 1. Executive Summary

QoL Update 1 has been implemented, integrated into Herdr Desktop (`mods/itcc/` + `keys.json`), and verified with automated tests (`70/70` passing), `herdr-app check` (`0` errors), independent Security (`QA-02`) and QA (`QA-05`) reviews, and live Herdr Desktop screenshots.

Implemented deliverables:
1. **Agent ID Synchronization Bug Fix** (`ID-01`..`ID-03`)
2. **Command Palette** (`CMD-01`..`CMD-04`)
3. **Agent Presets** (`PRESET-01`..`PRESET-03`)
4. **Scratchpad** (`NOTE-01`..`NOTE-04`)
5. **Agent Consultation** (`CONSULT-01`..`CONSULT-03`)
6. **Deliverable Center** (`DEL-01`..`DEL-03`)
7. **Task Watchdog** (`WATCH-01`..`WATCH-03`)

---

## 2. Agent ID Synchronization Bug Investigation & Fix

### Root Cause
In `mods/itcc/team-service.js`, `buildWorkspaceScopedRoleId(targetWorkspaceName, sourceRoleId, existingRoles)` only stripped `targetWorkspaceName`'s slug prefix (`<targetWs>-`) from `sourceRoleId` when copying a role across workspaces. It did **not** strip the `sourceWorkspaceName`'s prefix (or other known workspace prefixes), and it did not enforce the 48-character ID limit before deduplication.

This caused cross-workspace role copies to stack prefixes—confirmed in `config.v1.json` where copying `it-command-center-visual-asset-specialist` into `scholar` produced `scholar-it-command-center-visual-ass`.

### Fix Applied
- Updated `buildWorkspaceScopedRoleId` and `copyRoleFromWorkspace` in `mods/itcc/team-service.js` to accept `sourceWorkspaceName` and `knownWorkspaceNames`, strip any matching workspace prefix (longest-first) before prepending `<targetWorkspace>-`, and enforce the 48-character limit before collision deduplication.
- Updated `copyRoleFromWorkspaceAction` in `mods/itcc/controller.js` and the copy preview in `mods/itcc/team-modal.js` to pass `sourceWorkspaceName` and all known workspace names.
- Preserved existing workspace switching behavior (`switchWorkspaceAction` does not rename other workspaces' agents or restart healthy agent sessions).
- Added regression test in `tests/team-copy.test.mjs` verifying `it-command-center-visual-asset-specialist` copied to `scholar` produces `scholar-visual-asset-specialist`.

---

## 3. Feature Summary & Architecture

| Feature | Service & UI Modules | Key Capabilities |
|---|---|---|
| **Command Palette** | `command-palette-service.js`, `command-palette-modal.js`, `keys.json` (`ctrl-k`) | Fuzzy + case-insensitive search across all 10 categories (Pages, Agents, Workspaces, Components, Tasks, Approvals, Notes, Deliverables, Presets, Actions), recent commands, cross-workspace badges, `Up`/`Down`/`Enter`/`Esc` keyboard navigation, and accessible `[CTRL+K]` top-bar button. |
| **Agent Presets** | `preset-service.js`, `preset-modal.js` | Editable starter presets (Web, Android, Fullstack, Reverse Engineering), custom preset CRUD, Save Current Team as Preset (strips secrets/cwd/session IDs), JSON import/export, non-destructive application preview, and `<workspace>-<agent-name>` generation. |
| **Scratchpad** | `scratchpad-service.js`, `scratchpad-view.js` | `WORKSPACE` nav view, 8 note types, Markdown/Plain + Markdown preview, scopes (`workspace`, `global_private`, `component`, `task`), tags, pin, archive, autosave without notification spam, unsaved-change guard, explicit agent share, and Note-to-Kanban-Task conversion. |
| **Agent Consultation** | `consultation-service.js`, `consultation-modal.js` | Advisory-only agent consultation (`Requested -> Accepted -> Investigating -> Answered -> Closed`, plus `Blocked`/`Cancelled`/`Timed Out`), dynamic role/capability matching, `hc send` dispatch or offline queueing, configurable depth/attempt/timeout/context limits. |
| **Deliverable Center** | `deliverable-service.js`, `deliverables-view.js` | `WORKSPACE` nav view, 12 categories, real file `stat` verification (`size`/`mtimeMs`), workspace boundary & sensitive-file checks, version tracking, `Verification Stale` & `Missing File` detection, Open/Folder/Preview/Export/Remove Registration (never deletes files on disk). |
| **Task Watchdog** | `watchdog-service.js`, `watchdog-view.js` | Advisory-only detection of outside-component edits, unexpected dependency edits, repeated identical errors, excessive retries, and long duration; exempts pending native approvals and legitimate QA activity; deduplicated notifications with configurable cooldowns. |

---

## 4. Verification & Evidence

### Automated Unit & Integration Tests
Command: `node --test tests/*.test.mjs`
- **Result:** `70/70` tests passed (`0` failed, `0` skipped) after the final UI edit.
- New test suites added:
  - `tests/command-palette.test.mjs`
  - `tests/presets.test.mjs`
  - `tests/scratchpad.test.mjs`
  - `tests/consultation.test.mjs`
  - `tests/deliverables.test.mjs`
  - `tests/watchdog.test.mjs`
  - `tests/team-copy.test.mjs` (extended for cross-workspace prefix stripping)

### Herdr Mod Validation & Deployment
- `herdr-app check D:\herdr\it-command-center\mods\itcc` — exited with code `0` (`0` errors).
- `.\update.ps1` — deployed cleanly to `C:\Users\man\.config\herdr-app` with user data preserved.

### Independent Agent Reviews (`hc` Live Runtime)
- **Security & Isolation Review (`QA-02` by `it-command-center-security-engineer`, session `t2y`):** Completed and reported via `hc send t2z`.
- **Independent QA Review (`QA-05` by `it-command-center-qa-tester`, session `t2x`):** Completed and reported via `hc send t2z`.

### UI Screenshots Captured (`herdr-app shot`)
- [qol1-main.png](docs/screenshots/qol1-main.png) — Main workspace view with `[CTRL+K]` button, `Scratchpad`, and `Deliverables` nav items.
- [qol1-command-palette.png](docs/screenshots/qol1-command-palette.png) — Command Palette modal with category badges and keyboard navigation hints.
- [qol1-scratchpad.png](docs/screenshots/qol1-scratchpad.png) — Scratchpad view with scope filter, search, and unverified-notes boundary notice.
- [qol1-deliverables.png](docs/screenshots/qol1-deliverables.png) — Deliverable Center view with `[ VERIFY FILES ]`, `[ + REGISTER FILE ]`, and category filter.
- [qol1-darcula.png](docs/screenshots/qol1-darcula.png) — Darcula theme consistency check.

---

## 5. Known Limitations & Platform Boundaries

- **Global `Ctrl+K` when a native terminal pane has focus:** Native provider terminals may capture `Ctrl+K` directly; the top-bar `[CTRL+K]` button provides guaranteed 1-click access from any view without injecting keystrokes into terminals.
- **Watchdog file-scope observation:** Uses live Git working-tree changes (`staged`/`unstaged`/`untracked`) for active `in_progress` tasks; if no Git repository is configured for a workspace, file-scope signals are skipped rather than fabricated.
- **Stored legacy record in `scholar`:** `scholar-it-command-center-visual-ass` in `config.v1.json` belongs to the `scholar` workspace and was left untouched per workspace-scoping rules.
