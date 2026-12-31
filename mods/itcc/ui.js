// Centralized Theme System (Slate Terminal & Darcula) + Reusable UI components for IT Command Center.
// Strictly square corners (0px radius), matte theme tokens, status colors used only for text & indicators.

import { div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { shared, setShared } from "herdr";

export const THEMES = {
  "slate-terminal": {
    id: "slate-terminal",
    label: "Slate Terminal",
    bg: "#20252B",
    bgSecondary: "#23282F",
    panel: "#262C32",
    terminal: "#20252B",
    card: "#262C32",
    hover: "#303943",
    olive: "#303943",
    heading: "#303943",
    activeNav: "#35444B",
    sage: "#35444B",
    border: "#3C454E",
    chalk: "#52606C",
    borderInner: "#353D45",
    text: "#CCD4DC",
    muted: "#99A6B2",
    dim: "#7D8A96",
    offline: "#7D8A96",
    green: "#81B6AA",
    purple: "#A9A2CA",
    amber: "#D1AB77",
    red: "#C08787",
    slate: "#99A6B2",
    darkText: "#CCD4DC",
  },
  darcula: {
    id: "darcula",
    label: "Darcula",
    bg: "#2B2B2B",
    bgSecondary: "#2E3032",
    panel: "#313335",
    terminal: "#2B2B2B",
    card: "#313335",
    hover: "#3C3F41",
    olive: "#3C3F41",
    heading: "#3C3F41",
    activeNav: "#344B5E",
    sage: "#344B5E",
    border: "#484B4D",
    chalk: "#5B6063",
    borderInner: "#3F4244",
    text: "#BABFC4",
    muted: "#999DA1",
    dim: "#7F8387",
    offline: "#7F8387",
    green: "#A9B87D",
    purple: "#B29ACB",
    amber: "#CCAA78",
    red: "#BC7878",
    slate: "#999DA1",
    darkText: "#BABFC4",
  },
};

export const THEME_ORDER = ["slate-terminal", "darcula"];

export const DEFAULT_APPROVAL_SHORTCUTS = {
  openCenter: "Ctrl+Shift+A",
  startReview: "Ctrl+Shift+R",
  nextRequest: "Alt+Right",
  prevRequest: "Alt+Left",
  focusTerminal: "Alt+F",
  skipRequest: "Alt+S",
  exitQueue: "Escape",
};

export const DEFAULT_APPEARANCE = {
  theme: "slate-terminal",
  fontSize: 13,
  lineSpacing: "comfortable", // compact | comfortable | relaxed
  borderIntensity: "normal",  // subtle | normal | chalk
  chalkTextureIntensity: 0,   // 0 | 0.04 | 0.08
  panelDensity: "standard",   // compact | standard
  approvalAutoFocusNext: false,
  approvalRestorePreviousTerminal: true,
  approvalNotificationSound: true,
  approvalShowPendingCount: true,
  approvalQueueSorting: "oldest_first", // oldest_first | highest_risk | agent
  approvalShowAllWorkspaces: false,
  approvalShortcuts: { ...DEFAULT_APPROVAL_SHORTCUTS },
};

export function getAppearanceSettings() {
  const saved = shared("itcc.appearance");
  const base = saved && typeof saved === "object"
    ? { ...DEFAULT_APPEARANCE, ...saved }
    : { ...DEFAULT_APPEARANCE };
  if (!THEMES[base.theme]) base.theme = DEFAULT_APPEARANCE.theme;
  return base;
}

export function getActiveThemeId() {
  return getAppearanceSettings().theme;
}

export function getThemeTokens(themeId = null) {
  return THEMES[themeId ?? getActiveThemeId()] ?? THEMES["slate-terminal"];
}

export function updateAppearanceSetting(key, value) {
  const next = { ...getAppearanceSettings(), [key]: value };
  setShared("itcc.appearance", next);
  return next;
}

// Dynamic proxy so every view reading C.<token> updates immediately on theme switch without restarting Herdr.
export const C = new Proxy(THEMES["slate-terminal"], {
  get(_target, prop) {
    const t = getThemeTokens();
    return prop in t ? t[prop] : THEMES["slate-terminal"][prop];
  },
  ownKeys() {
    return Object.keys(THEMES["slate-terminal"]);
  },
  getOwnPropertyDescriptor(_target, prop) {
    const t = getThemeTokens();
    if (prop in t) {
      return { enumerable: true, configurable: true, value: t[prop] };
    }
    return undefined;
  },
});

export const CHALK_TEX_PATH = "mods/itcc/assets/themes/graphite-chalkboard/chalkboard-texture.png";
export const CHALK_STROKE_PATH = "mods/itcc/assets/themes/graphite-chalkboard/chalk-stroke.png";

export function uiFontSize(delta = 0) {
  return Math.max(11, Math.min(16, (getAppearanceSettings().fontSize ?? 13) + delta));
}

export function uiGap(base = 6) {
  const sp = getAppearanceSettings().lineSpacing;
  if (sp === "compact") return Math.max(2, base - 2);
  if (sp === "relaxed") return base + 3;
  return base;
}

export function uiBorderColor(focused = false) {
  const intensity = getAppearanceSettings().borderIntensity;
  if (focused) return C.chalk;
  if (intensity === "subtle") return C.borderInner;
  if (intensity === "chalk") return C.chalk;
  return C.border;
}

const STATUS_KEY_MAP = {
  online: "green",
  working: "green",
  running: "green",
  completed: "green",
  review: "purple",
  pending: "amber",
  starting: "amber",
  awaiting_input: "amber",
  todo: "slate",
  idle: "slate",
  offline: "offline",
  unknown: "dim",
  error: "red",
  failed: "red",
  denied: "red",
  approved: "green",
  passed: "green",
  ok: "green",
  stopped: "offline",
  cancelled: "offline",
};

export const STATUS_COLORS = new Proxy(STATUS_KEY_MAP, {
  get(target, prop) {
    const key = target[prop];
    return key ? C[key] : C.slate;
  },
});

const PRIORITY_KEY_MAP = {
  P0: "red",
  P1: "amber",
  P2: "purple",
  P3: "slate",
};

export const PRIORITY_COLORS = new Proxy(PRIORITY_KEY_MAP, {
  get(target, prop) {
    const key = target[prop];
    return key ? C[key] : C.slate;
  },
});

export function chalkboardLayer(opacity = null) {
  const op = opacity ?? getAppearanceSettings().chalkTextureIntensity ?? 0;
  return image(CHALK_TEX_PATH)
    .absolute()
    .inset_0()
    .w_full()
    .h_full()
    .opacity(op);
}

export function sectionBadge(label) {
  return div()
    .flex_none()
    .px(8)
    .py(3)
    .bg(C.heading)
    .text_size(uiFontSize(-0.5))
    .font_semibold()
    .text_color(C.text)
    .child(label);
}

export function columnHeader(label) {
  return div()
    .w_full()
    .flex_none()
    .px(8)
    .py(5)
    .bg(C.heading)
    .text_size(uiFontSize(-1))
    .font_semibold()
    .text_color(C.text)
    .child(label);
}

export function retroButton(id, label, onClick, opts = {}) {
  const active = Boolean(opts.active);
  const danger = Boolean(opts.danger);
  const disabled = Boolean(opts.disabled);
  const borderColor = danger ? C.red : active ? uiBorderColor(true) : uiBorderColor(false);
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
    .text_size(opts.size ?? uiFontSize(-1))
    .font_semibold()
    .text_color(textColor)
    .child(label);
  if (disabled) return el;
  return el
    .cursor_pointer()
    .hover((s) => s.bg(active ? C.sage : C.hover).border_color(uiBorderColor(true)))
    .on_click(onClick);
}

export function resolveAvatarAssetPath(name) {
  if (!name || typeof name !== "string") {
    return "mods/itcc/assets/avatars/generic-01.png";
  }
  if (name === "mascot-monitor" || name === "retro-computer") {
    return "mods/itcc/assets/mascots/retro-computer.png";
  }
  if (name === "mascot-dev" || name === "programmer-laptop") {
    return "mods/itcc/assets/mascots/programmer-laptop.png";
  }
  if (name === "cicd") {
    return "mods/itcc/assets/avatars/coordinator.png";
  }
  if (name.includes("/") || name.includes("\\") || name.endsWith(".svg") || name.endsWith(".png")) {
    return name;
  }
  return `mods/itcc/assets/avatars/${name}.png`;
}

export function pixelAvatar(name, w = 24, h = 24) {
  return div()
    .w(w)
    .h(h)
    .flex_none()
    .overflow_hidden()
    .child(image(resolveAvatarAssetPath(name)).w(w).h(h));
}

export function panelBox(id, opts = {}) {
  const texOp = opts.textureOpacity ?? getAppearanceSettings().chalkTextureIntensity ?? 0;
  const el = v_flex()
    .id(id)
    .relative()
    .overflow_hidden()
    .bg(C.panel)
    .border_1()
    .border_color(uiBorderColor(false));
  return texOp > 0 ? el.child(chalkboardLayer(texOp)) : el;
}

export function chalkDivider(label = null) {
  if (!label) {
    return div().w_full().h(1).my(4).bg(C.borderInner);
  }
  return h_flex()
    .w_full()
    .pt(8)
    .pb(3)
    .px(4)
    .items_center()
    .gap(6)
    .child(div().w(10).h(1).bg(C.border))
    .child(
      div()
        .text_size(uiFontSize(-2))
        .font_semibold()
        .text_color(C.muted)
        .child(label.toUpperCase()),
    )
    .child(div().flex_1().h(1).bg(C.border));
}

export function mockTag(label = "MOCK DATA") {
  return div()
    .flex_none()
    .px(6)
    .py(2)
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
