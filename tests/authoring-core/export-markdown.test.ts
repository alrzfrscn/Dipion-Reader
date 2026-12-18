import { describe, expect, it } from 'vitest';
import { markdownToUdm, udmToMarkdown } from '../../src/authoring-core/export/markdown';
import type { UdmDocument, UdmNode } from '../../src/authoring-core/core-model/types';

function makeDoc(): UdmDocument {
  const nodes: Record<string, UdmNode> = {
    root: { id: 'root', type: 'document', parent: null, children: ['h1', 'p1', 'h2', 'p2', 'eq1'], attrs: {} },
    h1: {
      id: 'h1',
      type: 'paragraph',
      parent: 'root',
      children: ['h1_t1'],
      attrs: { level: 1 },
      text: 'Introduction',
    },
    h1_t1: { id: 'h1_t1', type: 'textRun', parent: 'h1', children: [], text: 'Introduction', attrs: {} },
    p1: {
      id: 'p1',
      type: 'paragraph',
      parent: 'root',
      children: ['p1_t1'],
      attrs: {},
      text: 'This is a simple paragraph.',
    },
    p1_t1: {
      id: 'p1_t1',
      type: 'textRun',
      parent: 'p1',
      children: [],
      text: 'This is a simple paragraph.',
      attrs: {},
    },
    h2: {
      id: 'h2',
      type: 'paragraph',
      parent: 'root',
      children: ['h2_t1'],
      attrs: { level: 2 },
      text: 'Details',
    },
    h2_t1: { id: 'h2_t1', type: 'textRun', parent: 'h2', children: [], text: 'Details', attrs: {} },
    p2: {
      id: 'p2',
      type: 'paragraph',
      parent: 'root',
      children: ['p2_t1'],
      attrs: {},
      text: 'Second paragraph with more text.',
    },
    p2_t1: {
      id: 'p2_t1',
      type: 'textRun',
      parent: 'p2',
      children: [],
      text: 'Second paragraph with more text.',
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
  };

  return {
    schemaVersion: 'udm@1.0.0',
    documentId: 'doc_export_test',
    rootId: 'root',
    locale: 'en',
    direction: 'ltr',
    nodes,
    assets: {},
    compute: { nodes: [], edges: [] },
    provenance: { entries: {} },
  };
}

describe('UDM markdown export/import', () => {
  it('exports headings, paragraphs, and equation to markdown', () => {
    const md = udmToMarkdown(makeDoc());

    expect(md).toContain('# Introduction');
    expect(md).toContain('## Details');
    expect(md).toContain('This is a simple paragraph.');
    expect(md).toContain('Second paragraph with more text.');
    expect(md).toContain('$$ E = mc^2 $$');

    // Heading comes before paragraph, equation comes after last paragraph
    const h1Idx = md.indexOf('# Introduction');
    const p1Idx = md.indexOf('This is a simple paragraph.');
    const h2Idx = md.indexOf('## Details');
    const eqIdx = md.indexOf('$$ E = mc^2 $$');
    expect(h1Idx).toBeGreaterThanOrEqual(0);
    expect(h1Idx).toBeLessThan(p1Idx);
    expect(p1Idx).toBeLessThan(h2Idx);
    expect(h2Idx).toBeLessThan(eqIdx);
  });

  it('round trip preserves headings/paragraphs/equation', () => {
    const original = makeDoc();
    const md = udmToMarkdown(original);
    const roundTripped = markdownToUdm(md, 'doc_roundtrip');

    expect(roundTripped.documentId).toBe('doc_roundtrip');
    expect(roundTripped.schemaVersion).toBe('udm@1.0.0');

    const root = roundTripped.nodes[roundTripped.rootId];
    expect(root).toBeTruthy();
    const blocks = (root.children ?? []).map((id) => roundTripped.nodes[id]).filter(Boolean);

    // Should have 5 blocks: h1, p1, h2, p2, eq
    expect(blocks.length).toBe(5);

    // Heading 1
    expect(blocks[0].type).toBe('paragraph');
    expect(blocks[0].attrs?.level).toBe(1);
    expect(blockText(blocks[0], roundTripped)).toBe('Introduction');

    // Paragraph 1
    expect(blocks[1].type).toBe('paragraph');
    expect(blocks[1].attrs?.level).toBeUndefined();
    expect(blockText(blocks[1], roundTripped)).toBe('This is a simple paragraph.');

    // Heading 2
    expect(blocks[2].type).toBe('paragraph');
    expect(blocks[2].attrs?.level).toBe(2);
    expect(blockText(blocks[2], roundTripped)).toBe('Details');

    // Paragraph 2
    expect(blocks[3].type).toBe('paragraph');
    expect(blockText(blocks[3], roundTripped)).toBe('Second paragraph with more text.');

    // Equation
    expect(blocks[4].type).toBe('equation');
    expect(blocks[4].attrs?.latex).toBe('E = mc^2');
  });

  it('markdownToUdm produces deterministic ids for same input', () => {
    const md = '# Title\n\nHello\n\n$$ x^2 $$\n';
    const a = markdownToUdm(md, 'same-doc');
    const b = markdownToUdm(md, 'same-doc');

    expect(Object.keys(a.nodes)).toEqual(Object.keys(b.nodes));
    expect(a.rootId).toBe(b.rootId);
    expect(a.nodes[a.rootId].children).toEqual(b.nodes[b.rootId].children);

    // Different docId => different id prefix, but still deterministic
    const c = markdownToUdm(md, 'other-doc');
    expect(c.rootId).not.toBe(a.rootId);
    expect(Object.keys(c.nodes).length).toBe(Object.keys(a.nodes).length);
  });

  it('imports fenced math block and list items', () => {
    const md = [
      '# List demo',
      '',
      '- first item',
      '- second item',
      '',
      '1. one',
      '2. two',
      '',
      '$$',
      'a^2 + b^2 = c^2',
      '$$',
      '',
    ].join('\n');

    const doc = markdownToUdm(md, 'doc_list_math');
    const root = doc.nodes[doc.rootId];
    const blocks = (root.children ?? []).map((id) => doc.nodes[id]);

    expect(blocks[0].attrs?.level).toBe(1);
    expect(blockText(blocks[0], doc)).toBe('List demo');

    expect(blocks[1].attrs?.list).toBe('bullet');
    expect(blockText(blocks[1], doc)).toBe('first item');
    expect(blocks[2].attrs?.list).toBe('bullet');
    expect(blockText(blocks[2], doc)).toBe('second item');

    expect(blocks[3].attrs?.list).toBe('ordered');
    expect(blockText(blocks[3], doc)).toBe('one');
    expect(blocks[4].attrs?.list).toBe('ordered');
    expect(blockText(blocks[4], doc)).toBe('two');

    expect(blocks[5].type).toBe('equation');
    expect(blocks[5].attrs?.latex).toBe('a^2 + b^2 = c^2');
  });

  it('exports a basic table', () => {
    const doc: UdmDocument = {
      schemaVersion: 'udm@1.0.0',
      documentId: 'doc_table',
      rootId: 'root',
      nodes: {
        root: { id: 'root', type: 'document', parent: null, children: ['t1'], attrs: {} },
        t1: { id: 't1', type: 'table', parent: 'root', children: ['r1', 'r2'], attrs: {} },
        r1: { id: 'r1', type: 'tableRow', parent: 't1', children: ['c11', 'c12'], attrs: {} },
        r2: { id: 'r2', type: 'tableRow', parent: 't1', children: ['c21', 'c22'], attrs: {} },
        c11: { id: 'c11', type: 'tableCell', parent: 'r1', children: ['c11p'], attrs: {} },
        c12: { id: 'c12', type: 'tableCell', parent: 'r1', children: ['c12p'], attrs: {} },
        c21: { id: 'c21', type: 'tableCell', parent: 'r2', children: ['c21p'], attrs: {} },
        c22: { id: 'c22', type: 'tableCell', parent: 'r2', children: ['c22p'], attrs: {} },
        c11p: { id: 'c11p', type: 'paragraph', parent: 'c11', children: [], text: 'Name', attrs: {} },
        c12p: { id: 'c12p', type: 'paragraph', parent: 'c12', children: [], text: 'Value', attrs: {} },
        c21p: { id: 'c21p', type: 'paragraph', parent: 'c21', children: [], text: 'A', attrs: {} },
        c22p: { id: 'c22p', type: 'paragraph', parent: 'c22', children: [], text: '1', attrs: {} },
      },
      assets: {},
      compute: { nodes: [], edges: [] },
      provenance: { entries: {} },
    };

    const md = udmToMarkdown(doc);
    expect(md).toContain('| Name | Value |');
    expect(md).toContain('| --- | --- |');
    expect(md).toContain('| A | 1 |');
  });
});

function blockText(node: UdmNode, doc: UdmDocument): string {
  if (typeof node.text === 'string' && node.text.length > 0) return node.text;
  const parts: string[] = [];
  for (const cid of node.children ?? []) {
    const child = doc.nodes[cid];
    if (!child) continue;
    if (typeof child.text === 'string') parts.push(child.text);
  }
  if (parts.length > 0) return parts.join('');
  return node.text ?? '';
}
