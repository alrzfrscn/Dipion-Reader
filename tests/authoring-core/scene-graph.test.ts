import { describe, expect, it } from 'vitest';
import { createScene, hitTest, insertNode, moveNode, updateNode } from '../../src/authoring-core/scene-graph';

describe('scene-graph', () => {
  it('inserts and moves nodes immutably', () => {
    const g0 = createScene();
    const g1 = insertNode(g0, 'root', {
      id: 'a', type: 'shape', parent: null, children: [], transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 10, y: 10, w: 100, h: 50 }, attrs: { kind: 'rect' },
    });
    expect(g1.nodes.root.children).toEqual(['a']);
    expect(g0.nodes.root.children).toEqual([]); // immutable

    const g2 = insertNode(g1, 'root', {
      id: 'g', type: 'group', parent: null, children: [], transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 0, y: 0, w: 0, h: 0 }, attrs: {},
    });
    const g3 = moveNode(g2, 'a', 'g', 0);
    expect(g3.nodes.g.children).toEqual(['a']);
    expect(g3.nodes.a.parent).toBe('g');
    expect(g3.nodes.root.children).toEqual(['g']);
  });

  it('hitTest returns topmost node', () => {
    let g = createScene();
    g = insertNode(g, 'root', { id: 'a', type: 'shape', parent: null, children: [], transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, bounds: { x: 0, y: 0, w: 100, h: 100 }, attrs: {} });
    g = insertNode(g, 'root', { id: 'b', type: 'shape', parent: null, children: [], transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, bounds: { x: 20, y: 20, w: 40, h: 40 }, attrs: {} });
    expect(hitTest(g, { x: 30, y: 30 })).toBe('b');
    expect(hitTest(g, { x: 5, y: 5 })).toBe('a');
    expect(hitTest(g, { x: 500, y: 500 })).toBeNull();
  });

  it('updateNode patches node', () => {
    let g = createScene();
    g = insertNode(g, 'root', { id: 'a', type: 'shape', parent: null, children: [], transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, bounds: { x: 0, y: 0, w: 10, h: 10 }, attrs: {} });
    const g2 = updateNode(g, 'a', { bounds: { x: 5, y: 5, w: 10, h: 10 } });
    expect(g2.nodes.a.bounds.x).toBe(5);
    expect(g.nodes.a.bounds.x).toBe(0);
  });
});
