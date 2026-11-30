export interface RenderQueueJob {
  /** The canvas this job renders into; a newer job for the same id supersedes it. */
  id: object;
  /** False once the canvas unmounted; a queued job is then skipped and resolved. */
  isValid?: () => boolean;
  run: (isCancelled: () => boolean) => Promise<void>;
}

/**
 * Bounded LIFO render queue: the page the user just scrolled to starts before
 * older prefetches, and at most `limit` pdf.js render tasks run at once.
 */
export function createRenderQueue(limit: number) {
  interface Entry {
    job: RenderQueueJob;
    resolve: () => void;
    cancelled: boolean;
  }

  const waiting: Entry[] = [];
  const active = new Map<object, Entry>();
  let running = 0;

  const start = (entry: Entry) => {
    running += 1;
    active.set(entry.job.id, entry);
    const finish = () => {
      running -= 1;
      if (active.get(entry.job.id) === entry) active.delete(entry.job.id);
      entry.resolve();
      drain();
    };
    try {
      void entry.job.run(() => entry.cancelled).then(finish, finish);
    } catch {
      finish();
    }
  };

  const drain = () => {
    while (running < limit && waiting.length > 0) {
      const entry = waiting.pop()!; // LIFO: newest scroll target first.
      if (entry.cancelled) {
        entry.resolve();
        continue;
      }
      if (entry.job.isValid && !entry.job.isValid()) {
        entry.resolve();
        continue;
      }
      start(entry);
    }
  };

  return {
    run(job: RenderQueueJob): Promise<void> {
      // A newer render for the same canvas supersedes queued and active work.
      const current = active.get(job.id);
      if (current) current.cancelled = true;
      for (let i = waiting.length - 1; i >= 0; i -= 1) {
        if (waiting[i].job.id === job.id) {
          const [superseded] = waiting.splice(i, 1);
          superseded.cancelled = true;
          superseded.resolve();
        }
      }
      return new Promise<void>((resolve) => {
        waiting.push({ job, resolve, cancelled: false });
        drain();
      });
    },

    /** Drop the queued job for `id` and signal the running one to stop. */
    cancel(id: object): void {
      const entry = active.get(id);
      if (entry) entry.cancelled = true;
      for (let i = waiting.length - 1; i >= 0; i -= 1) {
        if (waiting[i].job.id === id) {
          const [dropped] = waiting.splice(i, 1);
          dropped.cancelled = true;
          dropped.resolve();
        }
      }
    },
  };
}
