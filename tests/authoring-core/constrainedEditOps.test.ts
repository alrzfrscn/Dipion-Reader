import { describe, expect, it, vi } from 'vitest';
import { validateAndRepairEditOps } from '../../src/authoring-core/ai-gateway/constrainedEditOps';
import type { EditOpBatch, UdmDocument } from '../../src/authoring-core/core-model/types';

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
      S1: { id: 'S1', type: 'sheet', parent: '01J00000000000000000000001', children: [], attrs: {} },
    },
  };
}

function validBatch(): EditOpBatch {
  return {
    version: 'editop@1',
    batchId: '01J00000000000000000000010',
    ops: [{ op: 'replaceText', node: '01J00000000000000000000002', range: [0, 4], text: 'درود' }],
  };
}

function invalidBatch(): EditOpBatch {
  return {
    version: 'editop@1',
    batchId: '01J00000000000000000000011',
    ops: [{ op: 'replaceText', node: '01J00000000000000000000999', range: [0, 4], text: 'درود' }],
  };
}

describe('validateAndRepairEditOps', () => {
  it('valid passes with no repair and returns provenance', async () => {
    const doc = baseDoc();
    const batch = validBatch();
    const repair = vi.fn();

    const res = await validateAndRepairEditOps(doc, batch, { repair });

    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.repairsUsed).toBe(0);
    expect(res.ops).toEqual(batch.ops);
    expect(repair).not.toHaveBeenCalled();
    expect(res.provenance).toMatchObject({
      kind: 'editop-validation',
      ok: true,
      repairsUsed: 0,
      maxRepairs: 2,
      errorCount: 0,
      mutated: false,
    });
    expect(typeof res.provenance.validatedAt).toBe('string');
    // No mutation: original doc unchanged.
    expect(doc.nodes['01J00000000000000000000002'].text).toBe('سلام دنیا');
  });

  it('invalid triggers repair callback up to 2 times then succeeds when repaired', async () => {
    const doc = baseDoc();
    const batch = invalidBatch();
    const repair = vi
      .fn()
      .mockResolvedValueOnce({
        version: 'editop@1',
        ops: [{ op: 'replaceText', node: '01J00000000000000000000888', range: [0, 1], text: 'x' }],
      } satisfies EditOpBatch)
      .mockResolvedValueOnce(validBatch());

    const res = await validateAndRepairEditOps(doc, batch, { repair });

    expect(res.ok).toBe(true);
    expect(res.repairsUsed).toBe(2);
    expect(repair).toHaveBeenCalledTimes(2);
    expect(res.ops).toEqual(validBatch().ops);
    expect(res.errors).toEqual([]);
    expect(res.provenance).toMatchObject({ ok: true, repairsUsed: 2, errorCount: 0, mutated: false });

    // Repair receives doc, batch, errors, attempt.
    expect(repair.mock.calls[0][0]).toMatchObject({ attempt: 1 });
    expect(Array.isArray(repair.mock.calls[0][0].errors)).toBe(true);
    expect(repair.mock.calls[0][0].errors.length).toBeGreaterThan(0);
    expect(repair.mock.calls[1][0]).toMatchObject({ attempt: 2 });
  });

  it('fails cleanly after max repairs with no mutation', async () => {
    const doc = baseDoc();
    const before = structuredClone(doc);
    const batch = invalidBatch();
    const originalBatch = structuredClone(batch);

    const repair = vi.fn().mockImplementation(async ({ attempt }: { attempt: number }) => {
      // Always return another invalid batch (schema-valid node id, but missing in doc).
      const missingNode = attempt === 1 ? '01J00000000000000000000888' : '01J00000000000000000000777';
      return {
        version: 'editop@1',
        ops: [{ op: 'replaceText', node: missingNode, range: [0, 1], text: 'x' }],
      } satisfies EditOpBatch;
    });

    const res = await validateAndRepairEditOps(doc, batch, { repair });

    expect(res.ok).toBe(false);
    expect(res.repairsUsed).toBe(2);
    expect(repair).toHaveBeenCalledTimes(2);
    expect(res.errors.length).toBeGreaterThan(0);
    expect(res.errors.some((e) => e.message.toLowerCase().includes('not found'))).toBe(true);
    expect(res.provenance).toMatchObject({
      kind: 'editop-validation',
      ok: false,
      repairsUsed: 2,
      maxRepairs: 2,
      mutated: false,
    });
    expect(res.provenance.errorCount).toBe(res.errors.length);

    // No mutation to the document or the original batch.
    expect(doc).toEqual(before);
    expect(batch).toEqual(originalBatch);
  });

  it('fails cleanly when invalid and no repair callback is provided', async () => {
    const doc = baseDoc();
    const before = structuredClone(doc);

    const res = await validateAndRepairEditOps(doc, invalidBatch());

    expect(res.ok).toBe(false);
    expect(res.repairsUsed).toBe(0);
    expect(res.errors.length).toBeGreaterThan(0);
    expect(res.provenance).toMatchObject({ ok: false, repairsUsed: 0, maxRepairs: 2, mutated: false });
    expect(doc).toEqual(before);
  });

  it('repairs on first attempt when callback returns valid ops', async () => {
    const doc = baseDoc();
    const repair = vi.fn().mockResolvedValue(validBatch());

    const res = await validateAndRepairEditOps(doc, invalidBatch(), { repair });

    expect(res.ok).toBe(true);
    expect(res.repairsUsed).toBe(1);
    expect(repair).toHaveBeenCalledTimes(1);
    expect(res.ops).toEqual(validBatch().ops);
  });

  it('does not mutate caller batch when repair returns a mutated shape', async () => {
    const doc = baseDoc();
    const batch = invalidBatch();
    const original = structuredClone(batch);
    const repair = vi.fn().mockImplementation(async ({ batch: b }: { batch: EditOpBatch }) => {
      // Mutate the received batch (should be a clone, not caller's).
      (b.ops[0] as any).node = '01J00000000000000000000002';
      return b;
    });

    const res = await validateAndRepairEditOps(doc, batch, { repair });

    expect(res.ok).toBe(true);
    expect(batch).toEqual(original);
  });
});
