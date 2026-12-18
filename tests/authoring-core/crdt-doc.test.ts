import { describe, expect, it } from 'vitest';
import {
  applyLocalOp,
  createDoc,
  deserializeDoc,
  getValue,
  mergeDocs,
  opCount,
  serializeDoc,
  type Doc,
} from '../../src/authoring-core/crdt/doc';

function apply(doc: Doc, ...ops: Parameters<typeof applyLocalOp>[1][]): Doc {
  let d = doc;
  for (const op of ops) d = applyLocalOp(d, op);
  return d;
}

describe('authoring-core/crdt/doc', () => {
  it('creates a doc and supports map set/delete with LWW', () => {
    let doc = createDoc('actor-a');
    doc = applyLocalOp(doc, { t: 'map.set', path: 'meta', key: 'title', value: 'Hello' });
    doc = applyLocalOp(doc, { t: 'map.set', path: 'meta', key: 'author', value: 'A' });

    expect(getValue(doc, 'meta')).toEqual({ author: 'A', title: 'Hello' });

    // Overwrite wins locally (higher lamport clock).
    doc = applyLocalOp(doc, { t: 'map.set', path: 'meta', key: 'title', value: 'World' });
    expect(getValue(doc, 'meta')).toEqual({ author: 'A', title: 'World' });

    // Delete removes the key.
    doc = applyLocalOp(doc, { t: 'map.del', path: 'meta', key: 'author' });
    expect(getValue(doc, 'meta')).toEqual({ title: 'World' });

    // Unknown path.
    expect(getValue(doc, 'missing')).toBeUndefined();
  });

  it('concurrent map edits converge deterministically (LWW + actor tie-break)', () => {
    // Two replicas start from the same base.
    const base = createDoc('base');

    let a = { ...createDoc('actor-a'), ops: { ...base.ops }, clock: base.clock, seq: base.seq };
    let b = { ...createDoc('actor-b'), ops: { ...base.ops }, clock: base.clock, seq: base.seq };

    // Concurrent edits to the same key.
    a = applyLocalOp(a, { t: 'map.set', path: 'doc', key: 'title', value: 'from-a' });
    b = applyLocalOp(b, { t: 'map.set', path: 'doc', key: 'title', value: 'from-b' });

    // Concurrent edits to different keys.
    a = applyLocalOp(a, { t: 'map.set', path: 'doc', key: 'a-only', value: 1 });
    b = applyLocalOp(b, { t: 'map.set', path: 'doc', key: 'b-only', value: 2 });

    const ab = mergeDocs(a, b);
    const ba = mergeDocs(b, a);

    expect(getValue(ab, 'doc')).toEqual(getValue(ba, 'doc'));

    // Both unique keys present.
    const merged = getValue(ab, 'doc') as Record<string, unknown>;
    expect(merged['a-only']).toBe(1);
    expect(merged['b-only']).toBe(2);

    // Same-clock conflict resolved by actor tie-break (actor-b > actor-a).
    expect(merged['title']).toBe('from-b');

    // Merge is idempotent.
    expect(getValue(mergeDocs(ab, ab), 'doc')).toEqual(getValue(ab, 'doc'));
  });

  it('concurrent map set/delete converge (delete wins when later)', () => {
    let a = createDoc('a');
    let b = createDoc('b');

    // A sets, B sets then deletes (B has higher clock for delete).
    a = applyLocalOp(a, { t: 'map.set', path: 'm', key: 'k', value: 'alive' });
    b = applyLocalOp(b, { t: 'map.set', path: 'm', key: 'k', value: 'temp' });
    b = applyLocalOp(b, { t: 'map.del', path: 'm', key: 'k' });

    const ab = mergeDocs(a, b);
    const ba = mergeDocs(b, a);
    expect(getValue(ab, 'm')).toEqual({});
    expect(getValue(ba, 'm')).toEqual({});

    // Reverse: delete is older than set -> set wins.
    let c = createDoc('c');
    let d = createDoc('d');
    c = applyLocalOp(c, { t: 'map.del', path: 'm', key: 'k' }); // clock 1
    d = applyLocalOp(d, { t: 'map.set', path: 'm', key: 'k', value: 'revived' }); // clock 1, but different actor
    // Same clock: tie-break by actor. 'd' > 'c' so set wins.
    const cd = mergeDocs(c, d);
    expect(getValue(cd, 'm')).toEqual({ k: 'revived' });

    // Make delete clearly later.
    let e = createDoc('e');
    let f = createDoc('f');
    e = applyLocalOp(e, { t: 'map.set', path: 'm', key: 'k', value: 'v1' }); // clock 1
    f = applyLocalOp(f, { t: 'map.set', path: 'm', key: 'k', value: 'v2' }); // clock 1
    f = applyLocalOp(f, { t: 'map.del', path: 'm', key: 'k' }); // clock 2
    expect(getValue(mergeDocs(e, f), 'm')).toEqual({});
  });

  it('supports list insert/delete and preserves order', () => {
    let doc = createDoc('a');
    doc = apply(doc,
      { t: 'list.insert', path: 'items', index: 0, value: 'A' },
      { t: 'list.insert', path: 'items', index: 1, value: 'B' },
      { t: 'list.insert', path: 'items', index: 2, value: 'C' },
    );
    expect(getValue(doc, 'items')).toEqual(['A', 'B', 'C']);

    // Insert in middle.
    doc = applyLocalOp(doc, { t: 'list.insert', path: 'items', index: 1, value: 'X' });
    expect(getValue(doc, 'items')).toEqual(['A', 'X', 'B', 'C']);

    // Delete middle.
    doc = applyLocalOp(doc, { t: 'list.delete', path: 'items', index: 2 }); // removes B
    expect(getValue(doc, 'items')).toEqual(['A', 'X', 'C']);

    // Delete first.
    doc = applyLocalOp(doc, { t: 'list.delete', path: 'items', index: 0 });
    expect(getValue(doc, 'items')).toEqual(['X', 'C']);
  });

  it('concurrent list inserts converge deterministically', () => {
    // Common base with one element.
    let base = createDoc('base');
    base = applyLocalOp(base, { t: 'list.insert', path: 'list', index: 0, value: 'base' });

    // Fork into two replicas that share the base ops but have different actors.
    let a: Doc = { actor: 'actor-a', clock: base.clock, seq: base.seq, ops: { ...base.ops } };
    let b: Doc = { actor: 'actor-b', clock: base.clock, seq: base.seq, ops: { ...base.ops } };

    // Both insert at index 1 (after 'base') concurrently.
    a = applyLocalOp(a, { t: 'list.insert', path: 'list', index: 1, value: 'A1' });
    b = applyLocalOp(b, { t: 'list.insert', path: 'list', index: 1, value: 'B1' });

    // And another concurrent insert at same position.
    a = applyLocalOp(a, { t: 'list.insert', path: 'list', index: 1, value: 'A2' });
    b = applyLocalOp(b, { t: 'list.insert', path: 'list', index: 1, value: 'B2' });

    const ab = mergeDocs(a, b);
    const ba = mergeDocs(b, a);

    const valAB = getValue(ab, 'list') as unknown[];
    const valBA = getValue(ba, 'list') as unknown[];

    // Deterministic convergence.
    expect(valAB).toEqual(valBA);

    // All elements present.
    expect(valAB).toHaveLength(5);
    expect(valAB[0]).toBe('base');
    expect(new Set(valAB.slice(1))).toEqual(new Set(['A1', 'A2', 'B1', 'B2']));

    // Idempotent merge.
    expect(getValue(mergeDocs(ab, ab), 'list')).toEqual(valAB);
  });

  it('concurrent list insert and delete converge', () => {
    let base = createDoc('seed');
    base = apply(base,
      { t: 'list.insert', path: 'l', index: 0, value: 'keep' },
      { t: 'list.insert', path: 'l', index: 1, value: 'remove' },
      { t: 'list.insert', path: 'l', index: 2, value: 'tail' },
    );

    let a: Doc = { actor: 'a', clock: base.clock, seq: base.seq, ops: { ...base.ops } };
    let b: Doc = { actor: 'b', clock: base.clock, seq: base.seq, ops: { ...base.ops } };

    // A deletes 'remove' (index 1), B inserts after it.
    a = applyLocalOp(a, { t: 'list.delete', path: 'l', index: 1 });
    b = applyLocalOp(b, { t: 'list.insert', path: 'l', index: 2, value: 'B-insert' });

    const ab = mergeDocs(a, b);
    const ba = mergeDocs(b, a);

    expect(getValue(ab, 'l')).toEqual(getValue(ba, 'l'));
    const v = getValue(ab, 'l') as unknown[];
    // 'remove' is deleted, 'B-insert' was inserted after 'remove' but should still exist
    // (RGA allows inserts after tombstoned nodes).
    expect(v).toContain('keep');
    expect(v).toContain('tail');
    expect(v).toContain('B-insert');
    expect(v).not.toContain('remove');
  });

  it('serializes and merges after round-trip', () => {
    let a = createDoc('actor-a');
    a = apply(a,
      { t: 'map.set', path: 'meta', key: 'title', value: 'Doc' },
      { t: 'list.insert', path: 'items', index: 0, value: 'one' },
      { t: 'list.insert', path: 'items', index: 1, value: 'two' },
    );

    let b = createDoc('actor-b');
    b = apply(b,
      { t: 'map.set', path: 'meta', key: 'title', value: 'Doc B' },
      { t: 'map.set', path: 'meta', key: 'published', value: true },
      { t: 'list.insert', path: 'items', index: 0, value: 'B-one' },
    );

    const aSerialized = serializeDoc(a);
    const bSerialized = serializeDoc(b);

    const a2 = deserializeDoc(aSerialized);
    const b2 = deserializeDoc(bSerialized);

    // Round-trip preserves materialized values.
    expect(getValue(a2, 'meta')).toEqual(getValue(a, 'meta'));
    expect(getValue(a2, 'items')).toEqual(getValue(a, 'items'));
    expect(getValue(b2, 'meta')).toEqual(getValue(b, 'meta'));
    expect(getValue(b2, 'items')).toEqual(getValue(b, 'items'));

    // Merge after deserialize equals merge before.
    const mergedDirect = mergeDocs(a, b);
    const mergedRoundTrip = mergeDocs(a2, b2);
    expect(getValue(mergedRoundTrip, 'meta')).toEqual(getValue(mergedDirect, 'meta'));
    expect(getValue(mergedRoundTrip, 'items')).toEqual(getValue(mergedDirect, 'items'));

    // Serialized merged doc is stable.
    expect(serializeDoc(mergedRoundTrip)).toBe(serializeDoc(mergedDirect));

    // Op count is deduped union.
    expect(opCount(mergedDirect)).toBe(opCount(a) + opCount(b));
  });

  it('getValue with no path returns all containers', () => {
    let doc = createDoc('a');
    doc = apply(doc,
      { t: 'map.set', path: 'meta', key: 'v', value: 1 },
      { t: 'list.insert', path: 'list', index: 0, value: 'x' },
    );
    expect(getValue(doc)).toEqual({
      list: ['x'],
      meta: { v: 1 },
    });
  });
});
