import { describe, expect, it } from 'vitest';
import {
  applyAuthoringOps,
  createEditBus,
} from '../../src/authoring-core/shell/editBus';
import { createAuthoringUdm } from '../../src/authoring-core/tabs/types';
import type { UdmDocument } from '../../src/authoring-core/core-model/types';

function baseDoc(): UdmDocument {
  const udm = createAuthoringUdm('doc', 'Doc');
  udm.nodes[udm.rootId].children = ['para-1'];
  udm.nodes['para-1'] = {
    id: 'para-1',
    type: 'paragraph',
    parent: udm.rootId,
    children: [],
    attrs: { styleId: 'Normal' },
    text: 'Hello',
  };
  return udm;
}

describe('applyAuthoringOps', () => {
  it('sets a value and returns an inverse that restores the original JSON', () => {
    const base = baseDoc();
    const baseJson = JSON.stringify(base);
    const tx1 = applyAuthoringOps(base, [
      { op: 'set', path: '/nodes/para-1/text', value: 'Hello world' },
    ]);
    expect(tx1.udm.nodes['para-1'].text).toBe('Hello world');
    expect(JSON.stringify(base)).toBe(baseJson); // input not mutated

    const tx2 = applyAuthoringOps(tx1.udm, [
      { op: 'set', path: '/nodes/para-1/attrs', value: { styleId: 'Heading1' } },
      { op: 'set', path: '/title', value: 'Renamed' },
    ]);
    expect(tx2.udm.nodes['para-1'].attrs).toEqual({ styleId: 'Heading1' });
    expect(tx2.udm.title).toBe('Renamed');

    // Invert both transactions in reverse order: byte-equal original.
    const undo2 = applyAuthoringOps(tx2.udm, tx2.inverse).udm;
    expect(JSON.stringify(undo2)).toBe(JSON.stringify(tx1.udm));
    const undo1 = applyAuthoringOps(undo2, tx1.inverse).udm;
    expect(JSON.stringify(undo1)).toBe(baseJson);
  });

  it('deletes and reinserts object keys and array items reversibly', () => {
    const base = baseDoc();
    const tx = applyAuthoringOps(base, [
      { op: 'delete', path: '/nodes/para-1/attrs/styleId' },
      { op: 'insert', path: '/nodes/para-1/children/-', value: 'child-1' },
      { op: 'insert', path: '/nodes/para-1/children/0', value: 'child-0' },
    ]);
    expect(tx.udm.nodes['para-1'].attrs).toEqual({});
    expect(tx.udm.nodes['para-1'].children).toEqual(['child-0', 'child-1']);

    const restored = applyAuthoringOps(tx.udm, tx.inverse).udm;
    expect(restored.nodes['para-1'].children).toEqual([]);
    expect(restored.nodes['para-1'].attrs).toEqual({ styleId: 'Normal' });
  });

  it('rejects malformed ops, missing targets, unsafe keys and invalid UDM outcomes', () => {
    const base = baseDoc();
    expect(() => applyAuthoringOps(base, [{ op: 'set', path: '/nodes/missing/text', value: 'x' }])).toThrow();
    expect(() => applyAuthoringOps(base, [{ op: 'delete', path: '/nodes/para-1/attrs/missing' }])).toThrow(/missing/i);
    expect(() => applyAuthoringOps(base, [{ op: 'set', path: '/nodes/para-1/text' }])).toThrow(/defined value/);
    expect(() => applyAuthoringOps(base, [{ op: 'set', path: '/__proto__/polluted', value: true }])).toThrow(/Unsafe/);
    expect(() => applyAuthoringOps(base, [{ op: 'set', path: 'nodes/para-1/text', value: 'x' }])).toThrow(/JSON pointer/);
    expect(() => applyAuthoringOps(base, [{ op: 'rename', path: '/title', value: 'x' }])).toThrow(/Unsupported/);
    expect(() => applyAuthoringOps(base, [{ op: 'set', path: '/rootId', value: 'missing-root' }])).toThrow(/invalid UDM/);
    expect(() => applyAuthoringOps(base, [{ op: 'delete', path: '/schemaVersion' }])).toThrow(/invalid UDM/);
    expect(() => applyAuthoringOps(base, [{ op: 'delete', path: '/nodes/para-1/children/5' }])).toThrow();
  });

  it('rejects a batch atomically when a later op fails', () => {
    const base = baseDoc();
    expect(() =>
      applyAuthoringOps(base, [
        { op: 'set', path: '/title', value: 'Changed' },
        { op: 'delete', path: '/nodes/nope' },
      ]),
    ).toThrow();
    expect(base.title).toBe('Doc');
  });
});

describe('createEditBus', () => {
  it('commits valid transactions and reports the inverse and label', () => {
    let current = baseDoc();
    const commits: UdmDocument[] = [];
    const bus = createEditBus(
      () => current,
      (next) => {
        current = next;
        commits.push(next);
      },
    );

    expect(bus.dispatch([{ op: 'set', path: '/title', value: 'One' }], { label: 'Rename' })).toBe(true);
    expect(current.title).toBe('One');
    expect(bus.lastLabel).toBe('Rename');
    expect(bus.lastInverse).toEqual([{ op: 'set', path: '/title', value: 'Doc' }]);
    expect(commits).toHaveLength(1);

    expect(bus.dispatch([{ op: 'set', path: '/nodes/para-1/text', value: 'Two' }])).toBe(true);
    expect(commits).toHaveLength(2);
  });

  it('rejects invalid ops without committing or changing lastInverse', () => {
    let current = baseDoc();
    let commits = 0;
    const bus = createEditBus(
      () => current,
      (next) => {
        current = next;
        commits++;
      },
    );
    expect(bus.dispatch([{ op: 'set', path: '/nodes/nope/text', value: 'x' }])).toBe(false);
    expect(commits).toBe(0);
    expect(current.title).toBe('Doc');
    expect(bus.lastInverse).toBeNull();

    expect(bus.dispatch([{ op: 'set', path: '/title', value: 'OK' }])).toBe(true);
    expect(commits).toBe(1);
    expect(bus.lastInverse).toHaveLength(1);
    expect(bus.dispatch([{ op: 'delete', path: '/nodes/nope' }])).toBe(false);
    expect(commits).toBe(1);
    expect(bus.lastInverse).toEqual([{ op: 'set', path: '/title', value: 'Doc' }]);
  });

  it('previews without committing', () => {
    let current = baseDoc();
    let commits = 0;
    const bus = createEditBus(
      () => current,
      () => {
        commits++;
      },
    );
    const preview = bus.preview([{ op: 'set', path: '/title', value: 'Preview' }]);
    expect(preview?.udm.title).toBe('Preview');
    expect(commits).toBe(0);
    expect(current.title).toBe('Doc');
    expect(bus.preview([{ op: 'delete', path: '/nodes/nope' }])).toBeNull();
  });

  it('routes validated EditOp batches through the same bus', () => {
    const nodeId = '01J00000000000000000000002';
    const doc = baseDoc();
    doc.nodes[nodeId] = {
      id: nodeId,
      type: 'paragraph',
      parent: doc.rootId,
      children: [],
      attrs: { styleId: 'Normal' },
      text: 'Hello',
    };
    doc.nodes[doc.rootId].children = [nodeId];
    let current = doc;
    let commits = 0;
    const bus = createEditBus(
      () => current,
      (next) => {
        current = next;
        commits++;
      },
    );
    expect(
      bus.dispatchEditOps([{ op: 'replaceText', node: nodeId, range: [0, 5], text: 'سلام' }], { label: 'AI' }),
    ).toBe(true);
    expect(current.nodes[nodeId].text).toBe('سلام');
    expect(bus.lastLabel).toBe('AI');
    expect(commits).toBe(1);

    // Out-of-range EditOp is rejected before mutation or commit.
    expect(bus.dispatchEditOps([{ op: 'replaceText', node: nodeId, range: [0, 99], text: 'x' }])).toBe(false);
    expect(commits).toBe(1);
    expect(current.nodes[nodeId].text).toBe('سلام');
  });
});
