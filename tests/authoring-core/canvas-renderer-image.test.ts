import { afterEach, describe, expect, it } from 'vitest';
import {
  renderScene,
  registerBitmap,
  clearBitmapRegistry,
  type CanvasLike,
} from '../../src/authoring-core/renderer/canvasRenderer';
import { createScene, insertNode } from '../../src/authoring-core/scene-graph';

type Call = { method: string; args: unknown[] };

function makeFakeCtx() {
  const calls: Call[] = [];
  const record =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
    };

  const ctx: CanvasLike & { calls: Call[] } = {
    calls,
    save: record('save'),
    restore: record('restore'),
    setTransform: record('setTransform'),
    translate: record('translate'),
    scale: record('scale'),
    rotate: record('rotate'),
    beginPath: record('beginPath'),
    rect: record('rect'),
    ellipse: record('ellipse'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    closePath: record('closePath'),
    stroke: record('stroke'),
    fill: record('fill'),
    fillText: record('fillText'),
    strokeRect: record('strokeRect'),
    fillRect: record('fillRect'),
    clearRect: record('clearRect'),
    drawImage: record('drawImage'),
    strokeStyle: '#000',
    fillStyle: '#000',
    lineWidth: 1,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
  };
  return ctx;
}

function callsTo(ctx: { calls: Call[] }, method: string) {
  return ctx.calls.filter((c) => c.method === method);
}

describe('canvasRenderer image nodes', () => {
  afterEach(() => {
    clearBitmapRegistry();
  });

  it('draws a registered bitmap for an image node', () => {
    let graph = createScene();
    graph = insertNode(graph, 'root', {
      id: 'pdf-1',
      type: 'image',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 20, y: 30, w: 210, h: 297 },
      attrs: { kind: 'pdf-page', rasterKey: 'blob:x|1|800', label: 'Page 1' },
    });
    const bitmap = { kind: 'fake-bitmap' };
    registerBitmap('blob:x|1|800', bitmap);

    const ctx = makeFakeCtx();
    renderScene(ctx, graph, { x: 0, y: 0, zoom: 1, width: 800, height: 600 });

    expect(callsTo(ctx, 'drawImage')).toContainEqual({
      method: 'drawImage',
      args: [bitmap, 20, 30, 210, 297],
    });
    // Border drawn around the page.
    expect(callsTo(ctx, 'strokeRect').some((c) => c.args[0] === 20 && c.args[1] === 30)).toBe(true);
  });

  it('draws a placeholder when the bitmap is missing', () => {
    let graph = createScene();
    graph = insertNode(graph, 'root', {
      id: 'pdf-missing',
      type: 'image',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 10, y: 10, w: 100, h: 140 },
      attrs: { kind: 'pdf-page', rasterKey: 'missing-key', label: 'Page 3' },
    });

    const ctx = makeFakeCtx();
    renderScene(ctx, graph, { x: 0, y: 0, zoom: 1, width: 800, height: 600 });

    expect(callsTo(ctx, 'drawImage')).toHaveLength(0);
    expect(callsTo(ctx, 'fillRect')).toContainEqual({ method: 'fillRect', args: [10, 10, 100, 140] });
    expect(callsTo(ctx, 'fillText').some((c) => c.args[0] === 'Page 3')).toBe(true);
  });
});
