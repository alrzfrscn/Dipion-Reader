import { describe, expect, it } from 'vitest';
import { validateEditOps } from '../../src/authoring-core/core-model/validateEditOp';
import type { UdmDocument } from '../../src/authoring-core/core-model/types';

function baseDoc(): UdmDocument {
  return {
    schemaVersion: 'udm@1.0.0',
    documentId: '01J00000000000000000000000',
    rootId: '01J00000000000000000000001',
    nodes: {
      '01J00000000000000000000001': { id: '01J00000000000000000000001', type: 'document', parent: null, children: ['01J00000000000000000000002'], attrs: {} },
      '01J00000000000000000000002': { id: '01J00000000000000000000002', type: 'paragraph', parent: '01J00000000000000000000001', children: [], text: 'ط³ظ„ط§ظ… ط¯ظ†غŒط§', attrs: {} },
      'S1': { id: 'S1', type: 'sheet', parent: '01J00000000000000000000001', children: [], attrs: {} },
    },
  };
}

describe('validateEditOps', () => {
  it('accepts a valid batch', () => {
    const res = validateEditOps(baseDoc(), {
      version: 'editop@1',
      ops: [{ op: 'replaceText', node: '01J00000000000000000000002', range: [0, 4], text: 'ط¯ط±ظˆط¯' }],
    });
    expect(res).toEqual({ ok: true });
  });

  it('rejects unknown node', () => {
    const res = validateEditOps(baseDoc(), { version: 'editop@1', ops: [{ op: 'deleteNode', node: '01J00000000000000000000999' }] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.some((e) => e.message.toLowerCase().includes('not found'))).toBe(true);
  });

  it('rejects invalid range', () => {
    const res = validateEditOps(baseDoc(), { version: 'editop@1', ops: [{ op: 'replaceText', node: '01J00000000000000000000002', range: [0, 99], text: 'x' }] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors[0].path).toBe('/range');
  });

  it('rejects formula without =', () => {
    const res = validateEditOps(baseDoc(), { version: 'editop@1', ops: [{ op: 'setFormula', sheet: 'S1', cell: 'A1', formula: 'SUM(A1:A2)' }] });
    expect(res.ok).toBe(false);
  });

  it('rejects unknown op via schema', () => {
    const res = validateEditOps(baseDoc(), { version: 'editop@1', ops: [{ op: 'freeText', node: '01J00000000000000000000002' } as any] });
    expect(res.ok).toBe(false);
  });

  it('accepts setMarks for existing node', () => {
    const res = validateEditOps(baseDoc(), { version: 'editop@1', ops: [{ op: 'setMarks', node: '01J00000000000000000000002', marks: [{ type: 'bold' }] }] });
    expect(res).toEqual({ ok: true });
  });

  it('rejects setMarks for unknown node', () => {
    const res = validateEditOps(baseDoc(), { version: 'editop@1', ops: [{ op: 'setMarks', node: '01J00000000000000000000999', marks: [] }] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.some((e) => e.message.includes('Node not found'))).toBe(true);
  });

  it('accepts setStyle for existing node', () => {
    const res = validateEditOps(baseDoc(), { version: 'editop@1', ops: [{ op: 'setStyle', node: '01J00000000000000000000002', styleId: 'Heading1', overrides: { size: 16 } }] });
    expect(res).toEqual({ ok: true });
  });

  it('accepts addComment with non-empty text', () => {
    const res = validateEditOps(baseDoc(), { version: 'editop@1', ops: [{ op: 'addComment', node: '01J00000000000000000000002', text: 'Looks good' }] });
    expect(res).toEqual({ ok: true });
  });

  it('rejects addComment with empty text', () => {
    const res = validateEditOps(baseDoc(), { version: 'editop@1', ops: [{ op: 'addComment', node: '01J00000000000000000000002', text: '   ' }] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.some((e) => e.message.includes('non-empty text'))).toBe(true);
  });

  it('accepts setBinding for existing node', () => {
    const res = validateEditOps(baseDoc(), {
      version: 'editop@1',
      ops: [{ op: 'setBinding', node: '01J00000000000000000000002', binding: { kind: 'formula', source: 'S1!A1', targetPath: '/text' } }],
    });
    expect(res).toEqual({ ok: true });
  });
});

