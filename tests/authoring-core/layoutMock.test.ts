import { describe, expect, it } from 'vitest';
import { layoutDocument, type LayoutRequest } from '../../src/authoring-core/layout/layoutMock';

function makeRequest(overrides: Partial<LayoutRequest> = {}): LayoutRequest {
  const nodes: LayoutRequest['udm']['nodes'] = {
    '01J00000000000000000000001': {
      id: '01J00000000000000000000001',
      type: 'document',
      children: ['01J00000000000000000000002', '01J00000000000000000000003'],
    },
    '01J00000000000000000000002': {
      id: '01J00000000000000000000002',
      type: 'paragraph',
      text: 'Hello world',
    },
    '01J00000000000000000000003': {
      id: '01J00000000000000000000003',
      type: 'paragraph',
      text: 'Second paragraph',
    },
  };

  return {
    documentId: '01J0000000000000000000000A',
    udm: {
      schemaVersion: 'udm@1.0.0',
      documentId: '01J0000000000000000000000A',
      rootId: '01J00000000000000000000001',
      nodes,
    },
    pageSetup: {
      width: 612,
      height: 792,
      margins: { top: 72, right: 72, bottom: 72, left: 72 },
    },
    locale: 'fa-IR',
    direction: 'rtl',
    options: { mode: 'full', pagination: true },
    ...overrides,
  };
}

function makeManyParagraphRequest(count: number): LayoutRequest {
  const rootId = '01J00000000000000000000001';
  const nodes: NonNullable<LayoutRequest['udm']['nodes']> = {
    [rootId]: { id: rootId, type: 'document', children: [] },
  };
  for (let i = 0; i < count; i++) {
    const id = `P${String(i).padStart(4, '0')}`;
    nodes[id] = { id, type: 'paragraph', text: `Paragraph ${i}` };
    (nodes[rootId].children as string[]).push(id);
  }
  return makeRequest({ udm: { rootId, nodes } });
}

describe('layoutDocument (mock)', () => {
  it('returns response shape with required fields', () => {
    const res = layoutDocument(makeRequest());

    // LayoutResponse required: documentId, layoutHash, pages, warnings
    expect(res.documentId).toBe('01J0000000000000000000000A');
    expect(typeof res.layoutHash).toBe('string');
    expect(res.layoutHash).toMatch(/^[a-f0-9]{64}$/);
    expect(Array.isArray(res.pages)).toBe(true);
    expect(Array.isArray(res.warnings)).toBe(true);

    // stats present and sane
    expect(res.stats).toBeDefined();
    expect(res.stats?.pageCount).toBe(res.pages.length);
    expect(res.stats?.boxCount).toBe(
      res.pages.reduce((sum, p) => sum + p.boxes.length, 0),
    );

    // page required fields
    expect(res.pages.length).toBeGreaterThanOrEqual(1);
    for (const [i, page] of res.pages.entries()) {
      expect(page.index).toBe(i);
      expect(typeof page.width).toBe('number');
      expect(typeof page.height).toBe('number');
      expect(page.width).toBeGreaterThan(0);
      expect(page.height).toBeGreaterThan(0);
      expect(Array.isArray(page.boxes)).toBe(true);
    }

    // box required fields
    const allBoxes = res.pages.flatMap((p) => p.boxes);
    expect(allBoxes).toHaveLength(2);
    for (const box of allBoxes) {
      expect(typeof box.nodeId).toBe('string');
      expect(typeof box.kind).toBe('string');
      expect(box.rect).toBeDefined();
      expect(typeof box.rect.x).toBe('number');
      expect(typeof box.rect.y).toBe('number');
      expect(typeof box.rect.w).toBe('number');
      expect(typeof box.rect.h).toBe('number');
      expect(box.rect.w).toBeGreaterThanOrEqual(0);
      expect(box.rect.h).toBeGreaterThanOrEqual(0);
    }

    // deterministic y offsets (simple increasing layout)
    expect(allBoxes[0].rect.y).toBeLessThan(allBoxes[1].rect.y);
  });

  it('is deterministic: same input => same layoutHash and same layout', () => {
    const req = makeRequest();
    const a = layoutDocument(req);
    const b = layoutDocument(req);

    expect(a.layoutHash).toBe(b.layoutHash);
    expect(a).toEqual(b);
  });

  it('returns FONT_FALLBACK warning when fonts are missing', () => {
    const res = layoutDocument(makeRequest({ fonts: [] }));
    expect(res.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'FONT_FALLBACK',
          severity: 'warning',
        }),
      ]),
    );
    const warning = res.warnings.find((w) => w.code === 'FONT_FALLBACK');
    expect(warning?.message).toBeTruthy();

    // when fonts are provided, no fallback warning
    const withFonts = layoutDocument(
      makeRequest({ fonts: [{ family: 'Noto Naskh Arabic', source: '/fonts/noto.ttf' }] }),
    );
    expect(withFonts.warnings.find((w) => w.code === 'FONT_FALLBACK')).toBeUndefined();
  });

  it('paginates by 50 paragraphs per page and always returns at least 1 page', () => {
    const empty = layoutDocument(
      makeRequest({
        udm: { rootId: 'R', nodes: { R: { id: 'R', type: 'document', children: [] } } },
      }),
    );
    expect(empty.pages).toHaveLength(1);
    expect(empty.pages[0].boxes).toHaveLength(0);

    const fiftyOne = layoutDocument(makeManyParagraphRequest(51));
    expect(fiftyOne.pages).toHaveLength(2);
    expect(fiftyOne.pages[0].boxes).toHaveLength(50);
    expect(fiftyOne.pages[1].boxes).toHaveLength(1);
    expect(fiftyOne.pages[0].index).toBe(0);
    expect(fiftyOne.pages[1].index).toBe(1);

    const hundred = layoutDocument(makeManyParagraphRequest(100));
    expect(hundred.pages).toHaveLength(2);
    expect(hundred.stats?.boxCount).toBe(100);
  });
});
