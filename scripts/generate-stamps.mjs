/**
 * Build the studio stamp library.
 *
 *   node scripts/generate-stamps.mjs [--svg-dir <dir>]
 *
 * SVGs are composed from lucide-react glyphs, measured with the shipped Inter
 * Variable font in Chrome, and rasterised at 4x into transparent PNGs.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BadgeCheck,
  BookOpen,
  Bookmark,
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  CircleDot,
  Clock,
  CornerDownRight,
  CornerUpRight,
  Eye,
  FileCheck2,
  FileSearch,
  Flag,
  Flame,
  GraduationCap,
  Heart,
  HelpCircle,
  Inbox,
  KeyRound,
  Lightbulb,
  Link2,
  ListChecks,
  Lock,
  MessageSquare,
  MoveHorizontal,
  Paperclip,
  PenLine,
  PenTool,
  Pin,
  RefreshCw,
  RotateCcw,
  Search,
  SearchCheck,
  Send,
  Shield,
  Sigma,
  SkipForward,
  Sparkles,
  Star,
  Target,
  ThumbsDown,
  ThumbsUp,
  X,
  Zap,
} from "lucide-react";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCALE = 4;
const FONT_FAMILY = '"Inter Variable", "Inter", "Segoe UI", Arial, sans-serif';
const PYTHON = process.env.PYTHON ?? "python";

const PALETTE = {
  blue: { ink: "#0A84FF", tint: "rgba(10,132,255,0.12)" },
  green: { ink: "#15803D", tint: "rgba(21,128,61,0.12)" },
  teal: { ink: "#0F766E", tint: "rgba(15,118,110,0.12)" },
  indigo: { ink: "#4338CA", tint: "rgba(67,56,202,0.12)" },
  violet: { ink: "#6D28D9", tint: "rgba(109,40,217,0.12)" },
  amber: { ink: "#B45309", tint: "rgba(217,119,6,0.13)" },
  red: { ink: "#DC2626", tint: "rgba(220,38,38,0.11)" },
  slate: { ink: "#334155", tint: "rgba(51,65,85,0.10)" },
};

const ICONS = {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BadgeCheck,
  BookOpen,
  Bookmark,
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  CircleDot,
  Clock,
  CornerDownRight,
  CornerUpRight,
  Eye,
  FileCheck2,
  FileSearch,
  Flag,
  Flame,
  GraduationCap,
  Heart,
  HelpCircle,
  Inbox,
  KeyRound,
  Lightbulb,
  Link2,
  ListChecks,
  Lock,
  MessageSquare,
  MoveHorizontal,
  Paperclip,
  PenLine,
  PenTool,
  Pin,
  RefreshCw,
  RotateCcw,
  Search,
  SearchCheck,
  Send,
  Shield,
  Sigma,
  SkipForward,
  Sparkles,
  Star,
  Target,
  ThumbsDown,
  ThumbsUp,
  X,
  Zap,
};

// ---------------------------------------------------------------------------
// Catalog data
// ---------------------------------------------------------------------------

const STATUS = [
  { slug: "approved", name: "APPROVED", ink: "green", style: "bordered", icon: "Check", tilt: true },
  { slug: "verified", name: "VERIFIED", ink: "green", style: "pill", icon: "BadgeCheck" },
  { slug: "final", name: "FINAL", ink: "blue", style: "bordered" },
  { slug: "reviewed", name: "REVIEWED", ink: "teal", style: "bordered", icon: "Eye" },
  { slug: "draft", name: "DRAFT", ink: "slate", style: "dashed", dash: "4.6 3.4" },
  { slug: "pending", name: "PENDING", ink: "amber", style: "pill", icon: "Clock" },
  { slug: "rejected", name: "REJECTED", ink: "red", style: "bordered", icon: "X", tilt: true },
  { slug: "revised", name: "REVISED", ink: "indigo", style: "pill", icon: "RefreshCw" },
  { slug: "confidential", name: "CONFIDENTIAL", ink: "red", style: "seal", tilt: true },
  { slug: "urgent", name: "URGENT", ink: "red", style: "urgent", icon: "Zap" },
  { slug: "paid", name: "PAID", ink: "green", style: "bordered" },
  { slug: "void", name: "VOID", ink: "red", style: "dashed", dash: "6 3.2", tilt: true },
  { slug: "copy", name: "COPY", ink: "slate", style: "outline" },
  { slug: "sample", name: "SAMPLE", ink: "slate", style: "dashed-outline", dash: "4.6 3.4" },
  { slug: "archive", name: "ARCHIVE", ink: "slate", style: "pill", icon: "Archive" },
  { slug: "internal", name: "INTERNAL", ink: "slate", iconInk: "red", style: "pill", icon: "Shield" },
];

const OFFICE = [
  { slug: "sign-here", name: "Sign Here", ink: "blue", icon: "PenTool" },
  { slug: "initial-here", name: "Initial Here", ink: "blue", icon: "PenLine" },
  { slug: "date", name: "Date", ink: "slate", icon: "Calendar", special: "date" },
  { slug: "checked", name: "Checked", ink: "green", icon: "Check" },
  { slug: "received", name: "Received", ink: "teal", icon: "Inbox" },
  { slug: "completed", name: "Completed", ink: "green", icon: "CheckCheck" },
  { slug: "action-required", name: "Action Required", ink: "amber", icon: "AlertCircle" },
  { slug: "follow-up", name: "Follow Up", ink: "amber", icon: "CornerUpRight" },
  { slug: "for-review", name: "For Review", ink: "teal", icon: "FileSearch" },
  { slug: "attach-here", name: "Attach Here", ink: "slate", icon: "Paperclip" },
  { slug: "submitted", name: "Submitted", ink: "blue", icon: "Send" },
  { slug: "original", name: "Original", ink: "indigo", icon: "FileCheck2" },
];

const STUDY = [
  { slug: "key-point", name: "KEY POINT", ink: "amber", icon: "KeyRound" },
  { slug: "high-yield", name: "HIGH YIELD", ink: "red", iconInk: "amber", icon: "Flame" },
  { slug: "exam", name: "EXAM", ink: "red", icon: "GraduationCap" },
  { slug: "important", name: "IMPORTANT", ink: "red", icon: "AlertTriangle" },
  { slug: "remember", name: "REMEMBER", ink: "indigo", icon: "Bookmark" },
  { slug: "review-later", name: "REVIEW LATER", ink: "amber", icon: "RotateCcw" },
  { slug: "definition", name: "DEFINITION", ink: "teal", icon: "BookOpen" },
  { slug: "example", name: "EXAMPLE", ink: "blue", icon: "Lightbulb" },
  { slug: "formula", name: "FORMULA", ink: "indigo", icon: "Sigma" },
  { slug: "summary", name: "SUMMARY", ink: "teal", icon: "ListChecks" },
  { slug: "todo", name: "TODO", ink: "blue", icon: "CircleDot" },
  { slug: "done", name: "DONE", ink: "green", icon: "CheckCircle2" },
  { slug: "question", name: "QUESTION", ink: "violet", icon: "HelpCircle" },
  { slug: "verify", name: "VERIFY", ink: "slate", icon: "SearchCheck" },
  { slug: "read", name: "READ", ink: "green", icon: "Eye" },
  { slug: "skip", name: "SKIP", ink: "slate", icon: "SkipForward" },
];

const MARKS = [
  { slug: "check", name: "Check", ink: "green", icon: "Check" },
  { slug: "cross", name: "Cross", ink: "red", icon: "X" },
  { slug: "question", name: "Question", ink: "violet", icon: "HelpCircle" },
  { slug: "alert", name: "Alert", ink: "red", icon: "AlertCircle" },
  { slug: "warning", name: "Warning", ink: "amber", icon: "AlertTriangle" },
  { slug: "star", name: "Star", ink: "amber", icon: "Star", fill: 0.24 },
  { slug: "heart", name: "Heart", ink: "red", icon: "Heart", fill: 0.24 },
  { slug: "bookmark", name: "Bookmark", ink: "blue", icon: "Bookmark" },
  { slug: "pin", name: "Pin", ink: "red", icon: "Pin" },
  { slug: "flag", name: "Flag", ink: "amber", icon: "Flag" },
  { slug: "idea", name: "Idea", ink: "amber", icon: "Lightbulb" },
  { slug: "lock", name: "Lock", ink: "slate", icon: "Lock" },
  { slug: "eye", name: "Eye", ink: "teal", icon: "Eye" },
  { slug: "sparkle", name: "Sparkle", ink: "indigo", icon: "Sparkles" },
  { slug: "thumbs-up", name: "Thumbs Up", ink: "green", icon: "ThumbsUp" },
  { slug: "thumbs-down", name: "Thumbs Down", ink: "red", icon: "ThumbsDown" },
];

const NUMBERS = [
  ...Array.from({ length: 10 }, (_, index) => ({
    slug: String(index + 1),
    name: String(index + 1),
    ink: "blue",
    letter: false,
  })),
  ...Array.from({ length: 6 }, (_, index) => ({
    slug: String.fromCharCode(97 + index),
    name: String.fromCharCode(65 + index),
    ink: "indigo",
    letter: true,
  })),
];

const POINTERS = [
  { slug: "arrow-right", name: "Arrow Right", ink: "blue", icon: "ArrowRight" },
  { slug: "arrow-left", name: "Arrow Left", ink: "blue", icon: "ArrowLeft" },
  { slug: "arrow-up", name: "Arrow Up", ink: "blue", icon: "ArrowUp" },
  { slug: "arrow-down", name: "Arrow Down", ink: "blue", icon: "ArrowDown" },
  { slug: "arrow-up-right", name: "Arrow Up-Right", ink: "blue", icon: "ArrowUpRight" },
  { slug: "arrow-down-right", name: "Arrow Down-Right", ink: "blue", icon: "ArrowDownRight" },
  { slug: "turn-right", name: "Turn Right", ink: "indigo", icon: "CornerDownRight" },
  { slug: "bidirectional", name: "Bidirectional", ink: "slate", icon: "MoveHorizontal", wide: true },
  { slug: "focus-ring", name: "Focus Ring", ink: "red", icon: "Target" },
  { slug: "note-bubble", name: "Note Bubble", ink: "amber", icon: "MessageSquare", wide: true, rx: 10.5 },
  { slug: "inspect", name: "Inspect", ink: "teal", icon: "Search" },
  { slug: "link", name: "Link", ink: "indigo", icon: "Link2" },
];

const PRIORITY = [
  { slug: "p1", name: "P1", kind: "grade-p", ink: "red" },
  { slug: "p2", name: "P2", kind: "grade-p", ink: "amber" },
  { slug: "p3", name: "P3", kind: "grade-p", ink: "blue" },
  { slug: "high", name: "HIGH", kind: "dot", ink: "red" },
  { slug: "medium", name: "MEDIUM", kind: "dot", ink: "amber" },
  { slug: "low", name: "LOW", kind: "dot", ink: "slate" },
  { slug: "1-star", name: "1 Star", kind: "stars", ink: "amber", count: 1 },
  { slug: "3-stars", name: "3 Stars", kind: "stars", ink: "amber", count: 3 },
  { slug: "5-stars", name: "5 Stars", kind: "stars", ink: "amber", count: 5 },
  { slug: "a-plus", name: "A+", kind: "a-plus", ink: "green" },
];

const GROUPS = [
  { slug: "status", name: "Status", description: "Approval, review and document state stamps", recipes: STATUS },
  { slug: "office", name: "Office", description: "Everyday signing, routing and filing badges", recipes: OFFICE },
  { slug: "study", name: "Study", description: "Textbook, lecture and exam annotation badges", recipes: STUDY },
  { slug: "marks", name: "Marks", description: "Quick icon marks for feedback and emphasis", recipes: MARKS },
  { slug: "numbers", name: "Numbers", description: "Numbered steps and lettered choices", recipes: NUMBERS },
  { slug: "pointers", name: "Pointers", description: "Directional arrows and callout markers", recipes: POINTERS },
  { slug: "priority", name: "Priority", description: "Priority levels and compact ratings", recipes: PRIORITY },
];

// ---------------------------------------------------------------------------
// Shared SVG helpers and browser-measured text metrics
// ---------------------------------------------------------------------------

const trim = (value, digits = 2) => {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return String(Object.is(rounded, -0) ? 0 : rounded);
};

const escapeXml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const TEXT_STYLES = {
  status: { weight: 600, trackingEm: 0.08, tabular: false },
  office: { weight: 600, trackingEm: 0.01, tabular: false },
  study: { weight: 600, trackingEm: 0.06, tabular: false },
  priorityLabel: { weight: 600, trackingEm: 0.06, tabular: false },
  priorityP: { weight: 600, trackingEm: 0.04, tabular: false },
  priorityGrade: { weight: 600, trackingEm: 0.02, tabular: false },
  numbers: { weight: 600, trackingEm: 0, tabular: true },
};
const SIZES = [11, 11.5,12, 12.5, 13, 13.5, 14, 14.5, 15, 15.5, 16];

const textSpecs = new Map();
function textKey(style, text) {
  const spec = TEXT_STYLES[style];
  if (!spec) throw new Error(`Unknown text style: ${style}`);
  const key = `${style}|${text}`;
  if (!textSpecs.has(key)) {
    textSpecs.set(key, {
      key,
      text,
      weight: spec.weight,
      trackingEm: spec.trackingEm,
      tabular: spec.tabular,
      sizes: SIZES,
    });
  }
  return key;
}

let textWidths = new Map();

function widthOf(key, size) {
  const table = textWidths.get(key);
  if (!table) throw new Error(`Text was not measured: ${key}`);
  const width = table[String(size)];
  if (typeof width !== "number") throw new Error(`Missing width for ${key} at ${size}px`);
  return width;
}

function textEl({ x, y, text, size, ink, style, anchor = "start", opacity }) {
  const spec = TEXT_STYLES[style];
  const letterSpacing = spec.trackingEm ? ` letter-spacing="${trim(spec.trackingEm * size, 3)}"` : "";
  const numeric = spec.tabular ? ' style="font-variant-numeric:tabular-nums"' : "";
  const alpha = opacity !== undefined ? ` opacity="${trim(opacity, 3)}"` : "";
  return (
    `<text x="${trim(x)}" y="${trim(y)}" font-family='${FONT_FAMILY}' font-size="${trim(size)}" ` +
    `font-weight="${spec.weight}" fill="${ink}" text-anchor="${anchor}"${letterSpacing}${numeric}${alpha}>` +
    `${escapeXml(text)}</text>`
  );
}

function iconEl(name, { cx, cy, size, ink, stroke = 1.85, fillOpacity = 0, opacity }) {
  const Icon = ICONS[name];
  if (!Icon) throw new Error(`Unknown icon: ${name}`);
  const html = renderToStaticMarkup(createElement(Icon, { size: 24, strokeWidth: 2 }));
  let inner = html.slice(html.indexOf(">") + 1, html.lastIndexOf("</svg>"));
  if (fillOpacity > 0) {
    inner = inner.replace(
      /<(path|polygon|circle|rect|ellipse|polyline)\b/g,
      `<$1 fill="${ink}" fill-opacity="${trim(fillOpacity, 3)}"`,
    );
  }
  const scale = size / 24;
  const alpha = opacity !== undefined ? ` opacity="${trim(opacity, 3)}"` : "";
  return (
    `<g transform="translate(${trim(cx - size / 2)} ${trim(cy - size / 2)}) scale(${trim(scale, 4)})" ` +
    `fill="none" stroke="${ink}" stroke-width="${trim(stroke / scale, 3)}" ` +
    `stroke-linecap="round" stroke-linejoin="round"${alpha}>${inner}</g>`
  );
}

function rect({ x, y, w, h, rx, fill, ink, stroke = 1.8, dash }) {
  const dashed = dash ? ` stroke-dasharray="${dash}"` : "";
  return (
    `<rect x="${trim(x)}" y="${trim(y)}" width="${trim(w)}" height="${trim(h)}" ` +
    `rx="${trim(rx)}" fill="${fill}" stroke="${ink}" stroke-width="${trim(stroke)}"${dashed}/>`
  );
}

const evenCeil = (value) => Math.ceil((value - 0.001) / 2) * 2;

function fitLabel({ style, text, sizes, iconSize = 0, gap = 0, padInner, mx, minW, maxW }) {
  const key = textKey(style, text);
  for (const size of sizes) {
    const tw = widthOf(key, size);
    const contentW = (iconSize ? iconSize + gap : 0) + tw;
    const width = Math.max(minW, evenCeil(contentW + 2 * padInner + 2 * mx));
    if (width <= maxW) return { width, size, tw, contentW, key };
  }
  throw new Error(`Label does not fit ${minW}–${maxW}px: ${text}`);
}

const svgShell = (width, height, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${trim(width)}" height="${trim(height)}" ` +
  `viewBox="0 0 ${trim(width)} ${trim(height)}" fill="none">${body}</svg>`;

// ---------------------------------------------------------------------------
// Per-family renderers
// ---------------------------------------------------------------------------

function renderStatus(recipe) {
  const { ink, tint } = PALETTE[recipe.ink];
  const iconInk = recipe.iconInk ? PALETTE[recipe.iconInk].ink : ink;
  const tilt = Boolean(recipe.tilt);
  const stroke = recipe.style === "urgent" ? 2 : 1.8;
  const H = tilt ? 46 : 42;
  const maxW = 160;
  const minW = 120;
  const flipped = recipe.style === "outline" || recipe.style === "dashed-outline";
  const sizes = [14.5, 14, 13.5, 13, 12.5, 12, 11.5, 11];
  const iconSize = recipe.icon ? 16 : 0;
  const gap = recipe.icon ? 7 : 0;
  const mx = tilt ? 8.2 : 4.2 + stroke / 2;
  const padInner = recipe.style === "seal" ? 14 : tilt ? 11 : 12;
  const fitted = fitLabel({ style: "status", text: recipe.name, sizes, iconSize, gap, padInner, mx, minW, maxW });
  const W = fitted.width;
  const cx = W / 2;
  const cy = H / 2;
  const frameX = mx;
  const frameW = W - 2 * mx;
  const frameY = tilt ? (H - 25.5) / 2 : mx;
  const frameH = tilt ? 25.5 : H - 2 * mx;
  const rx = recipe.style === "pill" ? frameH / 2 : recipe.style === "seal" ? 7 : 8;
  const fill = flipped ? "none" : tint;

  let frame;
  if (recipe.style === "seal") {
    frame =
      rect({ x: frameX, y: frameY, w: frameW, h: frameH, rx, fill: tint, ink, stroke }) +
      rect({ x: frameX + 3, y: frameY + 3, w: frameW - 6, h: frameH - 6, rx: 4.2, fill: "none", ink, stroke: 1.1 });
  } else {
    frame = rect({ x: frameX, y: frameY, w: frameW, h: frameH, rx, fill, ink, stroke, dash: recipe.dash });
  }

  const textY = cy + 0.36 * fitted.size;
  let content;
  if (recipe.icon) {
    const startX = cx - fitted.contentW / 2;
    content =
      iconEl(recipe.icon, { cx: startX + iconSize / 2, cy, size: iconSize, ink: iconInk, stroke: 1.85 }) +
      textEl({ x: startX + iconSize + gap, y: textY, text: recipe.name, size: fitted.size, ink, style: "status" });
  } else {
    content = textEl({
      x: cx,
      y: textY,
      text: recipe.name,
      size: fitted.size,
      ink,
      style: "status",
      anchor: "middle",
    });
  }

  const body = tilt ? `<g transform="rotate(-4 ${trim(cx)} ${trim(cy)})">${frame}${content}</g>` : `${frame}${content}`;
  return { width: W, height: H, svg: svgShell(W, H, body) };
}

function renderOffice(recipe) {
  const { ink, tint } = PALETTE[recipe.ink];
  const H = 40;
  const stroke = 1.8;
  const inset = 4.2 + stroke / 2;
  if (recipe.special === "date") {
    const W = 152;
    const frameX = inset;
    const frameY = inset;
    const frameW = W - 2 * inset;
    const frameH = H - 2 * inset;
    const cy = H / 2;
    const labelSize = 14;
    const labelKey = textKey("office", recipe.name);
    const labelW = widthOf(labelKey, labelSize);
    const contentLeft = frameX + 12;
    const iconSize = 16;
    const icon = iconEl(recipe.icon, { cx: contentLeft + iconSize / 2, cy, size: iconSize, ink, stroke: 1.85 });
    const labelX = contentLeft + iconSize + 6;
    const baseline = cy + 0.36 * labelSize;
    const label = textEl({ x: labelX, y: baseline, text: recipe.name, size: labelSize, ink, style: "office" });
    const lineX1 = labelX + labelW + 8;
    const lineX2 = W - inset - 12;
    const writeLine =
      `<line x1="${trim(lineX1)}" y1="${trim(baseline + 0.4)}" x2="${trim(lineX2)}" y2="${trim(baseline + 0.4)}" ` +
      `stroke="${ink}" stroke-width="1.3" stroke-linecap="round" opacity="0.55"/>`;
    const frame = rect({ x: frameX, y: frameY, w: frameW, h: frameH, rx: 10, fill: tint, ink, stroke });
    return { width: W, height: H, svg: svgShell(W, H, frame + icon + label + writeLine) };
  }

  const iconSize = 16;
  const gap = 7;
  const padInner = 13;
  const fitted = fitLabel({
    style: "office",
    text: recipe.name,
    sizes: [14.5, 14, 13.5, 13, 12.5, 12],
    iconSize,
    gap,
    padInner,
    mx: inset,
    minW: 120,
    maxW: 160,
  });
  const W = fitted.width;
  const frameW = W - 2 * inset;
  const frameH = H - 2 * inset;
  const cx = W / 2;
  const cy = H / 2;
  const startX = cx - fitted.contentW / 2;
  const frame = rect({ x: inset, y: inset, w: frameW, h: frameH, rx: frameH / 2, fill: tint, ink, stroke });
  const icon = iconEl(recipe.icon, { cx: startX + iconSize / 2, cy, size: iconSize, ink, stroke: 1.85 });
  const label = textEl({
    x: startX + iconSize + gap,
    y: cy + 0.36 * fitted.size,
    text: recipe.name,
    size: fitted.size,
    ink,
    style: "office",
  });
  return { width: W, height: H, svg: svgShell(W, H, frame + icon + label) };
}

function renderStudy(recipe) {
  const { ink, tint } = PALETTE[recipe.ink];
  const iconInk = recipe.iconInk ? PALETTE[recipe.iconInk].ink : ink;
  const H = 42;
  const stroke = 1.8;
  const inset = 4.2 + stroke / 2;
  const iconSize = 15;
  const gap = 6;
  const padInner = 12;
  const fitted = fitLabel({
    style: "study",
    text: recipe.name,
    sizes: [13.5, 13, 12.5, 12, 11.5, 11],
    iconSize,
    gap,
    padInner,
    mx: inset,
    minW: 104,
    maxW: 172,
  });
  const W = fitted.width;
  const cx = W / 2;
  const cy = H / 2;
  const frame = rect({ x: inset, y: inset, w: W - 2 * inset, h: H - 2 * inset, rx: 10, fill: tint, ink, stroke });
  const startX = cx - fitted.contentW / 2;
  const icon = iconEl(recipe.icon, { cx: startX + iconSize / 2, cy, size: iconSize, ink: iconInk, stroke: 1.85 });
  const label = textEl({
    x: startX + iconSize + gap,
    y: cy + 0.36 * fitted.size,
    text: recipe.name,
    size: fitted.size,
    ink,
    style: "study",
  });
  return { width: W, height: H, svg: svgShell(W, H, frame + icon + label) };
}

function renderMark(recipe) {
  const { ink, tint } = PALETTE[recipe.ink];
  const W = 44;
  const H = 44;
  const r = 16.9;
  const badge = `<circle cx="22" cy="22" r="${r}" fill="${tint}" stroke="${ink}" stroke-width="1.8"/>`;
  const icon = iconEl(recipe.icon, {
    cx: 22,
    cy: 22,
    size: 22,
    ink,
    stroke: 1.9,
    fillOpacity: recipe.fill ?? 0,
  });
  return { width: W, height: H, svg: svgShell(W, H, badge + icon) };
}

function renderNumber(recipe) {
  const { ink, tint } = PALETTE[recipe.ink];
  const W = 36;
  const H = 36;
  const r = 13.1;
  const circle = `<circle cx="18" cy="18" r="${r}" fill="${tint}" stroke="${ink}" stroke-width="1.5"/>`;
  const size = recipe.name.length > 1 ? 13 : 15;
  textKey("numbers", recipe.name);
  const label = textEl({
    x: 18,
    y: 18 + 0.36 * size,
    text: recipe.name,
    size,
    ink,
    style: "numbers",
    anchor: "middle",
  });
  return { width: W, height: H, svg: svgShell(W, H, circle + label) };
}

function renderPointer(recipe) {
  const { ink, tint } = PALETTE[recipe.ink];
  if (recipe.wide) {
    const W = 52;
    const H = 40;
    const stroke = 1.8;
    const inset = 4.2 + stroke / 2;
    const frameH = H - 2 * inset;
    const rx = recipe.rx ?? frameH / 2;
    const frame = rect({ x: inset, y: inset, w: W - 2 * inset, h: frameH, rx, fill: tint, ink, stroke });
    const icon = iconEl(recipe.icon, { cx: W / 2, cy: H / 2, size: 21, ink, stroke: 1.95 });
    return { width: W, height: H, svg: svgShell(W, H, frame + icon) };
  }
  const W = 44;
  const H = 44;
  const badge = `<circle cx="22" cy="22" r="16.9" fill="${tint}" stroke="${ink}" stroke-width="1.8"/>`;
  const icon = iconEl(recipe.icon, { cx: 22, cy: 22, size: 23, ink, stroke: 1.95 });
  return { width: W, height: H, svg: svgShell(W, H, badge + icon) };
}

function renderPriority(recipe) {
  const { ink, tint } = PALETTE[recipe.ink];
  const H = 32;
  const stroke = 1.8;
  const inset = 4.2 + stroke / 2;
  const frameH = H - 2 * inset;
  const cy = H / 2;

  if (recipe.kind === "grade-p") {
    const W = 72;
    const frame = rect({ x: inset, y: inset, w: W - 2 * inset, h: frameH, rx: frameH / 2, fill: tint, ink, stroke });
    const size = 14.5;
    textKey("priorityP", recipe.name);
    const label = textEl({
      x: W / 2,
      y: cy + 0.36 * size,
      text: recipe.name,
      size,
      ink,
      style: "priorityP",
      anchor: "middle",
    });
    return { width: W, height: H, svg: svgShell(W, H, frame + label) };
  }

  if (recipe.kind === "dot") {
    const dotR = 2.8;
    const gap = 5.5;
    const padInner = 9;
    const key = textKey("priorityLabel", recipe.name);
    let chosen = null;
    for (const size of [12.5, 12, 11.5, 11]) {
      const tw = widthOf(key, size);
      const contentW = 2 * dotR + gap + tw;
      const width = Math.max(72, evenCeil(contentW + 2 * padInner + 2 * inset));
      if (width <= 112) {
        chosen = { width, size, tw, contentW };
        break;
      }
    }
    if (!chosen) throw new Error(`Priority label does not fit: ${recipe.name}`);
    const { width: W, size, contentW } = chosen;
    const frame = rect({ x: inset, y: inset, w: W - 2 * inset, h: frameH, rx: frameH / 2, fill: tint, ink, stroke });
    const startX = W / 2 - contentW / 2;
    const dot = `<circle cx="${trim(startX + dotR)}" cy="${trim(cy)}" r="${dotR}" fill="${ink}"/>`;
    const label = textEl({
      x: startX + 2 * dotR + gap,
      y: cy + 0.36 * size,
      text: recipe.name,
      size,
      ink,
      style: "priorityLabel",
    });
    return { width: W, height: H, svg: svgShell(W, H, frame + dot + label) };
  }

  if (recipe.kind === "stars") {
    const W = 100;
    const frame = rect({ x: inset, y: inset, w: W - 2 * inset, h: frameH, rx: frameH / 2, fill: tint, ink, stroke });
    const starSize = 13;
    const starGap = 1.5;
    const total = 5 * starSize + 4 * starGap;
    const startX = W / 2 - total / 2;
    let stars = "";
    for (let index = 0; index < 5; index += 1) {
      const cx = startX + starSize / 2 + index * (starSize + starGap);
      const filled = index < recipe.count;
      stars += iconEl("Star", {
        cx,
        cy,
        size: starSize,
        ink,
        stroke: filled ? 1.55 : 1.5,
        fillOpacity: filled ? 1 : 0,
        opacity: filled ? undefined : 0.38,
      });
    }
    return { width: W, height: H, svg: svgShell(W, H, frame + stars) };
  }

  if (recipe.kind === "a-plus") {
    const W = 72;
    const frame = rect({ x: inset, y: inset, w: W - 2 * inset, h: frameH, rx: 8, fill: tint, ink, stroke });
    const size = 14.5;
    textKey("priorityGrade", recipe.name);
    const label = textEl({
      x: W / 2,
      y: cy + 0.36 * size,
      text: recipe.name,
      size,
      ink,
      style: "priorityGrade",
      anchor: "middle",
    });
    return { width: W, height: H, svg: svgShell(W, H, frame + label) };
  }

  throw new Error(`Unknown priority kind: ${recipe.kind}`);
}

const RENDERERS = {
  status: renderStatus,
  office: renderOffice,
  study: renderStudy,
  marks: renderMark,
  numbers: renderNumber,
  pointers: renderPointer,
  priority: renderPriority,
};

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

function parseArgs() {
  const args = process.argv.slice(2);
  let svgDir = null;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--svg-dir") {
      svgDir = path.resolve(args[index + 1] ?? "");
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${args[index]}`);
    }
  }
  return { svgDir };
}

function main() {
  const { svgDir } = parseArgs();

  // Register every label that will be rendered before measuring in Chrome.
  for (const recipe of STATUS) textKey("status", recipe.name);
  for (const recipe of OFFICE) textKey("office", recipe.name);
  for (const recipe of STUDY) {
    textKey("study", recipe.name);
  }
  for (const recipe of NUMBERS) textKey("numbers", recipe.name);
  for (const recipe of PRIORITY) {
    if (recipe.kind === "grade-p") textKey("priorityP", recipe.name);
    if (recipe.kind === "dot") textKey("priorityLabel", recipe.name);
    if (recipe.kind === "a-plus") textKey("priorityGrade", recipe.name);
  }

  const buildDir = path.join(os.tmpdir(), "dipion-reader-stamps-build");
  fs.rmSync(buildDir, { recursive: true, force: true });
  fs.mkdirSync(buildDir, { recursive: true });
  const helper = path.join(ROOT, "scripts", "rasterize_stamps.py");
  const measureSpecPath = path.join(buildDir, "measure-spec.json");
  const measureOutPath = path.join(buildDir, "measure-out.json");
  fs.writeFileSync(measureSpecPath, JSON.stringify([...textSpecs.values()], null, 2));
  execFileSync(PYTHON, [helper, "measure", measureSpecPath, measureOutPath], { stdio: "inherit" });
  textWidths = new Map(Object.entries(JSON.parse(fs.readFileSync(measureOutPath, "utf8"))));

  const stamps = [];
  const jobs = [];
  const seenIds = new Set();
  GROUPS.forEach((group, category) => {
    group.recipes.forEach((recipe, position) => {
      const id = `stamp-${group.slug}-${recipe.slug}`;
      if (seenIds.has(id)) throw new Error(`Duplicate stamp id: ${id}`);
      seenIds.add(id);
      const rendered = RENDERERS[group.slug](recipe);
      if (!Number.isInteger(rendered.width) || !Number.isInteger(rendered.height)) {
        throw new Error(`Non-integer logical size for ${id}: ${rendered.width}x${rendered.height}`);
      }
      stamps.push({
        id,
        groupSlug: group.slug,
        category,
        position,
        width: rendered.width,
        height: rendered.height,
        title: recipe.name,
      });
      jobs.push({
        id,
        slug: group.slug,
        width: rendered.width,
        height: rendered.height,
        svg: rendered.svg,
      });
    });
  });

  // Validate the catalogue before touching public assets.
  if (stamps.length !== 98) throw new Error(`Expected 98 stamps, built ${stamps.length}`);
  if (stamps[0].id !== "stamp-status-approved") throw new Error("stamp-status-approved must be first");
  if (new Set(stamps.map((stamp) => stamp.id)).size !== stamps.length) throw new Error("Stamp ids are not unique");
  for (const group of GROUPS) {
    const count = stamps.filter((stamp) => stamp.groupSlug === group.slug).length;
    if (count !== group.recipes.length) throw new Error(`Group count mismatch for ${group.slug}`);
  }

  if (svgDir) {
    fs.rmSync(svgDir, { recursive: true, force: true });
    fs.mkdirSync(svgDir, { recursive: true });
    for (const job of jobs) fs.writeFileSync(path.join(svgDir, `${job.id}.svg`), `${job.svg}\n`);
  }

  const stampsDir = path.join(ROOT, "public", "assets", "stamps");
  fs.rmSync(stampsDir, { recursive: true, force: true });

  const jobsPath = path.join(buildDir, "jobs.json");
  fs.writeFileSync(jobsPath, JSON.stringify(jobs));
  execFileSync(PYTHON, [helper, "rasterize", jobsPath], { stdio: "inherit" });

  // Verify the PNG tree exactly matches the catalogue.
  const produced = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else produced.push(path.relative(stampsDir, full).replaceAll("\\", "/"));
    }
  };
  walk(stampsDir);
  const expected = stamps.map((stamp) => `${stamp.groupSlug}/${stamp.id}.png`);
  if (produced.length !== 98) throw new Error(`Expected 98 PNGs, found ${produced.length}`);
  for (const file of expected) {
    const full = path.join(stampsDir, file);
    if (!fs.existsSync(full) || fs.statSync(full).size === 0) throw new Error(`Missing or empty PNG: ${file}`);
  }
  for (const file of produced) {
    if (!expected.includes(file)) throw new Error(`Unexpected PNG in stamps directory: ${file}`);
  }

  const meta = {
    groups: GROUPS.map((group) => ({
      slug: group.slug,
      name: group.name,
      description: group.description,
      count: group.recipes.length,
    })),
    count: stamps.length,
    artCoverage: { "studio-vector": stamps.length },
    stamps: stamps.map((stamp) => ({
      id: stamp.id,
      groupId: stamp.groupSlug,
      groupSlug: stamp.groupSlug,
      category: stamp.category,
      position: stamp.position,
      grouped: true,
      width: stamp.width,
      height: stamp.height,
      assetWidth: stamp.width * SCALE,
      assetHeight: stamp.height * SCALE,
      vectorInkBytes: null,
      artSource: "studio-vector",
      imageUrl: `/assets/stamps/${stamp.groupSlug}/${stamp.id}.png`,
      title: { en: stamp.title },
    })),
  };

  const catalogPath = path.join(ROOT, "src", "data", "stamps.json");
  fs.writeFileSync(catalogPath, `${JSON.stringify(meta, null, 2)}\n`);

  const sizes = GROUPS.map((group) => `${group.slug}:${group.recipes.length}`).join(", ");
  const totalBytes = produced.reduce((sum, file) => sum + fs.statSync(path.join(stampsDir, file)).size, 0);
  console.log(`Wrote ${stamps.length} stamps (${sizes})`);
  console.log(`PNG total: ${totalBytes} bytes (${(totalBytes / 1024).toFixed(1)} KiB)`);
  console.log(`Catalog: ${catalogPath} (${fs.statSync(catalogPath).size} bytes)`);
  if (!svgDir) fs.rmSync(buildDir, { recursive: true, force: true });
}

main();
