import { describe, expect, it } from 'vitest';
import type { DocumentTab } from '../../src/lib/types';
import {
  createAuthoringTab,
  createAuthoringUdm,
  isAuthoringTab,
  isUlid,
  newUlid,
  tabKindOf,
} from '../../src/authoring-core/tabs/types';

function legacyPdfTab(): DocumentTab {
  return {
    id: 'doc_pdf',
    title: 'paper.pdf',
    templateId: 'a4',
    landscape: false,
    pageCount: 1,
    pages: [{ id: 'p1', templateId: 'a4', rotation: 0, annotations: [] }],
  };
}

function legacyMarkdownTab(): DocumentTab {
  return {
    id: 'doc_md',
    title: 'notes.md',
    templateId: 'markdown',
    landscape: false,
    pageCount: 0,
    pages: [],
    markdown: { content: '# Notes', outline: [] } as unknown as DocumentTab['markdown'],
  };
}

describe('tab kinds (ADR-0004)', () => {
  it('derives legacy tab kinds without an explicit kind', () => {
    expect(tabKindOf(legacyPdfTab())).toBe('pdf');
    expect(tabKindOf(legacyMarkdownTab())).toBe('markdown');
    expect(tabKindOf(null)).toBe('pdf');
  });

  it('respects an explicit kind', () => {
    expect(tabKindOf({ ...legacyPdfTab(), kind: 'sheet' })).toBe('sheet');
    expect(tabKindOf({ ...legacyPdfTab(), kind: 'doc' })).toBe('doc');
  });

  it('generates valid ULIDs', () => {
    expect(isUlid(newUlid())).toBe(true);
    expect(isUlid('not-a-ulid')).toBe(false);
  });

  it.each(['board', 'doc', 'sheet', 'deck'] as const)(
    'creates a valid %s UDM root',
    (kind) => {
      const udm = createAuthoringUdm(kind, 'My ' + kind);
      expect(udm.schemaVersion).toBe('udm@1.0.0');
      expect(isUlid(udm.documentId)).toBe(true);
      expect(isUlid(udm.rootId)).toBe(true);
      const root = udm.nodes[udm.rootId];
      expect(root).toBeTruthy();
      expect(root.attrs?.kind).toBe(kind);
      expect(root.parent).toBeNull();
      expect(udm.title).toBe('My ' + kind);
      expect(udm.direction).toBe('rtl');
      expect(udm.locale).toBe('fa-IR');
    },
  );

  it('deck UDM contains one 960x540 frame', () => {
    const udm = createAuthoringUdm('deck', 'Deck');
    const root = udm.nodes[udm.rootId];
    expect(root.type).toBe('slideDeck');
    expect(root.attrs?.slideSize).toEqual({ w: 960, h: 540 });
    expect(root.children).toHaveLength(1);
    const slide = udm.nodes[root.children![0]];
    expect(slide.type).toBe('slide');
    expect(slide.attrs?.bounds).toEqual({ x: 0, y: 0, w: 960, h: 540 });
    expect(slide.parent).toBe(udm.rootId);
  });

  it('sheet UDM contains one sheet node', () => {
    const udm = createAuthoringUdm('sheet', 'Book');
    const root = udm.nodes[udm.rootId];
    expect(root.children).toHaveLength(1);
    const sheet = udm.nodes[root.children![0]];
    expect(sheet.type).toBe('sheet');
    expect(sheet.attrs?.name).toBe('Sheet1');
  });

  it('creates an authoring tab with zero pages and clean dirty state', () => {
    const tab = createAuthoringTab('board', 'Board 1');
    expect(tab.kind).toBe('board');
    expect(tab.pages).toEqual([]);
    expect(tab.pageCount).toBe(0);
    expect(tab.dirty).toBe(false);
    expect(tab.title).toBe('Board 1');
    expect(isAuthoringTab(tab)).toBe(true);
    expect(tabKindOf(tab)).toBe('board');
    expect(tab.authoring?.udm.nodes[tab.authoring!.udm.rootId].attrs?.kind).toBe('board');
    expect(isAuthoringTab(legacyPdfTab())).toBe(false);
    expect(isAuthoringTab(legacyMarkdownTab())).toBe(false);
  });

  it('trims empty titles to the kind name', () => {
    expect(createAuthoringTab('doc', '   ').title).toBe('doc');
  });

  it('assigns unique ids across tabs', () => {
    const a = createAuthoringTab('sheet', 'A');
    const b = createAuthoringTab('sheet', 'B');
    expect(a.id).not.toBe(b.id);
    expect(a.authoring!.udm.documentId).not.toBe(b.authoring!.udm.documentId);
  });
});
