import { base64ToBytes } from "./base64";
import { resolveStamp } from "./customStamps";
import { formulaAssetKey, textAssetKey } from "./exportAssetKeys";
import { latexToPng } from "./formulaRaster";
import { rasterizeTextAnnotation } from "./raster";
import { STAMP_URL_PREFIXES } from "./stampUrls";
import { isWinAnsiText, layoutText, PT_TO_MM } from "./textLayout";
import type { FormulaAnnotation, TextAnnotation } from "./annotationTypes";
import type { PdfExportInput } from "./pdfEngine";

/**
 * DOM-only inputs an export needs: image bytes, KaTeX rasters and text
 * rasters. Prepared on the main thread because a worker has no canvas.
 */
export interface ExportAssets {
  /** Catalogue image URL per stamp id, for annotations that store no URL. */
  stampUrls: Record<string, string>;
  /** Encoded JPEG/PNG bytes per resolved image URL. */
  stampBytes: Record<string, Uint8Array>;
  /** KaTeX PNG bytes per formula key. */
  formulaBytes: Record<string, Uint8Array>;
  /** Rasterised text PNG bytes per `${pageIndex}:${annotationIndex}`. */
  textBytes: Record<string, Uint8Array>;
}

function pngBytes(dataUrl: string): Uint8Array | null {
  const comma = dataUrl.indexOf(",");
  return comma < 0 ? null : base64ToBytes(dataUrl.slice(comma + 1));
}

/** Mirrors `embedStampImage`, but returns plain bytes for the worker. */
async function stampBytes(url: string): Promise<Uint8Array | null> {
  if (!STAMP_URL_PREFIXES.some((prefix) => url.startsWith(prefix))) return null;
  try {
    if (url.startsWith("data:")) {
      const meta = url.slice(0, url.indexOf(","));
      return meta.includes("svg") ? null : pngBytes(url);
    }
    const response = await fetch(url);
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/** Resolves every DOM-only export asset before the PDF work moves off-thread. */
export async function prepareExportAssets(input: PdfExportInput): Promise<ExportAssets> {
  const assets: ExportAssets = { stampUrls: {}, stampBytes: {}, formulaBytes: {}, textBytes: {} };
  const urls = new Set<string>();
  const formulas = new Map<string, FormulaAnnotation>();
  const texts = new Map<string, TextAnnotation>();

  for (let pageIndex = 0; pageIndex < input.pages.length; pageIndex += 1) {
    const annotations = input.pages[pageIndex].annotations;
    for (let annotationIndex = 0; annotationIndex < annotations.length; annotationIndex += 1) {
      const annotation = annotations[annotationIndex];
      if (annotation.type === "stamp") {
        if (annotation.imageUrl) {
          urls.add(annotation.imageUrl);
        } else {
          const url = resolveStamp(annotation.stampId)?.imageUrl;
          if (url) {
            assets.stampUrls[annotation.stampId] = url;
            urls.add(url);
          }
        }
      } else if (annotation.type === "formula") {
        formulas.set(formulaAssetKey(annotation), annotation);
      } else if (annotation.type === "text" && annotation.text) {
        const layout = layoutText(annotation);
        if (layout.lines.some((line) => line.text && !isWinAnsiText(line.text))) {
          texts.set(textAssetKey(pageIndex, annotationIndex), annotation);
        }
      }
    }
  }

  // Stamp fetches are independent I/O: run them together. Formula/text
  // rasters below stay sequential (shared canvas work on the main thread).
  await Promise.all(
    [...urls].map(async (url) => {
      const bytes = await stampBytes(url);
      if (bytes) assets.stampBytes[url] = bytes;
    }),
  );
  for (const [key, annotation] of formulas) {
    const raster = await latexToPng(
      annotation.latex,
      Math.max(8, annotation.fontSizePt * PT_TO_MM * 8),
      Math.max(48, Math.ceil(annotation.widthMm * 8)),
      Math.max(24, Math.ceil(annotation.heightMm * 8)),
      annotation.color,
    );
    const bytes = raster ? pngBytes(raster.dataUrl) : null;
    if (bytes) assets.formulaBytes[key] = bytes;
  }
  for (const [key, annotation] of texts) {
    const raster = await rasterizeTextAnnotation(annotation);
    const bytes = raster ? pngBytes(raster.dataUrl) : null;
    if (bytes) assets.textBytes[key] = bytes;
  }
  return assets;
}
