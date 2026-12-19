import { PDFDocument } from 'pdf-lib';
import type { SceneGraph, SceneNode } from '../scene-graph';
import { renderScene, type CanvasLike } from '../renderer/canvasRenderer';

export interface SceneBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function computeSceneBounds(graph: SceneGraph): SceneBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of Object.values(graph.nodes)) {
    if (node.id === graph.rootId) continue;
    const b = node.bounds;
    const x = b.x + (node.transform?.x ?? 0);
    const y = b.y + (node.transform?.y ?? 0);
    const w = b.w * (node.transform?.scaleX ?? 1);
    const h = b.h * (node.transform?.scaleY ?? 1);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) continue;
    minX = Math.min(minX, x, x + w);
    minY = Math.min(minY, y, y + h);
    maxX = Math.max(maxX, x, x + w);
    maxY = Math.max(maxY, y, y + h);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 960, h: 540 };
  const pad = 24;
  return { x: minX - pad, y: minY - pad, w: Math.max(1, maxX - minX + pad * 2), h: Math.max(1, maxY - minY + pad * 2) };
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

export function renderSceneToCanvas(
  graph: SceneGraph,
  opts?: { bounds?: SceneBounds; scale?: number; background?: string },
): HTMLCanvasElement {
  const bounds = opts?.bounds ?? computeSceneBounds(graph);
  const scale = opts?.scale ?? 1;
  const canvas = createCanvas(bounds.w * scale, bounds.h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  if (opts?.background) {
    ctx.fillStyle = opts.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  renderScene(ctx as unknown as CanvasLike, graph, {
    x: bounds.x,
    y: bounds.y,
    zoom: scale,
    width: canvas.width,
    height: canvas.height,
  });
  return canvas;
}

export function exportBoardPng(graph: SceneGraph, opts?: { bounds?: SceneBounds; scale?: number; background?: string }): string {
  return renderSceneToCanvas(graph, { background: '#ffffff', ...opts }).toDataURL('image/png');
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function nodeToSvg(node: SceneNode): string {
  const b = node.bounds;
  const x = b.x + (node.transform?.x ?? 0);
  const y = b.y + (node.transform?.y ?? 0);
  const w = b.w * (node.transform?.scaleX ?? 1);
  const h = b.h * (node.transform?.scaleY ?? 1);
  const stroke = typeof node.attrs.stroke === 'string' ? node.attrs.stroke : '#334155';
  const fill = typeof node.attrs.fill === 'string' ? node.attrs.fill : 'none';
  const sw = typeof node.attrs.lineWidth === 'number' ? node.attrs.lineWidth : 1;
  if (node.type === 'shape') {
    const kind = (node.attrs.kind as string) ?? 'rect';
    if (kind === 'ellipse' || kind === 'circle') {
      return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${Math.abs(w / 2)}" ry="${Math.abs(h / 2)}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${sw}" />`;
    }
    if (kind === 'line' || kind === 'arrow') {
      const line = `<line x1="${x}" y1="${y}" x2="${x + w}" y2="${y + h}" stroke="${esc(stroke)}" stroke-width="${sw}" />`;
      if (kind === 'arrow') {
        const ax = x + w;
        const ay = y + h;
        const angle = Math.atan2(h, w);
        const size = 10;
        const p1 = `${ax - size * Math.cos(angle - Math.PI / 6)},${ay - size * Math.sin(angle - Math.PI / 6)}`;
        const p2 = `${ax},${ay}`;
        const p3 = `${ax - size * Math.cos(angle + Math.PI / 6)},${ay - size * Math.sin(angle + Math.PI / 6)}`;
        return `${line}<polygon points="${p1} ${p2} ${p3}" fill="${esc(stroke)}" />`;
      }
      return line;
    }
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${sw}" />`;
  }
  if (node.type === 'text') {
    const text = typeof node.attrs.text === 'string' ? node.attrs.text : '';
    return `<text x="${x}" y="${y + 16}" font-size="16" font-family="sans-serif" fill="${esc(stroke)}">${esc(text)}</text>`;
  }
  if (node.type === 'ink') {
    const data = (node.data ?? {}) as Record<string, unknown>;
    const points = Array.isArray(data.points) ? (data.points as Array<{ x: number; y: number }>) : [];
    if (points.length === 0) return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${esc(stroke)}" />`;
    const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
    return `<path d="${d}" fill="none" stroke="${esc(stroke)}" stroke-width="${sw}" />`;
  }
  if (node.type === 'image') {
    const label = typeof node.attrs.label === 'string' ? node.attrs.label : 'image';
    return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#f8fafc" stroke="#94a3b8" /><text x="${x + w / 2}" y="${y + h / 2}" text-anchor="middle" dominant-baseline="middle" font-size="14" font-family="sans-serif" fill="#475569">${esc(label)}</text></g>`;
  }
  if (node.type === 'equation') {
    const label = typeof node.attrs.latex === 'string' ? node.attrs.latex : 'Equation';
    return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${esc(stroke)}" /><text x="${x + w / 2}" y="${y + h / 2}" text-anchor="middle" dominant-baseline="middle" font-size="14" font-family="sans-serif" fill="${esc(stroke)}">${esc(label)}</text></g>`;
  }
  return '';
}

export function exportBoardSvg(graph: SceneGraph, opts?: { bounds?: SceneBounds }): string {
  const bounds = opts?.bounds ?? computeSceneBounds(graph);
  const body = Object.values(graph.nodes)
    .filter((n) => n.id !== graph.rootId)
    .map(nodeToSvg)
    .filter(Boolean)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${bounds.w}" height="${bounds.h}" viewBox="${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}">\n<rect x="${bounds.x}" y="${bounds.y}" width="${bounds.w}" height="${bounds.h}" fill="#ffffff"/>\n${body}\n</svg>`;
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const Buf = (globalThis as { Buffer?: { from(data: string, encoding: string): Uint8Array } }).Buffer;
  if (Buf) return new Uint8Array(Buf.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function exportBoardPdf(graph: SceneGraph, opts?: { bounds?: SceneBounds; scale?: number }): Promise<Uint8Array> {
  const bounds = opts?.bounds ?? computeSceneBounds(graph);
  const scale = opts?.scale ?? 2;
  const canvas = renderSceneToCanvas(graph, { bounds, scale, background: '#ffffff' });
  const pngUrl = canvas.toDataURL('image/png');
  const pngBytes = dataUrlToBytes(pngUrl);
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([bounds.w, bounds.h]);
  const image = await pdf.embedPng(pngBytes);
  page.drawImage(image, { x: 0, y: 0, width: bounds.w, height: bounds.h });
  return pdf.save();
}
