// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/components/canvas/PaperViewport', () => ({
  PaperViewport: () => <div data-testid="pdf-workspace" />,
}));
vi.mock('../../src/authoring-core/whiteboard/WhiteboardShell', () => ({
  WhiteboardShell: () => <div data-testid="whiteboard-shell" />,
}));
vi.mock('../../src/authoring-core/whiteboard/InteractiveCanvas', () => ({
  InteractiveCanvas: () => <canvas data-testid="whiteboard-canvas" />,
}));
vi.mock('../../src/authoring-core/flow/FlowEditor', () => ({ FlowEditor: () => <div /> }));
vi.mock('../../src/authoring-core/sheet/SheetGrid', () => ({ SheetGrid: () => <div /> }));
vi.mock('../../src/authoring-core/slides/SlideEditor', () => ({ SlideEditor: () => <div /> }));

const storageMocks = vi.hoisted(() => {
  type Saved = { tabs: import('../../src/lib/types').DocumentTab[]; activeId: string };
  const state: { saved: Saved | null } = { saved: null };
  return {
    state,
    saveWorkspace: vi.fn(async (tabs: Saved['tabs'], activeId: string) => {
      state.saved = { tabs: JSON.parse(JSON.stringify(tabs)) as Saved['tabs'], activeId };
      return true;
    }),
    loadWorkspace: vi.fn(async () => null),
  };
});

vi.mock('../../src/lib/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/storage')>();
  return {
    ...actual,
    saveWorkspace: storageMocks.saveWorkspace,
    loadWorkspace: storageMocks.loadWorkspace,
  };
});

import App from '../../src/App';
import { initialTabs, useDocStore } from '../../src/stores/useDocStore';
import { useUIStore } from '../../src/stores/useUIStore';
import { isAuthoringTab } from '../../src/authoring-core/tabs/types';
import type { UdmDocument } from '../../src/authoring-core/core-model/types';

// React 19 act() guard for tests.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function withShapeNode(udm: UdmDocument, id: string): UdmDocument {
  const root = udm.nodes[udm.rootId];
  return {
    ...udm,
    nodes: {
      ...udm.nodes,
      [udm.rootId]: { ...root, children: [...(root.children ?? []), id] },
      [id]: {
        id,
        type: 'shape',
        parent: udm.rootId,
        children: [],
        attrs: { shape: 'rect', x: 40, y: 60, w: 120, h: 80 },
      },
    },
  };
}

describe('board autosave round-trip through the App workspace store', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    storageMocks.state.saved = null;
    storageMocks.saveWorkspace.mockClear();
    storageMocks.loadWorkspace.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    useDocStore.setState({
      tabs: initialTabs.map((tab) => ({ ...tab })),
      activeId: initialTabs[0].id,
      page: 1,
      history: {},
      lastClosedTab: null,
      viewByTab: {},
      zoom: 1,
      fitMode: 'page',
    });
    useUIStore.setState({
      presentation: false,
      paletteOpen: false,
      libraryOpen: false,
      settingsOpen: false,
      newDocOpen: false,
      searchOpen: false,
      toast: null,
      autosaveError: null,
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('autosaves a board edit and restores the node with cleared undo history', async () => {
    act(() => {
      root.render(<App />);
    });
    await vi.waitFor(() => expect(storageMocks.loadWorkspace).toHaveBeenCalled());
    // Let the boot restore settle so the autosave subscription is live.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    let boardId = '';
    act(() => {
      boardId = useDocStore.getState().newAuthoringTab('board');
    });
    const board = useDocStore.getState().tabs.find((tab) => tab.id === boardId);
    expect(isAuthoringTab(board)).toBe(true);
    if (!isAuthoringTab(board)) return;

    // Two edits so the authoring history has an undo entry to clear on restore.
    const first = withShapeNode(board.authoring.udm, 'shape-1');
    const second = withShapeNode(first, 'shape-2');
    act(() => {
      useDocStore.getState().updateAuthoringUdm(boardId, first);
      useDocStore.getState().updateAuthoringUdm(boardId, second);
    });
    expect(useDocStore.getState().history[boardId]?.udmPast?.length).toBeGreaterThan(0);

    await vi.waitFor(() => expect(storageMocks.saveWorkspace).toHaveBeenCalled(), { timeout: 5000 });
    const saved = storageMocks.state.saved!;
    expect(saved.activeId).toBe(boardId);
    const savedBoard = saved.tabs.find((tab) => tab.id === boardId);
    expect(isAuthoringTab(savedBoard)).toBe(true);
    if (!isAuthoringTab(savedBoard)) return;
    expect(savedBoard.authoring.udm.nodes['shape-2']).toMatchObject({ type: 'shape' });
    expect(savedBoard.authoring.udm.nodes['shape-1']).toMatchObject({ type: 'shape' });

    // Simulated reload: restore the saved workspace over the current one.
    await act(async () => {
      await useDocStore.getState().restore(saved.tabs, saved.activeId);
    });
    const restoredState = useDocStore.getState();
    const restored = restoredState.tabs.find((tab) => tab.id === boardId);
    expect(isAuthoringTab(restored)).toBe(true);
    if (!isAuthoringTab(restored)) return;
    expect(restoredState.activeId).toBe(boardId);
    expect(restored.authoring.udm.nodes['shape-2']).toMatchObject({ type: 'shape' });
    expect(restored.authoring.udm.nodes['shape-1']).toMatchObject({ type: 'shape' });
    expect(restoredState.history).toEqual({});

    // No undo entry survives the restore.
    const snapshot = restored.authoring.udm;
    act(() => {
      useDocStore.getState().undo(boardId);
    });
    const afterUndo = useDocStore.getState().tabs.find((tab) => tab.id === boardId);
    expect(isAuthoringTab(afterUndo) && afterUndo.authoring.udm).toBe(snapshot);
  }, 15000);
});
