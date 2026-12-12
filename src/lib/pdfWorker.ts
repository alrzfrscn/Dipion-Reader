import { exportPdfWithReport, loadAndStripSidecarCore } from "./pdfEngine";
import { exactArrayBuffer, type WorkerRequest, type WorkerResponse } from "./pdfWorkerProtocol";

/**
 * Runs pdf-lib work off the UI thread. Only plain data crosses the boundary:
 * the main thread precomputes every canvas/KaTeX asset an export needs.
 */
const context = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void;
};

context.onmessage = (event) => {
  void handle(event.data);
};

async function handle(request: WorkerRequest): Promise<void> {
  try {
    if (request.kind === "export") {
      const result = await exportPdfWithReport(request.input, request.assets);
      const buffer = exactArrayBuffer(result.bytes);
      context.postMessage(
        { id: request.id, ok: true, kind: "export", bytes: new Uint8Array(buffer), droppedCount: result.droppedCount },
        [buffer],
      );
    } else {
      const result = await loadAndStripSidecarCore(request.bytes);
      const buffer = exactArrayBuffer(result.bytes);
      context.postMessage(
        { id: request.id, ok: true, kind: "strip", sidecar: result.sidecar, bytes: new Uint8Array(buffer) },
        [buffer],
      );
    }
  } catch (error) {
    context.postMessage({
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : "PDF worker failed",
    });
  }
}
