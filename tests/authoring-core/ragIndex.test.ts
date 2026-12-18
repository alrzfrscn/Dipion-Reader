import { describe, expect, it } from 'vitest';
import { indexAndQuery, indexDocument, queryIndex } from '../../src/authoring-core/ai-gateway/ragIndex';
import type { UdmDocument } from '../../src/authoring-core/core-model/types';

function makeDoc(): UdmDocument {
  return {
    schemaVersion: 'udm@1.0.0',
    documentId: 'doc_rag_test',
    rootId: 'root',
    locale: 'en',
    direction: 'ltr',
    nodes: {
      root: { id: 'root', type: 'document', parent: null, children: ['p1', 'eq1', 'sheet1'], attrs: {} },
      p1: {
        id: 'p1',
        type: 'paragraph',
        parent: 'root',
        children: [],
        attrs: {},
        text: 'This is a simple paragraph about physics and motion.',
      },
      p2: {
        id: 'p2',
        type: 'paragraph',
        parent: 'root',
        children: [],
        attrs: {},
        text: 'Motion equations describe velocity and acceleration.',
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
          title: 'Results Table',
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

describe('ragIndex', () => {
  it('indexes a document and returns matching chunks with nodeId/snippet/score', () => {
    const index = indexDocument(makeDoc());

    expect(index.docId).toBe('doc_rag_test');
    expect(index.chunks.length).toBeGreaterThan(0);

    const hits = queryIndex(index, 'physics motion');
    expect(hits.length).toBeGreaterThan(0);

    const top = hits[0];
    expect(top.nodeId).toBe('p1');
    expect(typeof top.chunkId).toBe('string');
    expect(top.chunkId).toContain('p1');
    expect(typeof top.snippet).toBe('string');
    expect(top.snippet.toLowerCase()).toContain('physics');
    expect(typeof top.score).toBe('number');
    expect(top.score).toBeGreaterThan(0);
    expect(typeof top.field).toBe('string');
  });

  it('finds equation latex and table cell/title content', () => {
    const index = indexDocument(makeDoc());

    const eqHits = queryIndex(index, 'mc^2');
    expect(eqHits.some((h) => h.nodeId === 'eq1')).toBe(true);
    expect(eqHits[0].snippet).toContain('mc^2');

    const titleHits = queryIndex(index, 'Results');
    expect(titleHits.some((h) => h.nodeId === 'sheet1' && h.field === 'attrs.title')).toBe(true);

    const cellHits = queryIndex(index, 'Velocity');
    expect(cellHits.some((h) => h.nodeId === 'sheet1' && h.field === 'attrs.cells.A1')).toBe(true);
  });

  it('returns empty for no match or empty query', () => {
    const index = indexDocument(makeDoc());
    expect(queryIndex(index, 'quantum-entanglement-xyz')).toEqual([]);
    expect(queryIndex(index, '')).toEqual([]);
    expect(queryIndex(index, '   ')).toEqual([]);
  });

  it('is deterministic for indexing and querying', () => {
    const doc = makeDoc();

    const indexA = indexDocument(doc);
    const indexB = indexDocument(doc);
    expect(indexA).toEqual(indexB);

    const q = 'motion velocity';
    const hitsA = queryIndex(indexA, q);
    const hitsB = queryIndex(indexB, q);
    expect(hitsA).toEqual(hitsB);

    // Same query on convenience helper is stable too.
    expect(indexAndQuery(doc, q)).toEqual(indexAndQuery(doc, q));
  });

  it('ranks chunks with stronger keyword matches higher and respects limit', () => {
    const doc = makeDoc();
    const index = indexDocument(doc);

    const hits = queryIndex(index, 'motion', { limit: 10 });
    expect(hits.length).toBeGreaterThan(0);
    // Both p1 and p2 mention motion; scores should be positive and sorted desc.
    for (let i = 1; i < hits.length; i++) {
      expect(hits[i - 1].score).toBeGreaterThanOrEqual(hits[i].score);
    }

    const limited = queryIndex(index, 'motion', { limit: 1 });
    expect(limited).toHaveLength(1);
    expect(limited[0].nodeId).toBe(hits[0].nodeId);
  });
});
