import { afterEach, describe, expect, it } from 'vitest';
import { canAutoSaveTab, saveAuthoringWorkspace, saveTabDocument, setAutosaveFlush } from '../../src/lib/save';
import { createAuthoringTab } from '../../src/authoring-core/tabs/types';
import { useDocStore } from '../../src/stores/useDocStore';
import { useUIStore } from '../../src/stores/useUIStore';

describe('authoring tabs never enter the PDF/Markdown file save path', () => {
  afterEach(() => {
    setAutosaveFlush(null);
    useUIStore.setState({ toast: null, autosaveError: null, saving: false });
    useDocStore.setState({ tabs: [], activeId: '', history: {}, lastClosedTab: null });
  });

  it('canAutoSaveTab and saveTabDocument refuse authoring tabs', async () => {
    const board = createAuthoringTab('board', 'Board');
    useDocStore.setState({ tabs: [board], activeId: board.id, history: {}, lastClosedTab: null });
    expect(canAutoSaveTab(board)).toBe(false);
    expect(await saveTabDocument(board.id, 'editable')).toBe(false);
    expect(await saveTabDocument(board.id, 'editable', false, { silent: true })).toBe(false);
    expect(useUIStore.getState().saving).toBe(false);
    expect(useUIStore.getState().toast).toBeNull();
  });

  it('saveAuthoringWorkspace flushes the workspace, clears dirty and toasts', async () => {
    let flushed = 0;
    setAutosaveFlush(async () => {
      flushed += 1;
    });
    const sheet = { ...createAuthoringTab('sheet', 'Workbook'), dirty: true };
    useDocStore.setState({ tabs: [sheet], activeId: sheet.id, history: {}, lastClosedTab: null });
    expect(await saveAuthoringWorkspace()).toBe(true);
    expect(flushed).toBe(1);
    expect(useDocStore.getState().tabs[0].dirty).toBe(false);
    expect(useUIStore.getState().toast).toBe('Saved in workspace');
  });

  it('saveAuthoringWorkspace reports a storage failure instead of clearing dirty', async () => {
    setAutosaveFlush(async () => {});
    const deck = { ...createAuthoringTab('deck', 'Deck'), dirty: true };
    useDocStore.setState({ tabs: [deck], activeId: deck.id, history: {}, lastClosedTab: null });
    useUIStore.setState({ autosaveError: 'storage full' });
    expect(await saveAuthoringWorkspace()).toBe(false);
    expect(useDocStore.getState().tabs[0].dirty).toBe(true);
    expect(useUIStore.getState().toast).toBe('Workspace could not be saved');
  });
});
