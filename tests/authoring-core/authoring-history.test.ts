import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDocStore } from '../../src/stores/useDocStore';
import type { DocumentTab } from '../../src/lib/types';
import { createAuthoringTab, isAuthoringTab } from '../../src/authoring-core/tabs/types';
import {
  AUTHORING_HISTORY_LIMIT,
  pushAuthoringHistory,
  redoAuthoringHistory,
  undoAuthoringHistory,
} from '../../src/authoring-core/tabs/history';
import type { UdmDocument } from '../../src/authoring-core/core-model/types';

function pdfTab(): DocumentTab {
  return {
    id: 'doc-pdf',
    title: 'A4 Blank',
    templateId: 'paper-000',
    landscape: false,
    pageCount: 1,
    pages: [{ id: 'p1', templateId: 'paper-000', rotation: 0, annotations: [] }],
  };
}

function withNode(udm: UdmDocument, id: string, text: string): UdmDocument {
  return {
    ...udm,
    nodes: {
      ...udm.nodes,
      [id]: { id, type: 'text', parent: udm.rootId, children: [], attrs: {}, text },
    },
  };
}

describe('authoring history helpers', () => {
  it('pushes, undoes and redoes immutable UDM snapshots', () => {
    const base = createAuthoringTab('board', 'B').authoring!.udm;
    const a = withNode(base, 'n1', 'one');
    const b = withNode(a, 'n2', 'two');
    let entry = pushAuthoringHistory(undefined, base);
    entry = pushAuthoringHistory(entry, a);
    const undone = undoAuthoringHistory(entry, b)!;
    expect(undone.next).toBe(a);
    expect(undone.entry.past).toHaveLength(1);
    expect(undone.entry.future[0]).toBe(b);
    const redone = redoAuthoringHistory(undone.entry, undone.next)!;
    expect(redone.next).toBe(b);
    expect(redone.entry.past).toHaveLength(2);
  });

  it('returns null when there is nothing to undo or redo', () => {
    const base = createAuthoringTab('doc', 'D').authoring!.udm;
    expect(undoAuthoringHistory(undefined, base)).toBeNull();
    expect(redoAuthoringHistory(undefined, base)).toBeNull();
  });

  it('caps past entries at the history limit and clears future on push', () => {
    const base = createAuthoringTab('doc', 'D').authoring!.udm;
    let entry = { past: [] as UdmDocument[], future: [base] };
    for (let i = 0; i < AUTHORING_HISTORY_LIMIT + 5; i++) {
      entry = pushAuthoringHistory(entry, { ...base, title: `v${i}` });
    }
    expect(entry.past).toHaveLength(AUTHORING_HISTORY_LIMIT);
    expect(entry.past[0].title).toBe('v5');
    expect(entry.future).toEqual([]);
  });
});

describe('useDocStore authoring tabs', () => {
  beforeEach(() => {
    useDocStore.setState({
      tabs: [pdfTab()],
      activeId: 'doc-pdf',
      page: 1,
      history: {},
      lastClosedTab: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('newAuthoringTab creates, activates and returns the tab id', () => {
    const id = useDocStore.getState().newAuthoringTab('board');
    const state = useDocStore.getState();
    expect(state.activeId).toBe(id);
    const tab = state.tabs.find((item) => item.id === id)!;
    expect(tab.kind).toBe('board');
    expect(tab.title).toBe('Whiteboard');
    expect(tab.pages).toEqual([]);
    expect(tab.pageCount).toBe(0);
    expect(tab.dirty).toBe(false);
    expect(isAuthoringTab(tab)).toBe(true);
  });

  it('applies default titles per kind', () => {
    const store = useDocStore.getState();
    expect(store.newAuthoringTab('doc')).toBeTruthy();
    expect(useDocStore.getState().tabs.at(-1)!.title).toBe('Document');
    store.newAuthoringTab('sheet');
    expect(useDocStore.getState().tabs.at(-1)!.title).toBe('Workbook');
    store.newAuthoringTab('deck');
    expect(useDocStore.getState().tabs.at(-1)!.title).toBe('Presentation');
  });

  it('updateAuthoringUdm marks dirty and supports undo/redo', () => {
    const store = useDocStore.getState();
    const id = store.newAuthoringTab('board');
    const tab = useDocStore.getState().tabs.find((item) => item.id === id)!;
    const base = tab.authoring!.udm;
    const next = withNode(base, 'n1', 'hello');

    store.updateAuthoringUdm(id, next);
    let current = useDocStore.getState().tabs.find((item) => item.id === id)!;
    expect(current.authoring!.udm).toBe(next);
    expect(current.dirty).toBe(true);

    useDocStore.getState().undo(id);
    current = useDocStore.getState().tabs.find((item) => item.id === id)!;
    expect(current.authoring!.udm).toEqual(base);
    expect(current.dirty).toBe(true);

    useDocStore.getState().redo(id);
    current = useDocStore.getState().tabs.find((item) => item.id === id)!;
    expect(current.authoring!.udm).toEqual(next);
  });

  it('can update without recording history', () => {
    const store = useDocStore.getState();
    const id = store.newAuthoringTab('board');
    const base = useDocStore.getState().tabs.find((item) => item.id === id)!.authoring!.udm;
    store.updateAuthoringUdm(id, withNode(base, 'n1', 'x'), { history: false });
    expect(useDocStore.getState().history[id]?.udmPast ?? []).toEqual([]);
    useDocStore.getState().undo(id);
    expect(useDocStore.getState().tabs.find((item) => item.id === id)!.authoring!.udm).not.toEqual(base);
  });

  it('caps authoring history at 40 entries', () => {
    const store = useDocStore.getState();
    const id = store.newAuthoringTab('board');
    const base = useDocStore.getState().tabs.find((item) => item.id === id)!.authoring!.udm;
    for (let i = 0; i < AUTHORING_HISTORY_LIMIT + 6; i++) {
      store.updateAuthoringUdm(id, withNode(base, `n${i}`, String(i)));
    }
    const past = useDocStore.getState().history[id].udmPast ?? [];
    expect(past).toHaveLength(AUTHORING_HISTORY_LIMIT);
    // Oldest surviving entry is the state after the first 6 updates.
    expect(past[0].nodes.n5).toBeTruthy();
    expect(past[0].nodes.n0).toBeUndefined();
  });

  it('keeps PDF history separate from authoring history', () => {
    const store = useDocStore.getState();
    store.pushHistory('doc-pdf');
    expect(useDocStore.getState().history['doc-pdf'].past).toHaveLength(1);

    const id = store.newAuthoringTab('sheet');
    const base = useDocStore.getState().tabs.find((item) => item.id === id)!.authoring!.udm;
    store.updateAuthoringUdm(id, withNode(base, 'n1', 'x'));
    useDocStore.getState().undo(id);
    useDocStore.getState().redo(id);

    const pdfHistory = useDocStore.getState().history['doc-pdf'];
    expect(pdfHistory.past).toHaveLength(1);
    expect(pdfHistory.udmPast).toBeUndefined();

    // PDF undo still works and leaves authoring history untouched.
    useDocStore.getState().undo('doc-pdf');
    expect(useDocStore.getState().tabs.find((item) => item.id === 'doc-pdf')!.pages).toHaveLength(1);
    expect(useDocStore.getState().history[id].udmPast).toHaveLength(1);
    expect(useDocStore.getState().history[id].udmFuture).toHaveLength(0);
  });

  it('restores authoring tabs without synthesizing pages and clears history', async () => {
    const original = createAuthoringTab('board', 'Restored');
    original.authoring!.udm = withNode(original.authoring!.udm, 'n1', 'keep me');
    await useDocStore.getState().restore([{ ...original, fileId: 'stale' }], original.id);
    const state = useDocStore.getState();
    const tab = state.tabs[0];
    expect(tab.id).toBe(original.id);
    expect(tab.fileId).toBeUndefined();
    expect(tab.pages).toEqual([]);
    expect(tab.pageCount).toBe(0);
    expect(isAuthoringTab(tab)).toBe(true);
    expect(tab.authoring!.udm.nodes.n1.text).toBe('keep me');
    expect(state.activeId).toBe(original.id);
    expect(state.history).toEqual({});
  });

  it('duplicates an authoring tab deeply with new ids', () => {
    const store = useDocStore.getState();
    const id = store.newAuthoringTab('deck');
    const source = useDocStore.getState().tabs.find((item) => item.id === id)!;
    const sourceRoot = source.authoring!.udm.nodes[source.authoring!.udm.rootId];
    useDocStore.getState().duplicateTab(id);
    const state = useDocStore.getState();
    const copy = state.tabs.at(-1)!;
    expect(copy.id).not.toBe(id);
    expect(copy.title).toBe(`${source.title} copy`);
    expect(copy.dirty).toBe(true);
    expect(copy.authoring!.udm.documentId).not.toBe(source.authoring!.udm.documentId);
    expect(copy.authoring!.udm.nodes[sourceRoot.children![0]]).toBeTruthy();
    expect(copy.authoring!.udm).not.toBe(source.authoring!.udm);
    expect(copy.pages).toEqual([]);
    expect(state.activeId).toBe(copy.id);
  });

  it('keeps a closed authoring tab recoverable via undoCloseTab', () => {
    vi.useFakeTimers();
    const store = useDocStore.getState();
    const id = store.newAuthoringTab('board');
    useDocStore.getState().closeTab(id);
    let state = useDocStore.getState();
    expect(state.tabs.some((item) => item.id === 'doc-pdf')).toBe(true);
    expect(state.lastClosedTab?.tab.id).toBe(id);
    useDocStore.getState().undoCloseTab();
    state = useDocStore.getState();
    expect(state.tabs.some((item) => item.id === id)).toBe(true);
    expect(state.activeId).toBe(id);
  });

  it('closing the last authoring tab leaves a calm workspace with recoverable tab', () => {
    vi.useFakeTimers();
    useDocStore.setState({ tabs: [], activeId: '', history: {}, lastClosedTab: null });
    const id = useDocStore.getState().newAuthoringTab('board');
    useDocStore.getState().closeTab(id);
    const state = useDocStore.getState();
    expect(state.tabs).toEqual([]);
    expect(state.lastClosedTab?.tab.id).toBe(id);
    useDocStore.getState().undoCloseTab();
    expect(useDocStore.getState().tabs.map((item) => item.id)).toEqual([id]);
  });
});
