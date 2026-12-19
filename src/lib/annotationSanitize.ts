import type { Annotation, InkPoint, Pt, ShapeType } from "./annotationTypes";
import { STAMP_URL_PREFIXES } from "./stampUrls";
import { normalizeTextFont } from "./textFonts";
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

const MAX_COORD = 10_000;

function boundedCoord(value: unknown): value is number {
  return isFiniteNumber(value) && Math.abs(value) <= MAX_COORD;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function isPoint(value: unknown): value is Pt {
  return Array.isArray(value) && value.length === 2 && boundedCoord(value[0]) && boundedCoord(value[1]);
}

function isInkPoint(value: unknown): value is InkPoint {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    boundedCoord(value[0]) &&
    boundedCoord(value[1]) &&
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

/** Boxed types: coordinates capped, size/font must be positive and bounded. */
function hasBoundedBox(value: Record<string, unknown>, withFont: boolean): boolean {
  if (!hasGeometry(value, [...BOX_KEYS, "rotation", "opacity"])) return false;
  if (withFont && !hasGeometry(value, ["fontSizePt"])) return false;
  const width = value.widthMm as number;
  const height = value.heightMm as number;
  const font = value.fontSizePt as number;
  return (
    boundedCoord(value.xMm) &&
    boundedCoord(value.yMm) &&
    boundedCoord(value.rotation) &&
    width > 0 &&
    width <= 2000 &&
    height > 0 &&
    height <= 2000 &&
    (!withFont || (font > 0 && font <= 500))
  );
}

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
      if (!Array.isArray(value.points) || value.points.length < 1 || value.points.length > 20_000) return null;
      if (!value.points.every(isInkPoint)) return null;
      if (!isFiniteNumber(value.thicknessMm) || value.thicknessMm <= 0 || value.thicknessMm > 50) return null;
      if (!isFiniteNumber(value.opacity)) return null;
      const points: InkPoint[] = value.points.map((point) => [point[0], point[1], clamp01(point[2])]);
      return {
        ...value,
        points,
        opacity: clamp01(value.opacity),
        color: safeHexColor(value.color, DEFAULT_INK_COLOR),
      } as unknown as Annotation;
    }
    case "shape": {
      if (!SHAPE_TYPES.has(value.shapeType as ShapeType)) return null;
      if (!isPoint(value.start) || !isPoint(value.end)) return null;
      if (!Array.isArray(value.points) || value.points.length > 5_000 || !value.points.every(isPoint)) return null;
      if (!LINE_STYLES.has(value.lineStyle as LineStyleName)) return null;
      if (!isFiniteNumber(value.lineWidthMm) || value.lineWidthMm < 0 || value.lineWidthMm > 50) return null;
      if (!isFiniteNumber(value.opacity)) return null;
      return {
        ...value,
        opacity: clamp01(value.opacity),
        strokeColor: safeHexColor(value.strokeColor, DEFAULT_INK_COLOR),
        fillColor: value.fillColor === null ? null : safeHexColor(value.fillColor, DEFAULT_FILL_COLOR),
      } as unknown as Annotation;
    }
    case "text": {
      if (!hasBoundedBox(value, true)) return null;
      if (typeof value.text !== "string" || value.text.length > 50_000) return null;
      const result: Record<string, unknown> = {
        ...value,
        opacity: clamp01(value.opacity as number),
        textColor: safeHexColor(value.textColor, DEFAULT_INK_COLOR),
        boxFillColor: safeHexColor(value.boxFillColor, DEFAULT_FILL_COLOR),
        frameColor: safeHexColor(value.frameColor, DEFAULT_INK_COLOR),
        fontFamily: normalizeTextFont(typeof value.fontFamily === "string" ? value.fontFamily : undefined),
        align: value.align === "center" || value.align === "right" ? value.align : "left",
        script: value.script === "sub" || value.script === "super" ? value.script : "normal",
        bold: value.bold === true,
        italic: value.italic === true,
        underline: value.underline === true,
        strikeOut: value.strikeOut === true,
        frameType: value.frameType === 1 || value.frameType === 2 || value.frameType === 3 ? value.frameType : 0,
        lineWidthMm:
          isFiniteNumber(value.lineWidthMm) && value.lineWidthMm > 0 && value.lineWidthMm <= 50
            ? value.lineWidthMm
            : 0.4,
        boxFillTransparent: value.boxFillTransparent === true,
      };
      if (result.dir !== "auto" && result.dir !== "ltr" && result.dir !== "rtl") delete result.dir;
      if (typeof result.autoFit !== "boolean") result.autoFit = false;
      return result as unknown as Annotation;
    }
    case "formula": {
      if (!hasBoundedBox(value, true)) return null;
      if (typeof value.latex !== "string" || value.latex.length > 10_000) return null;
      return {
        ...value,
        opacity: clamp01(value.opacity as number),
        color: safeHexColor(value.color, DEFAULT_INK_COLOR),
        fillColor: safeHexColor(value.fillColor, DEFAULT_FILL_COLOR),
        displayMode: value.displayMode !== false,
      } as unknown as Annotation;
    }
    case "stamp": {
      if (!hasBoundedBox(value, false)) return null;
      if (typeof value.stampId !== "string") return null;
      const stamp: Record<string, unknown> = { ...value, opacity: clamp01(value.opacity as number) };
      const imageUrl = safeStampImageUrl(value.imageUrl);
      if (imageUrl) stamp.imageUrl = imageUrl;
      else delete stamp.imageUrl;
      return stamp as unknown as Annotation;
    }
    default:
      return null;
  }
}
