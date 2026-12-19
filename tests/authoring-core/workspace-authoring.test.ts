import { describe, expect, it } from 'vitest';
import {
  parseWorkspaceBackup,
  serializeTabRecord,
  workspaceBackup,
} from '../../src/lib/storage';
import type { DocumentTab } from '../../src/lib/types';
import { createAuthoringTab, isAuthoringTab } from '../../src/authoring-core/tabs/types';

function boardTab(): DocumentTab {
  const tab = createAuthoringTab('board', 'Research board');
  const udm = tab.authoring!.udm;
  udm.nodes['shape-1'] = {
    id: 'shape-1',
    type: 'shape',
    parent: udm.rootId,
    children: [],
    attrs: { shape: 'rect', x: 10, y: 20, w: 100, h: 50, fill: '#ff0' },
    text: 'سلام',
  };
  udm.nodes[udm.rootId].children = ['shape-1'];
  return { ...tab, dirty: true };
}

function legacyPdfTab(): DocumentTab {
  return {
    id: 'doc-pdf',
    title: 'Legacy PDF',
    templateId: 'paper-000',
    landscape: false,
    pageCount: 1,
    pages: [
      {
        id: 'p1',
        templateId: 'paper-000',
        rotation: 0,
        annotations: [],
        pdf: { url: 'blob:x', pageNumber: 1, widthMm: 210, heightMm: 297 },
      },
    ],
    pdf: {
      url: 'blob:x',
      name: 'legacy.pdf',
      pageCount: 1,
      bookmarks: [],
      bytes: new Uint8Array([37, 80, 68, 70, 45]),
    },
  };
}

function legacyMarkdownTab(): DocumentTab {
  return {
    id: 'doc-md',
    title: 'notes.md',
    templateId: 'markdown',
    landscape: false,
    pageCount: 0,
    pages: [],
    markdown: { content: '# سلام', mode: 'split', fileName: 'notes.md' },
  };
}

describe('workspace persistence for authoring tabs (P1.3)', () => {
  it('round-trips authoring kind + UDM through a backup', async () => {
    const board = boardTab();
    const text = await (await workspaceBackup([board], board.id)).text();
    const parsed = parseWorkspaceBackup(text);
    expect(parsed).not.toBeNull();
    const restored = parsed!.tabs[0];
    expect(restored.kind).toBe('board');
    expect(isAuthoringTab(restored)).toBe(true);
    expect(restored.authoring).toEqual(board.authoring);
    expect(restored.pages).toEqual([]);
    expect(restored.pageCount).toBe(0);
    expect(restored.dirty).toBe(true);
    expect(restored.fileId).toBeUndefined();
  });

  it('keeps authoring payload in the per-tab IndexedDB record', () => {
    const board = { ...boardTab(), fileId: 'native-handle', filePath: 'C:/tmp/x' };
    const record = serializeTabRecord(board);
    expect(record.fileId).toBeUndefined();
    expect(record.kind).toBe('board');
    expect(record.authoring).toEqual(board.authoring);
    // Structured clone is what IndexedDB stores.
    const cloned = structuredClone(record);
    expect(cloned.authoring).toEqual(board.authoring);
    expect(cloned.authoring!.udm.nodes['shape-1'].text).toBe('سلام');
    // The original tab is not mutated.
    expect(board.fileId).toBe('native-handle');
  });

  it('strips PDF bytes from the record like before while keeping other fields', () => {
    const bytes = new Uint8Array([37, 80, 68, 70]);
    const tab: DocumentTab = { ...legacyPdfTab(), pdf: { ...legacyPdfTab().pdf!, bytes } };
    const record = serializeTabRecord(tab);
    expect(record.pdf?.bytes).toBeUndefined();
    expect(record.kind).toBeUndefined();
    expect(record.authoring).toBeUndefined();
  });

  it('preserves legacy PDF and Markdown tabs without adding a kind', async () => {
    const pdf = legacyPdfTab();
    const md = legacyMarkdownTab();
    const text = await (await workspaceBackup([pdf, md], md.id)).text();
    const parsed = parseWorkspaceBackup(text);
    expect(parsed?.activeId).toBe(md.id);
    expect(parsed?.tabs[0].kind).toBeUndefined();
    expect(parsed?.tabs[0].pages).toHaveLength(1);
    expect(parsed?.tabs[0].pdf?.name).toBe('legacy.pdf');
    expect(parsed?.tabs[1].kind).toBeUndefined();
    expect(parsed?.tabs[1].markdown?.content).toBe('# سلام');
    expect(parsed?.tabs[1].pages).toEqual([]);
  });

  it('round-trips a mixed workspace (PDF + markdown + authoring)', async () => {
    const pdf = legacyPdfTab();
    const md = legacyMarkdownTab();
    const board = boardTab();
    const text = await (await workspaceBackup([pdf, md, board], board.id)).text();
    const parsed = parseWorkspaceBackup(text);
    expect(parsed?.tabs.map((tab) => tab.id)).toEqual([pdf.id, md.id, board.id]);
    expect(isAuthoringTab(parsed?.tabs[2])).toBe(true);
    expect(parsed?.tabs[2].authoring?.udm.nodes['shape-1'].text).toBe('سلام');
  });

  it('rejects an authoring tab with a malformed UDM instead of resurrecting it', () => {
    const good = boardTab();
    const broken = { ...good, authoring: { udm: { schemaVersion: 'udm@1.0.0', documentId: 'd', rootId: 'r', nodes: {} } } };
    const text = JSON.stringify({ version: 2, savedAt: '2026-12-19', activeId: good.id, tabs: [broken] });
    expect(parseWorkspaceBackup(text)).toBeNull();
    const noAuthoring = { ...good, authoring: undefined };
    expect(
      parseWorkspaceBackup(JSON.stringify({ version: 2, savedAt: '2026-12-19', activeId: good.id, tabs: [noAuthoring] })),
    ).toBeNull();
  });

  it('drops path/handle metadata from imported authoring tabs but keeps shadow metadata', () => {
    const board = boardTab();
    board.filePath = 'C:/secret/board.sci';
    board.fileId = 'handle-1';
    board.authoring!.format = 'sci';
    board.authoring!.shadow = { packageHash: 'abc', unknownParts: ['word/unknown.xml', 42 as unknown as string] };
    const parsed = parseWorkspaceBackup(
      JSON.stringify({ version: 2, savedAt: '2026-12-19', activeId: board.id, tabs: [board] }),
    );
    const restored = parsed!.tabs[0];
    expect(restored.filePath).toBeUndefined();
    expect(restored.fileId).toBeUndefined();
    expect(restored.authoring?.format).toBe('sci');
    expect(restored.authoring?.shadow).toEqual({ packageHash: 'abc', unknownParts: ['word/unknown.xml'] });
  });
});
