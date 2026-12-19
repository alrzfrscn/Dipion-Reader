import { afterEach, describe, expect, it } from 'vitest';
import { useDocStore } from '../../src/stores/useDocStore';
import { isAuthoringTab } from '../../src/authoring-core/tabs/types';
import type { DocumentTab } from '../../src/lib/types';

function pdfTab(): DocumentTab {
  return {
    id: 'doc-pdf',
    title: 'PDF Source',
    templateId: 'paper-000',
    landscape: false,
    pageCount: 1,
    pages: [
      {
        id: 'p1',
        templateId: 'paper-000',
        rotation: 0,
        annotations: [],
        pdf: { url: 'blob:pdf', pageNumber: 1, widthMm: 210, heightMm: 297 },
      },
    ],
    pdf: { url: 'blob:pdf', bytes: new Uint8Array([1]), pageCount: 1 },
  };
}

function reset(tabs: DocumentTab[], activeId: string) {
  useDocStore.setState({ tabs, activeId, history: {}, lastClosedTab: null, viewByTab: {}, page: 1, fitMode: 'page', zoom: 1 } as any);
}

describe('sendPageToWhiteboard', () => {
  afterEach(() => {
    reset([], '');
  });

  it('creates a board tab with a pdf-page image node and activates it', () => {
    reset([pdfTab()], 'doc-pdf');
    const boardId = useDocStore.getState().sendPageToWhiteboard('doc-pdf', 0);
    expect(boardId).toBeTruthy();
    const state = useDocStore.getState();
    expect(state.activeId).toBe(boardId);
    const board = state.tabs.find((t) => t.id === boardId);
    expect(isAuthoringTab(board)).toBe(true);
    if (!isAuthoringTab(board)) return;
    const nodes = Object.values(board.authoring.udm.nodes);
    const pageNode = nodes.find((n: any) => n.type === 'image' && n.attrs?.kind === 'pdf-page') as any;
    expect(pageNode).toBeTruthy();
    expect(pageNode.attrs.source).toMatchObject({
      tabId: 'doc-pdf',
      pageId: 'p1',
      pdfUrl: 'blob:pdf',
      pageNumber: 1,
      widthMm: 210,
      heightMm: 297,
    });
    expect(pageNode.bounds.w).toBeCloseTo((210 * 96) / 25.4, 6);
    expect(pageNode.bounds.h).toBeCloseTo((297 * 96) / 25.4, 6);
    // Source PDF tab untouched.
    expect(state.tabs.find((t) => t.id === 'doc-pdf')?.pages[0].annotations).toEqual([]);
  });

  it('appends to an existing board tab when boardTabId is provided', () => {
    reset([pdfTab()], 'doc-pdf');
    const boardId = useDocStore.getState().sendPageToWhiteboard('doc-pdf', 0)!;
    const second = useDocStore.getState().sendPageToWhiteboard('doc-pdf', 0, boardId);
    expect(second).toBe(boardId);
    const board = useDocStore.getState().tabs.find((t) => t.id === boardId);
    if (!isAuthoringTab(board)) throw new Error('not authoring');
    const pageNodes = Object.values(board.authoring.udm.nodes).filter((n: any) => n.attrs?.kind === 'pdf-page');
    expect(pageNodes).toHaveLength(2);
  });

  it('returns null for non-PDF pages', () => {
    const paper: DocumentTab = { id: 'paper', title: 'Paper', templateId: 'paper-000', landscape: false, pageCount: 1, pages: [{ id: 'p1', templateId: 'paper-000', rotation: 0, annotations: [] }] };
    reset([paper], 'paper');
    expect(useDocStore.getState().sendPageToWhiteboard('paper', 0)).toBeNull();
  });
});
