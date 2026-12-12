import type { ExportAssets } from "./pdfAssets";
import type { PdfExportInput, SerializedDocument } from "./pdfEngine";

export type WorkerRequest =
  | { id: number; kind: "export"; input: PdfExportInput; assets: ExportAssets }
  | { id: number; kind: "strip"; bytes: Uint8Array };

export type WorkerResponse =
  | { id: number; ok: true; kind: "export"; bytes: Uint8Array; droppedCount?: number }
  | { id: number; ok: true; kind: "strip"; sidecar: SerializedDocument | null; bytes: Uint8Array }
  | { id: number; ok: false; error: string };

/** Returns the exact ArrayBuffer to transfer, copying only a partial view. */
export function exactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) return bytes.buffer as ArrayBuffer;
  return bytes.slice().buffer as ArrayBuffer;
}
