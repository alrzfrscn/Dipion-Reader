import { describe, expect, it } from 'vitest';
import {
  applyOp,
  createState,
  deserialize,
  getRegister,
  getValue,
  mergeStates,
  serialize,
  type LwwOp,
  type LwwState,
} from '../../src/authoring-core/crdt/lwwMap';

// Deterministic PRNG (mulberry32) so the random test is stable across runs.
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let x = t;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rand: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rand() * arr.length)];
}

function randomValue(rand: () => number): unknown {
  const kind = Math.floor(rand() * 4);
  if (kind === 0) return `v-${Math.floor(rand() * 1000)}`;
  if (kind === 1) return Math.floor(rand() * 10000);
  if (kind === 2) return rand() > 0.5;
  return null;
}

function statesEqual(a: LwwState, b: LwwState): boolean {
  return serialize(a) === serialize(b);
}

function mergeAll(states: LwwState[]): LwwState {
  return states.reduce((acc, s) => mergeStates(acc, s), createState());
}

describe('crdt/lwwMap', () => {
  it('applies ops with LWW (higher clock wins, actor tie-break)', () => {
    let s = createState();
    s = applyOp(s, { actor: 'a', clock: 1, nodeId: 'n1', field: 'text', value: 'hello' });
    expect(getValue(s, 'n1', 'text')).toBe('hello');

    // Lower clock loses.
    s = applyOp(s, { actor: 'z', clock: 0, nodeId: 'n1', field: 'text', value: 'old' });
    expect(getValue(s, 'n1', 'text')).toBe('hello');

    // Higher clock wins.
    s = applyOp(s, { actor: 'a', clock: 2, nodeId: 'n1', field: 'text', value: 'world' });
    expect(getValue(s, 'n1', 'text')).toBe('world');

    // Tie on clock: lexicographically greater actor wins.
    s = applyOp(s, { actor: 'a', clock: 2, nodeId: 'n1', field: 'text', value: 'loser' });
    expect(getValue(s, 'n1', 'text')).toBe('world');
    s = applyOp(s, { actor: 'b', clock: 2, nodeId: 'n1', field: 'text', value: 'winner-by-actor' });
    expect(getValue(s, 'n1', 'text')).toBe('winner-by-actor');

    // Register exposes full metadata.
    expect(getRegister(s, 'n1', 'text')).toEqual({
      value: 'winner-by-actor',
      clock: 2,
      actor: 'b',
    });
  });

  it('merge is commutative, associative, and idempotent', () => {
    const a = applyOp(createState(), { actor: 'a', clock: 1, nodeId: 'n1', field: 'x', value: 1 });
    const b = applyOp(createState(), { actor: 'b', clock: 2, nodeId: 'n1', field: 'x', value: 2 });
    const c = applyOp(createState(), { actor: 'c', clock: 1, nodeId: 'n2', field: 'y', value: 'y' });

    // Commutative
    expect(statesEqual(mergeStates(a, b), mergeStates(b, a))).toBe(true);

    // Associative
    const ab_c = mergeStates(mergeStates(a, b), c);
    const a_bc = mergeStates(a, mergeStates(b, c));
    expect(statesEqual(ab_c, a_bc)).toBe(true);

    // Idempotent
    expect(statesEqual(mergeStates(a, a), a)).toBe(true);
    expect(statesEqual(mergeStates(ab_c, ab_c), ab_c)).toBe(true);
  });

  it('serialize/deserialize round-trips state', () => {
    let s = createState();
    s = applyOp(s, { actor: 'a', clock: 1, nodeId: 'n1', field: 'text', value: 'hi' });
    s = applyOp(s, { actor: 'b', clock: 3, nodeId: 'n2', field: 'size', value: 42 });
    s = applyOp(s, { actor: 'c', clock: 2, nodeId: 'n1', field: 'bold', value: true });

    const encoded = serialize(s);
    const decoded = deserialize(encoded);
    expect(statesEqual(decoded, s)).toBe(true);
    expect(getValue(decoded, 'n1', 'text')).toBe('hi');
    expect(getValue(decoded, 'n2', 'size')).toBe(42);
    expect(getValue(decoded, 'n1', 'bold')).toBe(true);

    // Deserialized state is independent (mutating via applyOp returns new state).
    const decoded2 = applyOp(decoded, { actor: 'z', clock: 10, nodeId: 'n1', field: 'text', value: 'changed' });
    expect(getValue(decoded2, 'n1', 'text')).toBe('changed');
    expect(getValue(s, 'n1', 'text')).toBe('hi');
  });

  it('1000 random ops across 3 replicas converge to identical state after full merge; commutative merge', () => {
    const rand = mulberry32(0xa08c0de);
    const actors = ['actor-A', 'actor-B', 'actor-C'] as const;
    const nodeIds = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8'] as const;
    const fields = ['text', 'title', 'color', 'size', 'bold', 'x', 'y', 'font'] as const;

    // Per-actor monotonic clocks (realistic local counters).
    const clocks: Record<string, number> = { 'actor-A': 0, 'actor-B': 0, 'actor-C': 0 };

    const allOps: LwwOp[] = [];
    for (let i = 0; i < 1000; i++) {
      const actor = pick(rand, actors);
      clocks[actor] += 1;
      allOps.push({
        actor,
        clock: clocks[actor],
        nodeId: pick(rand, nodeIds),
        field: pick(rand, fields),
        value: randomValue(rand),
      });
    }

    // Partition the 1000 ops across 3 replicas (each replica originates a subset).
    const partitions: LwwOp[][] = [[], [], []];
    for (let i = 0; i < allOps.length; i++) {
      partitions[i % 3].push(allOps[i]);
    }

    // Each replica applies only its local partition.
    const replicas: LwwState[] = [createState(), createState(), createState()];
    for (let r = 0; r < 3; r++) {
      for (const op of partitions[r]) {
        replicas[r] = applyOp(replicas[r], op);
      }
    }

    // Full merge in several orders -> identical converged state.
    const merged012 = mergeStates(mergeStates(replicas[0], replicas[1]), replicas[2]);
    const merged210 = mergeStates(mergeStates(replicas[2], replicas[1]), replicas[0]);
    const merged102 = mergeStates(mergeStates(replicas[1], replicas[0]), replicas[2]);
    const merged201 = mergeStates(mergeStates(replicas[2], replicas[0]), replicas[1]);

    expect(statesEqual(merged012, merged210)).toBe(true);
    expect(statesEqual(merged012, merged102)).toBe(true);
    expect(statesEqual(merged012, merged201)).toBe(true);

    // Commutative merge (pairwise).
    expect(statesEqual(mergeStates(replicas[0], replicas[1]), mergeStates(replicas[1], replicas[0]))).toBe(true);
    expect(statesEqual(mergeStates(replicas[0], replicas[2]), mergeStates(replicas[2], replicas[0]))).toBe(true);
    expect(statesEqual(mergeStates(replicas[1], replicas[2]), mergeStates(replicas[2], replicas[1]))).toBe(true);

    // mergeAll helper agrees regardless of order.
    expect(statesEqual(mergeAll([replicas[0], replicas[1], replicas[2]]), mergeAll([replicas[2], replicas[0], replicas[1]]))).toBe(true);
    expect(statesEqual(mergeAll([replicas[1], replicas[2], replicas[0]]), merged012)).toBe(true);

    // Convergence also holds when replicas apply all ops in different delivery orders.
    const deliveryOrders: number[][] = [
      [0, 1, 2],
      [1, 2, 0],
      [2, 0, 1],
    ];
    const delivered: LwwState[] = [createState(), createState(), createState()];
    for (let r = 0; r < 3; r++) {
      for (const p of deliveryOrders[r]) {
        for (const op of partitions[p]) {
          delivered[r] = applyOp(delivered[r], op);
        }
      }
    }
    expect(statesEqual(delivered[0], delivered[1])).toBe(true);
    expect(statesEqual(delivered[1], delivered[2])).toBe(true);
    expect(statesEqual(delivered[0], merged012)).toBe(true);

    // Sanity: converged state is non-empty and well-formed.
    const mergedNodeIds = Object.keys(merged012.entries);
    expect(mergedNodeIds.length).toBeGreaterThan(0);
    let registerCount = 0;
    for (const nodeId of mergedNodeIds) {
      for (const field of Object.keys(merged012.entries[nodeId])) {
        const reg = merged012.entries[nodeId][field];
        expect(typeof reg.clock).toBe('number');
        expect(typeof reg.actor).toBe('string');
        expect(reg.actor.length).toBeGreaterThan(0);
        expect('value' in reg).toBe(true);
        registerCount++;
      }
    }
    expect(registerCount).toBeGreaterThan(0);
  });
});
