import { create } from "zustand";
import type { Annotation, Pt, ShapeAnnotation, TextAnnotation } from "./annotationTypes";
import { readStorage, writeStorage } from "./safeStorage";

export type MeasureMode = "distance" | "perimeter" | "area" | "angle";
export type MeasureUnit = "mm" | "cm" | "m" | "in" | "ft";

export interface MeasurementScale {
  id: string;
  label: string;
  /** One page millimetre represents this many real-world millimetres. */
  denominator: number;
}

export const MEASURE_MODES: { value: MeasureMode; label: string }[] = [
  { value: "distance", label: "Distance" },
  { value: "perimeter", label: "Perimeter" },
  { value: "area", label: "Area" },
  { value: "angle", label: "Angle" },
];

export const MEASURE_UNITS: { value: MeasureUnit; label: string }[] = [
  { value: "mm", label: "mm" },
  { value: "cm", label: "cm" },
  { value: "m", label: "m" },
  { value: "in", label: "in" },
  { value: "ft", label: "ft" },
];

export const PRESET_SCALES: MeasurementScale[] = [1, 2, 10, 20, 50, 100, 500].map((denominator) => ({
  id: `scale-${denominator}`,
  label: `1:${denominator}`,
  denominator,
}));

const MM_PER_UNIT: Record<MeasureUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const fixed = Math.abs(value) >= 1000 ? value.toFixed(0) : value.toFixed(2);
  if (!fixed.includes(".")) return fixed;
  return fixed.replace(/\.?0+$/, "") || "0";
}

export function toRealMm(pageMm: number, scaleDenominator: number): number {
  return pageMm * scaleDenominator;
}

export function formatLength(pageMm: number, scaleDenominator: number, unit: MeasureUnit): string {
  return `${formatNumber(toRealMm(pageMm, scaleDenominator) / MM_PER_UNIT[unit])} ${unit}`;
}

export function formatArea(pageMm2: number, scaleDenominator: number, unit: MeasureUnit): string {
  const factor = MM_PER_UNIT[unit] ** 2;
  return `${formatNumber((pageMm2 * scaleDenominator ** 2) / factor)} ${unit}²`;
}

export function polylineLength(points: Pt[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]);
  }
  return total;
}

/** Shoelace area of a polygon in square millimetres. */
export function polygonArea(points: Pt[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [x1, y1] = points[index];
    const [x2, y2] = points[(index + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

/** Angle at `vertex` between the rays to `a` and `b`, in degrees (0..180). */
export function angleAt(a: Pt, vertex: Pt, b: Pt): number {
  const ax = a[0] - vertex[0];
  const ay = a[1] - vertex[1];
  const bx = b[0] - vertex[0];
  const by = b[1] - vertex[1];
  const denominator = Math.hypot(ax, ay) * Math.hypot(bx, by);
  if (denominator === 0) return 0;
  const cosine = Math.max(-1, Math.min(1, (ax * bx + ay * by) / denominator));
  return (Math.acos(cosine) * 180) / Math.PI;
}

/** Area-weighted polygon centroid; falls back to the vertex mean when degenerate. */
export function polygonCentroid(points: Pt[]): Pt {
  if (points.length === 0) return [0, 0];
  const mean = (): Pt => {
    let sx = 0;
    let sy = 0;
    for (const [x, y] of points) {
      sx += x;
      sy += y;
    }
    return [sx / points.length, sy / points.length];
  };
  if (points.length < 3) return mean();
  let crossSum = 0;
  let cx = 0;
  let cy = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [x1, y1] = points[index];
    const [x2, y2] = points[(index + 1) % points.length];
    const cross = x1 * y2 - x2 * y1;
    crossSum += cross;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  if (Math.abs(crossSum) < 1e-9) return mean();
  return [cx / (3 * crossSum), cy / (3 * crossSum)];
}

export function segmentMidpoint(a: Pt, b: Pt): Pt {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/** Midpoint pushed perpendicularly off the segment, preferring the upper side. */
export function perpendicularLabelPoint(a: Pt, b: Pt, offset: number): Pt {
  const mid = segmentMidpoint(a, b);
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  if (length < 1e-9) return mid;
  let nx = -dy / length;
  let ny = dx / length;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  return [mid[0] + nx * offset, mid[1] + ny * offset];
}

/** Point on the internal angle bisector at `radius` from the vertex (finite at 0/180°). */
export function angleBisectorPoint(a: Pt, vertex: Pt, b: Pt, radius: number): Pt {
  const ax = a[0] - vertex[0];
  const ay = a[1] - vertex[1];
  const bx = b[0] - vertex[0];
  const by = b[1] - vertex[1];
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-9 && lb < 1e-9) return [vertex[0] + radius, vertex[1]];
  let ux: number;
  let uy: number;
  if (la < 1e-9) {
    ux = bx / lb;
    uy = by / lb;
  } else if (lb < 1e-9) {
    ux = ax / la;
    uy = ay / la;
  } else {
    ux = ax / la + bx / lb;
    uy = ay / la + by / lb;
    const length = Math.hypot(ux, uy);
    if (length < 1e-9) {
      ux = -ay / la;
      uy = ax / la;
    } else {
      ux /= length;
      uy /= length;
    }
  }
  return [vertex[0] + ux * radius, vertex[1] + uy * radius];
}

/** SVG path for the minor arc between the rays to `a` and `b`; empty when degenerate. */
export function angleArcPath(a: Pt, vertex: Pt, b: Pt, radius: number): string {
  if (!Number.isFinite(radius) || radius <= 0) return "";
  const ax = a[0] - vertex[0];
  const ay = a[1] - vertex[1];
  const bx = b[0] - vertex[0];
  const by = b[1] - vertex[1];
  if (Math.hypot(ax, ay) < 1e-9 || Math.hypot(bx, by) < 1e-9) return "";
  const start = Math.atan2(ay, ax);
  const end = Math.atan2(by, bx);
  let delta = end - start;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  const x1 = vertex[0] + Math.cos(start) * radius;
  const y1 = vertex[1] + Math.sin(start) * radius;
  const x2 = vertex[0] + Math.cos(end) * radius;
  const y2 = vertex[1] + Math.sin(end) * radius;
  const sweep = delta >= 0 ? 1 : 0;
  return `M ${x1} ${y1} A ${radius} ${radius} 0 0 ${sweep} ${x2} ${y2}`;
}

export interface DistanceStats {
  distance: number;
  dx: number;
  dy: number;
  /** Screen/page angle of the segment in degrees, 0..360. */
  angle: number;
}

export function distanceStats(a: Pt, b: Pt): DistanceStats {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
  return { distance: Math.hypot(dx, dy), dx, dy, angle };
}

/** Denominator from a calibration: `realLength` covers `pageLengthMm` on paper. */
export function calibrateDenominator(pageLengthMm: number, realLength: number, unit: MeasureUnit): number | null {
  if (pageLengthMm <= 0 || realLength <= 0) return null;
  return (realLength * MM_PER_UNIT[unit]) / pageLengthMm;
}

export function customScaleLabel(denominator: number): string {
  return `1:${formatNumber(denominator)}`;
}

export interface MeasureAnnotationOptions {
  /** Scale denominator: one page millimetre equals this many real millimetres. */
  scale: number;
  unit: MeasureUnit;
  color: string;
  newId: (prefix: string) => string;
}

function softAccent(color: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) return "#9fd0ff";
  const value = parseInt(match[1], 16);
  const channel = (shift: number) => {
    const base = (value >> shift) & 0xff;
    return Math.round(base + (255 - base) * 0.78)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}

function measureShape(
  options: MeasureAnnotationOptions,
  shapeType: ShapeAnnotation["shapeType"],
  start: Pt,
  end: Pt,
  extra: Partial<ShapeAnnotation> = {},
): ShapeAnnotation {
  return {
    id: options.newId("a"),
    type: "shape",
    shapeType,
    start,
    end,
    points: [],
    strokeColor: options.color,
    fillColor: null,
    fillTransparent: true,
    lineWidthMm: 0.35,
    lineStyle: "solid",
    opacity: 1,
    arrowHead: 0,
    arrowTail: 0,
    dimensionUnit: options.unit,
    dimensionScale: 1,
    ...extra,
  };
}

function measureLabel(
  options: MeasureAnnotationOptions,
  text: string,
  center: Pt,
  groupId: string,
): TextAnnotation {
  const fontSizePt = 8.5;
  const heightMm = 7;
  const widthMm = Math.max(14, text.length * fontSizePt * 0.62 * (25.4 / 72) + 5.5);
  return {
    id: options.newId("a"),
    type: "text",
    groupId,
    xMm: center[0] - widthMm / 2,
    yMm: center[1] - heightMm / 2,
    widthMm,
    heightMm,
    text,
    fontFamily: "Helvetica",
    fontSizePt,
    textColor: options.color,
    bold: true,
    italic: false,
    underline: false,
    strikeOut: false,
    align: "center",
    script: "normal",
    boxFillColor: "#ffffff",
    boxFillTransparent: false,
    frameType: 2,
    frameColor: options.color,
    lineWidthMm: 0.25,
    dir: "ltr",
    autoFit: false,
    rotation: 0,
    opacity: 1,
  };
}

/** Persists a live measurement as vector shapes plus its grouped label. */
export function buildMeasureAnnotations(
  mode: MeasureMode,
  points: Pt[],
  options: MeasureAnnotationOptions,
): Annotation[] {
  if (mode === "distance") {
    if (points.length < 2) return [];
    return [measureShape(options, "dimension", points[0], points[1], { dimensionScale: options.scale })];
  }
  if (mode === "perimeter") {
    if (points.length < 3) return [];
    const groupId = options.newId("g");
    const shape = measureShape(options, "polygon", points[0], points[points.length - 1], {
      points: points.map((point) => [point[0], point[1]] as Pt),
      groupId,
    });
    const closed = [...points, points[0]];
    const label = `P ${formatLength(polylineLength(closed), options.scale, options.unit)}`;
    const anchor = perpendicularLabelPoint(points[points.length - 2], points[points.length - 1], 6);
    return [shape, measureLabel(options, label, anchor, groupId)];
  }
  if (mode === "area") {
    if (points.length < 3) return [];
    const groupId = options.newId("g");
    const shape = measureShape(options, "polygon", points[0], points[points.length - 1], {
      points: points.map((point) => [point[0], point[1]] as Pt),
      fillColor: softAccent(options.color),
      fillTransparent: false,
      groupId,
    });
    const label = formatArea(polygonArea(points), options.scale, options.unit);
    return [shape, measureLabel(options, label, polygonCentroid(points), groupId)];
  }
  if (points.length < 3) return [];
  const [vertex, first, second] = points;
  const groupId = options.newId("g");
  const armOne = measureShape(options, "line", vertex, first, { groupId });
  const armTwo = measureShape(options, "line", vertex, second, { groupId });
  const shorterArm = Math.min(
    Math.hypot(first[0] - vertex[0], first[1] - vertex[1]),
    Math.hypot(second[0] - vertex[0], second[1] - vertex[1]),
  );
  const radius = Math.max(8, Math.min(14, shorterArm * 0.5));
  const label = `${angleAt(first, vertex, second).toFixed(1)}°`;
  return [armOne, armTwo, measureLabel(options, label, angleBisectorPoint(first, vertex, second, radius), groupId)];
}

const SCALES_KEY = "pm.measure.scales";
const ACTIVE_KEY = "pm.measure.scale";

function readScales(): MeasurementScale[] {
  try {
    const parsed = JSON.parse(readStorage(SCALES_KEY) ?? "[]") as MeasurementScale[];
    return Array.isArray(parsed) ? parsed.filter((scale) => scale && scale.denominator > 0) : [];
  } catch {
    return [];
  }
}

function readActive(): string {
  return readStorage(ACTIVE_KEY) ?? PRESET_SCALES[0].id;
}

interface ScaleState {
  custom: MeasurementScale[];
  activeId: string;
  addCustom: (scale: MeasurementScale) => void;
  setActive: (id: string) => void;
  /** Replaces calibrated scales from a workspace backup. */
  restore: (custom: MeasurementScale[], activeId?: string) => void;
  all: () => MeasurementScale[];
  active: () => MeasurementScale;
}

export const useScaleStore = create<ScaleState>((set, get) => ({
  custom: readScales(),
  activeId: readActive(),
  addCustom: (scale) => {
    const custom = [...get().custom.filter((item) => item.id !== scale.id), scale];
    writeStorage(SCALES_KEY, JSON.stringify(custom));
    set({ custom, activeId: scale.id });
    writeStorage(ACTIVE_KEY, scale.id);
  },
  setActive: (activeId) => {
    writeStorage(ACTIVE_KEY, activeId);
    set({ activeId });
  },
  restore: (custom, activeId) => {
    const valid = custom.filter((scale) => scale?.id && scale.denominator > 0);
    writeStorage(SCALES_KEY, JSON.stringify(valid));
    const nextActive = activeId && [...PRESET_SCALES, ...valid].some((scale) => scale.id === activeId)
      ? activeId
      : PRESET_SCALES[0].id;
    writeStorage(ACTIVE_KEY, nextActive);
    set({ custom: valid, activeId: nextActive });
  },
  all: () => [...PRESET_SCALES, ...get().custom],
  active: () => get().all().find((scale) => scale.id === get().activeId) ?? PRESET_SCALES[0],
}));
