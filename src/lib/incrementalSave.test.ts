import { afterEach, describe, expect, it, vi } from "vitest";

const { exportPdfMock } = vi.hoisted(() => ({ exportPdfMock: vi.fn() }));

vi.mock("./pdfEngine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pdfEngine")>();
  return { ...actual, exportPdf: exportPdfMock };
});

import { decodeSidecar } from "./pdfEngine";
import { canSaveIncrementally, saveIncrementally } from "./incrementalSave";
import type { DocumentPage, DocumentTab } from "./types";

const pen = {
  id: "pen-1",
  type: "pen" as const,
  points: [
    [10, 10, 0.5],
    [20, 20, 0.5],
  ] as [number, number, number][],
  color: "#000000",
  thicknessMm: 1,
  opacity: 1,
  sensitivity: false,
  smoothed: true,
};

function page(index: number, annotations: DocumentPage["annotations"] = []): DocumentPage {
  return {
    id: `page-${index}`,
    templateId: "paper-000",
    rotation: 0,
    annotations,
    pdf: { url: "pmpdf://file-1", pageNumber: index, widthMm: 210, heightMm: 297 },
  };
}

function tab(pages: DocumentPage[]): DocumentTab {
  return {
    id: "doc-1",
    title: "Book",
    templateId: "paper-000",
    landscape: false,
    pageCount: pages.length,
    pages,
    filePath: "C:\\docs\\book.pdf",
    fileId: "file-1",
    pdf: {
      url: "pmpdf://file-1",
      name: "book.pdf",
      pageCount: pages.length,
      native: true,
      baseLength: 1000,
      nativePath: "C:\\docs\\book.pdf",
      bookmarks: [],
    },
  };
}

function shell() {
  const bodies: Uint8Array[] = [];
  const headers: (Record<string, string> | undefined)[] = [];
  const invoke = vi.fn(async (command: string, args?: unknown, options?: { headers?: Record<string, string> }) => {
    expect(command).toBe("save_pdf_incremental");
    bodies.push(args as Uint8Array);
    headers.push(options?.headers);
    return 1234;
  });
  vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
  return { invoke, bodies, headers };
}

afterEach(() => {
  vi.unstubAllGlobals();
  exportPdfMock.mockReset();
});

describe("incremental save gate", () => {
  it("accepts only a native editable tab that still mirrors the source", () => {
    const matching = tab([page(1), page(2)]);
    expect(canSaveIncrementally(matching, "editable", false)).toBe(true);
    expect(canSaveIncrementally(matching, "flattened", false)).toBe(false);
    expect(canSaveIncrementally(matching, "editable", true)).toBe(false);

    const reordered = tab([page(2), page(1)]);
    expect(canSaveIncrementally(reordered, "editable", false)).toBe(false);

    const paper = tab([page(1), { ...page(2), pdf: undefined }]);
    expect(canSaveIncrementally(paper, "editable", false)).toBe(false);

    // Save As elsewhere changed `filePath`, so the id points at another file.
    const savedElsewhere = tab([page(1)]);
    savedElsewhere.filePath = "C:\\docs\\copy.pdf";
    expect(canSaveIncrementally(savedElsewhere, "editable", false)).toBe(false);

    const legacy = tab([page(1)]);
    legacy.pdf!.baseLength = undefined;
    expect(canSaveIncrementally(legacy, "editable", false)).toBe(false);
  });
});

describe("saveIncrementally", () => {
  it("sends a framed manifest and only the annotated pages as an overlay", async () => {
    const { bodies, headers } = shell();
    exportPdfMock.mockResolvedValue(new Uint8Array([9, 9, 9]));
    const book = tab([page(1), { ...page(2), annotations: [pen], rotation: 90 }]);
    book.pdf!.bookmarks = [{ id: "bm-1", title: "One", pageIndex: 1, depth: 0 }];

    await saveIncrementally(book);

    expect(exportPdfMock).toHaveBeenCalledTimes(1);
    const overlayInput = exportPdfMock.mock.calls[0][0];
    expect(overlayInput.overlayOnly).toBe(true);
    expect(overlayInput.pages).toHaveLength(1);
    expect(overlayInput.pages[0].rotation).toBe(0);
    expect(overlayInput.pages[0].annotations).toHaveLength(1);

    expect(headers[0]).toEqual({ "x-file-id": "file-1" });
    const body = bodies[0];
    const manifestLength = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0, true);
    const manifest = JSON.parse(new TextDecoder().decode(body.subarray(4, 4 + manifestLength)));
    expect(body.subarray(4 + manifestLength)).toEqual(new Uint8Array([9, 9, 9]));

    expect(manifest.baseByteLength).toBe(1000);
    expect(manifest.basePageCount).toBe(2);
    expect(manifest.pages).toEqual([
      {
        pageIndex: 1,
        overlayIndex: 0,
        rotation: 90,
        cropBox: null,
        widthMm: 210,
        heightMm: 297,
      },
    ]);
    expect(manifest.bookmarks).toEqual([{ title: "One", pageIndex: 1, depth: 0 }]);

    const sidecar = decodeSidecar(manifest.sidecar);
    expect(sidecar?.baseByteLength).toBe(1000);
    expect(sidecar?.pages).toHaveLength(2);
    expect(sidecar?.pages[1].pdfPageIndex).toBe(2);
    expect(sidecar?.pages[1].rotation).toBe(90);
    expect(sidecar?.pages[1].annotations).toHaveLength(1);
  });

  it("writes only a sidecar when no page changed", async () => {
    const { bodies } = shell();
    await saveIncrementally(tab([page(1), page(2)]));

    expect(exportPdfMock).not.toHaveBeenCalled();
    const body = bodies[0];
    const manifestLength = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0, true);
    const manifest = JSON.parse(new TextDecoder().decode(body.subarray(4, 4 + manifestLength)));
    expect(manifest.pages).toEqual([]);
    expect(body.byteLength).toBe(4 + manifestLength);
  });

  it("propagates a failure so the caller can fall back", async () => {
    vi.stubGlobal("window", {
      __TAURI_INTERNALS__: {
        invoke: vi.fn(async () => {
          throw new Error("base changed");
        }),
      },
    });

    await expect(saveIncrementally(tab([page(1)]))).rejects.toThrow("base changed");
  });
});
