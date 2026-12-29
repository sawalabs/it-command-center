// Reusable Soft Retro Terminal + Pixel Comic UI components for IT Command Center.
// Strictly square corners (0px radius), muted charcoal/olive palette, no gradients/shadows/neon.

import { div, image } from "gpui-kit";
import { v_flex } from "gpui-base";

export const C = {
  bg: "#1c1e1d",
  panel: "#232624",
  card: "#202321",
  hover: "#2c312d",
  olive: "#3c443c",
  sage: "#7b9a72",
  border: "#525951",
  borderInner: "#444b43",
  text: "#d9d8ce",
  muted: "#a4a89e",
  dim: "#7f857c",
  green: "#94b982",
  purple: "#a893be",
  amber: "#d2b172",
  red: "#c97a76",
  slate: "#9ca39e",
  darkText: "#1c1e1d",
};

export const STATUS_COLORS = {
  online: C.green,
  working: C.green,
  running: C.green,
  completed: C.green,
  review: C.purple,
  pending: C.amber,
  starting: C.amber,
  awaiting_input: C.amber,
  todo: C.slate,
  idle: C.slate,
  offline: C.dim,
  unknown: C.slate,
  error: C.red,
  failed: C.red,
  denied: C.red,
  approved: C.green,
  passed: C.green,
  ok: C.green,
  stopped: C.slate,
  cancelled: C.slate,
};

export const PRIORITY_COLORS = {
  P1: C.amber,
  P2: C.purple,
  P3: C.slate,
};

export function sectionBadge(label) {
  return div()
    .flex_none()
    .px(9)
    .py(3)
    .bg(C.olive)
    .text_size(12.5)
    .font_semibold()
    .text_color(C.text)
    .child(label);
}

export function columnHeader(label) {
  return div()
    .w_full()
    .flex_none()
    .px(8)
    .py(4)
    .bg(C.olive)
    .text_size(12)
    .font_semibold()
    .text_color(C.text)
    .child(label);
}

export function retroButton(id, label, onClick, opts = {}) {
  const active = Boolean(opts.active);
  const danger = Boolean(opts.danger);
  const disabled = Boolean(opts.disabled);
  const borderColor = danger ? C.red : active ? C.sage : C.border;
  const textColor = disabled
    ? C.dim
    : active
      ? C.darkText
      : danger
        ? C.red
        : C.text;
  const el = div()
    .id(id)
    .flex_none()
    .px(opts.px ?? 10)
    .py(opts.py ?? 4)
    .bg(active ? C.sage : C.card)
    .border_1()
    .border_color(disabled ? C.borderInner : borderColor)
    .text_size(opts.size ?? 12)
    .font_semibold()
    .text_color(textColor)
    .child(label);
  if (disabled) return el;
  return el
    .cursor_pointer()
    .hover((s) => s.bg(active ? C.sage : C.hover))
    .on_click(onClick);
}

export function pixelAvatar(name, w = 20, h = 20) {
  return image(`mods/itcc/avatars/${name}.svg`).w(w).h(h).flex_none();
}

export function panelBox(id) {
  return v_flex()
    .id(id)
    .bg(C.panel)
    .border_1()
    .border_color(C.border);
}

export function mockTag(label = "MOCK DATA") {
  return div()
    .flex_none()
    .px(6)
    .py(2)
    .border_1()
    .border_color(C.borderInner)
    .bg(C.card)
    .text_size(10)
    .text_color(C.dim)
    .child(label);
}

export function evidenceBadge(evidenceType) {
  const map = {
    verified_runtime: { label: "VERIFIED", color: C.green },
    agent_reported: { label: "REPORTED", color: C.purple },
    system_orchestration: { label: "SYSTEM", color: C.amber },
  };
  const info = map[evidenceType] ?? { label: "SYSTEM", color: C.dim };
  return div()
    .flex_none()
    .px(5)
    .py(1)
    .border_1()
    .border_color(C.borderInner)
    .bg(C.card)
    .text_size(9.5)
    .font_semibold()
    .text_color(info.color)
    .child(info.label);
}

export function statusDot(status) {
  const color = STATUS_COLORS[status] ?? C.slate;
  const dot = div().w(7).h(7).flex_none().bg(color);
  return status === "working" || status === "starting"
    ? dot.loop("opacity", { from: 0.3, to: 1, period: 1400 })
    : dot;
}
