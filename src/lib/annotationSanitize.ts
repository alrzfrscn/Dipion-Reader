import type { Annotation, InkPoint, Pt, ShapeType } from "./annotationTypes";
import { STAMP_URL_PREFIXES } from "./stampUrls";
import type { LineStyleName } from "./types";

/** Strict CSS hex colours: #rgb, #rgba, #rrggbb or #rrggbbaa. */
export const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export const DEFAULT_INK_COLOR = "#101114";
export const DEFAULT_FILL_COLOR = "#ffffff";

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value);
}

/** A stored colour that is not a plain hex value falls back instead of reaching CSS. */
export function safeHexColor(value: unknown, fallback: string): string {
  return isHexColor(value) ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPoint(value: unknown): value is Pt {
  return Array.isArray(value) && value.length === 2 && isFiniteNumber(value[0]) && isFiniteNumber(value[1]);
}

function isInkPoint(value: unknown): value is InkPoint {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    isFiniteNumber(value[0]) &&
    isFiniteNumber(value[1]) &&
    isFiniteNumber(value[2])
  );
}

const SHAPE_TYPES = new Set<ShapeType>(["line", "arrow", "rectangle", "ellipse", "polygon", "dimension"]);
const LINE_STYLES = new Set<LineStyleName>(["solid", "dash", "dot", "dash-dot"]);

/** A backup or sidecar may only point a stamp at a local image. */
export function safeStampImageUrl(value: unknown): string | undefined {
  return typeof value === "string" && STAMP_URL_PREFIXES.some((prefix) => value.startsWith(prefix))
    ? value
    : undefined;
}

function hasGeometry(value: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((key) => isFiniteNumber(value[key]));
}

const BOX_KEYS = ["xMm", "yMm", "widthMm", "heightMm"];

/**
 * The one validator behind both backup import and sidecar decoding. A value it
 * rejects is dropped, never trusted: `FavoriteGlyph` and the canvas assume the
 * fields below are present and finite.
 */
export function sanitizeAnnotation(value: unknown): Annotation | null {
  if (!isRecord(value) || typeof value.id !== "string") return null;
  switch (value.type) {
    case "pen":
    case "marker": {
      if (!Array.isArray(value.points) || !value.points.every(isInkPoint)) return null;
      if (!isFiniteNumber(value.thicknessMm) || value.thicknessMm <= 0) return null;
      if (!isFiniteNumber(value.opacity)) return null;
      return { ...value, color: safeHexColor(value.color, DEFAULT_INK_COLOR) } as unknown as Annotation;
    }
    case "shape": {
      if (!SHAPE_TYPES.has(value.shapeType as ShapeType)) return null;
      if (!isPoint(value.start) || !isPoint(value.end)) return null;
      if (!Array.isArray(value.points) || !value.points.every(isPoint)) return null;
      if (!LINE_STYLES.has(value.lineStyle as LineStyleName)) return null;
      if (!isFiniteNumber(value.opacity)) return null;
      return {
        ...value,
        strokeColor: safeHexColor(value.strokeColor, DEFAULT_INK_COLOR),
        fillColor: value.fillColor === null ? null : safeHexColor(value.fillColor, DEFAULT_FILL_COLOR),
      } as unknown as Annotation;
    }
    case "text": {
      if (!hasGeometry(value, [...BOX_KEYS, "fontSizePt", "rotation", "opacity"])) return null;
      if (typeof value.text !== "string") return null;
      return {
        ...value,
        textColor: safeHexColor(value.textColor, DEFAULT_INK_COLOR),
        boxFillColor: safeHexColor(value.boxFillColor, DEFAULT_FILL_COLOR),
        frameColor: safeHexColor(value.frameColor, DEFAULT_INK_COLOR),
      } as unknown as Annotation;
    }
    case "formula": {
      if (!hasGeometry(value, [...BOX_KEYS, "fontSizePt", "rotation", "opacity"])) return null;
      if (typeof value.latex !== "string") return null;
      return {
        ...value,
        color: safeHexColor(value.color, DEFAULT_INK_COLOR),
        fillColor: safeHexColor(value.fillColor, DEFAULT_FILL_COLOR),
      } as unknown as Annotation;
    }
    case "stamp": {
      if (!hasGeometry(value, [...BOX_KEYS, "rotation", "opacity"])) return null;
      if (typeof value.stampId !== "string") return null;
      const stamp = { ...value };
      const imageUrl = safeStampImageUrl(value.imageUrl);
      if (imageUrl) stamp.imageUrl = imageUrl;
      else delete stamp.imageUrl;
      return stamp as unknown as Annotation;
    }
    default:
      return null;
  }
}
