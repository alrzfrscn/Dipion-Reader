// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { computeSceneBounds, exportBoardPdf, exportBoardSvg } from '../../src/authoring-core/whiteboard/export';
import { createScene, insertNode } from '../../src/authoring-core/scene-graph';

function sampleGraph() {
  let graph = createScene();
  graph = insertNode(graph, 'root', {
    id: 'r1',
    type: 'shape',
    parent: null,
    children: [],
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    bounds: { x: 10, y: 20, w: 100, h: 50 },
    attrs: { kind: 'rect', stroke: '#f00', fill: '#fee' },
  });
  graph = insertNode(graph, 'root', {
    id: 't1',
    type: 'text',
    parent: null,
    children: [],
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    bounds: { x: 200, y: 40, w: 120, h: 24 },
    attrs: { text: 'Hello board' },
  });
  return graph;
}

describe('whiteboard export', () => {
  it('computes bounds around nodes with padding', () => {
    const bounds = computeSceneBounds(sampleGraph());
    expect(bounds.x).toBeLessThanOrEqual(10);
    expect(bounds.y).toBeLessThanOrEqual(20);
    expect(bounds.w).toBeGreaterThanOrEqual(320);
    expect(bounds.h).toBeGreaterThanOrEqual(60);
  });

  it('exports SVG containing shapes and text', () => {
    const svg = exportBoardSvg(sampleGraph());
    expect(svg).toContain('<svg');
    expect(svg).toContain('<rect');
    expect(svg).toContain('Hello board');
    expect(svg).toContain('#f00');
  });

  it('exports a PDF that starts with %PDF-', async () => {
    const bytes = await exportBoardPdf(sampleGraph());
    const head = Array.from(bytes.slice(0, 5)).map((b) => String.fromCharCode(b)).join('');
    expect(head).toBe('%PDF-');
  });
});
