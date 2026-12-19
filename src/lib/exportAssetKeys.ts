import type { FormulaAnnotation } from "./annotationTypes";

/** Same PNG must be cached by the exporter and precomputed by the main thread. */
export function formulaAssetKey(annotation: FormulaAnnotation): string {
  return `${annotation.latex}::${annotation.fontSizePt}::${annotation.color}::${annotation.displayMode !== false ? "display" : "inline"}::${Math.round(annotation.widthMm * 10)}x${Math.round(annotation.heightMm * 10)}`;
}

/** Text rasters are keyed by position so no extra field leaks into the sidecar. */
export function textAssetKey(pageIndex: number, annotationIndex: number): string {
  return `${pageIndex}:${annotationIndex}`;
}
