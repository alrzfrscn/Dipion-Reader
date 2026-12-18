import { describe, expect, it } from 'vitest';
import { applyEditOps } from '../../src/authoring-core/core-model/applyEditOp';
import type { UdmDocument } from '../../src/authoring-core/core-model/types';

function baseDoc(): UdmDocument {
  return {
    schemaVersion: 'udm@1.0.0',
    documentId: '01J00000000000000000000000',
    rootId: '01J00000000000000000000001',
    locale: 'fa-IR',
    direction: 'rtl',
    nodes: {
      '01J00000000000000000000001': {
        id: '01J00000000000000000000001',
        type: 'document',
        parent: null,
        children: ['01J00000000000000000000002'],
        attrs: {},
      },
      '01J00000000000000000000002': {
        id: '01J00000000000000000000002',
        type: 'paragraph',
        parent: '01J00000000000000000000001',
        children: [],
        text: 'سلام دنیا',
        attrs: { styleId: 'Normal' },
      },
    },
    assets: {},
    compute: { nodes: [], edges: [] },
    provenance: { entries: {} },
  };
}

describe('applyEditOps', () => {
  it('replaceText updates text and returns inverse op', () => {
    const doc = baseDoc();
    const result = applyEditOps(doc, [
      { op: 'replaceText', node: '01J00000000000000000000002', range: [0, 4], text: 'درود' },
    ]);
    expect(result.doc.nodes['01J00000000000000000000002'].text).toBe('درود دنیا');
    expect(doc.nodes['01J00000000000000000000002'].text).toBe('سلام دنیا'); // immutability
    expect(result.inverseOps[0]).toMatchObject({ op: 'replaceText', text: 'سلام' });
  });

  it('setAttr sets attribute and inverse restores null for missing key', () => {
    const result = applyEditOps(baseDoc(), [
      { op: 'setAttr', node: '01J00000000000000000000002', path: '/attrs/dir', value: 'rtl' },
    ]);
    expect(result.doc.nodes['01J00000000000000000000002'].attrs?.dir).toBe('rtl');
    expect(result.inverseOps[0]).toMatchObject({ op: 'setAttr', path: '/attrs/dir', value: null });
  });

  it('insertNode adds node to parent children and doc.nodes', () => {
    const result = applyEditOps(baseDoc(), [
      {
        op: 'insertNode',
        parent: '01J00000000000000000000001',
        index: 1,
        node: { id: '01J00000000000000000000003', type: 'paragraph', attrs: {}, text: 'جدید' },
      },
    ]);
    expect(result.doc.nodes['01J00000000000000000000003'].text).toBe('جدید');
    expect(result.doc.nodes['01J00000000000000000000001'].children).toEqual([
      '01J00000000000000000000002',
      '01J00000000000000000000003',
    ]);
  });

  it('deleteNode removes node and returns insert inverse', () => {
    const result = applyEditOps(baseDoc(), [{ op: 'deleteNode', node: '01J00000000000000000000002' }]);
    expect(result.doc.nodes['01J00000000000000000000002']).toBeUndefined();
    expect(result.doc.nodes['01J00000000000000000000001'].children).toEqual([]);
    expect(result.inverseOps[0].op).toBe('insertNode');
  });

  it('setFormula stores formula on sheet attrs', () => {
    const doc = baseDoc();
    doc.nodes['S1'] = { id: 'S1', type: 'sheet', parent: '01J00000000000000000000001', children: [], attrs: {} };
    const result = applyEditOps(doc, [
      { op: 'setFormula', sheet: 'S1', cell: 'D10', formula: '=XLOOKUP(A10,B:B,C:C)' },
    ]);
    expect((result.doc.nodes['S1'].attrs?.formulas as any).D10).toBe('=XLOOKUP(A10,B:B,C:C)');
  });

  it('throws on invalid range', () => {
    expect(() =>
      applyEditOps(baseDoc(), [{ op: 'replaceText', node: '01J00000000000000000000002', range: [0, 99], text: 'x' }]),
    ).toThrow(/Invalid range/);
  });

  it('setMarks replaces marks and returns inverse', () => {
    const doc = baseDoc();
    doc.nodes['01J00000000000000000000002'].marks = [{ type: 'bold' }];
    const result = applyEditOps(doc, [
      { op: 'setMarks', node: '01J00000000000000000000002', marks: [{ type: 'italic' }, { type: 'underline' }] },
    ]);
    expect(result.doc.nodes['01J00000000000000000000002'].marks).toEqual([{ type: 'italic' }, { type: 'underline' }]);
    expect(result.inverseOps[0]).toEqual({ op: 'setMarks', node: '01J00000000000000000000002', marks: [{ type: 'bold' }] });
  });

  it('setStyle sets styleId and merges styleOverrides', () => {
    const doc = baseDoc();
    doc.nodes['01J00000000000000000000002'].attrs = { styleId: 'Normal', styleOverrides: { color: 'red', size: 12 } };
    const result = applyEditOps(doc, [
      { op: 'setStyle', node: '01J00000000000000000000002', styleId: 'Heading1', overrides: { size: 16, weight: 700 } },
    ]);
    const attrs = result.doc.nodes['01J00000000000000000000002'].attrs as any;
    expect(attrs.styleId).toBe('Heading1');
    expect(attrs.styleOverrides).toEqual({ color: 'red', size: 16, weight: 700 });
    expect(result.inverseOps).toEqual([
      { op: 'setAttr', node: '01J00000000000000000000002', path: '/attrs/styleId', value: 'Normal' },
      { op: 'setAttr', node: '01J00000000000000000000002', path: '/attrs/styleOverrides', value: { color: 'red', size: 12 } },
    ]);
  });

  it('addComment appends to node.attrs.comments', () => {
    const result = applyEditOps(baseDoc(), [
      { op: 'addComment', node: '01J00000000000000000000002', text: 'Needs review', threadId: '01J00000000000000000000009' },
    ]);
    const comments = (result.doc.nodes['01J00000000000000000000002'].attrs as any).comments;
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ text: 'Needs review', threadId: '01J00000000000000000000009' });
    expect(result.inverseOps[0]).toEqual({
      op: 'setAttr',
      node: '01J00000000000000000000002',
      path: '/attrs/comments',
      value: [],
    });
  });

  it('setBinding appends and replaces by kind+targetPath', () => {
    const doc = baseDoc();
    doc.nodes['01J00000000000000000000002'].bindings = [
      { kind: 'formula', source: 'S1!A1', targetPath: '/text' },
    ];
    const result = applyEditOps(doc, [
      { op: 'setBinding', node: '01J00000000000000000000002', binding: { kind: 'formula', source: 'S1!B2', targetPath: '/text' } },
      { op: 'setBinding', node: '01J00000000000000000000002', binding: { kind: 'data', source: 'db.users', targetPath: '/attrs/name' } },
    ]);
    const bindings = result.doc.nodes['01J00000000000000000000002'].bindings as any[];
    expect(bindings).toHaveLength(2);
    expect(bindings[0]).toMatchObject({ kind: 'formula', source: 'S1!B2', targetPath: '/text' });
    expect(bindings[1]).toMatchObject({ kind: 'data', source: 'db.users', targetPath: '/attrs/name' });
  });
});
