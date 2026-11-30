import { describe, expect, it } from "vitest";
import { createRenderQueue } from "./renderQueue";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createRenderQueue", () => {
  it("runs at most the limit and starts the newest queued job first", async () => {
    const queue = createRenderQueue(2);
    const started: string[] = [];
    const gates = new Map<string, () => void>();
    const enqueue = (name: string) =>
      queue.run({
        id: {},
        run: () =>
          new Promise<void>((resolve) => {
            started.push(name);
            gates.set(name, resolve);
          }),
      });

    const first = enqueue("a");
    const second = enqueue("b");
    const third = enqueue("c");
    const fourth = enqueue("d");

    expect(started).toEqual(["a", "b"]);

    gates.get("b")?.();
    await flush();
    expect(started).toEqual(["a", "b", "d"]);

    gates.get("d")?.();
    await flush();
    expect(started).toEqual(["a", "b", "d", "c"]);

    gates.get("a")?.();
    gates.get("c")?.();
    await Promise.all([first, second, third, fourth]);
  });

  it("skips and resolves a queued job whose canvas unmounted", async () => {
    const queue = createRenderQueue(1);
    let release!: () => void;
    let connected = true;
    const ran: string[] = [];

    const blocker = queue.run({
      id: {},
      run: () => new Promise<void>((resolve) => (release = resolve)),
    });
    const gone = queue.run({
      id: {},
      isValid: () => connected,
      run: async () => {
        ran.push("gone");
      },
    });
    connected = false;

    release();
    await blocker;
    await gone;

    expect(ran).toEqual([]);
  });

  it("cancels a queued job and flags the running one for the same canvas", async () => {
    const queue = createRenderQueue(1);
    const canvas = {};
    let runningCancelled = false;
    let release!: () => void;
    const ran: string[] = [];

    const running = queue.run({
      id: canvas,
      run: async (isCancelled) => {
        await new Promise<void>((resolve) => (release = resolve));
        runningCancelled = isCancelled();
      },
    });
    const queued = queue.run({
      id: canvas,
      run: async () => {
        ran.push("queued");
      },
    });

    queue.cancel(canvas);
    await queued;
    release();
    await running;

    expect(ran).toEqual([]);
    expect(runningCancelled).toBe(true);
  });
});
