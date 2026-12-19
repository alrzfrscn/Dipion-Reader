import { describe, expect, it } from 'vitest';
import { renderScene, type CanvasLike } from '../../src/authoring-core/renderer/canvasRenderer';
import { createScene, insertNode } from '../../src/authoring-core/scene-graph';

type Call = { method: string; args: unknown[] };

function makeFakeCtx() {
  const calls: Call[] = [];
  const record =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
    };

  const ctx: CanvasLike & {
    calls: Call[];
    strokeStyle: string | unknown;
    fillStyle: string | unknown;
    lineWidth: number;
    font: string;
    textAlign: string;
    textBaseline: string;
    globalAlpha: number;
  } = {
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

function methods(ctx: { calls: Call[] }) {
  return ctx.calls.map((c) => c.method);
}

function callsTo(ctx: { calls: Call[] }, method: string) {
  return ctx.calls.filter((c) => c.method === method);
}

describe('canvasRenderer', () => {
  it('applies camera transform and draws visible node but skips offscreen node', () => {
    let graph = createScene();
    graph = insertNode(graph, 'root', {
      id: 'visible-rect',
      type: 'shape',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 10, y: 20, w: 100, h: 50 },
      attrs: { kind: 'rect', stroke: '#f00' },
    });
    graph = insertNode(graph, 'root', {
      id: 'offscreen-rect',
      type: 'shape',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 2000, y: 2000, w: 100, h: 50 },
      attrs: { kind: 'rect', stroke: '#0f0' },
    });

    const ctx = makeFakeCtx();
    const camera = { x: 0, y: 0, zoom: 2, width: 800, height: 600 };

    renderScene(ctx, graph, camera);

    // Camera transform applied: screen = (world - camera) * zoom
    const transforms = callsTo(ctx, 'setTransform');
    expect(transforms).toContainEqual({
      method: 'setTransform',
      args: [2, 0, 0, 2, -0 * 2, -0 * 2],
    });

    // Visible rect was drawn
    const strokeRects = callsTo(ctx, 'strokeRect');
    expect(strokeRects).toContainEqual({
      method: 'strokeRect',
      args: [10, 20, 100, 50],
    });

    // Offscreen rect was skipped (no draw call with its bounds)
    const drewOffscreen = strokeRects.some(
      (c) => c.args[0] === 2000 && c.args[1] === 2000,
    );
    expect(drewOffscreen).toBe(false);

    // Viewport cleared in screen space
    expect(callsTo(ctx, 'clearRect')).toContainEqual({
      method: 'clearRect',
      args: [0, 0, 800, 600],
    });
  });

  it('renders ellipse, line, arrow, text, equation placeholder, and ink nodes', () => {
    let graph = createScene();
    graph = insertNode(graph, 'root', {
      id: 'ellipse',
      type: 'shape',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 10, y: 10, w: 40, h: 20 },
      attrs: { kind: 'ellipse' },
    });
    graph = insertNode(graph, 'root', {
      id: 'line',
      type: 'shape',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 60, y: 10, w: 30, h: 30 },
      attrs: { kind: 'line' },
    });
    graph = insertNode(graph, 'root', {
      id: 'arrow',
      type: 'shape',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 100, y: 10, w: 50, h: 0 },
      attrs: { kind: 'arrow' },
    });
    graph = insertNode(graph, 'root', {
      id: 'text',
      type: 'text',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 10, y: 60, w: 120, h: 20 },
      attrs: { text: 'Hello' },
    });
    graph = insertNode(graph, 'root', {
      id: 'eq',
      type: 'equation',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 10, y: 100, w: 120, h: 40 },
      attrs: { latex: 'E=mc^2' },
    });
    graph = insertNode(graph, 'root', {
      id: 'ink',
      type: 'ink',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 10, y: 160, w: 80, h: 40 },
      attrs: { stroke: '#00f', lineWidth: 2 },
      data: {
        points: [
          { x: 10, y: 160 },
          { x: 50, y: 180 },
          { x: 90, y: 160 },
        ],
      },
    });

    const ctx = makeFakeCtx();
    const camera = { x: 0, y: 0, zoom: 1, width: 400, height: 400 };
    renderScene(ctx, graph, camera);

    const m = methods(ctx);
    expect(m).toContain('ellipse');
    expect(m).toContain('fillText');

    // text node drew its content
    const textCalls = callsTo(ctx, 'fillText').map((c) => c.args[0]);
    expect(textCalls).toContain('Hello');
    expect(textCalls).toContain('E=mc^2');

    // line/arrow/ink drew paths
    expect(callsTo(ctx, 'moveTo').length).toBeGreaterThan(0);
    expect(callsTo(ctx, 'lineTo').length).toBeGreaterThan(0);
    expect(callsTo(ctx, 'stroke').length).toBeGreaterThan(0);
  });

  it('respects camera offset when culling', () => {
    let graph = createScene();
    graph = insertNode(graph, 'root', {
      id: 'world-node',
      type: 'shape',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 10, y: 10, w: 50, h: 50 },
      attrs: { kind: 'rect' },
    });

    const ctx = makeFakeCtx();
    // Camera shifted far away so the node is offscreen.
    const camera = { x: 5000, y: 5000, zoom: 1, width: 800, height: 600 };
    renderScene(ctx, graph, camera);

    const strokeRects = callsTo(ctx, 'strokeRect');
    const drewNode = strokeRects.some((c) => c.args[0] === 10 && c.args[1] === 10);
    expect(drewNode).toBe(false);

    // Transform still applied (camera offset)
    expect(callsTo(ctx, 'setTransform')).toContainEqual({
      method: 'setTransform',
      args: [1, 0, 0, 1, -5000, -5000],
    });
  });
});
