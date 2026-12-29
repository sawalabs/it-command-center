# IT Command Center — Chalkboard Retro TUI Design System

## 1. Visual Identity
- **Style**: Hand-Drawn Chalkboard TUI, Retro Pixel Comic, Soft Matte Terminal, Human Pixel-Art Characters
- **Geometry**: Strictly `0px` square corners, `1px` crisp chalk borders, no drop shadows, no gradients, no neon glow
- **Typography**: `JetBrains Mono` at `13px` base (`font_size: 13` in [layouts/it-command-center.json](file:///C:/Users/man/it-command-center/layouts/it-command-center.json))

## 2. Color Palette (`mods/itcc/ui.js` & `layouts/it-command-center.json`)
| Token | Hex | Usage |
|---|---|---|
| `C.bg` | `#1C221B` | Chalkboard root background & terminal canvas |
| `C.panel` | `#242A22` | Panel background |
| `C.card` | `#1E241D` | Card & input surface |
| `C.hover` | `#2E352C` | Interactive hover state |
| `C.olive` | `#414A3B` | Section badges, column headers, active nav highlight |
| `C.sage` | `#8FA67B` | Active selection, active terminal tab, primary action |
| `C.border` | `#858A77` | Primary chalk outline |
| `C.borderInner` | `#5A6051` | Secondary inner divider/border |
| `C.text` | `#D5D2BE` | Primary warm chalk text |
| `C.muted` | `#A3A699` | Secondary text |
| `C.dim` | `#777D73` | Offline / disabled text |
| `C.green` | `#A4B98A` | Success / working / healthy |
| `C.purple` | `#B3A2BC` | Review state |
| `C.amber` | `#C3B17D` | Warning / pending approval |
| `C.red` | `#BA8585` | Error / critical |

## 3. Local Visual Assets (`mods/itcc/assets/`)
- **Theme**:
  - `mods/itcc/assets/theme/chalkboard-texture.png` (256x256 matte `#1C221B` subtle chalk grain)
  - `mods/itcc/assets/theme/chalk-border.svg` (dashed chalk stroke reference)
- **Mascots**:
  - `mods/itcc/assets/mascots/retro-computer.svg` (smiling CRT monitor with chalk sparkles)
  - `mods/itcc/assets/mascots/programmer-laptop.svg` (human developer behind `</>` laptop with chalk sparkles)
- **Character Avatars (`24x24` `crispEdges` SVG, transparent background)**:
  - `tech-leader.svg`, `programmer.svg`, `qa-reviewer.svg`, `devops.svg`, `security-engineer.svg`, `code-analyzer.svg`, `technical-writer.svg`, `researcher.svg`, `generic-01.svg`, `generic-02.svg`
- **Contact Sheet**: [docs/character-contact-sheet.svg](file:///C:/Users/man/it-command-center/docs/character-contact-sheet.svg)
- **Dynamic Avatar Selection**: Team Management (`mods/itcc/team-modal.js`) renders an interactive Avatar Gallery with live preview and persistent avatar storage (`mods/itcc/team-service.js`, supporting built-in IDs and custom `.svg`/`.png` paths).
