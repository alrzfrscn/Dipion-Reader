import { safeHexColor } from "./annotationSanitize";
import type { PaperTemplate } from "./types";

/** CSS pixels per millimetre at 100 % (96 dpi). */
export const PX_PER_MM = 96 / 25.4;
export const DEFAULT_PAPER_INK = "#94a3b8";

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function pageMm(template: PaperTemplate, landscape: boolean): { widthMm: number; heightMm: number } {
  const { widthMm, heightMm, landscape: sourceLandscape } = template.page;
  const flipped = landscape !== sourceLandscape;
  return flipped ? { widthMm: heightMm, heightMm: widthMm } : { widthMm, heightMm };
}

export type PaperLayer = "base" | "minor" | "major";

export interface PaperLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer: PaperLayer;
  dash?: number[];
}

export interface PaperDot {
  cx: number;
  cy: number;
  r: number;
  layer: PaperLayer;
}

export interface PaperRect {
  x: number;
  y: number;
  width: number;
  height: number;
  rx?: number;
  layer: PaperLayer;
  fill?: boolean;
}

export interface PaperGeometry {
  widthMm: number;
  heightMm: number;
  color: string;
  widthStrokeMm: number;
  hasGrid: boolean;
  lines: PaperLine[];
  dots: PaperDot[];
  rects: PaperRect[];
}

const MARGIN_MM = 14;
const round = (value: number) => Math.round(value * 1000) / 1000;

/** Evenly spaced lines centred inside [start, start + length]; span snaps to whole steps. */
function centredLines(start: number, length: number, step: number, snap = step): { origin: number; count: number } {
  const multiples = Math.floor(length / snap + 1e-9);
  const span = Math.max(0, multiples) * snap;
  return { origin: start + (length - span) / 2, count: Math.round(span / step) };
}

function clipSegment(
  x1: number, y1: number, x2: number, y2: number,
  xmin: number, ymin: number, xmax: number, ymax: number,
): [number, number, number, number] | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - xmin, xmax - x1, y1 - ymin, ymax - y1];
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 4; i += 1) {
    if (Math.abs(p[i]) < 1e-12) {
      if (q[i] < -1e-9) return null;
      continue;
    }
    const t = q[i] / p[i];
    if (p[i] < 0) {
      if (t > t1) return null;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return null;
      if (t < t1) t1 = t;
    }
  }
  return [x1 + t0 * dx, y1 + t0 * dy, x1 + t1 * dx, y1 + t1 * dy];
}

/**
 * Turns a parametric recipe into structured millimetre primitives so the SVG
 * sheet, the chooser thumbnails and the PDF export all draw the same marks.
 */
export function paperGeometry(template: PaperTemplate, landscape = false, ink?: string): PaperGeometry {
  const { widthMm: W, heightMm: H } = pageMm(template, landscape);
  const color = safeHexColor(ink, DEFAULT_PAPER_INK);
  const lines: PaperLine[] = [];
  const dots: PaperDot[] = [];
  const rects: PaperRect[] = [];

  const line = (
    x1: number, y1: number, x2: number, y2: number, layer: PaperLayer = "base", dash?: number[],
  ) => {
    lines.push({
      x1: round(clamp(x1, 0, W)), y1: round(clamp(y1, 0, H)),
      x2: round(clamp(x2, 0, W)), y2: round(clamp(y2, 0, H)),
      layer, ...(dash ? { dash } : {}),
    });
  };
  const addClippedLine = (
    x1: number, y1: number, x2: number, y2: number, xmin: number, ymin: number, xmax: number, ymax: number,
    layer: PaperLayer = "base",
  ) => {
    const clipped = clipSegment(x1, y1, x2, y2, xmin, ymin, xmax, ymax);
    if (!clipped) return;
    line(clipped[0], clipped[1], clipped[2], clipped[3], layer);
  };
  const rect = (x: number, y: number, width: number, height: number, rx: number, layer: PaperLayer) => {
    rects.push({ x: round(x), y: round(y), width: round(width), height: round(height), rx: round(rx), layer });
  };
  const px0 = MARGIN_MM;
  const px1 = W - MARGIN_MM;
  const py0 = MARGIN_MM;
  const py1 = H - MARGIN_MM;
  const contentW = px1 - px0;
  const contentH = py1 - py0;
  if (contentW <= 0 || contentH <= 0) {
    return { widthMm: W, heightMm: H, color, widthStrokeMm: 0.16, hasGrid: false, lines, dots, rects };
  }

  const horizontal = (origin: number, count: number, step: number, layer: PaperLayer = "base") => {
    for (let i = 0; i <= count; i += 1) {
      const y = origin + i * step;
      line(px0, y, px1, y, layer);
    }
  };
  const vertical = (origin: number, count: number, step: number, layer: PaperLayer = "base") => {
    for (let i = 0; i <= count; i += 1) {
      const x = origin + i * step;
      line(x, py0, x, py1, layer);
    }
  };
  const squaredGrid = (step: number) => {
    const xs = centredLines(px0, contentW, step);
    const ys = centredLines(py0, contentH, step);
    horizontal(ys.origin, ys.count, step);
    vertical(xs.origin, xs.count, step);
  };
  const dotGrid = (step: number, x0: number, x1: number, y0: number, y1: number, r = 0.42) => {
    const xs = centredLines(x0, x1 - x0, step);
    const ys = centredLines(y0, y1 - y0, step);
    for (let row = 0; row <= ys.count; row += 1) {
      const cy = round(ys.origin + row * step);
      for (let col = 0; col <= xs.count; col += 1) {
        dots.push({ cx: round(xs.origin + col * step), cy, r, layer: "base" });
      }
    }
  };
  const ruledLines = (startY: number, endY: number, step: number, x0: number, x1: number) => {
    if (endY - startY <= 0) return;
    const { origin, count } = centredLines(startY, endY - startY, step);
    for (let i = 0; i <= count; i += 1) {
      const y = origin + i * step;
      line(x0, y, x1, y);
    }
  };

  switch (template.kind) {
    case "blank":
      break;

    case "header-notes": {
      rect(px0, py0, contentW, 26, 3, "major");
      dotGrid(5, px0, px1, py0 + 33, py1);
      break;
    }

    case "dot-5":
      dotGrid(5, px0, px1, py0, py1);
      break;

    case "dot-7":
      dotGrid(7, px0, px1, py0, py1);
      break;

    case "ruled-6":
      ruledLines(py0, py1, 6, px0, px1);
      break;

    case "ruled-7":
      ruledLines(py0, py1, 7, px0, px1);
      break;

    case "ruled-8-5":
      ruledLines(py0, py1, 8.5, px0, px1);
      break;

    case "ruled-margin": {
      const top = py0 + 12;
      line(px0, top, px1, top, "minor");
      line(px0 + 14, top, px0 + 14, py1, "major");
      ruledLines(top + 8, py1, 7, px0, px1);
      break;
    }

    case "ruled-double-margin": {
      const top = py0 + 12;
      line(px0, top, px1, top, "minor");
      line(px0 + 8, top, px0 + 8, py1, "major");
      line(px0 + 14, top, px0 + 14, py1, "major");
      line(px1 - 46, py0 + 6, px1, py0 + 6);
      ruledLines(top + 10, py1, 7, px0, px1);
      break;
    }

    case "squared-5":
      squaredGrid(5);
      break;

    case "squared-7":
      squaredGrid(7);
      break;

    case "squared-10":
      squaredGrid(10);
      break;

    case "millimeter-1": {
      const xs = centredLines(px0, contentW, 1, 10);
      const ys = centredLines(py0, contentH, 1, 10);
      for (let i = 0; i <= ys.count; i += 1) {
        const layer: PaperLayer = i % 10 === 0 ? "major" : i % 5 === 0 ? "minor" : "base";
        line(px0, ys.origin + i, px1, ys.origin + i, layer);
      }
      for (let i = 0; i <= xs.count; i += 1) {
        const layer: PaperLayer = i % 10 === 0 ? "major" : i % 5 === 0 ? "minor" : "base";
        line(xs.origin + i, py0, xs.origin + i, py1, layer);
      }
      break;
    }

    case "engineering-2": {
      const xs = centredLines(px0, contentW, 2, 10);
      const ys = centredLines(py0, contentH, 2, 10);
      for (let i = 0; i <= ys.count; i += 1) {
        line(px0, ys.origin + i * 2, px1, ys.origin + i * 2, i % 5 === 0 ? "major" : "base");
      }
      for (let i = 0; i <= xs.count; i += 1) {
        line(xs.origin + i * 2, py0, xs.origin + i * 2, py1, i % 5 === 0 ? "major" : "base");
      }
      rect(px0, py0, contentW, contentH, 0, "major");
      break;
    }

    case "isometric": {
      const s = 6;
      const h = s * Math.sqrt(3) / 2;
      const cx = W / 2;
      const cy = H / 2;
      const yAxis = centredLines(py0, contentH, h);
      for (let i = 0; i <= yAxis.count; i += 1) {
        line(px0, yAxis.origin + i * h, px1, yAxis.origin + i * h);
      }
      const root3 = Math.sqrt(3);
      const K = Math.ceil((contentH + root3 * contentW) / (root3 * s)) + 1;
      for (let k = -K; k <= K; k += 1) {
        const c = k * root3 * s;
        addClippedLine(px0, cy + root3 * (px0 - cx) + c, px1, cy + root3 * (px1 - cx) + c, px0, py0, px1, py1);
        addClippedLine(px0, cy - root3 * (px0 - cx) + c, px1, cy - root3 * (px1 - cx) + c, px0, py0, px1, py1);
      }
      break;
    }

    case "hexagon-6": {
      const R = 6;
      const dx = Math.sqrt(3) * R;
      const dy = 1.5 * R;
      const rowCount = Math.ceil(H / (2 * dy)) + 1;
      const colCount = Math.ceil(W / (2 * dx)) + 1;
      const seen = new Set<string>();
      for (let row = -rowCount; row <= rowCount; row += 1) {
        const cy = H / 2 + row * dy;
        const offset = ((row % 2) + 2) % 2 === 1 ? 0.5 : 0;
        for (let col = -colCount; col <= colCount; col += 1) {
          const cx = W / 2 + (col + offset) * dx;
          for (let edge = 0; edge < 6; edge += 1) {
            const a0 = (-90 + edge * 60) * Math.PI / 180;
            const a1 = (-90 + (edge + 1) * 60) * Math.PI / 180;
            const x1 = cx + R * Math.cos(a0);
            const y1 = cy + R * Math.sin(a0);
            const x2 = cx + R * Math.cos(a1);
            const y2 = cy + R * Math.sin(a1);
            const clipped = clipSegment(x1, y1, x2, y2, px0, py0, px1, py1);
            if (!clipped) continue;
            const [ax, ay, bx, by] = clipped.map(round) as [number, number, number, number];
            if (Math.abs(ax - bx) < 0.01 && Math.abs(ay - by) < 0.01) continue;
            const key = `${ax},${ay}|${bx},${by}` < `${bx},${by}|${ax},${ay}`
              ? `${ax},${ay}|${bx},${by}`
              : `${bx},${by}|${ax},${ay}`;
            if (seen.has(key)) continue;
            seen.add(key);
            line(ax, ay, bx, by);
          }
        }
      }
      break;
    }

    case "cornell": {
      const titleBottom = py0 + 18;
      const summaryTop = py1 - 42;
      const dividerX = px0 + contentW * 0.28;
      line(px0, titleBottom, px1, titleBottom, "major");
      line(dividerX, titleBottom, dividerX, summaryTop, "major");
      line(px0, summaryTop, px1, summaryTop, "major");
      ruledLines(titleBottom + 8, summaryTop - 4, 7, dividerX + 4, px1);
      break;
    }

    case "meeting": {
      const actionsTop = py1 - 42;
      line(px0, py0 + 10, px1, py0 + 10, "major");
      line(px0, py0 + 20, px0 + contentW * 0.42, py0 + 20, "minor");
      line(px1 - contentW * 0.32, py0 + 20, px1, py0 + 20, "minor");
      line(px0, py0 + 30, px1, py0 + 30, "minor");
      ruledLines(py0 + 38, actionsTop - 4, 7, px0, px1);
      line(px0, actionsTop, px1, actionsTop, "major");
      for (let i = 0; i < 3; i += 1) {
        const rowY = actionsTop + 10 + i * 10;
        rect(px0, rowY - 2.2, 4.4, 4.4, 1.1, "major");
        line(px0 + 8, rowY + 0.8, px1, rowY + 0.8);
      }
      break;
    }

    case "checklist": {
      const rowStep = 9;
      const count = Math.floor((contentH - 4) / rowStep);
      const start = py0 + (contentH - count * rowStep) / 2;
      for (let i = 0; i < count; i += 1) {
        const rowY = start + i * rowStep + 4.5;
        rect(px0, rowY - 2.2, 4.4, 4.4, 1.1, "major");
        line(px0 + 8, rowY + 0.8, px1, rowY + 0.8);
      }
      break;
    }

    case "weekly": {
      if (H >= W) {
        const rowH = contentH / 7;
        for (let i = 0; i < 7; i += 1) {
          const rowTop = py0 + i * rowH;
          rect(px0 + 2, rowTop + 5 - 2.2, 16, 4.4, 2.2, "major");
          line(px0 + 2, rowTop + 12, px1, rowTop + 12, "minor");
          for (let y = rowTop + 20; y <= rowTop + rowH - 4; y += 7) {
            line(px0 + 2, y, px1, y);
          }
          if (i > 0) line(px0, rowTop, px1, rowTop, "base");
        }
      } else {
        const colW = contentW / 7;
        for (let i = 0; i < 7; i += 1) {
          const colX = px0 + i * colW;
          rect(colX + 4, py0 + 4, 14, 4.4, 2.2, "major");
          line(colX + 3, py0 + 13, colX + colW - 3, py0 + 13, "minor");
          for (let y = py0 + 21; y <= py1 - 2; y += 8) {
            line(colX + 3, y, colX + colW - 3, y);
          }
          if (i > 0) line(colX, py0, colX, py1, "base");
        }
      }
      break;
    }

    case "music": {
      const pitch = 16;
      const count = Math.floor((contentH + 8) / pitch);
      if (count <= 0) break;
      const blockH = count * pitch - 8;
      const startY = py0 + (contentH - blockH) / 2;
      for (let staff = 0; staff < count; staff += 1) {
        const y0 = startY + staff * pitch;
        for (let l = 0; l < 5; l += 1) {
          line(px0, y0 + l * 2, px1, y0 + l * 2);
        }
      }
      break;
    }

    case "storyboard": {
      const portrait = H >= W;
      const cols = portrait ? 2 : 3;
      const rows = portrait ? 3 : 2;
      const gap = 6;
      const cellW = (contentW - (cols - 1) * gap) / cols;
      const cellH = (contentH - (rows - 1) * gap) / rows;
      const frameH = cellH - 7;
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const x = px0 + c * (cellW + gap);
          const y = py0 + r * (cellH + gap);
          rect(x, y, cellW, frameH, 2.5, "minor");
          line(x, y + frameH + 4.5, x + cellW, y + frameH + 4.5);
        }
      }
      break;
    }
  }

  return {
    widthMm: W,
    heightMm: H,
    color,
    widthStrokeMm: 0.16,
    hasGrid: lines.length + dots.length + rects.length > 0,
    lines,
    dots,
    rects,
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
