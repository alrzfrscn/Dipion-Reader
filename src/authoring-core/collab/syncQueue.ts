/**
 * In-memory offline sync queue for local ops.
 *
 * - Queues ops while offline.
 * - Flushes when online via an injected sender (no network/IO inside).
 * - Dedupes by op id.
 * - Tracks retry metadata per op.
 */

export type SyncOp<T = unknown> = {
  id: string;
  payload: T;
  /** Optional logical timestamp / version for caller use. */
  timestamp?: string;
};

export type RetryMeta = {
  attempts: number;
  lastAttemptAt: string | null;
  lastError: string | null;
};

export type QueueOpStatus = 'pending' | 'failed';

export type QueuedOp<T = unknown> = {
  op: SyncOp<T>;
  status: QueueOpStatus;
  enqueuedAt: string;
  retry: RetryMeta;
};

export type EnqueueResult =
  | { accepted: true; duplicate: false }
  | { accepted: false; duplicate: true; existing: QueuedOp<unknown> };

export type FlushFailure = {
  id: string;
  error: string;
  attempts: number;
};

export type FlushResult = {
  /** Op ids sent successfully in this flush, in send order. */
  flushed: string[];
  /** Ops that failed during this flush (they remain queued with retry metadata). */
  failed: FlushFailure[];
  /** True when flush was skipped because the queue is offline. */
  skippedOffline: boolean;
  /** Number of ops still queued after the flush. */
  remaining: number;
};

export type SendOp<T = unknown> = (op: SyncOp<T>) => Promise<void>;

export type SyncQueueOptions = {
  /** Initial online state. Defaults to false (offline-first). */
  online?: boolean;
  /** Clock for deterministic timestamps. Defaults to () => new Date().toISOString(). */
  now?: () => string;
};

function defaultNow(): string {
  return new Date().toISOString();
}

function cloneValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fall back for non-cloneable values.
    }
  }
  // JSON fallback preserves plain data payloads used by sync ops.
  if (value === undefined) return value;
  const json = JSON.stringify(value);
  if (json === undefined) return value;
  return JSON.parse(json) as T;
}

function cloneRetry(retry: RetryMeta): RetryMeta {
  return { ...retry };
}

function cloneSyncOp<T>(op: SyncOp<T>): SyncOp<T> {
  const out: SyncOp<T> = {
    id: op.id,
    payload: cloneValue(op.payload),
  };
  if (op.timestamp !== undefined) out.timestamp = op.timestamp;
  return out;
}

function cloneQueuedOp<T>(entry: QueuedOp<T>): QueuedOp<T> {
  return {
    op: cloneSyncOp(entry.op),
    status: entry.status,
    enqueuedAt: entry.enqueuedAt,
    retry: cloneRetry(entry.retry),
  };
}

function normalizeError(error: unknown): string {
  if (error instanceof Error && typeof error.message === 'string' && error.message.length > 0) {
    return error.message;
  }
  if (typeof error === 'string' && error.length > 0) return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function assertValidOp<T>(op: SyncOp<T>): void {
  if (!op || typeof op !== 'object') {
    throw new Error('SyncQueue.enqueue: op must be an object');
  }
  if (typeof op.id !== 'string' || op.id.trim().length === 0) {
    throw new Error('SyncQueue.enqueue: op.id must be a non-empty string');
  }
}

/**
 * In-memory sync queue. Mutable container, but returned snapshots are cloned
 * so callers cannot mutate internal state.
 */
export class SyncQueue<T = unknown> {
  private readonly items: QueuedOp<T>[] = [];
  private readonly indexById = new Map<string, number>();
  private _online: boolean;
  private readonly now: () => string;

  constructor(options: SyncQueueOptions = {}) {
    this._online = options.online ?? false;
    this.now = options.now ?? defaultNow;
  }

  /** Whether the queue considers the transport online. */
  get online(): boolean {
    return this._online;
  }

  /** Set online/offline state. Does not auto-flush. */
  setOnline(value: boolean): void {
    this._online = value === true;
  }

  /** Number of queued ops (including failed retries awaiting flush). */
  size(): number {
    return this.items.length;
  }

  /** True when an op with this id is currently queued. */
  has(id: string): boolean {
    return this.indexById.has(id);
  }

  /**
   * Snapshot of queued ops in FIFO order.
   * Returned objects are copies.
   */
  peek(): QueuedOp<T>[] {
    return this.items.map(cloneQueuedOp);
  }

  /** Snapshot of a single queued op by id, or null if not queued. */
  get(id: string): QueuedOp<T> | null {
    const idx = this.indexById.get(id);
    if (idx === undefined) return null;
    return cloneQueuedOp(this.items[idx]);
  }

  /**
   * Enqueue an op. Dedupes by op id: if an op with the same id is already
   * queued, the existing entry is kept and the new one is not added.
   */
  enqueue(op: SyncOp<T>): EnqueueResult {
    assertValidOp(op);

    const existingIdx = this.indexById.get(op.id);
    if (existingIdx !== undefined) {
      return {
        accepted: false,
        duplicate: true,
        existing: cloneQueuedOp(this.items[existingIdx]) as QueuedOp<unknown>,
      };
    }

    const entry: QueuedOp<T> = {
      op: cloneSyncOp(op),
      status: 'pending',
      enqueuedAt: this.now(),
      retry: {
        attempts: 0,
        lastAttemptAt: null,
        lastError: null,
      },
    };

    this.indexById.set(op.id, this.items.length);
    this.items.push(entry);
    return { accepted: true, duplicate: false };
  }

  /**
   * Enqueue multiple ops in order. Duplicates (by id, including within this
   * batch and against existing queue contents) are skipped.
   */
  enqueueAll(ops: readonly SyncOp<T>[]): EnqueueResult[] {
    return ops.map((op) => this.enqueue(op));
  }

  /**
   * Flush queued ops when online.
   *
   * - If offline, returns without sending anything.
   * - Sends in FIFO order.
   * - On success, removes the op from the queue.
   * - On failure, keeps the op queued and records retry metadata.
   *
   * The sender is injected so this stays in-memory/pure (no real I/O).
   */
  async flush(send: SendOp<T>): Promise<FlushResult> {
    if (typeof send !== 'function') {
      throw new Error('SyncQueue.flush: send must be a function');
    }

    if (!this._online) {
      return {
        flushed: [],
        failed: [],
        skippedOffline: true,
        remaining: this.items.length,
      };
    }

    const flushed: string[] = [];
    const failed: FlushFailure[] = [];

    // Snapshot ids to preserve FIFO intent while allowing in-place removals.
    const ids = this.items.map((entry) => entry.op.id);

    for (const id of ids) {
      const idx = this.indexById.get(id);
      if (idx === undefined) continue; // defensive; should not happen
      const entry = this.items[idx];

      try {
        await send(cloneSyncOp(entry.op));
        // Remove on success.
        this.removeByIndex(idx);
        flushed.push(id);
      } catch (err) {
        const attemptAt = this.now();
        entry.retry.attempts += 1;
        entry.retry.lastAttemptAt = attemptAt;
        entry.retry.lastError = normalizeError(err);
        entry.status = 'failed';
        failed.push({
          id,
          error: entry.retry.lastError,
          attempts: entry.retry.attempts,
        });
      }
    }

    return {
      flushed,
      failed,
      skippedOffline: false,
      remaining: this.items.length,
    };
  }

  /** Remove all queued ops. */
  clear(): void {
    this.items.length = 0;
    this.indexById.clear();
  }

  /**
   * Remove a specific op by id. Returns true if it was present.
   * Useful when a caller resolves an op out-of-band.
   */
  remove(id: string): boolean {
    const idx = this.indexById.get(id);
    if (idx === undefined) return false;
    this.removeByIndex(idx);
    return true;
  }

  private removeByIndex(idx: number): void {
    this.items.splice(idx, 1);
    this.rebuildIndex();
  }

  private rebuildIndex(): void {
    this.indexById.clear();
    for (let i = 0; i < this.items.length; i++) {
      this.indexById.set(this.items[i].op.id, i);
    }
  }
}

/** Convenience factory for a typed in-memory sync queue. */
export function createSyncQueue<T = unknown>(options: SyncQueueOptions = {}): SyncQueue<T> {
  return new SyncQueue<T>(options);
}
