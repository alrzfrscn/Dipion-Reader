import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportAssets } from "./pdfAssets";
import type { PdfExportInput } from "./pdfEngine";

const assets: ExportAssets = { stampUrls: {}, stampBytes: {}, formulaBytes: {}, textBytes: {} };

class FakeWorker {
  static last: FakeWorker | undefined;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  posted: { request: { input: PdfExportInput; bytes: Uint8Array }; transfer: Transferable[] } | undefined;

  constructor() {
    FakeWorker.last = this;
  }

  postMessage(request: { input?: PdfExportInput; bytes?: Uint8Array }, transfer: Transferable[]): void {
    this.posted = { request: request as { input: PdfExportInput; bytes: Uint8Array }, transfer };
    queueMicrotask(() => {
      this.onmessage?.({
        data: {
          id: 1,
          ok: true,
          kind: request.input ? "export" : "strip",
          sidecar: null,
          bytes: new Uint8Array([1, 2, 3]),
        },
      } as MessageEvent);
    });
  }

  terminate(): void {
    this.terminated = true;
  }
}

const input = (sourceBytes: Uint8Array, transferSource = false): PdfExportInput => ({
  title: "Test",
  pages: [],
  mode: "flattened",
  sourceBytes,
  ...(transferSource ? { transferSource: true } : {}),
});

describe("PDF worker client", () => {
  beforeEach(() => {
    vi.resetModules();
    FakeWorker.last = undefined;
    vi.stubGlobal("Worker", FakeWorker);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("sends a copy of the live tab bytes", async () => {
    const { exportInWorker } = await import("./pdfWorkerClient");
    const source = new TextEncoder().encode("%PDF-source");
    const result = await exportInWorker(input(source), assets);

    expect(result).toEqual(new Uint8Array([1, 2, 3]));
    const sent = FakeWorker.last!.posted!.request.input.sourceBytes!;
    expect(sent).not.toBe(source);
    expect(sent.buffer).not.toBe(source.buffer);
    expect(FakeWorker.last!.posted!.transfer).toContain(sent.buffer);
  });

  it("may take ownership of ephemeral native bytes", async () => {
    const { exportInWorker } = await import("./pdfWorkerClient");
    const source = new TextEncoder().encode("%PDF-native");
    await exportInWorker(input(source, true), assets);

    const sent = FakeWorker.last!.posted!.request.input.sourceBytes!;
    expect(sent.buffer).toBe(source.buffer);
  });

  it("reports a worker that never started as safe to retry", async () => {
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("blocked by policy");
        }
      },
    );
    const { exportInWorker } = await import("./pdfWorkerClient");
    await expect(exportInWorker(input(new Uint8Array([37, 80, 68, 70])), assets)).rejects.toMatchObject({
      transferred: false,
    });
  });

  it("strips a copy so the caller keeps its bytes", async () => {    const { stripInWorker } = await import("./pdfWorkerClient");
    const source = new TextEncoder().encode("%PDF-sidecar");
    const result = await stripInWorker(source);

    expect(result.sidecar).toBeNull();
    expect(FakeWorker.last!.posted!.request.bytes).not.toBe(source);
    expect(FakeWorker.last!.posted!.request.bytes.buffer).not.toBe(source.buffer);
  });

  it("terminates an idle worker after the last job", async () => {
    vi.useFakeTimers();
    const { exportInWorker } = await import("./pdfWorkerClient");
    await exportInWorker(input(new Uint8Array([37, 80, 68, 70])), assets);
    const worker = FakeWorker.last!;

    vi.advanceTimersByTime(19_999);
    expect(worker.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(worker.terminated).toBe(true);
  });
});
