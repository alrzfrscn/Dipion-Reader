import { describe, expect, it } from 'vitest';
import { searchUdm } from '../../src/authoring-core/search';
import type { UdmDocument } from '../../src/authoring-core/core-model/types';

function makeDoc(): UdmDocument {
  return {
    schemaVersion: 'udm@1.0.0',
    documentId: 'doc_search_test',
    rootId: 'root',
    locale: 'en',
    direction: 'ltr',
    nodes: {
      root: { id: 'root', type: 'document', parent: null, children: ['p1', 'eq1', 'sheet1'], attrs: {} },
      p1: {
        id: 'p1',
        type: 'paragraph',
        parent: 'root',
        children: ['t1'],
        attrs: {},
        text: 'This is a simple paragraph about physics.',
      },
      t1: {
        id: 't1',
        type: 'textRun',
        parent: 'p1',
        children: [],
        text: 'This is a simple paragraph about physics.',
        attrs: {},
      },
      eq1: {
        id: 'eq1',
        type: 'equation',
        parent: 'root',
        children: [],
        attrs: { latex: 'E = mc^2' },
        text: 'E = mc^2',
      },
      sheet1: {
        id: 'sheet1',
        type: 'sheet',
        parent: 'root',
        children: [],
        attrs: {
          title: 'Results',
          cells: {
            A1: { value: 'Velocity', type: 'string' },
            B2: { value: 42, type: 'number' },
          },
        },
      },
    },
    assets: {},
    compute: { nodes: [], edges: [] },
    provenance: { entries: {} },
  };
}

describe('searchUdm', () => {
  it('finds paragraph text (case-insensitive)', () => {
    const hits = searchUdm(makeDoc(), 'simple paragraph');

    expect(hits.length).toBeGreaterThan(0);
    const paragraphHit = hits.find((h) => h.nodeId === 'p1');
    expect(paragraphHit).toBeDefined();
    expect(paragraphHit?.field === 'text' || paragraphHit?.path === 'text').toBe(true);
    expect(paragraphHit?.snippet.toLowerCase()).toContain('simple paragraph');
    expect(paragraphHit?.score).toBeGreaterThan(0);

    // case-insensitive
    const upper = searchUdm(makeDoc(), 'PHYSICS');
    expect(upper.some((h) => h.nodeId === 'p1')).toBe(true);
  });

  it('finds equation latex', () => {
    const hits = searchUdm(makeDoc(), 'mc^2');

    expect(hits.length).toBeGreaterThan(0);
    const eqHit = hits.find((h) => h.nodeId === 'eq1');
    expect(eqHit).toBeDefined();
    expect(eqHit?.snippet).toContain('mc^2');
    expect(eqHit?.score).toBeGreaterThan(0);
    // Should be discoverable via latex/text field
    expect(['text', 'attrs.latex']).toContain(eqHit?.field);
  });

  it('returns empty for no match', () => {
    expect(searchUdm(makeDoc(), 'zzzz-not-present')).toEqual([]);
    expect(searchUdm(makeDoc(), '')).toEqual([]);
    expect(searchUdm(makeDoc(), '   ')).toEqual([]);
  });

  it('finds attrs.title and table cell text', () => {
    const doc = makeDoc();

    const titleHits = searchUdm(doc, 'Results');
    expect(titleHits.some((h) => h.nodeId === 'sheet1' && h.field === 'attrs.title')).toBe(true);

    const cellHits = searchUdm(doc, 'Velocity');
    expect(cellHits.some((h) => h.nodeId === 'sheet1' && h.field === 'attrs.cells.A1')).toBe(true);
  });
});
