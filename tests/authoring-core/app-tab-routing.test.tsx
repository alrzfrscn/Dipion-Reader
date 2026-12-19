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
vi.mock('../../src/authoring-core/flow/FlowEditor', () => ({
  FlowEditor: () => <div data-testid="flow-editor" />,
}));
vi.mock('../../src/authoring-core/sheet/SheetGrid', () => ({
  SheetGrid: () => <div data-testid="sheet-grid" />,
}));
vi.mock('../../src/authoring-core/slides/SlideEditor', () => ({
  SlideEditor: () => <div data-testid="slide-editor" />,
}));

import App from '../../src/App';
import { initialTabs, useDocStore } from '../../src/stores/useDocStore';
import { useUIStore } from '../../src/stores/useUIStore';
import type { DocumentTab } from '../../src/lib/types';

// React 19 act() guard for tests.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function legacyMarkdownTab(): DocumentTab {
  return {
    id: 'md-legacy',
    title: 'Notes',
    templateId: 'paper-000',
    landscape: false,
    pageCount: 0,
    pages: [],
    markdown: { content: '# Notes\n', mode: 'split' },
  };
}

function resetStores(tabs: DocumentTab[], activeId: string) {
  useDocStore.setState({
    tabs,
    activeId,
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
}

function click(el: Element | null) {
  if (!el) throw new Error('element not found');
  act(() => {
    (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('App per-tab document kind routing', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    resetStores(initialTabs.map((tab) => ({ ...tab })), initialTabs[0].id);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('renders the PDF workspace for the initial legacy PDF tab', () => {
    act(() => {
      root.render(<App />);
    });
    expect(container.querySelector('[data-testid="pdf-workspace"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="authoring-workspace"]')).toBeNull();
    expect(container.querySelector('[data-testid="new-menu-button"]')).not.toBeNull();
  });

  it('renders the whiteboard editor for a board tab and switches back to PDF', () => {
    act(() => {
      root.render(<App />);
    });
    click(container.querySelector('[data-testid="new-menu-button"]'));
    click(container.querySelector('[data-testid="new-board"]'));

    const state = useDocStore.getState();
    const board = state.tabs.find((tab) => tab.id === state.activeId);
    expect(board?.kind).toBe('board');
    const workspace = container.querySelector('[data-testid="authoring-workspace"]');
    expect(workspace?.getAttribute('data-kind')).toBe('board');
    expect(container.querySelector('[data-testid="whiteboard-editor"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="pdf-workspace"]')).toBeNull();
    // PDF-only chrome (page pill, presentation) is hidden for authoring tabs.
    expect(container.querySelector('[aria-label="Jump to page"]')).toBeNull();
    expect(container.querySelector('[aria-label="Presentation mode"]')).toBeNull();

    // Switching back to the PDF tab restores the PDF workspace.
    const pdfTab = state.tabs.find((tab) => tab.id === initialTabs[0].id)!;
    act(() => {
      useDocStore.getState().setActive(pdfTab.id);
    });
    expect(container.querySelector('[data-testid="pdf-workspace"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="authoring-workspace"]')).toBeNull();
  });

  it('renders flow, sheet and slide editors for their authoring kinds', () => {
    act(() => {
      root.render(<App />);
    });
    for (const [kind, editorTestId] of [
      ['doc', 'flow-editor'],
      ['sheet', 'sheet-grid'],
      ['deck', 'slide-editor'],
    ] as const) {
      act(() => {
        useDocStore.getState().newAuthoringTab(kind);
      });
      const workspace = container.querySelector('[data-testid="authoring-workspace"]');
      expect(workspace?.getAttribute('data-kind')).toBe(kind);
      expect(container.querySelector(`[data-testid="${editorTestId}"]`)).not.toBeNull();
      expect(container.querySelector('[data-testid="pdf-workspace"]')).toBeNull();
    }
  });

  it('keeps legacy Markdown tabs on the existing viewport path', () => {
    const markdown = legacyMarkdownTab();
    resetStores([...initialTabs.map((tab) => ({ ...tab })), markdown], markdown.id);
    act(() => {
      root.render(<App />);
    });
    expect(useDocStore.getState().activeId).toBe('md-legacy');
    expect(container.querySelector('[data-testid="pdf-workspace"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="authoring-workspace"]')).toBeNull();
  });

  it('no longer renders the global view switcher chip row', () => {
    act(() => {
      root.render(<App />);
    });
    expect(container.querySelector('[data-testid="app-view-switcher"]')).toBeNull();
  });
});
