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

function drawInk(ctx: CanvasLike, node: SceneNode): void {
  const data = (node.data ?? {}) as Record<string, unknown>;
  const strokes = Array.isArray(data.strokes) ? data.strokes : null;
  const points = Array.isArray(data.points) ? data.points : null;

  const drawPoints = (pts: unknown[]) => {
    const coords = pts
      .map((p) => {
        if (!p || typeof p !== 'object') return null;
        const o = p as Record<string, unknown>;
        const x = asNumber(o.x, NaN);
        const y = asNumber(o.y, NaN);
        return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
      })
      .filter((p): p is { x: number; y: number } => p !== null);
    if (coords.length === 0) return;
    ctx.beginPath();
    ctx.moveTo(coords[0].x, coords[0].y);
    for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i].x, coords[i].y);
    ctx.stroke();
  };

  if (strokes) {
    for (const stroke of strokes) {
      if (!stroke || typeof stroke !== 'object') continue;
      const s = stroke as Record<string, unknown>;
      const pts = Array.isArray(s.points) ? s.points : [];
      if (typeof s.color === 'string') ctx.strokeStyle = s.color;
      if (typeof s.width === 'number') ctx.lineWidth = s.width;
      drawPoints(pts);
    }
    return;
  }

  if (points) {
    drawPoints(points);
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
