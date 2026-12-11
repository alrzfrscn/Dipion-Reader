import type { PaperTemplate } from "./types";

/** CSS pixels per millimetre at 100 % (96 dpi). */
export const PX_PER_MM = 96 / 25.4;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function pageMm(template: PaperTemplate, landscape: boolean): { widthMm: number; heightMm: number } {
  const { widthMm, heightMm, landscape: sourceLandscape } = template.page;
  const flipped = landscape !== sourceLandscape;
  return flipped ? { widthMm: heightMm, heightMm: widthMm } : { widthMm, heightMm };
}

export interface PaperGeometry {
  widthMm: number;
  heightMm: number;
  color: string;
  widthStrokeMm: number;
  base: string;
  minor: string;
  major: string;
  hasGrid: boolean;
}

/**
 * Turns a parametric recipe into three SVG paths (base, every 5th, every 10th line).
 * `line` templates only rule horizontally; `karo`/`mm`/`grid` rule both ways.
 */
export function paperGeometry(template: PaperTemplate, landscape = false): PaperGeometry {
  const { widthMm, heightMm } = pageMm(template, landscape);
  const empty: PaperGeometry = {
    widthMm, heightMm, color: "#aaaaaa", widthStrokeMm: 0.1,
    base: "", minor: "", major: "", hasGrid: false,
  };
  const grid = template.grid;
  if (!grid) return empty;

  // Legacy asymmetric margins are symmetrised unless the recipe names a side
  // margin intentionally ("Margin Left", "Rand", ...), so the grid block can
  // be snapped and centred dead-center on the sheet.
  const raw = template.bounds;
  const asymmetric = /\b(left|right|both|rand)\b/i.test(`${template.name} ${template.detail ?? ""}`);
  const marginX = raw ? (asymmetric ? raw.left : Math.min(raw.left, raw.right)) : 0;
  const marginXR = raw ? (asymmetric ? raw.right : marginX) : 0;
  const marginY = raw ? (asymmetric ? raw.top : Math.min(raw.top, raw.bottom)) : 0;
  const marginYB = raw ? (asymmetric ? raw.bottom : marginY) : 0;
  const availW = widthMm - marginX - marginXR;
  const availH = heightMm - marginY - marginYB;
  if (availW <= 0 || availH <= 0) return empty;

  const base: string[] = [];
  const minor: string[] = [];
  const major: string[] = [];

  const bucket = (index: number): string[] => {
    if (grid.highlightMajor && index % grid.highlightMajor === 0) return major;
    if (grid.highlightMinor && index % grid.highlightMinor === 0) return minor;
    return base;
  };
  const round = (value: number) => Number(value.toFixed(3));

  // Span snapped to whole major cells (or whole steps), then centred in the
  // available region so opposite margins are exactly equal.
  const axis = (avail: number, step: number): { start: number; count: number } | null => {
    if (!(step > 0) || avail <= 0) return null;
    const snap = grid.highlightMajor ? step * grid.highlightMajor : step;
    let span = Math.floor(avail / snap) * snap;
    if (span < snap) span = Math.floor(avail / step) * step;
    if (span <= 0) return null;
    return { start: (avail - span) / 2, count: Math.round(span / step) };
  };

  const stepX = grid.kind === "grid" ? grid.deltaMm ?? 5 : grid.deltaXMm;
  const stepY = grid.kind === "grid" ? grid.deltaMm ?? 5 : grid.deltaYMm;
  const xAxis = stepX ? axis(availW, stepX) : null;
  const yAxis = stepY ? axis(availH, stepY) : null;
  const blockX0 = xAxis ? marginX + xAxis.start : marginX;
  const blockX1 = xAxis && stepX ? blockX0 + xAxis.count * stepX : widthMm - marginXR;
  const blockY0 = yAxis ? marginY + yAxis.start : marginY;
  const blockY1 = yAxis && stepY ? blockY0 + yAxis.count * stepY : heightMm - marginYB;

  if (yAxis && stepY) {
    for (let index = 0; index <= yAxis.count; index += 1) {
      bucket(index).push(`M${round(blockX0)} ${round(blockY0 + index * stepY)}H${round(blockX1)}`);
    }
  }
  if (xAxis && stepX) {
    for (let index = 0; index <= xAxis.count; index += 1) {
      bucket(index).push(`M${round(blockX0 + index * stepX)} ${round(blockY0)}V${round(blockY1)}`);
    }
  }

  return {
    ...empty,
    color: grid.color,
    widthStrokeMm: grid.widthMm,
    base: base.join(""),
    minor: minor.join(""),
    major: major.join(""),
    hasGrid: base.length + minor.length + major.length > 0,
  };
}

/** Horizontal space the floating chrome takes on each side of the page. */
export interface WorkspaceInsets {
  leftInset: number;
  rightInset: number;
}

/** Left rail 12+44, favourite dock 68..112, sidebar drawer to 332, inspector 398..718. */
export function getWorkspaceInsets({
  sidebarOpen = false,
  favoritesOpen = false,
  inspectorOpen = false,
  inspectorPinned = false,
  pagesCompactMode = false,
}: {
  sidebarOpen?: boolean;
  favoritesOpen?: boolean;
  inspectorOpen?: boolean;
  inspectorPinned?: boolean;
  /** The pages drawer is the narrow 104 px strip at x 68..172. */
  pagesCompactMode?: boolean;
}): WorkspaceInsets {
  const leftInset = sidebarOpen
    ? pagesCompactMode
      ? favoritesOpen
        ? 240
        : 184
      : favoritesOpen
        ? 404
        : 348
    : favoritesOpen
      ? 124
      : 68;
  const rightInset = inspectorOpen && inspectorPinned ? 410 : 76;
  return { leftInset, rightInset };
}

/** The page-safe strip between the rails: its width and its centre in viewport pixels. */
export function workspaceSafeArea(
  viewportWidth: number,
  leftInset: number,
  rightInset: number,
): { safeWidth: number; safeCenterX: number } {
  const safeWidth = Math.max(200, viewportWidth - leftInset - rightInset);
  return { safeWidth, safeCenterX: leftInset + safeWidth / 2 };
}

export interface PanOffset {
  x: number;
  y: number;
}

/**
 * Keeps a panned page on screen: a row that fits keeps a 12 px horizontal and
 * 16 px vertical margin, a larger row keeps 24 px beside the rail and 32 px
 * below the top bar.
 */
export function clampPan(
  pan: PanOffset,
  rowWidthPx: number,
  rowHeightPx: number,
  viewportWidth: number,
  viewportHeight: number,
  leftInset: number,
  rightInset: number,
): PanOffset {
  const { safeWidth } = workspaceSafeArea(viewportWidth, leftInset, rightInset);
  const fitWidth = safeWidth - 24;
  const fitHeight = viewportHeight - 32;
  const maxX = rowWidthPx <= fitWidth ? (fitWidth - rowWidthPx) / 2 : (rowWidthPx - safeWidth) / 2 + 24;
  const maxY = rowHeightPx <= fitHeight ? (fitHeight - rowHeightPx) / 2 : (rowHeightPx - viewportHeight) / 2 + 32;
  return { x: clamp(pan.x, -maxX, maxX), y: clamp(pan.y, -maxY, maxY) };
}
