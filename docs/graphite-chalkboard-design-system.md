# IT Command Center — Theme System & Visual Design System

## 1. Overview
The IT Command Center UI uses a centralized, live-switchable theme system in [mods/itcc/ui.js](file:///C:/Users/man/it-command-center/mods/itcc/ui.js) with two selectable themes:
- **Slate Terminal** (Default: `slate-terminal`)
- **Darcula** (Alternative: `darcula`)

All theme tokens are accessed through dynamic `Proxy` objects (`C`, `STATUS_COLORS`, `PRIORITY_COLORS`), enabling live theme switching across all views, modals, and Herdr terminal ANSI themes (`themes/slate-terminal.json`, `themes/darcula.json`) without restarting Herdr.

## 2. Theme Token Reference
| Token | Slate Terminal (Default) | Darcula | Usage |
|---|---|---|---|
| `C.bg` / `C.terminal` | `#20252B` | `#2B2B2B` | Main & terminal background |
| `C.panel` / `C.card` | `#262C32` | `#313335` | Panel & card surfaces |
| `C.heading` / `C.hover` | `#303943` | `#3C3F41` | Panel headings, column headers, hover |
| `C.border` | `#3C454E` | `#484B4D` | Primary panel & card borders |
| `C.text` | `#CCD4DC` | `#BABFC4` | Primary readable text |
| `C.muted` | `#99A6B2` | `#999DA1` | Secondary text |
| `C.activeNav` / `C.sage` | `#35444B` | `#344B5E` | Active nav, selected tab, active button |
| `C.green` | `#81B6AA` | `#A9B87D` | Success / working status |
| `C.amber` | `#D1AB77` | `#CCAA78` | Approval / warning status |
| `C.purple` | `#A9A2CA` | `#B29ACB` | Review status |
| `C.red` | `#C08787` | `#BC7878` | Error / critical status |

## 3. Character & Mascot Assets (`mods/itcc/assets/`)
- **12 Human Pixel-Art Avatars (`32x32` SVG + 4x PNG)**: `tech-leader`, `programmer`, `qa-reviewer`, `devops`, `security-engineer`, `code-analyzer`, `technical-writer`, `researcher`, `coordinator`, `database-engineer`, `generic-01`, `generic-02`.
- **2 Mascots**: `retro-computer` (top-left sidebar) and `programmer-laptop` (bottom-left sidebar).
- **Contact & Comparison Sheets**: [character-contact-sheet.png](file:///C:/Users/man/it-command-center/docs/character-contact-sheet.png), [mascot-comparison-sheet.png](file:///C:/Users/man/it-command-center/docs/mascot-comparison-sheet.png).

## 4. Appearance Settings & Persistence
Persisted in `appearance.v1.json` via `saveAppearanceAction()` in [mods/itcc/controller.js](file:///C:/Users/man/it-command-center/mods/itcc/controller.js) and configurable in **Settings -> Appearance & Theme System**:
- Theme selector (`Slate Terminal`, `Darcula`), Live Theme Preview, `[ APPLY THEME ]`, `[ RESET TO DEFAULT ]`
- Font size (`12/13/14px`), Line spacing (`compact/comfortable/relaxed`), Border intensity (`subtle/normal/chalk`), Texture (`0%/4%/8%`), Panel density (`standard/compact`).
