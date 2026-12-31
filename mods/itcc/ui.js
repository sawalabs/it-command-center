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
  "classic-chalkboard": {
    id: "classic-chalkboard",
    label: "Classic Chalkboard",
    bg: "#1D201C",
    bgSecondary: "#1D201C",
    panel: "#1E211D",
    terminal: "#1D201C",
    card: "#1E211D",
    hover: "#2B3028",
    olive: "#41473E",
    heading: "#41473E",
    activeNav: "#535F48",
    sage: "#535F48",
    border: "#65695F",
    chalk: "#8EAA7C",
    borderInner: "#41473E",
    text: "#C9C9BA",
    muted: "#A3A69A",
    dim: "#7F8378",
    offline: "#7F8378",
    green: "#8EAA7C",
    purple: "#AFA0B4",
    amber: "#BAAA76",
    red: "#B78080",
    slate: "#A3A69A",
    darkText: "#C9C9BA",
  },
};

export const THEME_ORDER = ["slate-terminal", "darcula", "classic-chalkboard"];

export const THEME_STYLES = {
  "classic-terminal": { id: "classic-terminal", label: "Classic Terminal" },
  "retro-comic": { id: "retro-comic", label: "Retro Comic" },
  chalk: { id: "chalk", label: "Chalk" },
};

export const THEME_STYLE_ORDER = ["classic-terminal", "retro-comic", "chalk"];

export const APPEARANCE_PRESETS = {
  chalk: {
    id: "chalk",
    label: "Chalk",
    theme: "classic-chalkboard",
    themeStyle: "chalk",
  },
};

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
  themeStyle: "classic-terminal",
  textSize: "medium",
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
  if (base.themeStyle === "chalkboard-comic") base.themeStyle = "chalk";
  if (!THEMES[base.theme]) base.theme = DEFAULT_APPEARANCE.theme;
  if (!THEME_STYLES[base.themeStyle]) base.themeStyle = DEFAULT_APPEARANCE.themeStyle;
  if (!TEXT_SIZE_PRESETS[base.textSize]) base.textSize = DEFAULT_APPEARANCE.textSize;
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

import {
  computeAspectFitSize,
  resolveAvatarAssetPath,
  resolveThemeAssetPath,
  resolveStyleAssetPath,
  TEXT_SIZE_PRESETS,
  TEXT_SIZE_ORDER,
  getTextScale,
  computeScaledFontSize,
} from "./roles.js";
export {
  computeAspectFitSize,
  resolveAvatarAssetPath,
  resolveThemeAssetPath,
  resolveStyleAssetPath,
  TEXT_SIZE_PRESETS,
  TEXT_SIZE_ORDER,
  getTextScale,
  computeScaledFontSize,
};

export const CHALK_TEX_PATH = resolveStyleAssetPath("chalk", "texture");
export const CHALK_STROKE_PATH = resolveStyleAssetPath("chalk", "stroke");
const CHALK_ASSET_CACHE = {
  tex: CHALK_TEX_PATH,
  strokeH: resolveStyleAssetPath("chalk", "stroke-h"),
  strokeV: resolveStyleAssetPath("chalk", "stroke-v"),
  divider: resolveStyleAssetPath("chalk", "divider"),
  cornerTl: resolveStyleAssetPath("chalk", "corner-tl"),
  cornerTr: resolveStyleAssetPath("chalk", "corner-tr"),
  cornerBl: resolveStyleAssetPath("chalk", "corner-bl"),
  cornerBr: resolveStyleAssetPath("chalk", "corner-br"),
};

export function uiTextSize(basePx = 12) {
  const prefs = getAppearanceSettings();
  return computeScaledFontSize(basePx, prefs.textSize, prefs.fontSize ?? 13);
}

export function uiFontSize(delta = 0) {
  const prefs = getAppearanceSettings();
  return computeScaledFontSize(13 + delta, prefs.textSize, prefs.fontSize ?? 13);
}

export function uiLineHeight(base = 16) {
  const scale = getTextScale(getAppearanceSettings().textSize);
  return Math.max(12, Math.round(base * scale));
}

export function uiGap(base = 6) {
  const prefs = getAppearanceSettings();
  const sp = prefs.lineSpacing;
  const scale = getTextScale(prefs.textSize);
  const scaled = scale > 1 ? Math.round(base * 1.15) : base;
  if (sp === "compact") return Math.max(2, scaled - 2);
  if (sp === "relaxed") return scaled + 3;
  return scaled;
}

export function uiBorderColor(focused = false) {
  const prefs = getAppearanceSettings();
  const intensity = prefs.borderIntensity;
  if (focused) return C.chalk;
  if (intensity === "subtle") return C.borderInner;
  if (intensity === "chalk" || prefs.themeStyle === "chalk") return C.chalk;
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
  const prefs = getAppearanceSettings();
  const isClassicChalk = prefs.theme === "classic-chalkboard";
  const isChalkStyle = prefs.themeStyle === "chalk";
  if (!isClassicChalk && !isChalkStyle) {
    return div().w(0).h(0);
  }
  const op = opacity ?? (isClassicChalk ? 0.9 : 0.45);
  const bgPath = isClassicChalk
    ? resolveThemeAssetPath("classic-chalkboard", "background")
    : CHALK_TEX_PATH;
  return image(bgPath)
    .absolute()
    .inset_0()
    .w_full()
    .h_full()
    .opacity(op);
}

function isChalkStyleActive() {
  return getAppearanceSettings().themeStyle === "chalk";
}

function applyChalkStrokeFrame(el, opacity = 0.78, withCorners = true) {
  let out = el
    .child(image(CHALK_ASSET_CACHE.strokeH).absolute().top_0().left_0().right_0().h(3).opacity(opacity))
    .child(image(CHALK_ASSET_CACHE.strokeH).absolute().bottom_0().left_0().right_0().h(3).opacity(opacity))
    .child(image(CHALK_ASSET_CACHE.strokeV).absolute().top_0().bottom_0().left_0().w(3).opacity(opacity))
    .child(image(CHALK_ASSET_CACHE.strokeV).absolute().top_0().bottom_0().right_0().w(3).opacity(opacity));
  if (withCorners) {
    out = out
      .child(image(CHALK_ASSET_CACHE.cornerTl).absolute().top_0().left_0().w(8).h(8).opacity(opacity))
      .child(image(CHALK_ASSET_CACHE.cornerTr).absolute().top_0().right_0().w(8).h(8).opacity(opacity))
      .child(image(CHALK_ASSET_CACHE.cornerBl).absolute().bottom_0().left_0().w(8).h(8).opacity(opacity))
      .child(image(CHALK_ASSET_CACHE.cornerBr).absolute().bottom_0().right_0().w(8).h(8).opacity(opacity));
  }
  return out;
}

export function themedBorder(el, opts = {}) {
  if (isChalkStyleActive()) {
    return applyChalkStrokeFrame(
      el.relative().overflow_hidden(),
      opts.opacity ?? 0.65,
      Boolean(opts.corners),
    );
  }
  return el.border_1().border_color(opts.borderColor ?? uiBorderColor(Boolean(opts.focused)));
}

export function chalkBorderOr(borderColor = null, opacity = 0.62) {
  return (el) => themedBorder(el, { borderColor, opacity });
}

export function cardBox(id, opts = {}) {
  const isChalk = isChalkStyleActive();
  let el = v_flex()
    .id(id)
    .relative()
    .overflow_hidden()
    .bg(opts.bg ?? C.card);
  if (isChalk) {
    if (opts.texture) {
      el = el.child(chalkboardLayer(opts.textureOpacity ?? 0.3));
    }
    return applyChalkStrokeFrame(el, opts.opacity ?? 0.62, Boolean(opts.corners));
  }
  return el.border_1().border_color(opts.borderColor ?? C.borderInner);
}

export function themedInput(inputEl, opts = {}) {
  const isChalk = isChalkStyleActive();
  let box = div()
    .relative()
    .overflow_hidden()
    .bg(opts.bg ?? C.card);
  if (opts.w != null) box = box.w(opts.w);
  if (opts.h != null) box = box.h(opts.h);
  box = box.child(inputEl);
  if (isChalk) {
    return applyChalkStrokeFrame(box, opts.opacity ?? 0.6, false);
  }
  return box.border_1().border_color(opts.borderColor ?? C.borderInner);
}

export function themedDialog(id, opts = {}) {
  return panelBox(id, { textureOpacity: opts.textureOpacity }).bg(opts.bg ?? C.panel);
}

export function sectionHeading(label, opts = {}) {
  return sectionBadge(label, opts);
}

export function sectionBadge(label) {
  const isChalk = isChalkStyleActive();
  const el = div()
    .flex_none()
    .relative()
    .overflow_hidden()
    .px(8)
    .py(3)
    .bg(C.heading)
    .text_size(uiFontSize(-0.5))
    .font_semibold()
    .text_color(isChalk ? "#DCDCC8" : C.text);
  if (!isChalk) return el.child(label);
  return el
    .child(chalkboardLayer(0.4))
    .child(image(resolveStyleAssetPath("chalk", "stroke-h")).absolute().bottom_0().left_0().right_0().h(2).opacity(0.75))
    .child(div().relative().child(label));
}

export function columnHeader(label) {
  const isChalk = isChalkStyleActive();
  const el = div()
    .w_full()
    .flex_none()
    .relative()
    .overflow_hidden()
    .px(8)
    .py(5)
    .bg(C.heading)
    .text_size(uiFontSize(-1))
    .font_semibold()
    .text_color(isChalk ? "#DCDCC8" : C.text);
  if (!isChalk) return el.child(label);
  return el
    .child(chalkboardLayer(0.4))
    .child(image(resolveStyleAssetPath("chalk", "stroke-h")).absolute().bottom_0().left_0().right_0().h(2).opacity(0.75))
    .child(div().relative().child(label));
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
  const isChalk = isChalkStyleActive();
  const el = div()
    .id(id)
    .relative()
    .overflow_hidden()
    .flex_none()
    .px(opts.px ?? (getTextScale(getAppearanceSettings().textSize) > 1 ? 12 : 10))
    .py(opts.py ?? (getTextScale(getAppearanceSettings().textSize) > 1 ? 5 : 4))
    .bg(active ? C.sage : C.card)
    .when(!isChalk, (b) => b.border_1().border_color(disabled ? C.borderInner : borderColor))
    .text_size(opts.size ?? uiFontSize(-1))
    .font_semibold()
    .text_color(textColor)
    .when(isChalk && !disabled, (b) => applyChalkStrokeFrame(b, active ? 0.9 : 0.62, false))
    .child(label);
  if (disabled) return el;
  return el
    .cursor_pointer()
    .hover((s) => s.bg(active ? C.sage : C.hover).border_color(uiBorderColor(true)))
    .on_click(onClick);
}

export function pixelAvatar(name, w = 24, h = 24) {
  const styleId = getAppearanceSettings().themeStyle;
  const fitted = computeAspectFitSize(name, w, h, styleId);
  const prefer2x = fitted.w >= 48 || fitted.h >= 48;
  return div()
    .w(w)
    .h(h)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .overflow_hidden()
    .child(image(resolveAvatarAssetPath(name, { prefer2x, styleId })).w(fitted.w).h(fitted.h));
}

export function panelBox(id, opts = {}) {
  const prefs = getAppearanceSettings();
  const isClassicChalk = prefs.theme === "classic-chalkboard";
  const isChalk = prefs.themeStyle === "chalk";
  const defaultTex = isClassicChalk ? 0.9 : isChalk ? 0.45 : 0;
  const texOp = isClassicChalk || isChalk ? (opts.textureOpacity ?? defaultTex) : 0;
  let el = v_flex()
    .id(id)
    .relative()
    .overflow_hidden()
    .bg(C.panel);
  if (isChalk) {
    if (texOp > 0) el = el.child(chalkboardLayer(texOp));
    return applyChalkStrokeFrame(el, 0.78, true);
  }
  el = el.border_1().border_color(uiBorderColor(false));
  return texOp > 0 ? el.child(chalkboardLayer(texOp)) : el;
}

export function chalkDivider(label = null) {
  const isChalk = isChalkStyleActive();
  const divPath = resolveStyleAssetPath("chalk", "divider");
  if (!label) {
    return isChalk
      ? image(divPath).w_full().h(3).my(4).opacity(0.75)
      : div().w_full().h(1).my(4).bg(C.borderInner);
  }
  return h_flex()
    .w_full()
    .pt(8)
    .pb(3)
    .px(4)
    .items_center()
    .gap(6)
    .child(isChalk ? image(divPath).w(12).h(3).opacity(0.75) : div().w(10).h(1).bg(C.border))
    .child(
      div()
        .text_size(uiFontSize(-2))
        .font_semibold()
        .text_color(isChalk ? "#DCDCC8" : C.muted)
        .child(label.toUpperCase()),
    )
    .child(isChalk ? image(divPath).flex_1().h(3).opacity(0.75) : div().flex_1().h(1).bg(C.border));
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
