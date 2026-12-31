// Isolated GPUI Rendering Investigation Sandbox (Herdr 0.1.21 / gpui-kit / gpui-base)
// Tests experiments A-J + 9-slice scaling check without modifying main app views or SVGs.

import { View, div, image, svg, PathBuilder, Background } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props } from "herdr";

const PALETTE = {
  bg: "#1C221B",
  panel: "#242A22",
  card: "#1E241D",
  hover: "#2E352C",
  olive: "#414A3B",
  sage: "#8FA67B",
  border: "#858A77",
  borderInner: "#5A6051",
  text: "#D5D2BE",
  muted: "#A3A699",
  green: "#A4B98A",
  amber: "#C3B17D",
  darkText: "#1C221B",
};

function card(id, title, subtitle) {
  return v_flex()
    .id(id)
    .bg(PALETTE.panel)
    .border_1()
    .border_color(PALETTE.border)
    .p(8)
    .gap(6)
    .child(
      h_flex()
        .justify_between()
        .items_center()
        .child(
          div()
            .px(6)
            .py(2)
            .bg(PALETTE.olive)
            .text_size(11)
            .font_semibold()
            .text_color(PALETTE.text)
            .child(title)
        )
        .child(
          div()
            .text_size(10)
            .text_color(PALETTE.muted)
            .child(subtitle)
        )
    );
}

function safePaintPath(buildFn, colorOrBg) {
  try {
    if (typeof window !== "undefined" && typeof window.paint_path === "function") {
      const path = buildFn();
      return window.paint_path(path, colorOrBg);
    }
    return div()
      .text_size(10)
      .text_color(PALETTE.amber)
      .child("window.paint_path unavailable");
  } catch (err) {
    return div()
      .text_size(10)
      .text_color("#BA8585")
      .child(`paint_path err: ${err?.message ?? err}`);
  }
}

export default class RenderSandboxView extends View {
  init(_props, _cx) {
    this.btnClicks = 0;
    this.widePanel = false;
  }

  render(cx) {
    const p = props() || {};
    const base = p.assetBase || "mods/itcc/assets";
    if (p.mode === "characters") {
      return this.renderCharacterGallery(base);
    }

    const pngAvatar = `${base}/styles/chalk/avatars/programmer.png`;
    const svgAvatar = `${base}/shared/avatars/coordinator.svg`;
    const texPng = `${base}/styles/chalk/decorations/chalkboard-texture.png`;
    const strokePng = `${base}/styles/chalk/decorations/chalk-stroke.png`;
    const borderSvg = `${base}/styles/chalk/decorations/chalk-border.svg`;

    // Experiment A: Transparent PNG avatar rendering
    const expA = card("exp-a", "A. Transparent PNG", "alpha on dark & sage")
      .w(260)
      .child(
        h_flex()
          .gap(10)
          .items_center()
          .child(
            div().bg(PALETTE.bg).p(4).border_1().border_color(PALETTE.borderInner)
              .child(image(pngAvatar).w(32).h(32))
          )
          .child(
            div().bg(PALETTE.sage).p(4).border_1().border_color(PALETTE.borderInner)
              .child(image(pngAvatar).w(32).h(32))
          )
          .child(
            div().bg(PALETTE.bg).p(4).border_1().border_color(PALETTE.borderInner)
              .child(image(pngAvatar).w(48).h(48))
          )
      );

    // Experiment B: SVG character rendering (image() full-color vs svg() tinted)
    const expB = card("exp-b", "B. SVG Character", "image() vs svg() tint")
      .w(260)
      .child(
        h_flex()
          .gap(10)
          .items_center()
          .child(
            v_flex().items_center().gap(2)
              .child(div().bg(PALETTE.bg).p(4).child(image(svgAvatar).w(40).h(40)))
              .child(div().text_size(9).text_color(PALETTE.muted).child("image()"))
          )
          .child(
            v_flex().items_center().gap(2)
              .child(div().bg(PALETTE.bg).p(4).child(svg(svgAvatar).w(40).h(40).text_color(PALETTE.text)))
              .child(div().text_size(9).text_color(PALETTE.muted).child("svg() tint"))
          )
          .child(
            v_flex().items_center().gap(2)
              .child(div().bg(PALETTE.bg).p(4).child(svg(svgAvatar).w(40).h(40).text_color(PALETTE.green)))
              .child(div().text_size(9).text_color(PALETTE.muted).child("svg() green"))
          )
      );

    // Experiment C: Low-opacity background textures
    const expC = card("exp-c", "C. Low-Opacity Texture", "0.08 / 0.25 / 0.50")
      .w(260)
      .child(
        h_flex()
          .gap(6)
          .children(
            [0.08, 0.25, 0.5].map((op) =>
              div()
                .relative()
                .overflow_hidden()
                .w(76)
                .h(48)
                .bg(PALETTE.bg)
                .border_1()
                .border_color(PALETTE.borderInner)
                .child(image(texPng).absolute().inset_0().w_full().h_full().opacity(op))
                .child(
                  div()
                    .relative()
                    .p(4)
                    .text_size(10)
                    .text_color(PALETTE.text)
                    .child(`op ${op}`)
                )
            )
          )
      );

    // Experiment D: Organic chalk stroke rendering (PNG, SVG, PathBuilder)
    const expD = card("exp-d", "D. Organic Chalk Stroke", "PNG vs SVG vs PathBuilder")
      .w(260)
      .child(
        v_flex()
          .gap(6)
          .child(
            h_flex().gap(6).items_center()
              .child(div().w(44).text_size(9).text_color(PALETTE.muted).child("PNG"))
              .child(image(strokePng).w(180).h(6))
          )
          .child(
            h_flex().gap(6).items_center()
              .child(div().w(44).text_size(9).text_color(PALETTE.muted).child("SVG"))
              .child(image(borderSvg).w(180).h(18))
          )
          .child(
            h_flex().gap(6).items_center()
              .child(div().w(44).text_size(9).text_color(PALETTE.muted).child("Path"))
              .child(
                div().w(180).h(16).child(
                  safePaintPath(
                    () =>
                      PathBuilder.stroke(1.5)
                        .move_to(2, 8)
                        .cubic_bezier_to(60, 6, 20, 12, 42, 4)
                        .cubic_bezier_to(120, 9, 82, 11, 102, 5)
                        .cubic_bezier_to(178, 7, 142, 11, 160, 5)
                        .dash_array([14, 2, 22, 2, 10, 2])
                        .build(),
                    PALETTE.border
                  )
                )
              )
          )
      );

    // Experiment E: Image-based panel borders (SVG overlay vs CSS dashed vs PathBuilder)
    const expE = card("exp-e", "E. Image Panel Borders", "SVG vs dashed vs Path")
      .w(260)
      .child(
        h_flex()
          .gap(6)
          .child(
            div()
              .relative()
              .w(78)
              .h(48)
              .bg(PALETTE.card)
              .child(image(borderSvg).absolute().inset_0().w_full().h_full())
              .child(div().relative().p(6).text_size(9).text_color(PALETTE.text).child("SVG img"))
          )
          .child(
            div()
              .w(78)
              .h(48)
              .bg(PALETTE.card)
              .border_1()
              .border_dashed()
              .border_color(PALETTE.border)
              .p(6)
              .text_size(9)
              .text_color(PALETTE.text)
              .child("dashed()")
          )
          .child(
            div()
              .relative()
              .w(78)
              .h(48)
              .bg(PALETTE.card)
              .child(
                div().absolute().inset_0().w_full().h_full().child(
                  safePaintPath(
                    () =>
                      PathBuilder.stroke(1.2)
                        .move_to(1, 1)
                        .line_to(77, 1)
                        .line_to(77, 47)
                        .line_to(1, 47)
                        .close()
                        .dash_array([12, 2, 18, 2])
                        .build(),
                    PALETTE.border
                  )
                )
              )
              .child(div().relative().p(6).text_size(9).text_color(PALETTE.text).child("Path rect"))
          )
      );

    // Experiment F: Separate corner and edge image assets
    const expF = card("exp-f", "F. 4-Corner + 4-Edge", "manual 9-part assembly")
      .w(260)
      .child(
        div()
          .relative()
          .w(236)
          .h(52)
          .bg(PALETTE.card)
          // Edges
          .child(image(strokePng).absolute().top_0().left(4).right(4).h(3))
          .child(image(strokePng).absolute().bottom_0().left(4).right(4).h(3))
          .child(div().absolute().left_0().top(4).bottom(4).w(2).bg(PALETTE.border))
          .child(div().absolute().right_0().top(4).bottom(4).w(2).bg(PALETTE.border))
          // Corners
          .child(div().absolute().top_0().left_0().w(4).h(4).bg(PALETTE.sage))
          .child(div().absolute().top_0().right_0().w(4).h(4).bg(PALETTE.sage))
          .child(div().absolute().bottom_0().left_0().w(4).h(4).bg(PALETTE.sage))
          .child(div().absolute().bottom_0().right_0().w(4).h(4).bg(PALETTE.sage))
          .child(
            div().relative().p(8).text_size(10).text_color(PALETTE.text)
              .child("4 corners + 4 edges (no 9-slice API)")
          )
      );

    // Experiment G: Layered image and text rendering
    const expG = card("exp-g", "G. Layered Image + Text", "DOM paint order")
      .w(260)
      .child(
        div()
          .relative()
          .overflow_hidden()
          .w(236)
          .h(54)
          .bg(PALETTE.card)
          .border_1()
          .border_color(PALETTE.borderInner)
          .child(image(texPng).absolute().inset_0().w_full().h_full().opacity(0.22))
          .child(
            h_flex()
              .relative()
              .p(8)
              .gap(8)
              .items_center()
              .child(image(pngAvatar).w(28).h(28))
              .child(
                v_flex()
                  .child(div().text_size(11).font_semibold().text_color(PALETTE.text).child("Sharp Chalk Text"))
                  .child(div().text_size(9).text_color(PALETTE.muted).child("Overlaid on 0.22 tex"))
              )
          )
      );

    // Experiment H: Image scaling and interpolation
    const expH = card("exp-h", "H. Scaling & Aspect", "16 / 32 / 64 / 96x40")
      .w(260)
      .child(
        h_flex()
          .gap(6)
          .items_end()
          .child(image(pngAvatar).w(16).h(16))
          .child(image(pngAvatar).w(32).h(32))
          .child(image(pngAvatar).w(56).h(56))
          .child(
            div().border_1().border_color(PALETTE.borderInner)
              .child(image(pngAvatar).w(80).h(36))
          )
      );

    // Experiment I: Reusable textured buttons
    const expI = card("exp-i", "I. Textured Buttons", `clicks: ${this.btnClicks}`)
      .w(260)
      .child(
        h_flex()
          .gap(8)
          .child(
            div()
              .id("sandbox-tex-btn-1")
              .relative()
              .overflow_hidden()
              .px(10)
              .py(6)
              .bg(PALETTE.card)
              .border_1()
              .border_color(PALETTE.border)
              .cursor_pointer()
              .hover((s) => s.bg(PALETTE.hover).border_color(PALETTE.sage))
              .on_click(() => {
                this.btnClicks += 1;
                cx.notify();
              })
              .child(image(texPng).absolute().inset_0().w_full().h_full().opacity(0.18))
              .child(
                div()
                  .relative()
                  .text_size(11)
                  .font_semibold()
                  .text_color(PALETTE.text)
                  .child("Textured Btn")
              )
          )
          .child(
            div()
              .id("sandbox-tex-btn-2")
              .relative()
              .overflow_hidden()
              .px(10)
              .py(6)
              .bg(PALETTE.sage)
              .border_1()
              .border_color(PALETTE.sage)
              .cursor_pointer()
              .on_click(() => {
                this.widePanel = !this.widePanel;
                cx.notify();
              })
              .child(image(texPng).absolute().inset_0().w_full().h_full().opacity(0.12))
              .child(
                div()
                  .relative()
                  .text_size(11)
                  .font_semibold()
                  .text_color(PALETTE.darkText)
                  .child("Toggle Size (J)")
              )
          )
      );

    // Experiment J: Resizable textured panels + 9-slice check
    const panelW = this.widePanel ? 420 : 236;
    const panelH = this.widePanel ? 72 : 52;
    const expJ = card("exp-j", "J. Resizable Panel & 9-Slice", `${panelW}x${panelH}`)
      .w(530)
      .child(
        div()
          .relative()
          .overflow_hidden()
          .w(panelW)
          .h(panelH)
          .bg(PALETTE.card)
          .border_1()
          .border_color(PALETTE.border)
          .child(image(texPng).absolute().inset_0().w_full().h_full().opacity(0.16))
          .child(image(borderSvg).absolute().inset_0().w_full().h_full().opacity(0.65))
          .child(
            v_flex()
              .relative()
              .p(8)
              .gap(2)
              .child(div().text_size(11).font_semibold().text_color(PALETTE.text).child(`Resizable Textured Panel (${panelW}x${panelH})`))
              .child(div().text_size(9).text_color(PALETTE.muted).child("9-slice API: NOT PRESENT in gpui-kit.d.ts; stretched SVG/PNG distorts edges."))
          )
      );

    return v_flex()
      .id("render-sandbox-root")
      .size_full()
      .bg(PALETTE.bg)
      .p(12)
      .gap(10)
      .overflow_y_scroll()
      .child(
        h_flex()
          .justify_between()
          .items_center()
          .pb(6)
          .border_b_1()
          .border_color(PALETTE.border)
          .child(
            div()
              .text_size(14)
              .font_semibold()
              .text_color(PALETTE.text)
              .child("ITCC GPUI Rendering Investigation Sandbox (Herdr 0.1.21)")
          )
          .child(
            div()
              .text_size(11)
              .text_color(PALETTE.muted)
              .child("Experiments A-J + 9-Slice Check")
          )
      )
      .child(h_flex().gap(10).flex_wrap().child(expA).child(expB).child(expC).child(expD))
      .child(h_flex().gap(10).flex_wrap().child(expE).child(expF).child(expG).child(expH))
      .child(h_flex().gap(10).flex_wrap().child(expI).child(expJ));
  }

  renderCharacterGallery(base) {
    const GP = {
      bg: "#181C22",
      panel: "#222831",
      heading: "#2C3440",
      text: "#D4D7DC",
      muted: "#8FA2B6",
      border: "#7E8894",
      inner: "#495361",
    };
    const texPng = `${base}/styles/chalk/decorations/chalkboard-texture.png`;
    const avatars = [
      "tech-leader", "programmer", "qa-reviewer", "devops",
      "security-engineer", "code-analyzer", "technical-writer", "researcher",
      "coordinator", "database-engineer", "generic-01", "generic-02",
    ];
    const mascots = [
      { id: "retro-computer", label: "Retro Computer Mascot", w: 72, h: 60 },
      { id: "programmer-laptop", label: "Programmer Laptop Mascot", w: 84, h: 72 },
    ];

    return v_flex()
      .size_full()
      .relative()
      .overflow_hidden()
      .bg(GP.bg)
      .p(14)
      .gap(12)
      .child(
        image(texPng).absolute().inset_0().w_full().h_full().opacity(0.18),
      )
      .child(
        h_flex()
          .relative()
          .justify_between()
          .items_center()
          .pb(6)
          .border_b_1()
          .border_color(GP.border)
          .child(
            div().text_size(14).font_semibold().text_color(GP.text)
              .child("GRAPHITE CHALKBOARD — HERDR CHARACTER & MASCOT PREVIEW"),
          )
          .child(
            div().text_size(11).text_color(GP.muted)
              .child("Bg: #181C22 | Panel: #222831 | Stroke: #7E8894 | 56px + 24px"),
          ),
      )
      .child(
        h_flex()
          .relative()
          .flex_wrap()
          .gap(10)
          .children(
            avatars.map((name) =>
              v_flex()
                .w(180)
                .p(8)
                .gap(6)
                .bg(GP.panel)
                .border_1()
                .border_color(GP.border)
                .child(
                  div().px(6).py(2).bg(GP.heading).text_size(11).font_semibold().text_color(GP.text)
                    .child(name),
                )
                .child(
                  h_flex()
                    .items_center()
                    .gap(12)
                    .child(div().bg(GP.bg).p(4).border_1().border_color(GP.inner).child(image(`${base}/styles/chalk/avatars/${name}.png`).w(56).h(56)))
                    .child(div().bg(GP.bg).p(3).border_1().border_color(GP.inner).child(image(`${base}/styles/chalk/avatars/${name}.png`).w(24).h(24))),
                ),
            ),
          ),
      )
      .child(
        h_flex()
          .relative()
          .gap(12)
          .children(
            mascots.map((m) =>
              h_flex()
                .p(10)
                .gap(12)
                .items_center()
                .bg(GP.panel)
                .border_1()
                .border_color(GP.border)
                .child(div().bg(GP.bg).p(6).border_1().border_color(GP.inner).child(image(`${base}/styles/chalk/mascots/${m.id}.png`).w(m.w).h(m.h)))
                .child(
                  v_flex()
                    .gap(4)
                    .child(div().px(6).py(2).bg(GP.heading).text_size(12).font_semibold().text_color(GP.text).child(m.label))
                    .child(div().text_size(10.5).text_color(GP.muted).child(`asset: ${m.id}.png / .svg`)),
                ),
            ),
          ),
      );
  }
}
