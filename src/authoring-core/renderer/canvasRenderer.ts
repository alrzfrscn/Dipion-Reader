import type { SceneGraph, SceneNode } from '../scene-graph';
import { isRectVisible } from '../scene-graph/camera';

export type { SceneGraph, SceneNode } from '../scene-graph';

export type Camera = {
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;
};

export type Rect = { x: number; y: number; w: number; h: number };

export interface CanvasLike {
  save(): void;
  restore(): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  rotate(angle: number): void;
  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
  ): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  stroke(): void;
  fill(): void;
  fillText(text: string, x: number, y: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  drawImage(image: unknown, dx: number, dy: number, dw: number, dh: number): void;
  strokeStyle: string | unknown;
  fillStyle: string | unknown;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  globalAlpha: number;
  lineCap?: string;
  lineJoin?: string;
}

const bitmapRegistry = new Map<string, unknown>();

export function registerBitmap(key: string, image: unknown): void {
  bitmapRegistry.set(key, image);
}

export function unregisterBitmap(key: string): void {
  bitmapRegistry.delete(key);
}

export function clearBitmapRegistry(): void {
  bitmapRegistry.clear();
}

function getNodeWorldBounds(node: SceneNode): Rect {
  // Bounds are stored in world space. Apply translation component of transform
  // as an offset so moved nodes cull/render correctly.
  return {
    x: node.bounds.x + node.transform.x,
    y: node.bounds.y + node.transform.y,
    w: node.bounds.w * (node.transform.scaleX || 1),
    h: node.bounds.h * (node.transform.scaleY || 1),
  };
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function asNumber(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function drawArrowhead(ctx: CanvasLike, x: number, y: number, angle: number, size: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - size * Math.cos(angle - Math.PI / 6), y - size * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x - size * Math.cos(angle + Math.PI / 6), y - size * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

type InkPt = { x: number; y: number; pressure?: number };

function toInkPts(pts: unknown[]): InkPt[] {
  const coords: InkPt[] = [];
  for (const p of pts) {
    if (!p || typeof p !== 'object') continue;
    const o = p as Record<string, unknown>;
    const x = asNumber(o.x, NaN);
    const y = asNumber(o.y, NaN);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const pressure = typeof o.pressure === 'number' && Number.isFinite(o.pressure) ? o.pressure : undefined;
    coords.push(pressure === undefined ? { x, y } : { x, y, pressure });
  }
  return coords;
}

function drawPolyline(ctx: CanvasLike, coords: InkPt[]): void {
  if (coords.length === 0) return;
  if (coords.length === 1) {
    ctx.beginPath();
    ctx.rect(coords[0].x - ctx.lineWidth / 2, coords[0].y - ctx.lineWidth / 2, ctx.lineWidth, ctx.lineWidth);
    ctx.fill();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(coords[0].x, coords[0].y);
  for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i].x, coords[i].y);
  ctx.stroke();
}

function drawChiselStroke(ctx: CanvasLike, coords: InkPt[], baseWidth: number, nibAngle: number): void {
  if (coords.length === 0) return;
  if (coords.length === 1) {
    const w = baseWidth;
    ctx.beginPath();
    ctx.ellipse(coords[0].x, coords[0].y, w / 2, Math.max(0.5, w / 5), nibAngle, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const prevFill = ctx.fillStyle;
  ctx.fillStyle = ctx.strokeStyle;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.01) continue;
    const dir = Math.atan2(dy, dx);
    // Thickness varies by angle between stroke direction and nib: thin when aligned, thick when perpendicular.
    const rel = Math.sin(dir - nibAngle);
    const widthScale = 0.2 + 0.8 * Math.abs(rel);
    const pressure = b.pressure ?? a.pressure ?? 0.6;
    const pScale = 0.55 + 0.75 * Math.max(0.1, Math.min(1, pressure));
    const w = Math.max(0.6, baseWidth * widthScale * pScale);
    const nx = (-dy / dist) * (w / 2);
    const ny = (dx / dist) * (w / 2);
    ctx.beginPath();
    ctx.moveTo(a.x - nx, a.y - ny);
    ctx.lineTo(b.x - nx, b.y - ny);
    ctx.lineTo(b.x + nx, b.y + ny);
    ctx.lineTo(a.x + nx, a.y + ny);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = prevFill;
}

function drawInk(ctx: CanvasLike, node: SceneNode): void {
  const data = (node.data ?? {}) as Record<string, unknown>;
  const strokesRaw = Array.isArray(data.strokes) ? data.strokes : null;
  const single = data.stroke && typeof data.stroke === 'object' ? [data.stroke] : null;
  const strokes = strokesRaw ?? single;
  const points = Array.isArray(data.points) ? data.points : null;

  const drawStroke = (s: Record<string, unknown>) => {
    const pts = Array.isArray(s.points) ? toInkPts(s.points) : [];
    if (pts.length === 0) return;
    const style = typeof s.style === 'string' ? s.style : (s.tool === 'highlighter' ? 'marker' : 'round');
    const baseWidth = typeof s.width === 'number' ? s.width : 2;
    const opacity = typeof s.opacity === 'number' ? s.opacity : (style === 'marker' ? 0.35 : 1);
    const nibAngle = typeof s.nibAngle === 'number' ? s.nibAngle : (55 * Math.PI) / 180;

    ctx.save();
    if (typeof s.color === 'string') ctx.strokeStyle = s.color;
    if (typeof s.color === 'string') ctx.fillStyle = s.color;
    ctx.lineWidth = baseWidth;
    ctx.globalAlpha = (typeof (ctx as unknown as { globalAlpha?: number }).globalAlpha === 'number' ? (ctx as unknown as { globalAlpha: number }).globalAlpha : 1) * opacity;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (style === 'chisel') {
      drawChiselStroke(ctx, pts, baseWidth, nibAngle);
    } else {
      // round / pencil / marker / fountain default to polyline
      if (style === 'pencil') {
        ctx.globalAlpha = Math.min(1, (ctx as unknown as { globalAlpha: number }).globalAlpha * 0.95);
      }
      drawPolyline(ctx, pts);
    }
    ctx.restore();
  };

  if (strokes) {
    for (const stroke of strokes) {
      if (!stroke || typeof stroke !== 'object') continue;
      drawStroke(stroke as Record<string, unknown>);
    }
    return;
  }

  if (points) {
    drawStroke({ points, color: typeof node.attrs.stroke === 'string' ? node.attrs.stroke : '#111827', width: typeof node.attrs.lineWidth === 'number' ? node.attrs.lineWidth : 2, style: 'round' });
    return;
  }

  // Fallback: draw bounds as a placeholder stroke to indicate ink presence.
  const b = node.bounds;
  ctx.strokeRect(b.x, b.y, b.w, b.h);
}

function drawNode(ctx: CanvasLike, node: SceneNode): void {
  const b = node.bounds;
  const kind = asString(node.attrs.kind, node.type);

  ctx.save();
  // Apply node-local transform (translation/rotation/scale).
  if (node.transform.x || node.transform.y) ctx.translate(node.transform.x, node.transform.y);
  if (node.transform.rotation) ctx.rotate(node.transform.rotation);
  if (node.transform.scaleX !== 1 || node.transform.scaleY !== 1) {
    ctx.scale(node.transform.scaleX || 1, node.transform.scaleY || 1);
  }

  // Common defaults; callers can override via attrs.
  if (typeof node.attrs.opacity === 'number') ctx.globalAlpha = node.attrs.opacity;
  if (typeof node.attrs.stroke === 'string') ctx.strokeStyle = node.attrs.stroke;
  if (typeof node.attrs.fill === 'string') ctx.fillStyle = node.attrs.fill;
  if (typeof node.attrs.lineWidth === 'number') ctx.lineWidth = node.attrs.lineWidth;

  switch (node.type) {
    case 'shape': {
      if (kind === 'sticky') {
        ctx.fillStyle = typeof node.attrs.fill === 'string' ? node.attrs.fill : '#fef08a';
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.strokeStyle = typeof node.attrs.stroke === 'string' ? node.attrs.stroke : '#eab308';
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        const label = asString(node.attrs.text, 'Note');
        ctx.fillStyle = '#713f12';
        ctx.font = asString(node.attrs.font, '16px sans-serif');
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        ctx.fillText(label, b.x + 10, b.y + 10);
      } else if (kind === 'ellipse' || kind === 'circle') {
        ctx.beginPath();
        ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, Math.abs(b.w / 2), Math.abs(b.h / 2), 0, 0, Math.PI * 2);
        if (node.attrs.fill) ctx.fill();
        ctx.stroke();
      } else if (kind === 'line') {
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x + b.w, b.y + b.h);
        ctx.stroke();
      } else if (kind === 'arrow') {
        const x1 = b.x;
        const y1 = b.y;
        const x2 = b.x + b.w;
        const y2 = b.y + b.h;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const prevFill = ctx.fillStyle;
        ctx.fillStyle = ctx.strokeStyle;
        drawArrowhead(ctx, x2, y2, angle, asNumber(node.attrs.arrowSize, 10));
        ctx.fillStyle = prevFill;
      } else {
        // default rect
        if (node.attrs.fill) ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      }
      break;
    }
    case 'text': {
      const text = asString(node.attrs.text, asString(node.data?.text, ''));
      ctx.font = asString(node.attrs.font, '16px sans-serif');
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      if (node.attrs.fill) {
        ctx.fillText(text, b.x, b.y);
      } else {
        // Default to strokeStyle as fill for text visibility.
        const prevFill = ctx.fillStyle;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillText(text, b.x, b.y);
        ctx.fillStyle = prevFill;
      }
      break;
    }
    case 'equation': {
      // Placeholder: rect + label.
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      const label = asString(node.attrs.latex, asString(node.data?.latex, 'Equation'));
      const prevFill = ctx.fillStyle;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.font = asString(node.attrs.font, '14px sans-serif');
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(label, b.x + b.w / 2, b.y + b.h / 2);
      ctx.fillStyle = prevFill;
      break;
    }
    case 'ink': {
      ctx.lineWidth = asNumber(node.attrs.lineWidth, 2);
      if (typeof node.attrs.stroke === 'string') ctx.strokeStyle = node.attrs.stroke;
      drawInk(ctx, node);
      break;
    }
    case 'frame': {
      // Render frame outline when it has area (slides/canvas frames).
      if (b.w > 0 && b.h > 0) {
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      }
      break;
    }
    case 'image': {
      if (b.w <= 0 || b.h <= 0) break;
      const rasterKey = typeof node.attrs.rasterKey === 'string' ? node.attrs.rasterKey : null;
      const bitmap = (rasterKey ? bitmapRegistry.get(rasterKey) : undefined) ?? bitmapRegistry.get(`node:${node.id}`);
      if (bitmap) {
        ctx.drawImage(bitmap, b.x, b.y, b.w, b.h);
        // A light border keeps the page edge visible on white boards.
        ctx.strokeStyle = typeof node.attrs.stroke === 'string' ? node.attrs.stroke : '#cbd5e1';
        ctx.lineWidth = typeof node.attrs.lineWidth === 'number' ? node.attrs.lineWidth : 1;
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      } else {
        // Missing source / not rasterized yet: neutral placeholder.
        ctx.fillStyle = typeof node.attrs.placeholderFill === 'string' ? node.attrs.placeholderFill : '#f1f5f9';
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.strokeStyle = typeof node.attrs.stroke === 'string' ? node.attrs.stroke : '#94a3b8';
        ctx.lineWidth = typeof node.attrs.lineWidth === 'number' ? node.attrs.lineWidth : 1;
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        const label = asString(node.attrs.label, asString(node.attrs.kind, 'image'));
        const prevFill = ctx.fillStyle;
        ctx.fillStyle = '#475569';
        ctx.font = asString(node.attrs.font, '14px sans-serif');
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.fillText(label, b.x + b.w / 2, b.y + b.h / 2);
        ctx.fillStyle = prevFill;
      }
      break;
    }
    case 'chart':
    case 'group':
    default: {
      // No-op placeholder for unsupported types; keep traversal alive.
      if (b.w > 0 && b.h > 0 && node.attrs.debug === true) {
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      }
      break;
    }
  }

  ctx.restore();
}

export function renderScene(ctx: CanvasLike, graph: SceneGraph, camera: Camera): void {
  // Reset to identity for clearing the full viewport in screen pixels.
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, camera.width, camera.height);
  ctx.restore();

  // Apply camera transform (world -> screen): screen = (world - camera.xy) * zoom
  ctx.save();
  ctx.setTransform(camera.zoom, 0, 0, camera.zoom, -camera.x * camera.zoom, -camera.y * camera.zoom);

  const walk = (id: string) => {
    const node = graph.nodes[id];
    if (!node) return;

    if (id !== graph.rootId) {
      const worldBounds = getNodeWorldBounds(node);
      if (isRectVisible(camera, worldBounds)) {
        drawNode(ctx, node);
      }
      // Children are still traversed; per-node culling only.
    }

    for (const childId of node.children) walk(childId);
  };

  walk(graph.rootId);
  ctx.restore();
}
