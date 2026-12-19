import { afterEach, describe, expect, it, vi } from 'vitest';
import { rasterKey, rasterizePage, clearRasterCache, type RasterRequest } from '../../src/authoring-core/whiteboard/pdfRaster';
import type { Annotation } from '../../src/lib/annotationTypes';

function makeCanvas(width: number, height: number) {
  const calls: string[] = [];
  const ctx: any = {
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    scale: (...a: number[]) => calls.push(`scale:${a.join(',')}`),
    translate: (...a: number[]) => calls.push(`translate:${a.join(',')}`),
    rotate: (...a: number[]) => calls.push(`rotate:${a.join(',')}`),
    beginPath: () => calls.push('beginPath'),
    fill: () => calls.push('fill'),
    stroke: () => calls.push('stroke'),
    strokeRect: (...a: number[]) => calls.push(`strokeRect:${a.join(',')}`),
    fillRect: (...a: number[]) => calls.push(`fillRect:${a.join(',')}`),
    fillText: (...a: unknown[]) => calls.push(`fillText:${a.join(',')}`),
    drawImage: (..._a: unknown[]) => calls.push('drawImage'),
    moveTo: () => {},
    lineTo: () => {},
    rect: () => {},
    ellipse: () => {},
    closePath: () => {},
    set fillStyle(_v: unknown) {},
    set strokeStyle(_v: unknown) {},
    set lineWidth(_v: unknown) {},
    set globalAlpha(_v: unknown) {},
    set globalCompositeOperation(_v: unknown) {},
    set font(_v: unknown) {},
    set textAlign(_v: unknown) {},
    set textBaseline(_v: unknown) {},
  };
  const canvas: any = {
    width,
    height,
    getContext: (kind: string) => (kind === '2d' ? ctx : null),
    __calls: calls,
  };
  return canvas as HTMLCanvasElement & { __calls: string[] };
}

const baseReq: RasterRequest = {
  pdfUrl: 'blob:test-pdf',
  pageNumber: 2,
  widthPx: 800,
  heightPx: 1131,
  quality: 1.2,
  pageWidthMm: 210,
  pageHeightMm: 297,
  annotations: [],
};

describe('pdfRaster', () => {
  afterEach(() => {
    clearRasterCache();
    vi.restoreAllMocks();
  });

  it('builds a stable raster cache key from url, page and pixel width', () => {
    expect(rasterKey(baseReq)).toBe('blob:test-pdf|2|800');
    expect(rasterKey({ ...baseReq, quality: 2, heightPx: 999 })).toBe('blob:test-pdf|2|800');
    expect(rasterKey({ ...baseReq, widthPx: 400 })).toBe('blob:test-pdf|2|400');
  });

  it('renders the PDF page and returns a cached canvas on hit', async () => {
    const canvas = makeCanvas(800, 1131);
    const renderPdfPage = vi.fn(async () => {});
    const deps = {
      renderPdfPage,
      createCanvas: () => canvas,
    };

    const first = await rasterizePage(baseReq, deps as any);
    expect(first).toBe(canvas);
    expect(renderPdfPage).toHaveBeenCalledTimes(1);
    expect(renderPdfPage).toHaveBeenCalledWith('blob:test-pdf', 2, canvas, 800, 1131, 1.2);

    const second = await rasterizePage({ ...baseReq, annotations: [] }, deps as any);
    expect(second).toBe(canvas);
    expect(renderPdfPage).toHaveBeenCalledTimes(1); // cache hit
  });

  it('draws pen annotation overlay on top of the rendered page', async () => {
    const canvas = makeCanvas(800, 1131);
    const deps = {
      renderPdfPage: vi.fn(async () => {}),
      createCanvas: () => canvas,
    };
    const annotations: Annotation[] = [
      {
        id: 'pen-1',
        type: 'pen',
        points: [[10, 10, 0.5], [20, 20, 0.5], [30, 15, 0.5]],
        color: '#ff0000',
        thicknessMm: 0.5,
        opacity: 1,
        sensitivity: false,
        smoothed: false,
      },
    ];

    const result = await rasterizePage({ ...baseReq, annotations }, deps as any);
    expect(result).toBe(canvas);
    // overlay painted: scaled to mm->px and drew a visible ink mark.
    expect((canvas as any).__calls.some((c: string) => c.startsWith('scale:'))).toBe(true);
    expect((canvas as any).__calls.some((c: string) => c === 'fill' || c === 'stroke')).toBe(true);
  });

  it('returns null when the source render fails (missing source)', async () => {
    const deps = {
      renderPdfPage: vi.fn(async () => {
        throw new Error('missing');
      }),
      createCanvas: () => makeCanvas(800, 1131),
    };
    const result = await rasterizePage(baseReq, deps as any);
    expect(result).toBeNull();
  });
});
