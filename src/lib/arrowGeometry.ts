import type { Pt } from "./annotationTypes";

export interface ArrowGlyphGeometry {
  kind: "open" | "filled" | "hollow" | "dot";
  /** SVG path in the caller's coordinate space, tip at the arrow endpoint. */
  path: string;
  /** Filled glyphs paint their interior; open/hollow glyphs are strokes only. */
  filled: boolean;
  /** Nominal glyph length after short-arrow clamping. */
  size: number;
}

export interface ArrowGeometry {
  /** Shaft endpoints trimmed so the stroke never crosses a hollow glyph. */
  start: Pt;
  end: Pt;
  head: ArrowGlyphGeometry | null;
  tail: ArrowGlyphGeometry | null;
}

type GlyphKind = "none" | "open" | "filled" | "hollow" | "dot";

function glyphKind(code: number | undefined | null): GlyphKind {
  if (code === 3) return "open";
  if (code === 5) return "filled";
  if (code === 7) return "hollow";
  if (code === 10) return "dot";
  return "none";
}

/** Visual glyph length as a multiple of the nominal size. */
function lengthFactor(kind: GlyphKind): number {
  if (kind === "dot") return 0.7;
  if (kind === "none") return 0;
  return 1;
}

const round = (value: number): number => Math.round(value * 10000) / 10000;

/** One arrowhead glyph pointing from `from` to `tip`. */
export function arrowGlyph(
  tip: Pt,
  from: Pt,
  kindCode: number | undefined | null,
  size: number,
): ArrowGlyphGeometry | null {
  const kind = glyphKind(kindCode);
  if (kind === "none" || size <= 0) return null;
  const dx = tip[0] - from[0];
  const dy = tip[1] - from[1];
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return null;
  const angle = Math.atan2(dy, dx);
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  // Left normal of the arrow direction.
  const px = -uy;
  const py = ux;
  const back = (distance: number): Pt => [tip[0] - ux * distance, tip[1] - uy * distance];
  const wing = (distance: number, side: 1 | -1, spread: number): Pt => [
    tip[0] - ux * distance - px * spread * side,
    tip[1] - uy * distance - py * spread * side,
  ];
  const point = ([x, y]: Pt): string => `${round(x)} ${round(y)}`;

  if (kind === "open") {
    const spread = size * 0.42;
    return {
      kind,
      path: `M ${point(wing(size, 1, spread))} L ${point(tip)} L ${point(wing(size, -1, spread))}`,
      filled: false,
      size,
    };
  }
  if (kind === "hollow") {
    const spread = size * 0.45;
    const mid: Pt = back(size / 2);
    const rear = back(size);
    const left: Pt = [mid[0] - px * spread, mid[1] - py * spread];
    const right: Pt = [mid[0] + px * spread, mid[1] + py * spread];
    return {
      kind,
      path: `M ${point(tip)} L ${point(left)} L ${point(rear)} L ${point(right)} Z`,
      filled: false,
      size,
    };
  }
  if (kind === "dot") {
    const radius = size * 0.35;
    const [cx, cy] = back(radius);
    const r = round(radius);
    const x = round(cx);
    const y = round(cy);
    return {
      kind,
      path: `M ${round(x - r)} ${y} A ${r} ${r} 0 1 0 ${round(x + r)} ${y} A ${r} ${r} 0 1 0 ${round(x - r)} ${y} Z`,
      filled: true,
      size,
    };
  }
  const spread = size * 0.42;
  return {
    kind: "filled",
    path: `M ${point(tip)} L ${point(wing(size, 1, spread))} L ${point(wing(size, -1, spread))} Z`,
    filled: true,
    size,
  };
}

/** Length of the shaft hidden behind a glyph, so hollow heads keep an open interior. */
function shaftTrim(kind: GlyphKind, size: number): number {
  // An open chevron has no interior; the shaft can run straight to the tip.
  if (kind === "open" || kind === "none") return 0;
  return lengthFactor(kind) * size;
}

/**
 * Full arrow geometry: head and tail glyphs plus the shaft trimmed by each
 * glyph. Short arrows scale both glyphs down proportionally instead of letting
 * the head and tail collide or invert the shaft.
 */
export function arrowGeometry(
  start: Pt,
  end: Pt,
  headCode: number | undefined | null,
  tailCode: number | undefined | null,
  size: number,
): ArrowGeometry {
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (length < 1e-6 || size <= 0) return { start, end, head: null, tail: null };
  const headKind = glyphKind(headCode);
  const tailKind = glyphKind(tailCode);
  const nominal = size;
  const headVisible = lengthFactor(headKind) * nominal;
  const tailVisible = lengthFactor(tailKind) * nominal;
  const total = headVisible + tailVisible;
  const scale = total > length ? length / total : 1;
  const headSize = nominal * scale;
  const tailSize = nominal * scale;
  const ux = (end[0] - start[0]) / length;
  const uy = (end[1] - start[1]) / length;
  const headTrim = shaftTrim(headKind, headSize);
  const tailTrim = shaftTrim(tailKind, tailSize);
  const trimScale = headTrim + tailTrim > length && headTrim + tailTrim > 0 ? length / (headTrim + tailTrim) : 1;
  const startTrim = tailTrim * trimScale;
  const endTrim = headTrim * trimScale;
  return {
    start: [start[0] + ux * startTrim, start[1] + uy * startTrim],
    end: [end[0] - ux * endTrim, end[1] - uy * endTrim],
    head: arrowGlyph(end, start, headCode, headSize),
    tail: arrowGlyph(start, end, tailCode, tailSize),
  };
}
