import { describe, expect, it } from 'vitest';
import { createStroke } from '../../src/authoring-core/ink/inkEngine';
import type { SceneNode } from '../../src/authoring-core/scene-graph';
import {
  addInkStroke,
  addShape,
  createInitialWhiteboardState,
  deleteSelection,
  pan,
  redo,
  select,
  setTool,
  undo,
  WhiteboardStore,
  whiteboardReducer,
  zoomAt,
} from '../../src/authoring-core/whiteboard/store';

function makeRectNode(id: string, x = 10, y = 20): SceneNode {
  return {
    id,
    type: 'shape',
    parent: null,
    children: [],
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    bounds: { x, y, w: 100, h: 50 },
    attrs: { kind: 'rect' },
  };
}

describe('whiteboard store', () => {
  it('creates initial state with scene graph, camera, selection, tool, and history', () => {
    const state = createInitialWhiteboardState();

    expect(state.scene.rootId).toBe('root');
    expect(state.scene.nodes.root.children).toEqual([]);
    expect(state.camera).toMatchObject({ x: 0, y: 0, zoom: 1, width: 1280, height: 720 });
    expect(state.selectedIds).toEqual([]);
    expect(state.activeTool).toBe('select');
    expect(state.history).toEqual({ past: [], future: [] });
  });

  it('adds a shape to the scene graph and records undo history', () => {
    const initial = createInitialWhiteboardState();
    const node = makeRectNode('shape-1', 15, 25);

    const next = addShape(initial, node);

    expect(next.scene.nodes['shape-1']).toMatchObject({
      id: 'shape-1',
      type: 'shape',
      parent: 'root',
      bounds: { x: 15, y: 25, w: 100, h: 50 },
    });
    expect(next.scene.nodes.root.children).toEqual(['shape-1']);
    expect(next.history.past).toHaveLength(1);
    expect(next.history.past[0].scene.nodes.root.children).toEqual([]);
    expect(next.history.future).toEqual([]);

    // immutable: original state unchanged
    expect(initial.scene.nodes['shape-1']).toBeUndefined();
    expect(initial.scene.nodes.root.children).toEqual([]);
  });

  it('adds an ink stroke as a scene node', () => {
    const initial = createInitialWhiteboardState();
    const stroke = createStroke({
      id: 'ink-1',
      tool: 'pen',
      color: '#111827',
      width: 2,
      points: [
        { x: 10, y: 10, t: 0 },
        { x: 30, y: 20, t: 10 },
        { x: 50, y: 10, t: 20 },
      ],
    });

    const next = addInkStroke(initial, stroke);
    const node = next.scene.nodes['ink-1'];

    expect(node).toBeDefined();
    expect(node.type).toBe('ink');
    expect(node.parent).toBe('root');
    expect(node.bounds).toEqual({ x: 10, y: 10, w: 40, h: 10 });
    expect(node.attrs).toMatchObject({ tool: 'pen', color: '#111827', width: 2 });
    expect((node.data as { stroke: { id: string } }).stroke.id).toBe('ink-1');
    expect(next.scene.nodes.root.children).toEqual(['ink-1']);
  });

  it('pan moves the camera and zoomAt keeps the world point under cursor stable', () => {
    const initial = createInitialWhiteboardState({
      camera: { x: 100, y: 50, zoom: 2, width: 800, height: 600 },
    });

    const panned = pan(initial, 20, -10);
    expect(panned.camera).toMatchObject({ x: 120, y: 40, zoom: 2, width: 800, height: 600 });
    // pan does not pollute undo history
    expect(panned.history.past).toHaveLength(0);

    const screenPoint = { x: 320, y: 240 };
    const worldBefore = {
      x: panned.camera.x + screenPoint.x / panned.camera.zoom,
      y: panned.camera.y + screenPoint.y / panned.camera.zoom,
    };

    const zoomed = zoomAt(panned, screenPoint, 4);
    const worldAfter = {
      x: zoomed.camera.x + screenPoint.x / zoomed.camera.zoom,
      y: zoomed.camera.y + screenPoint.y / zoomed.camera.zoom,
    };

    expect(zoomed.camera.zoom).toBe(4);
    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 6);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 6);
    expect(zoomed.history.past).toHaveLength(0);
  });

  it('supports select, deleteSelection, undo, and redo', () => {
    let state = createInitialWhiteboardState();
    state = addShape(state, makeRectNode('a', 0, 0));
    state = addShape(state, makeRectNode('b', 200, 0));
    state = setTool(state, 'rect');

    expect(state.activeTool).toBe('rect');
    expect(state.scene.nodes.root.children).toEqual(['a', 'b']);

    state = select(state, ['a']);
    expect(state.selectedIds).toEqual(['a']);

    const afterDelete = deleteSelection(state);
    expect(afterDelete.scene.nodes['a']).toBeUndefined();
    expect(afterDelete.scene.nodes['b']).toBeDefined();
    expect(afterDelete.scene.nodes.root.children).toEqual(['b']);
    expect(afterDelete.selectedIds).toEqual([]);
    expect(afterDelete.history.past.length).toBeGreaterThan(0);

    const undone = undo(afterDelete);
    expect(undone.scene.nodes['a']).toBeDefined();
    expect(undone.scene.nodes.root.children).toEqual(['a', 'b']);
    expect(undone.selectedIds).toEqual(['a']);
    expect(undone.history.future).toHaveLength(1);

    const redone = redo(undone);
    expect(redone.scene.nodes['a']).toBeUndefined();
    expect(redone.scene.nodes.root.children).toEqual(['b']);
    expect(redone.selectedIds).toEqual([]);
    expect(redone.history.future).toHaveLength(0);

    // Redo stack is cleared when a new mutation happens.
    const undoneAgain = undo(redone);
    const mutated = addShape(undoneAgain, makeRectNode('c', 400, 0));
    expect(mutated.history.future).toHaveLength(0);
    expect(mutated.scene.nodes['c']).toBeDefined();
  });

  it('reducer and store class expose the same actions', () => {
    const initial = createInitialWhiteboardState();
    const viaReducer = whiteboardReducer(
      whiteboardReducer(initial, { type: 'setTool', tool: 'pan' }),
      { type: 'pan', dx: 30, dy: 40 },
    );

    const store = new WhiteboardStore();
    store.setTool('pan');
    store.pan(30, 40);

    expect(viaReducer.activeTool).toBe('pan');
    expect(viaReducer.camera).toMatchObject({ x: 30, y: 40 });
    expect(store.getState().activeTool).toBe('pan');
    expect(store.getState().camera).toMatchObject({ x: 30, y: 40 });

    store.addShape(makeRectNode('s1'));
    store.select(['s1']);
    store.deleteSelection();
    expect(store.getState().scene.nodes['s1']).toBeUndefined();
    store.undo();
    expect(store.getState().scene.nodes['s1']).toBeDefined();
    store.redo();
    expect(store.getState().scene.nodes['s1']).toBeUndefined();
  });
});
