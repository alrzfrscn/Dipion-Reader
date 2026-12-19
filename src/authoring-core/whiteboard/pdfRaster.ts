/**
 * Rasterize a PDF page plus its annotation overlay into an offscreen canvas.
 * Used by whiteboard pdf-page nodes (ADR-0005). Raster cache is in-memory only.
 */
import type { Annotation } from '../../lib/annotationTypes';
import { renderPdfPage } from '../../lib/pdfEngine';
import { annotationBounds } from '../../lib/annotationGeometry';
import { inkPath, markerOpacity, markerPath, penStyleOptions } from '../../lib/ink';

export interface RasterRequest {
  pdfUrl: string;
  pageNumber: number;
  widthPx: number;
  heightPx: number;
  quality: number;
  pageWidthMm: number;
  pageHeightMm: number;
  annotations: Annotation[];
}

export interface RasterDeps {
  renderPdfPage: typeof renderPdfPage;
  createCanvas: (widthPx: number, heightPx: number) => HTMLCanvasElement;
}

const rasterCache = new Map<string, HTMLCanvasElement>();

export function rasterKey(r: Pick<RasterRequest, 'pdfUrl' | 'pageNumber' | 'widthPx'>): string {
  return `${r.pdfUrl}|${r.pageNumber}|${r.widthPx}`;
}

export function clearRasterCache(): void {
  rasterCache.clear();
}

function defaultCreateCanvas(widthPx: number, heightPx: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(widthPx));
  canvas.height = Math.max(1, Math.round(heightPx));
  return canvas;
}

function mmScale(request: RasterRequest): { sx: number; sy: number } {
  const sx = request.widthPx / Math.max(request.pageWidthMm, 0.001);
  const sy = request.heightPx / Math.max(request.pageHeightMm, 0.001);
  return { sx, sy };
}

function drawSvgPath(ctx: CanvasRenderingContext2D, path: string): void {
  const Path2DImpl = (globalThis as { Path2D?: typeof Path2D }).Path2D;
  if (!Path2DImpl) return;
  ctx.fill(new Path2DImpl(path));
}

function drawPointPath(ctx: CanvasRenderingContext2D, points: Array<[number, number, number] | [number, number]>): void {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.stroke();
}

function drawAnnotation(ctx: CanvasRenderingContext2D, annotation: Annotation): void {
  if (annotation.hidden) return;
  ctx.save();
  ctx.globalAlpha = annotation.opacity ?? 1;

  switch (annotation.type) {
    case 'pen': {
      const style = annotation.penStyle ?? (annotation.sensitivity ? 'pro' : 'basic');
      const options = penStyleOptions(style, annotation.pressureLevel ?? (annotation.sensitivity ? 55 : 0));
      const path = inkPath(annotation.points, annotation.thicknessMm, { ...options, simulatePressure: false });
      ctx.fillStyle = annotation.color;
      if (path && (globalThis as { Path2D?: typeof Path2D }).Path2D) {
        drawSvgPath(ctx, path);
      } else if (annotation.points.length > 0) {
        // jsdom/no-Path2D fallback: draw a visible stroke along the sampled points.
        ctx.strokeStyle = annotation.color;
        ctx.lineWidth = Math.max(annotation.thicknessMm, 0.2);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        drawPointPath(ctx, annotation.points);
      }
      break;
    }
    case 'marker': {
      const path = markerPath(annotation.points, annotation.thicknessMm, annotation.tipStyle);
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = markerOpacity(annotation.opacity);
      ctx.fillStyle = annotation.color;
      if (path && (globalThis as { Path2D?: typeof Path2D }).Path2D) {
        drawSvgPath(ctx, path);
      } else if (annotation.points.length > 0) {
        ctx.strokeStyle = annotation.color;
        ctx.lineWidth = Math.max(annotation.thicknessMm, 0.5);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        drawPointPath(ctx, annotation.points);
      }
      break;
    }
    case 'shape': {
      ctx.strokeStyle = annotation.strokeColor;
      ctx.lineWidth = annotation.lineWidthMm;
      ctx.fillStyle = annotation.fillColor && !annotation.fillTransparent ? annotation.fillColor : 'transparent';
      const [sx, sy] = annotation.start;
      const [ex, ey] = annotation.end;
      const x = Math.min(sx, ex);
      const y = Math.min(sy, ey);
      const w = Math.abs(ex - sx);
      const h = Math.abs(ey - sy);
      ctx.beginPath();
      if (annotation.shapeType === 'rectangle') {
        ctx.rect(x, y, w, h);
      } else if (annotation.shapeType === 'ellipse') {
        ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      } else if (annotation.shapeType === 'line' || annotation.shapeType === 'arrow' || annotation.shapeType === 'dimension') {
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
      } else if (annotation.shapeType === 'polygon' && annotation.points.length > 1) {
        ctx.moveTo(annotation.points[0][0], annotation.points[0][1]);
        for (let i = 1; i < annotation.points.length; i++) ctx.lineTo(annotation.points[i][0], annotation.points[i][1]);
        ctx.closePath();
      }
      if (annotation.fillColor && !annotation.fillTransparent && (annotation.shapeType === 'rectangle' || annotation.shapeType === 'ellipse' || annotation.shapeType === 'polygon')) {
        ctx.fill();
      }
      ctx.stroke();
      // Simple arrow head for arrows.
      if (annotation.shapeType === 'arrow') {
        const angle = Math.atan2(ey - sy, ex - sx);
        const head = Math.max(annotation.lineWidthMm * 3, 2.5);
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex - head * Math.cos(angle - Math.PI / 7), ey - head * Math.sin(angle - Math.PI / 7));
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex - head * Math.cos(angle + Math.PI / 7), ey - head * Math.sin(angle + Math.PI / 7));
        ctx.stroke();
      }
      break;
    }
    case 'text': {
      const b = annotationBounds(annotation);
      if (annotation.frameType !== 0 && !annotation.boxFillTransparent && annotation.boxFillColor) {
        ctx.fillStyle = annotation.boxFillColor;
        ctx.fillRect(b.x, b.y, b.width, b.height);
      }
      if (annotation.frameType === 1 || annotation.frameType === 2) {
        ctx.strokeStyle = annotation.frameColor;
        ctx.lineWidth = annotation.lineWidthMm || 0.2;
        ctx.strokeRect(b.x, b.y, b.width, b.height);
      }
      ctx.fillStyle = annotation.textColor;
      ctx.textBaseline = 'top';
      ctx.font = `${annotation.italic ? 'italic ' : ''}${annotation.bold ? 'bold ' : ''}${Math.max(1, annotation.fontSizePt * 0.3528)}px ${annotation.fontFamily || 'sans-serif'}`;
      const lines = (annotation.text || '').split(/\r?\n/);
      const lineH = Math.max(1, annotation.fontSizePt * 0.3528) * 1.25;
      lines.forEach((line, i) => {
        ctx.fillText(line, b.x + 1, b.y + 1 + i * lineH);
      });
      break;
    }
    case 'stamp':
    case 'formula': {
      // Visual placeholder; full fidelity requires image/KaTeX rasterization.
      const b = annotationBounds(annotation);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 0.3;
      ctx.strokeRect(b.x, b.y, b.width, b.height);
      ctx.fillStyle = '#64748b';
      ctx.textBaseline = 'middle';
      ctx.font = '3px sans-serif';
      ctx.fillText(annotation.type === 'formula' ? 'ƒ' : '▣', b.x + b.width / 2, b.y + b.height / 2);
      break;
    }
    default:
      break;
  }
  ctx.restore();
}

function paintOverlay(ctx: CanvasRenderingContext2D, request: RasterRequest): void {
  if (request.annotations.length === 0) return;
  const { sx, sy } = mmScale(request);
  ctx.save();
  ctx.scale(sx, sy);
  for (const annotation of request.annotations) {
    try {
      drawAnnotation(ctx, annotation);
    } catch {
      // One bad annotation must not block the page raster.
    }
  }
  ctx.restore();
}

/**
 * Renders a PDF page and its annotations into a canvas. Returns null when the
 * source cannot be rendered (missing/corrupt). Results are cached in memory.
 */
export async function rasterizePage(request: RasterRequest, deps?: Partial<RasterDeps>): Promise<HTMLCanvasElement | null> {
  const key = rasterKey(request);
  const cached = rasterCache.get(key);
  if (cached) return cached;

  const render = deps?.renderPdfPage ?? renderPdfPage;
  const createCanvas = deps?.createCanvas ?? defaultCreateCanvas;
  const canvas = createCanvas(request.widthPx, request.heightPx);
  try {
    await render(request.pdfUrl, request.pageNumber, canvas, request.widthPx, request.heightPx, request.quality);
  } catch {
    return null;
  }

  const ctx = canvas.getContext('2d');
  if (ctx) paintOverlay(ctx, request);

  rasterCache.set(key, canvas);
  return canvas;
}
