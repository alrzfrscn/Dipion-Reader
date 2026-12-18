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
});
