import { describe, expect, it } from 'vitest';
import {
  PX_PER_MM,
  createPdfPageNode,
  mmToWorld,
  pdfPageNodeId,
  worldToMm,
  type PdfPageNodeSource,
} from '../../src/authoring-core/whiteboard/pdfPageNode';
import { insertNode, createScene } from '../../src/authoring-core/scene-graph';

const a4: PdfPageNodeSource = {
  tabId: 'doc-a4',
  pageId: 'page-1',
  pdfUrl: 'blob:a4',
  pageNumber: 1,
  widthMm: 210,
  heightMm: 297,
};

describe('pdf page node geometry', () => {
  it('converts millimetres to world pixels at 96 DPI', () => {
    expect(PX_PER_MM).toBeCloseTo(96 / 25.4, 12);
    expect(mmToWorld(25.4)).toBeCloseTo(96, 10);
    expect(worldToMm(mmToWorld(210))).toBeCloseTo(210, 10);
    expect(worldToMm(96)).toBeCloseTo(25.4, 10);
  });

  it('creates an image node with pdf-page attrs and mm-derived bounds', () => {
    const node = createPdfPageNode(a4, { x: 100, y: 50 });
    expect(node.type).toBe('image');
    expect(node.attrs.kind).toBe('pdf-page');
    expect(node.attrs.overlay).toBe('annotations');
    expect(node.attrs.source).toEqual(a4);
    expect(node.bounds).toEqual({ x: 100, y: 50, w: mmToWorld(210), h: mmToWorld(297) });
    expect(node.transform).toEqual({ x: 100, y: 50, rotation: 0, scaleX: 1, scaleY: 1 });
    expect(node.parent).toBeNull();
    expect(node.children).toEqual([]);
  });

  it('uses a stable source-based id prefix and distinguishes pages', () => {
    const a = createPdfPageNode(a4, { x: 0, y: 0 }, { id: 'fixed-a' });
    const b = createPdfPageNode({ ...a4 }, { x: 400, y: 300 }, { id: 'fixed-a' });
    expect(a.id).toBe(b.id);
    expect(pdfPageNodeId(a4)).toBe(pdfPageNodeId({ ...a4 }));
    const otherPage = createPdfPageNode({ ...a4, pageNumber: 2 }, { x: 0, y: 0 });
    const otherTab = createPdfPageNode({ ...a4, tabId: 'doc-b' }, { x: 0, y: 0 });
    expect(pdfPageNodeId({ ...a4, pageNumber: 2 })).not.toBe(pdfPageNodeId(a4));
    expect(pdfPageNodeId({ ...a4, tabId: 'doc-b' })).not.toBe(pdfPageNodeId(a4));
    // default ids are unique per placement
    expect(otherPage.id).not.toBe(a.id);
    expect(otherTab.id).not.toBe(a.id);
  });

  it('inserts into a scene graph as a first-class node', () => {
    const scene = createScene('root');
    const node = createPdfPageNode(a4, { x: 10, y: 20 });
    const next = insertNode(scene, 'root', node);
    expect(next.nodes['root'].children).toEqual([node.id]);
    expect(next.nodes[node.id]).toMatchObject({ type: 'image', parent: 'root' });
  });
});
