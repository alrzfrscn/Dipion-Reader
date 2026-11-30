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
  color = "#101114",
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
  const wrapper = `<div style="font-size:${fontSizePx}px;line-height:1.15;text-align:center;color:${color};">${html}</div>`;
  return rasterizeHtml(wrapper, widthPx, heightPx, 2);
}
