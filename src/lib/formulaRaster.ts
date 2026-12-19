import { DEFAULT_INK_COLOR, safeHexColor } from "./annotationSanitize";
import type { RasterImage } from "./raster";
import { MAX_RASTER_SIDE, rasterizeHtml } from "./raster";

const PT_TO_MM = 25.4 / 72;
export const FORMULA_EXPORT_DPI = 300;
export const FORMULA_EXPORT_PX_PER_MM = FORMULA_EXPORT_DPI / 25.4;
export const FORMULA_MATH_FONT = "'Cambria Math','STIX Two Math','Segoe UI Symbol',serif";

/** Pixel size and font size for a formula raster capped at the global side limit. */
export function formulaRasterMetrics(
  widthMm: number,
  heightMm: number,
  fontSizePt: number,
): { widthPx: number; heightPx: number; fontSizePx: number } {
  const pxPerMm = Math.min(
    FORMULA_EXPORT_PX_PER_MM,
    MAX_RASTER_SIDE / Math.max(0.5, widthMm, heightMm),
  );
  return {
    widthPx: Math.max(1, Math.ceil(widthMm * pxPerMm)),
    heightPx: Math.max(1, Math.ceil(heightMm * pxPerMm)),
    fontSizePx: Math.max(8, fontSizePt * PT_TO_MM * pxPerMm),
  };
}

/**
 * CSS-free KaTeX rasteriser. Kept apart from `formula.ts` so the export
 * worker never pulls in the KaTeX stylesheet, which needs a document.
 */
export async function latexToPng(
  latex: string,
  fontSizePx: number,
  widthPx: number,
  heightPx: number,
  color = DEFAULT_INK_COLOR,
  displayMode = true,
): Promise<RasterImage | null> {
  if (typeof document === "undefined") return null;
  const source = latex.trim();
  if (!source) return null;
  // Native MathML needs no KaTeX stylesheet inside the raster's isolated SVG document.
  const module = await import("katex");
  const html = module.default.renderToString(source, {
    displayMode,
    throwOnError: false,
    strict: false,
    output: "mathml",
    trust: false,
    maxExpand: 1000,
    maxSize: 50,
  });
  // Untrusted values reach the DOM as CSS properties, never as interpolated
  // markup, so a colour or size can never break out into executable HTML.
  const wrapper = document.createElement("div");
  const size = Number.isFinite(fontSizePx) && fontSizePx > 0 ? fontSizePx : 16;
  wrapper.style.fontSize = `${size}px`;
  wrapper.style.lineHeight = "1.15";
  wrapper.style.textAlign = "center";
  wrapper.style.fontFamily = FORMULA_MATH_FONT;
  wrapper.style.color = safeHexColor(color, DEFAULT_INK_COLOR);
  wrapper.innerHTML = html;
  return rasterizeHtml(wrapper, widthPx, heightPx, 2);
}
