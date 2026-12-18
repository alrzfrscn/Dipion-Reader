import { describe, expect, it, vi } from "vitest";

const { getDocument } = vi.hoisted(() => ({ getDocument: vi.fn() }));

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument,
}));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: "worker.js" }));

import {
  inspectPdf,
  markPdfScrollActivity,
  releasePdfDocument,
  renderPdfPage,
  setPdfPageSizeHook,
} from "./pdfEngine";

function makePage(width = 595.28, height = 841.89) {
  return {
    getViewport: ({ scale }: { scale: number }) => ({ width: width * scale, height: height * scale }),
    cleanup: vi.fn(),
  };
}

function makeDoc(numPages: number, page = makePage()) {
  return {
    numPages,
    getPage: vi.fn(async () => page),
    getOutline: vi.fn(async () => []),
    destroy: vi.fn(async () => {}),
  };
}

describe("inspectPdf", () => {
  it("reads only page 1 and fills every page with its size", async () => {
    const url = "blob:inspect-lazy";
    const page = makePage();
    const doc = makeDoc(3, page);
    getDocument.mockReturnValue({ promise: Promise.resolve(doc) });

    const info = await inspectPdf(url);

    expect(doc.getPage).toHaveBeenCalledTimes(1);
    expect(doc.getPage).toHaveBeenCalledWith(1);
    expect(page.cleanup).toHaveBeenCalledTimes(1);
    expect(info.pages).toHaveLength(3);
    for (const size of info.pages) {
      expect(size.widthMm).toBeCloseTo(210, 1);
      expect(size.heightMm).toBeCloseTo(297, 1);
    }
    expect(doc.getOutline).toHaveBeenCalledTimes(1);
    releasePdfDocument(url);
  });

  it("caps worker canvas memory", async () => {
    const url = "blob:inspect-options";
    const doc = makeDoc(1);
    getDocument.mockReturnValue({ promise: Promise.resolve(doc) });

    await inspectPdf(url);

    expect(getDocument).toHaveBeenCalledWith(
      expect.objectContaining({ url, canvasMaxAreaInBytes: 16_000_000 }),
    );
    releasePdfDocument(url);
  });

  it("returns no pages for an empty document", async () => {
    const url = "blob:inspect-empty";
    const doc = makeDoc(0);
    getDocument.mockReturnValue({ promise: Promise.resolve(doc) });

    const info = await inspectPdf(url);

    expect(info).toEqual({ pages: [], bookmarks: [] });
    expect(doc.getPage).not.toHaveBeenCalled();
    releasePdfDocument(url);
  });
});

function renderablePage(width = 595.28, height = 841.89) {
  return {
    getViewport: ({ scale }: { scale: number }) => ({ width: width * scale, height: height * scale }),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    cleanup: vi.fn(),
  };
}

function fakeCanvas() {
  return {
    width: 0,
    height: 0,
    isConnected: false,
    getContext: () => ({ drawImage: vi.fn(), fillRect: vi.fn() }),
  } as unknown as HTMLCanvasElement;
}

describe("mid-scroll cleanup checkpoint", () => {
  it("reports the real size of a page loaded after page 1", async () => {
    const url = "blob:size-hook";
    const page = renderablePage(419.53, 595.28);
    const doc = {
      numPages: 5,
      getPage: vi.fn(async () => page),
      getOutline: vi.fn(async () => []),
      cleanup: vi.fn(async () => {}),
      destroy: vi.fn(async () => {}),
    };
    getDocument.mockReturnValue({ promise: Promise.resolve(doc) });
    const hook = vi.fn();
    setPdfPageSizeHook(hook);

    await renderPdfPage(url, 2, fakeCanvas(), 100, 140, 1);

    const [calledUrl, pageNumber, widthMm, heightMm] = hook.mock.calls[0];
    expect(calledUrl).toBe(url);
    expect(pageNumber).toBe(2);
    expect(widthMm).toBeCloseTo(148, 1);
    expect(heightMm).toBeCloseTo(210, 1);
    setPdfPageSizeHook(null);
    releasePdfDocument(url);
  });

  it("purges once ten pages have painted while scrolling, then starts over", async () => {
    const url = "blob:force-cleanup";
    const page = renderablePage();
    const doc = {
      numPages: 30,
      getPage: vi.fn(async () => page),
      getOutline: vi.fn(async () => []),
      cleanup: vi.fn(async () => {}),
      destroy: vi.fn(async () => {}),
    };
    getDocument.mockReturnValue({ promise: Promise.resolve(doc) });

    for (let pageNumber = 1; pageNumber <= 9; pageNumber += 1) {
      markPdfScrollActivity(url);
      await renderPdfPage(url, pageNumber, fakeCanvas(), 100, 140, 1);
    }
    await Promise.resolve();
    expect(doc.cleanup).not.toHaveBeenCalled();

    markPdfScrollActivity(url);
    await renderPdfPage(url, 10, fakeCanvas(), 100, 140, 1);
    await Promise.resolve();
    await Promise.resolve();
    expect(doc.cleanup).toHaveBeenCalledTimes(1);
    expect(doc.cleanup).toHaveBeenCalledWith(true);

    // The counter reset: the next painted page must not purge again.
    markPdfScrollActivity(url);
    await renderPdfPage(url, 11, fakeCanvas(), 100, 140, 1);
    await Promise.resolve();
    expect(doc.cleanup).toHaveBeenCalledTimes(1);
    releasePdfDocument(url);
  });
});
