import { memo, useEffect, useRef } from "react";
import { cancelPdfRender, markPdfPageMounted, renderPdfPage } from "../../lib/pdfEngine";
import { PX_PER_MM } from "../../lib/paper";
import type { PdfPageSource } from "../../lib/types";

interface Props {
  page: PdfPageSource;
  widthMm: number;
  heightMm: number;
  zoom: number;
  /** True during a fast fling: paper frames are enough until it slows. */
  deferRender: boolean;
}

/** Rasterises a source PDF page at the current zoom; the vector ink layer stays on top. */
export const PdfBackground = memo(function PdfBackground({ page, widthMm, heightMm, zoom, deferRender }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lastRenderedKey = useRef("");
  const wasDeferred = useRef(false);
  // Quarter steps keep zoom smooth without flooring at 2x on fit-to-page.
  const renderQuality = Math.min(
    2.5,
    Math.max(0.75, Math.round(zoom * (typeof window === "undefined" ? 1 : window.devicePixelRatio || 1) * 4) / 4),
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // A missing native file restores with an empty URL; nothing can be marked.
    if (!page.url) return;
    // A zero backing store marks "not painted yet", so snapshot capture knows to
    // render this freshly mounted virtual page offscreen instead of sampling blank.
    canvas.width = 0;
    canvas.height = 0;
    markPdfPageMounted(page.url, page.pageNumber, true);
    return () => {
      cancelPdfRender(canvas);
      markPdfPageMounted(page.url, page.pageNumber, false);
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [page.url, page.pageNumber]);

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas || !page.url) return;
    const baseKey = `${page.url}|${page.pageNumber}|${widthMm}|${heightMm}`;
    const key = `${baseKey}|${renderQuality}`;
    const recovering = wasDeferred.current && !deferRender;
    wasDeferred.current = deferRender;
    // A fling only defers new rasters; a mounted canvas keeps its bitmap and
    // whatever render already started finishes instead of flashing blank.
    if (deferRender) return;
    // Coming back from a fling is the destination: no debounce, and a canvas
    // already showing this page must not be rendered twice.
    if (recovering && canvas.width > 0 && lastRenderedKey.current === key) return;
    const qualityOnly = canvas.width > 0 && lastRenderedKey.current.startsWith(`${baseKey}|`);
    const timer = window.setTimeout(
      () => {
        if (cancelled) return;
        void renderPdfPage(page.url, page.pageNumber, canvas, widthMm * PX_PER_MM, heightMm * PX_PER_MM, renderQuality).then(
          (painted) => {
            if (painted && !cancelled) lastRenderedKey.current = key;
          },
        );
      },
      recovering ? 0 : qualityOnly ? 130 : canvas.width === 0 ? 10 : 50,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [page.url, page.pageNumber, widthMm, heightMm, renderQuality, deferRender]);

  // CSS size always follows the .page-paper box; only the raster resolution is quantised.
  return <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" aria-label={`PDF page ${page.pageNumber}`} />;
});
