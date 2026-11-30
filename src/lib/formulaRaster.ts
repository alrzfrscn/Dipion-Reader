import { DEFAULT_INK_COLOR, safeHexColor } from "./annotationSanitize";
import type { RasterImage } from "./raster";
import { rasterizeHtml } from "./raster";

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
): Promise<RasterImage | null> {
  if (typeof document === "undefined") return null;
  // Native MathML needs no KaTeX stylesheet inside the raster's isolated SVG document.
  const module = await import("katex");
  const html = module.default.renderToString(latex.trim() || "\\;", {
    displayMode: true,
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
  wrapper.style.color = safeHexColor(color, DEFAULT_INK_COLOR);
  wrapper.innerHTML = html;
  return rasterizeHtml(wrapper, widthPx, heightPx, 2);
}
