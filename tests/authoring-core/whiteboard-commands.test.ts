import { describe, expect, it } from 'vitest';
import {
  WHITEBOARD_MAX_ZOOM,
  WHITEBOARD_MIN_ZOOM,
  createDefaultWhiteboardState,
  createWhiteboardCommandRegistry,
  defaultWhiteboardCommands,
  executeWhiteboardCommand,
  getWhiteboardCommand,
} from '../../src/authoring-core/whiteboard/commands';

describe('whiteboard command model', () => {
  it('registry contains the default commands (tools + view + edit)', () => {
    const registry = createWhiteboardCommandRegistry();

    const expectedIds = [
      'tool.select',
      'tool.pan',
      'tool.pen',
      'tool.rect',
      'tool.ellipse',
      'tool.arrow',
      'tool.text',
      'tool.equation',
      'view.zoomIn',
      'view.zoomOut',
      'view.resetZoom',
      'edit.deleteSelection',
    ];

    expect(defaultWhiteboardCommands.map((c) => c.id)).toEqual(expectedIds);
    expect(registry.size).toBe(expectedIds.length);

    for (const id of expectedIds) {
      const cmd = getWhiteboardCommand(registry, id);
      expect(cmd).toBeDefined();
      expect(cmd?.id).toBe(id);
      expect(cmd?.title.length).toBeGreaterThan(0);
      expect(typeof cmd?.run).toBe('function');
    }

    // Spot-check required metadata.
    expect(getWhiteboardCommand(registry, 'tool.select')?.shortcut).toBe('V');
    expect(getWhiteboardCommand(registry, 'view.resetZoom')?.shortcut).toBe('Ctrl+0');
    expect(getWhiteboardCommand(registry, 'edit.deleteSelection')?.title).toBe('Delete Selection');
  });

  it('execute command updates state (tool selection)', () => {
    const registry = createWhiteboardCommandRegistry();
    const initial = createDefaultWhiteboardState({ tool: 'select' });

    const next = executeWhiteboardCommand(initial, 'tool.pen', registry);
    expect(next.tool).toBe('pen');
    // Pure update: original state is not mutated.
    expect(initial.tool).toBe('select');

    const arrow = executeWhiteboardCommand(next, 'tool.arrow', registry);
    expect(arrow.tool).toBe('arrow');

    const equation = executeWhiteboardCommand(arrow, 'tool.equation', registry);
    expect(equation.tool).toBe('equation');
  });

  it('execute command updates state (zoom in/out/reset with clamping)', () => {
    const registry = createWhiteboardCommandRegistry();
    const initial = createDefaultWhiteboardState({ camera: { x: 10, y: -5, zoom: 1 } });

    const zoomedIn = executeWhiteboardCommand(initial, 'view.zoomIn', registry);
    expect(zoomedIn.camera.zoom).toBeCloseTo(1.2, 6);
    expect(zoomedIn.camera.x).toBe(10);
    expect(zoomedIn.camera.y).toBe(-5);

    const zoomedOut = executeWhiteboardCommand(zoomedIn, 'view.zoomOut', registry);
    expect(zoomedOut.camera.zoom).toBeCloseTo(1, 6);

    const reset = executeWhiteboardCommand(
      { ...zoomedOut, camera: { x: 42, y: 99, zoom: 2 } },
      'view.resetZoom',
      registry,
    );
    expect(reset.camera).toEqual({ x: 0, y: 0, zoom: 1 });

    // Clamp lower bound.
    let minState = createDefaultWhiteboardState({ camera: { x: 0, y: 0, zoom: WHITEBOARD_MIN_ZOOM } });
    minState = executeWhiteboardCommand(minState, 'view.zoomOut', registry);
    expect(minState.camera.zoom).toBe(WHITEBOARD_MIN_ZOOM);

    // Clamp upper bound.
    let maxState = createDefaultWhiteboardState({ camera: { x: 0, y: 0, zoom: WHITEBOARD_MAX_ZOOM } });
    maxState = executeWhiteboardCommand(maxState, 'view.zoomIn', registry);
    expect(maxState.camera.zoom).toBe(WHITEBOARD_MAX_ZOOM);
  });

  it('execute command updates state (delete selection removes selected nodes and clears selection)', () => {
    const registry = createWhiteboardCommandRegistry();
    const initial = createDefaultWhiteboardState({
      tool: 'select',
      selection: ['n2'],
      nodes: {
        n1: { id: 'n1', type: 'rect' },
        n2: { id: 'n2', type: 'ellipse' },
        n3: { id: 'n3', type: 'text' },
      },
    });

    const next = executeWhiteboardCommand(initial, 'edit.deleteSelection', registry);

    expect(next.selection).toEqual([]);
    expect(Object.keys(next.nodes ?? {})).toEqual(['n1', 'n3']);
    expect(next.nodes?.n2).toBeUndefined();

    // Pure update: original state is not mutated.
    expect(initial.selection).toEqual(['n2']);
    expect(Object.keys(initial.nodes ?? {})).toEqual(['n1', 'n2', 'n3']);

    // No-op when there is nothing selected.
    const noSelection = createDefaultWhiteboardState({
      selection: [],
      nodes: { n1: { id: 'n1' } },
    });
    const unchanged = executeWhiteboardCommand(noSelection, 'edit.deleteSelection', registry);
    expect(unchanged).toBe(noSelection);
  });

  it('throws on unknown command id', () => {
    const registry = createWhiteboardCommandRegistry();
    const state = createDefaultWhiteboardState();
    expect(() => executeWhiteboardCommand(state, 'nope.missing', registry)).toThrow(
      /Unknown whiteboard command/,
    );
  });
});
