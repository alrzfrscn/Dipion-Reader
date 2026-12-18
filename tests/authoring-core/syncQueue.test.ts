import { describe, expect, it } from 'vitest';
import {
  createSyncQueue,
  SyncQueue,
  type SyncOp,
} from '../../src/authoring-core/collab/syncQueue';

function op(id: string, payload: unknown = { id }): SyncOp {
  return { id, payload };
}

describe('SyncQueue (offline sync queue)', () => {
  it('queues local ops while offline and exposes FIFO snapshots', () => {
    let tick = 0;
    const q = new SyncQueue<{ n: number }>({
      online: false,
      now: () => `2026-01-01T00:00:0${++tick}.000Z`,
    });

    expect(q.online).toBe(false);
    expect(q.size()).toBe(0);

    const r1 = q.enqueue({ id: 'op-1', payload: { n: 1 } });
    const r2 = q.enqueue({ id: 'op-2', payload: { n: 2 } });

    expect(r1).toEqual({ accepted: true, duplicate: false });
    expect(r2).toEqual({ accepted: true, duplicate: false });
    expect(q.size()).toBe(2);
    expect(q.has('op-1')).toBe(true);
    expect(q.has('op-2')).toBe(true);

    const snapshot = q.peek();
    expect(snapshot.map((e) => e.op.id)).toEqual(['op-1', 'op-2']);
    expect(snapshot[0]).toMatchObject({
      status: 'pending',
      enqueuedAt: '2026-01-01T00:00:01.000Z',
      retry: { attempts: 0, lastAttemptAt: null, lastError: null },
    });
    expect(snapshot[1].enqueuedAt).toBe('2026-01-01T00:00:02.000Z');

    // Snapshot is isolated from internal state.
    snapshot[0].op.payload.n = 999;
    snapshot[0].retry.attempts = 99;
    expect(q.peek()[0].op.payload.n).toBe(1);
    expect(q.peek()[0].retry.attempts).toBe(0);
  });

  it('dedupes by op id (existing queued op is kept)', () => {
    const q = createSyncQueue<string>({ online: false, now: () => 't1' });

    const first = q.enqueue({ id: 'same', payload: 'first' });
    const dup = q.enqueue({ id: 'same', payload: 'second' });

    expect(first).toEqual({ accepted: true, duplicate: false });
    expect(dup.accepted).toBe(false);
    expect(dup).toMatchObject({ accepted: false, duplicate: true });
    if (dup.accepted === false) {
      expect(dup.existing.op.payload).toBe('first');
    }

    expect(q.size()).toBe(1);
    expect(q.peek()[0].op.payload).toBe('first');

    // Batch enqueue also dedupes within batch and against existing.
    const results = q.enqueueAll([op('same', 'x'), op('b', 1), op('b', 2), op('c', 3)]);
    expect(results.map((r) => r.accepted)).toEqual([false, true, false, true]);
    expect(q.peek().map((e) => e.op.id)).toEqual(['same', 'b', 'c']);
  });

  it('does not flush while offline, then flushes when online', async () => {
    const q = createSyncQueue<number>({ online: false, now: () => 't' });
    q.enqueueAll([op('a', 1), op('b', 2)]);

    const sent: string[] = [];
    const sender = async (o: SyncOp<number>) => {
      sent.push(o.id);
    };

    const offlineResult = await q.flush(sender);
    expect(offlineResult).toEqual({
      flushed: [],
      failed: [],
      skippedOffline: true,
      remaining: 2,
    });
    expect(sent).toEqual([]);
    expect(q.size()).toBe(2);

    q.setOnline(true);
    expect(q.online).toBe(true);

    const onlineResult = await q.flush(sender);
    expect(onlineResult).toEqual({
      flushed: ['a', 'b'],
      failed: [],
      skippedOffline: false,
      remaining: 0,
    });
    expect(sent).toEqual(['a', 'b']);
    expect(q.size()).toBe(0);
    expect(q.peek()).toEqual([]);
  });

  it('records retry metadata on failure and keeps failed ops queued', async () => {
    let tick = 0;
    const q = new SyncQueue<number>({
      online: true,
      now: () => `2026-03-01T00:00:0${++tick}.000Z`,
    });
    q.enqueueAll([op('ok-1', 1), op('bad', 2), op('ok-2', 3)]);

    const sent: string[] = [];
    const result = await q.flush(async (o) => {
      sent.push(o.id);
      if (o.id === 'bad') throw new Error('network down');
    });

    // Successful ops are removed; failed op remains.
    expect(sent).toEqual(['ok-1', 'bad', 'ok-2']);
    expect(result.flushed).toEqual(['ok-1', 'ok-2']);
    expect(result.failed).toEqual([{ id: 'bad', error: 'network down', attempts: 1 }]);
    expect(result.skippedOffline).toBe(false);
    expect(result.remaining).toBe(1);

    const remaining = q.peek();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].op.id).toBe('bad');
    expect(remaining[0].status).toBe('failed');
    expect(remaining[0].retry).toEqual({
      attempts: 1,
      // now() calls: 3 enqueues + 1 failure = tick 4
      lastAttemptAt: '2026-03-01T00:00:04.000Z',
      lastError: 'network down',
    });

    // A second flush retries the failed op; it fails again and metadata accumulates.
    const result2 = await q.flush(async () => {
      throw 'timeout';
    });
    expect(result2.flushed).toEqual([]);
    expect(result2.failed).toEqual([{ id: 'bad', error: 'timeout', attempts: 2 }]);
    expect(q.get('bad')?.retry).toEqual({
      attempts: 2,
      lastAttemptAt: '2026-03-01T00:00:05.000Z',
      lastError: 'timeout',
    });
  });

  it('retries a previously failed op successfully on a later flush', async () => {
    let tick = 0;
    const q = new SyncQueue<number>({ online: true, now: () => `t${++tick}` });
    q.enqueue(op('retry-me', 42));

    const first = await q.flush(async () => {
      throw new Error('temporary');
    });
    expect(first.failed).toHaveLength(1);
    expect(q.size()).toBe(1);
    expect(q.get('retry-me')?.retry.attempts).toBe(1);

    const sent: number[] = [];
    const second = await q.flush(async (o) => {
      sent.push(o.payload);
    });

    expect(second).toEqual({
      flushed: ['retry-me'],
      failed: [],
      skippedOffline: false,
      remaining: 0,
    });
    expect(sent).toEqual([42]);
    expect(q.has('retry-me')).toBe(false);
    expect(q.size()).toBe(0);
  });

  it('supports remove/clear and validates input', async () => {
    const q = new SyncQueue<unknown>({ online: true });
    q.enqueueAll([op('a'), op('b'), op('c')]);

    expect(q.remove('b')).toBe(true);
    expect(q.remove('b')).toBe(false);
    expect(q.peek().map((e) => e.op.id)).toEqual(['a', 'c']);

    q.clear();
    expect(q.size()).toBe(0);
    expect(q.peek()).toEqual([]);

    expect(() => q.enqueue({ id: '', payload: 1 })).toThrow(/non-empty string/);
    await expect(q.flush(null as unknown as () => Promise<void>)).rejects.toThrow(/function/);
  });
});
