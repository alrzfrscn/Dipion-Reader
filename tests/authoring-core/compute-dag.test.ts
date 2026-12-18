import { describe, expect, it } from 'vitest';
import {
  createGraph,
  evaluateGraph,
  markDirty,
  topoOrder,
  type ComputeNode,
} from '../../src/authoring-core/compute-dag';

function node(partial: Partial<ComputeNode> & Pick<ComputeNode, 'id' | 'kind' | 'inputs'>): ComputeNode {
  return {
    state: 'stale',
    ...partial,
  };
}

describe('compute-dag', () => {
  it('topoOrder returns dependency-first order', () => {
    // a -> b -> c, and a -> c
    const graph = createGraph([
      node({ id: 'c', kind: 'formula', inputs: ['a', 'b'], formula: 'a+b' }),
      node({ id: 'a', kind: 'const', inputs: [], value: 2 }),
      node({ id: 'b', kind: 'formula', inputs: ['a'], formula: 'a*10' }),
    ]);

    const order = topoOrder(graph);
    expect(order.indexOf('a')).toBeLessThan(order.indexOf('b'));
    expect(order.indexOf('b')).toBeLessThan(order.indexOf('c'));
    expect(order.indexOf('a')).toBeLessThan(order.indexOf('c'));
    expect(graph.order).toEqual(order);
  });

  it('markDirty propagates downstream', () => {
    const g0 = createGraph([
      node({ id: 'a', kind: 'const', inputs: [], value: 1, state: 'clean' }),
      node({ id: 'b', kind: 'formula', inputs: ['a'], formula: 'a+1', state: 'clean' }),
      node({ id: 'c', kind: 'formula', inputs: ['b'], formula: 'b+1', state: 'clean' }),
      node({ id: 'd', kind: 'const', inputs: [], value: 99, state: 'clean' }),
    ]);

    const g1 = markDirty(g0, 'a');

    expect(g1.nodes.a.state).toBe('stale');
    expect(g1.nodes.b.state).toBe('stale');
    expect(g1.nodes.c.state).toBe('stale');
    // unrelated node stays clean
    expect(g1.nodes.d.state).toBe('clean');

    // immutable: original unchanged
    expect(g0.nodes.b.state).toBe('clean');
  });

  it('evaluateGraph computes in dependency order and sets metadata', () => {
    const g0 = createGraph([
      node({ id: 'a', kind: 'const', inputs: [], value: 2 }),
      node({ id: 'b', kind: 'formula', inputs: ['a'], formula: 'a*3' }),
      node({ id: 'c', kind: 'formula', inputs: ['a', 'b'], formula: 'a+b' }),
    ]);

    const seen: string[] = [];
    const g1 = evaluateGraph(
      g0,
      (n, ctx) => {
        seen.push(n.id);
        if (n.kind === 'const') return n.value;
        if (n.id === 'b') return (ctx.values['a'] as number) * 3;
        if (n.id === 'c') return (ctx.values['a'] as number) + (ctx.values['b'] as number);
        throw new Error(`unknown node ${n.id}`);
      },
      'env:test',
    );

    expect(seen).toEqual(['a', 'b', 'c']);
    expect(g1.nodes.a.value).toBe(2);
    expect(g1.nodes.b.value).toBe(6);
    expect(g1.nodes.c.value).toBe(8);

    for (const id of ['a', 'b', 'c']) {
      expect(g1.nodes[id].state).toBe('clean');
      expect(g1.nodes[id].envHash).toBe('env:test');
      expect(typeof g1.nodes[id].computedAt).toBe('string');
      expect(Number.isNaN(Date.parse(g1.nodes[id].computedAt as string))).toBe(false);
      expect(g1.nodes[id].error).toBeUndefined();
    }
  });

  it('cycle throws', () => {
    const cyclic: Record<string, ComputeNode> = {
      a: node({ id: 'a', kind: 'formula', inputs: ['c'] }),
      b: node({ id: 'b', kind: 'formula', inputs: ['a'] }),
      c: node({ id: 'c', kind: 'formula', inputs: ['b'] }),
    };

    expect(() => createGraph(cyclic)).toThrow(/Cycle detected/);
    expect(() => topoOrder({ nodes: cyclic })).toThrow(/Cycle detected/);
  });
});
