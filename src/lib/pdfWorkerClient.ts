import type { ExportAssets } from "./pdfAssets";
import type { PdfExportInput, SerializedDocument } from "./pdfEngine";
import { exactArrayBuffer, type WorkerRequest, type WorkerResponse } from "./pdfWorkerProtocol";

/** Keep the worker warm across a save, then release its pdf-lib heap. */
const IDLE_MS = 20_000;

interface Pending {
  resolve: (response: WorkerResponse) => void;
  reject: (error: Error) => void;
}

/** A failed worker job; `transferred` tells the caller whether a retry is safe. */
export class WorkerJobError extends Error {
  readonly transferred: boolean;

  constructor(message: string, transferred: boolean) {
    super(message);
    this.name = "WorkerJobError";
    this.transferred = transferred;
  }
}

let worker: Worker | null = null;
let nextId = 1;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
const pending = new Map<number, Pending>();

function stopWorker(error?: WorkerJobError): void {
  const current = worker;
  worker = null;
  if (idleTimer !== undefined) {
    clearTimeout(idleTimer);
    idleTimer = undefined;
  }
  current?.terminate();
  if (error) {
    for (const job of pending.values()) job.reject(error);
    pending.clear();
  }
}

function scheduleIdle(): void {
  if (pending.size > 0) return;
  if (idleTimer !== undefined) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = undefined;
    if (pending.size === 0) stopWorker();
  }, IDLE_MS);
}

function ensureWorker(): Worker | null {
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./pdfWorker.ts", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const response = event.data;
    const job = pending.get(response.id);
    if (!job) return;
    pending.delete(response.id);
    job.resolve(response);
    scheduleIdle();
  };
  worker.onerror = () => stopWorker(new WorkerJobError("PDF worker failed", true));
  return worker;
}

function run(request: WorkerRequest, transfer: Transferable[]): Promise<WorkerResponse> {
  const target = ensureWorker();
  if (!target) return Promise.reject(new WorkerJobError("PDF worker unavailable", false));
  if (idleTimer !== undefined) {
    clearTimeout(idleTimer);
    idleTimer = undefined;
  }
  return new Promise((resolve, reject) => {
    pending.set(request.id, { resolve, reject });
    try {
      target.postMessage(request, transfer);
    } catch (error) {
      pending.delete(request.id);
      scheduleIdle();
      reject(new WorkerJobError(error instanceof Error ? error.message : "PDF worker failed", true));
    }
  });
}

/**
 * Copies the live tab's source bytes before transferring; only an ephemeral
 * native read may hand over its own buffer (`transferSource`).
 * `onDropped` is a function and cannot cross postMessage, so it is stripped
 * here and reported by the caller from `droppedCount`.
 */
export async function exportInWorkerDetailed(
  input: PdfExportInput,
  assets: ExportAssets,
): Promise<{ bytes: Uint8Array; droppedCount: number }> {
  const { onDropped: _stripped, ...restInput } = input;
  const source = input.sourceBytes ? (input.transferSource ? input.sourceBytes : input.sourceBytes.slice()) : undefined;
  const buffers = new Set<ArrayBuffer>();
  const transfer: Transferable[] = [];
  const add = (bytes: Uint8Array | undefined) => {
    if (!bytes) return;
    const buffer = exactArrayBuffer(bytes);
    if (buffers.has(buffer)) return;
    buffers.add(buffer);
    transfer.push(buffer);
  };

  add(source);
  for (const bytes of Object.values(assets.stampBytes)) add(bytes);
  for (const bytes of Object.values(assets.formulaBytes)) add(bytes);
  for (const bytes of Object.values(assets.textBytes)) add(bytes);

  const response = await run(
    { id: nextId++, kind: "export", input: { ...restInput, sourceBytes: source }, assets },
    transfer,
  );
  if (!response.ok) throw new WorkerJobError(response.error, true);
  if (response.kind !== "export") throw new WorkerJobError("PDF worker returned the wrong result", true);
  return { bytes: response.bytes, droppedCount: response.droppedCount ?? 0 };
}

export async function exportInWorker(input: PdfExportInput, assets: ExportAssets): Promise<Uint8Array> {
  return (await exportInWorkerDetailed(input, assets)).bytes;
}

/** The caller's bytes stay alive, so this transfers a copy to the worker. */
export async function stripInWorker(
  bytes: Uint8Array,
): Promise<{ sidecar: SerializedDocument | null; bytes: Uint8Array }> {
  const copy = bytes.slice();
  const response = await run({ id: nextId++, kind: "strip", bytes: copy }, [copy.buffer]);
  if (!response.ok) throw new WorkerJobError(response.error, true);
  if (response.kind !== "strip") throw new WorkerJobError("PDF worker returned the wrong result", true);
  return { sidecar: response.sidecar, bytes: response.bytes };
}
