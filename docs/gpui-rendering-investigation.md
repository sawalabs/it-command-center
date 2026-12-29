# GPUI Rendering Investigation — Herdr 0.1.21

**Date:** 2026-12-29  
**Target Runtime:** `herdr-app 0.1.21` (`gpui-kit`, `gpui-base`, `gpui-shell`, `herdr`)  
**Sandbox:** [mods/itcc/render-sandbox.js](file:///C:/Users/man/it-command-center/mods/itcc/render-sandbox.js)  
**Verified Screenshot:** [docs/gpui-experiments-sandbox.png](file:///C:/Users/man/it-command-center/docs/gpui-experiments-sandbox.png)  

---

## 1. API Inspection Summary (`gpui-kit.d.ts` & `herdr.d.ts`)

Inspected type definitions in `~/.config/herdr-app/gpui-kit.d.ts` (22,384 lines; `NativeElement` exposes 3,312 methods) and `~/.config/herdr-app/herdr.d.ts`:

- **Element constructors (`gpui-kit` & `gpui-base`):**
  - `div(): NativeElement`, `v_flex(): NativeElement`, `h_flex(): NativeElement`
  - `image(path: string): NativeElement` — full-color image loader (PNG, SVG, JPEG); resolves paths relative to `~/.config/herdr-app/`.
  - `svg(path: string): NativeElement` — single-color vector mask tinted by `.text_color(...)`.
  - `window.paint_path(path: Path, background: Background | Color): NativeElement` — native GPUI vector path renderer using `PathBuilder.fill()` / `PathBuilder.stroke(width)` (`move_to`, `line_to`, `curve_to`, `cubic_bezier_to`, `arc_to`, `add_polygon`, `close`, `dash_array`).
  - `Background` helpers: `Background.solid(color)`, `Background.linear_gradient(...)`, `Background.pattern_slash(color, width, interval)`, `Background.checkerboard(color, size)`, `.opacity(factor)`.
- **Positioning & Layering:**
  - `relative()`, `absolute()`, `inset_0()`, `top*`, `left*`, `right*`, `bottom*` are supported on `NativeElement`.
  - `z_index` is **not** exposed on `NativeElement`; paint order is strictly determined by child order in the element tree.
- **Opacity & Clipping:**
  - `.opacity(value)` (0..1) is supported on `NativeElement` (including `image()` and `div()`).
  - `.overflow_hidden()`, `.overflow_x_hidden()`, `.overflow_y_hidden()` are supported.
- **Borders:**
  - `.border(v)`, `.border_1()`..`.border_32()`, `.border_t/r/b/l/x/y*`, `.border_color(color)`, `.border_dashed()`, `.rounded*`.
- **Missing / Unexposed Image & Border Capabilities:**
  - No `object_fit` (`cover` / `contain` / `fill`) on `NativeElement` or `image()`.
  - No `background_image` / CSS `background-repeat` / image tiling API.
  - No 9-slice / `cap_insets` / `border-image` API.
  - No `clip_path` or arbitrary mask API.

---

## 2. Rendering Capability Matrix (Experiments A–J + 9-Slice)

| Exp | Capability | Status | Exact API Used | Observed Behavior in `herdr-app 0.1.21` | Limitation Classification |
|---|---|---|---|---|---|
| **A** | Transparent PNG avatar rendering | **Supported** | `image(pngPath).w(n).h(n)` | Alpha channel renders cleanly on both dark (`#1C221B`) and sage (`#8FA67B`) surfaces with crisp pixel edges. | None |
| **B** | SVG character rendering | **Supported** (full-color via `image()`) / **Partial** (tinted via `svg()`) | `image(svgPath).w(n).h(n)` vs `svg(svgPath).text_color(c)` | `image()` preserves all SVG colors; `svg()` flattens the SVG into a single-color silhouette mask tinted by `text_color`. | **Native GPUI** (by design: `gpui::svg` is a monochrome icon mask) |
| **C** | Low-opacity background textures | **Supported** | `div().relative().overflow_hidden().child(image(tex).absolute().inset_0().w_full().h_full().opacity(0.08..0.5))` | `.opacity()` works on `image()`. Chalkboard grain blends smoothly at `0.08`, `0.25`, `0.50` without washing out foreground text. | **gpui-kit / Native GPUI** (no native image tiling/repeat; relies on stretching a tileable texture or `w_full().h_full()`) |
| **D** | Organic chalk stroke rendering | **Supported** | `image(strokePng)`, `image(borderSvg)`, and `window.paint_path(PathBuilder.stroke(w).cubic_bezier_to(...).dash_array([...]).build(), color)` | Raster PNG stroke renders crisply; `window.paint_path` + `PathBuilder` renders true organic wavy dashed chalk strokes at any resolution. | **gpui-kit** (`PathBuilder` requires numeric px or `%` `PathCoordinate`; `window` must be global `gpui-kit` `window`, not shadowed by `herdr`'s `window()`) |
| **E** | Image-based panel borders | **Partially supported** | `image(borderSvg).absolute().inset_0().w_full().h_full()`, `.border_1().border_dashed()`, `window.paint_path(...)` | `border_dashed()` is crisp and zero-overhead. Stretched `borderSvg` works for fixed aspect ratios but distorts stroke width on extreme aspect ratios. `paint_path` gives crisp custom dash arrays. | **gpui-kit / Implementation** (no `border-image` or `9-slice`; SVG `preserveAspectRatio="none"` stretches strokes) |
| **F** | Separate corner and edge image assets | **Supported** (manual composition) | `absolute()` + `top_0`/`bottom_0`/`left_0`/`right_0` with `left(4).right(4)` / `top(4).bottom(4)` | 4 corners + 4 edges assemble cleanly without gaps on fixed or flex-sized containers. Verbose if repeated manually without a helper. | **Implementation** (requires a reusable helper function; no built-in 9-slice primitive) |
| **G** | Layered image and text rendering | **Supported** | `relative()` parent + `absolute().inset_0()` background `image()` + `relative()` foreground `h_flex()`/text | DOM child order reliably controls paint order. Text and PNG avatars render sharp over `0.22` opacity texture. | **gpui-kit** (no `z_index` property; must order background children before foreground children) |
| **H** | Image scaling and interpolation | **Partially supported** | `image(png).w(n).h(n)` at `16`, `32`, `56`, and non-square `80x36` | Square sizes (`16`, `32`, `56`) scale crisply. Non-square `w(80).h(36)` **overflowed its parent box** vertically (rendered ~80x80) because `image()` preserves aspect ratio and has no `object_fit` (`cover`/`contain`) method. | **gpui-kit** (`object_fit` not exposed on `NativeElement`; requires `overflow_hidden()` on wrapper or matching aspect ratio) |
| **I** | Reusable textured buttons | **Supported** | `div().id(...).relative().overflow_hidden().hover(...).on_click(...)` containing `image(tex).absolute().inset_0().opacity(0.18)` + `div().relative().child(label)` | Hover, cursor pointer, and click state (`cx.notify()`) all work normally with the `absolute().inset_0()` texture layer inside the button. | None |
| **J** | Resizable textured panels | **Supported** (with caveats) | `div().relative().overflow_hidden().w(w).h(h)` + texture `image()` + border | Texture layer resizes with container. Content exceeding fixed height is clipped by `overflow_hidden()`. | **Implementation** (avoid fixed `h()` on text panels, or use `min_h()` / flex sizing) |
| **9-Slice** | 9-slice image scaling | **Unsupported** | Searched `gpui-kit.d.ts` (`NativeElement`, `image`, `gpui-shell`) | No `nine_slice`, `cap_insets`, or `border_image` API exists in `gpui-kit.d.ts`. | **gpui-kit / Herdr mod API** (not exposed) |

---

## 3. Verification Commands & Output

- `herdr-app check` on `C:\Users\man\it-command-center\mods\itcc`: **exit code 0** (no errors).
- `herdr-app check` on staged `itcc-render-sandbox`: **exit code 0** (no errors).
- Live render in `herdr-app` (`tab.new --mod itcc-render-sandbox`): `herdr-app status` reported `"errors": []`.
- Visual output captured via `herdr-app shot` to [docs/gpui-experiments-sandbox.png](file:///C:/Users/man/it-command-center/docs/gpui-experiments-sandbox.png).

---

## 4. Recommended Approach for Chalkboard Texture & Organic Borders

1. **Chalkboard Surface Texture (Panels, Cards, Buttons):**
   - Use a tile-friendly matte grain PNG (`chalkboard-texture.png`) inside a `.relative().overflow_hidden()` container as the **first child**:
     ```js
     image("mods/itcc/assets/themes/graphite-chalkboard/chalkboard-texture.png")
       .absolute()
       .inset_0()
       .w_full()
       .h_full()
       .opacity(0.10) // 0.08 - 0.16 for subtle matte grain
     ```
   - Wrap foreground content in a `.relative()` child (or normal-flow flex child) after the texture layer so DOM order paints text/icons cleanly on top.
   - Use a shared helper (e.g. `texturedPanel(id)` / `texturedButton(...)` in `mods/itcc/ui.js`) rather than duplicating absolute layers across views.

2. **Organic Chalk Borders & Dividers:**
   - **Standard panels & cards:** Use native `.border_1().border_color(C.border)` or `.border_1().border_dashed().border_color(C.border)` for zero-distortion resizing at any aspect ratio.
   - **Organic hand-drawn dividers & accent strokes:** Prefer `window.paint_path(PathBuilder.stroke(width)...dash_array([...]).build(), color)` (using `globalThis.window.paint_path`, guarding with `typeof window?.paint_path === "function"` so `herdr-app check` without a window remains safe) OR horizontal `chalk-stroke.png` strips (`h(3)..h(6)`) for fixed-height dividers. Avoid stretching full-box `chalk-border.svg` across arbitrarily sized resizable panels.
   - **Character & Mascot Assets:** Use `image("...png")` or `image("...svg")` (never `svg(...)` for multi-color characters, since `svg()` tints to a single color), and always match container aspect ratio or wrap with `.overflow_hidden()`.
