import { describe, expect, it, vi } from "vitest";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  PDFString,
  StandardFonts,
  degrees,
  type PDFObject,
} from "pdf-lib";
import {
  LEGACY_SIDECAR_KEY,
  SIDECAR_KEY,
  classifyPdfPasswordError,
  combinePdfs,
  decodeSidecar,
  displayRectToUser,
  encodeSidecar,
  exportInputFromTab,
  exportPdf,
  exportPdfWithReport,
  extractRawSidecar,
  hasSidecarMarker,
  loadAndStripSidecar,
  loadAndStripSidecarCore,
  loadSidecar,
  mergeSidecarPages,
  sourcePageMatrix,
  stripBakedInkStreams,
  type PdfExportInput,
} from "./pdfEngine";
import type {
  FormulaAnnotation,
  MarkerAnnotation,
  PenAnnotation,
  ShapeAnnotation,
  StampAnnotation,
  TextAnnotation,
} from "./annotationTypes";
import { buildMeasureAnnotations } from "./measure";
import type { DocumentPage, DocumentTab } from "./types";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const rectangle: ShapeAnnotation = {
  id: "shape-1",
  type: "shape",
  shapeType: "rectangle",
  start: [20, 30],
  end: [80, 60],
  points: [],
  strokeColor: "#0a84ff",
  fillColor: "#ffffff",
  fillTransparent: false,
  lineWidthMm: 0.6,
  lineStyle: "dash",
  opacity: 1,
  arrowHead: 0,
  arrowTail: 0,
  dimensionUnit: "mm",
  dimensionScale: 1,
};

const stamp: StampAnnotation = {
  id: "stamp-1",
  type: "stamp",
  stampId: "test",
  imageUrl: PNG,
  xMm: 100,
  yMm: 120,
  widthMm: 10,
  heightMm: 10,
  rotation: 0,
  flipH: false,
  flipV: false,
  opacity: 1,
};

const text: TextAnnotation = {
  id: "text-1",
  type: "text",
  xMm: 20,
  yMm: 30,
  widthMm: 60,
  heightMm: 16,
  text: "Round trip",
  fontFamily: "Helvetica",
  fontSizePt: 12,
  textColor: "#101114",
  bold: true,
  italic: false,
  underline: true,
  strikeOut: false,
  align: "left",
  script: "normal",
  boxFillColor: "#ffffff",
  boxFillTransparent: true,
  frameType: 1,
  frameColor: "#0a84ff",
  lineWidthMm: 0.4,
  autoFit: false,
  rotation: 0,
  opacity: 1,
};

const formula: FormulaAnnotation = {
  id: "formula-1",
  type: "formula",
  latex: "E = mc^2",
  xMm: 100,
  yMm: 40,
  widthMm: 40,
  heightMm: 20,
  color: "#0a84ff",
  fontSizePt: 14,
  fillColor: "#ffffff",
  fillTransparent: true,
  rotation: 0,
  opacity: 1,
};

function input(mode: "editable" | "flattened"): PdfExportInput {
  return {
    title: "Round trip",
    mode,
    pages: [
      {
        templateId: "paper-000",
        landscape: false,
        rotation: 0,
        widthMm: 210,
        heightMm: 297,
        annotations: [rectangle, stamp],
      },
    ],
  };
}

/** `/Contents` entries in file order: a single ref or an array. */
function contentsOf(pdf: PDFDocument, index: number): PDFObject[] {
  const node = pdf.getPage(index).node;
  // `Contents()` resolves an indirect `/Contents N 0 R` array, which `get` does not.
  const entry = node.Contents();
  if (entry instanceof PDFArray) return Array.from({ length: entry.size() }, (_, at) => entry.get(at));
  const stored = node.get(PDFName.of("Contents"));
  return stored ? [stored] : [];
}

/** The operator text of a content stream, deflated by pdf-lib on save. */
async function decodeStream(pdf: PDFDocument, ref: PDFObject): Promise<string> {
  const stream = pdf.context.lookup(ref) as unknown as { asUint8Array: () => Uint8Array };
  const bytes = stream.asUint8Array();
  return new Response(new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream("deflate"))).text();
}

/** Every `/Contents` stream of a page, decoded and joined. */
async function decodedContents(pdf: PDFDocument, index: number): Promise<string> {
  const parts: string[] = [];
  for (const entry of contentsOf(pdf, index)) parts.push(await decodeStream(pdf, entry));
  return parts.join("\n");
}

describe("PDF engine", () => {
  it("exports a transparent annotation-only overlay with no paper or sidecar", async () => {
    const bytes = await exportPdf({
      title: "Overlay",
      mode: "flattened",
      overlayOnly: true,
      pages: [
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, annotations: [rectangle] },
      ],
    });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    const size = pdf.getPage(0).getSize();
    expect(size.width).toBeCloseTo(210 * (72 / 25.4));
    expect(size.height).toBeCloseTo(297 * (72 / 25.4));
    // An opaque paper sheet would hide the source page the overlay is drawn over.
    expect(await decodedContents(pdf, 0)).not.toContain("1 1 0.973 rg");
    expect(pdf.catalog.has(PDFName.of(SIDECAR_KEY))).toBe(false);
    expect(pdf.catalog.has(PDFName.of(LEGACY_SIDECAR_KEY))).toBe(false);
    expect(pdf.catalog.has(PDFName.of("Outlines"))).toBe(false);
  });

  it("encodes and decodes the annotation sidecar", () => {
    const serialized = {
      version: 1 as const,
      title: "Round trip",
      savedAt: new Date().toISOString(),
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          annotations: [rectangle],
        },
      ],
    };
    const decoded = decodeSidecar(encodeSidecar(serialized));
    expect(decoded?.pages[0].annotations[0]).toMatchObject({ id: "shape-1", shapeType: "rectangle" });
  });

  it("drops a remote stamp image URL from the sidecar", () => {
    const page = {
      templateId: "paper-000",
      landscape: false,
      rotation: 0 as const,
      widthMm: 210,
      heightMm: 297,
    };
    const remote = decodeSidecar(
      encodeSidecar({
        version: 2,
        title: "Remote",
        savedAt: new Date().toISOString(),
        pages: [{ ...page, annotations: [{ ...stamp, imageUrl: "https://evil.example/x.png" }] }],
      }),
    );
    const annotation = remote?.pages[0].annotations[0];
    expect(annotation).toMatchObject({ id: "stamp-1", stampId: "test" });
    expect(annotation).not.toHaveProperty("imageUrl");

    const local = decodeSidecar(
      encodeSidecar({
        version: 2,
        title: "Local",
        savedAt: new Date().toISOString(),
        pages: [{ ...page, annotations: [stamp] }],
      }),
    );
    expect(local?.pages[0].annotations[0]).toMatchObject({ imageUrl: PNG });
  });

  it("sanitises an executable colour payload from the sidecar", () => {
    const payload = '"><img src=x onerror=alert(1)>';
    const page = {
      templateId: "paper-000",
      landscape: false,
      rotation: 0 as const,
      widthMm: 210,
      heightMm: 297,
    };
    const decoded = decodeSidecar(
      encodeSidecar({
        version: 2,
        title: "XSS",
        savedAt: new Date().toISOString(),
        pages: [{ ...page, annotations: [{ ...formula, color: payload }] }],
      }),
    );
    const annotation = decoded?.pages[0].annotations[0];
    expect(annotation).toMatchObject({ id: "formula-1", color: "#101114" });
    expect(annotation?.type === "formula" && annotation.color).not.toContain("onerror");
  });

  it("exports a vector PDF with an editable sidecar", async () => {
    const bytes = await exportPdf(input("editable"));
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    const page = pdf.getPage(0);
    expect(page.getWidth()).toBeCloseTo((210 * 72) / 25.4, 1);
    expect(page.getHeight()).toBeCloseTo((297 * 72) / 25.4, 1);

    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.pages[0].annotations).toHaveLength(2);
    expect(sidecar?.pages[0].annotations[0].id).toBe("shape-1");
  });

  it("exports a flattened PDF without a sidecar", async () => {
    const bytes = await exportPdf(input("flattened"));
    expect(await loadSidecar(bytes)).toBeNull();
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
  });

  it("mirrors flipped stamps in the flattened content", async () => {
    const flipped: StampAnnotation = { ...stamp, flipH: true, flipV: true, rotation: 30 };
    const bytes = await exportPdf({
      ...input("flattened"),
      pages: [{ ...input("flattened").pages[0], annotations: [flipped] }],
    });
    const pdf = await PDFDocument.load(bytes);
    const page = pdf.getPage(0);
    const raw = page.node.Contents() as never;
    const first = (pdf.context.lookup(raw) as unknown as { array?: unknown[] }).array?.[0] ?? raw;
    const contents = pdf.context.lookup(first as never) as unknown as { asUint8Array: () => Uint8Array };
    const decoded = new Blob([contents.asUint8Array() as unknown as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream("deflate"));
    const operators = await new Response(decoded).text();
    const scales = [...operators.matchAll(/(-?[\d.]+) 0 0 (-?[\d.]+) /g)].map((match) => [Number(match[1]), Number(match[2])]);
    expect(scales.some(([width, height]) => width < 0 && height < 0)).toBe(true);
    expect(await loadSidecar(bytes)).toBeNull();
  });

  it("flattens all four highlighter tips as one nonzero fill each", async () => {
    const tips = ["vertical", "horizontal", "squared", "ball"] as const;
    const markers: MarkerAnnotation[] = tips.map((tipStyle, index) => ({
      id: `marker-${tipStyle}`,
      type: "marker",
      points: [
        [20, 40 + index * 40, 0.5],
        [80, 40 + index * 40, 0.5],
      ],
      color: "#ffe14d",
      thicknessMm: 10,
      opacity: 0.6,
      tipStyle,
    }));
    const bytes = await exportPdf({
      title: "Highlighters",
      mode: "flattened",
      pages: [
        {
          templateId: "marker-test",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          annotations: markers,
        },
      ],
    });
    const pdf = await PDFDocument.load(bytes);
    const raw = pdf.getPage(0).node.Contents() as never;
    const first = (pdf.context.lookup(raw) as unknown as { array?: unknown[] }).array?.[0] ?? raw;
    const contents = pdf.context.lookup(first as never) as unknown as { asUint8Array: () => Uint8Array };
    const decoded = new Blob([contents.asUint8Array() as unknown as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream("deflate"));
    const lines = (await new Response(decoded).text())
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    // One `f` per marker, not one per swept sub-path, so overlaps stay uniform.
    expect(lines.filter((line) => line === "f")).toHaveLength(4);
    expect(lines.filter((line) => line === "S")).toHaveLength(0);
    // Flat straight strokes subdivide minimally (2 sub-paths per marker).
    expect(lines.filter((line) => line === "h").length).toBeGreaterThan(4);
  });

  it("keeps all four highlighter tip styles in the sidecar", async () => {
    const tips = ["vertical", "horizontal", "squared", "ball"] as const;
    const annotations: MarkerAnnotation[] = tips.map((tipStyle, index) => ({
      id: `marker-${tipStyle}`,
      type: "marker",
      points: [
        [20, 40 + index * 30, 0.5],
        [80, 40 + index * 30, 0.5],
      ],
      color: "#ffe14d",
      thicknessMm: 8,
      opacity: 0.6,
      tipStyle,
    }));
    const bytes = await exportPdf({
      title: "Highlighter sidecar",
      mode: "editable",
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          annotations,
        },
      ],
    });
    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.pages[0].annotations.map((annotation) => (annotation.type === "marker" ? annotation.tipStyle : null))).toEqual(
      tips,
    );
  });

  it("bakes editable ink into one marked stream that a reopen strips", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    source.addPage([595.28, 841.89]).drawLine({ start: { x: 30, y: 30 }, end: { x: 300, y: 300 } });
    const bytes = await exportPdf({
      title: "Ink",
      mode: "editable",
      sourceBytes: await source.save(),
      pages: [
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 1, annotations: [rectangle] },
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 2, annotations: [] },
      ],
    });

    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.version).toBe(2);
    expect(sidecar?.bakedInkStream).toBe(true);
    expect(sidecar?.pages.map((page) => [page.sourceKind, page.cleanStreamCount])).toEqual([
      ["pdf", 1],
      ["pdf", 1],
    ]);

    const baked = await PDFDocument.load(bytes);
    // Original stream(s) plus pdf-lib's CTM wrappers plus the single ink stream.
    const bakedStreams = contentsOf(baked, 0);
    expect(bakedStreams.length).toBeGreaterThan(1);
    const ink = await decodeStream(baked, bakedStreams[bakedStreams.length - 1]);
    expect(ink).toContain("/PDFMasterInk BMC");
    // Real geometry and a paint operator, not an empty tagged block.
    const operators = ink.split("\n").map((line) => line.trim());
    expect(operators.some((line) => /\b[mlc]$/.test(line))).toBe(true);
    expect(operators.some((line) => /^(?:f|S|B)$/.test(line))).toBe(true);
    // A page with no annotations gets no ink stream at all.
    expect(contentsOf(baked, 1)).toHaveLength(sidecar!.pages[1].cleanStreamCount!);

    const clean = await PDFDocument.load(await stripBakedInkStreams(bytes, sidecar));
    // The original stream survives (plus pdf-lib's q/Q wrappers); only the ink goes.
    const cleanContent = await decodedContents(clean, 0);
    expect(cleanContent).not.toContain("/PDFMasterInk");
    expect(cleanContent).toContain("0 0 0 rg");
    expect(contentsOf(clean, 1)).toHaveLength(sidecar!.pages[1].cleanStreamCount!);
  });

  it("tags and strips ink on a blank (0-stream) source page", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]); // no drawing: page has no content stream at all
    const pen: PenAnnotation = {
      id: "pen-blank",
      type: "pen",
      points: [
        [10, 10, 0.5],
        [60, 10, 0.5],
        [30, 40, 0.5],
      ],
      color: "#101114",
      thicknessMm: 2,
      opacity: 1,
      sensitivity: false,
      smoothed: false,
    };
    const bytes = await exportPdf({
      title: "Blank",
      mode: "editable",
      sourceBytes: await source.save(),
      pages: [
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 1, annotations: [pen] },
      ],
    });
    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.pages[0].cleanStreamCount).toBe(0);
    const baked = await PDFDocument.load(bytes);
    const bakedStreams = contentsOf(baked, 0);
    expect(bakedStreams.length).toBeGreaterThan(0);
    const ink = await decodeStream(baked, bakedStreams[bakedStreams.length - 1]);
    expect(ink).toContain("/PDFMasterInk BMC");

    const clean = await PDFDocument.load(await stripBakedInkStreams(bytes, sidecar));
    expect(await decodedContents(clean, 0)).not.toContain("/PDFMasterInk");
    // cleanStreamCount 0: /Contents is removed wholesale, so no stroke remains.
    expect(contentsOf(clean, 0)).toHaveLength(0);
  });

  it("tags and strips ink on a single-stream source page", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    const pen: PenAnnotation = {
      id: "pen-single",
      type: "pen",
      points: [
        [10, 10, 0.5],
        [60, 10, 0.5],
        [30, 40, 0.5],
      ],
      color: "#101114",
      thicknessMm: 2,
      opacity: 1,
      sensitivity: false,
      smoothed: false,
    };
    const bytes = await exportPdf({
      title: "Single",
      mode: "editable",
      sourceBytes: await source.save(),
      pages: [
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 1, annotations: [pen] },
      ],
    });
    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.pages[0].cleanStreamCount).toBe(1);
    const baked = await PDFDocument.load(bytes);
    const bakedStreams = contentsOf(baked, 0);
    const ink = await decodeStream(baked, bakedStreams[bakedStreams.length - 1]);
    expect(ink).toContain("/PDFMasterInk BMC");

    const clean = await PDFDocument.load(await stripBakedInkStreams(bytes, sidecar));
    const cleanContent = await decodedContents(clean, 0);
    expect(cleanContent).not.toContain("/PDFMasterInk");
    // The original single stream survives untouched.
    expect(cleanContent).toContain("0 0 0 rg");
  });

  it("detects the sidecar marker in exported bytes only", async () => {
    const bytes = await exportPdf({
      title: "Marker",
      mode: "editable",
      pages: [{ templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, annotations: [] }],
    });
    expect(hasSidecarMarker(bytes)).toBe(true);
    expect(hasSidecarMarker(new TextEncoder().encode("%PDF-1.4 third-party"))).toBe(false);
  });

  it("exports a sharp-corner pen stroke as capsules under a single fill operator", async () => {
    const pen: PenAnnotation = {
      id: "pen-capsule",
      type: "pen",
      points: [
        [10, 10, 0.5],
        [60, 10, 0.5],
        [61, 11, 0.5],
        [12, 14, 0.5],
      ],
      color: "#101114",
      thicknessMm: 2,
      opacity: 0.5,
      sensitivity: false,
      smoothed: false,
    };
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    const bytes = await exportPdf({
      title: "Capsule",
      mode: "editable",
      sourceBytes: await source.save(),
      pages: [
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 1, annotations: [pen] },
      ],
    });
    const pdf = await PDFDocument.load(bytes);
    // Decode only the ink stream (last), so the source page's own fill is excluded.
    const streams = contentsOf(pdf, 0);
    const content = await decodeStream(pdf, streams[streams.length - 1]);
    expect(content).toContain("/PDFMasterInk BMC");
    const operators = content.split("\n").map((line) => line.trim());
    // Uniform opacity needs ONE nonzero fill for every capsule sub-path.
    expect(operators.filter((op) => op === "f")).toHaveLength(1);
    expect(operators.some((op) => op === "f*")).toBe(false);
    expect(operators.some((op) => /\bl$/i.test(op))).toBe(true);
  });

  it("bakes a page rotation once and restores it on reopen", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    const sourceBytes = await source.save();
    const page = {
      templateId: "paper-000",
      landscape: false,
      rotation: 90 as const,
      widthMm: 210,
      heightMm: 297,
      pdfPageIndex: 1,
      annotations: [rectangle],
    };
    const bytes = await exportPdf({ title: "Rotation", mode: "editable", sourceBytes, pages: [page] });
    expect((await PDFDocument.load(bytes)).getPage(0).getRotation().angle).toBe(90);

    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.pages[0]).toMatchObject({ rotation: 90, addedRotation: 90 });

    const cleanBytes = await stripBakedInkStreams(bytes, sidecar);
    expect((await PDFDocument.load(cleanBytes)).getPage(0).getRotation().angle).toBe(0);

    const reopened = mergeSidecarPages(
      [
        {
          id: "p",
          templateId: "paper-000",
          rotation: 0,
          annotations: [],
          pdf: { url: "blob:x", pageNumber: 1, widthMm: 210, heightMm: 297 },
        },
      ],
      sidecar,
    );
    expect(reopened[0].rotation).toBe(90);

    // Re-saving the reopened page adds its 90° to the clean 0° page, not to 180°.
    const again = await exportPdf({ title: "Rotation", mode: "editable", sourceBytes: cleanBytes, pages: [page] });
    expect((await PDFDocument.load(again)).getPage(0).getRotation().angle).toBe(90);
  });

  it("bakes a crop box and restores the uncropped source on reopen", async () => {
    const pt = 72 / 25.4;
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    const sourceBytes = await source.save();
    const page = {
      templateId: "paper-000",
      landscape: false,
      rotation: 0 as const,
      widthMm: 210,
      heightMm: 297,
      pdfPageIndex: 1,
      cropBox: { xMm: 10, yMm: 20, widthMm: 100, heightMm: 150 },
      annotations: [rectangle],
    };
    const bytes = await exportPdf({ title: "Crop", mode: "editable", sourceBytes, pages: [page] });
    const bakedCrop = (await PDFDocument.load(bytes)).getPage(0).node.CropBox()?.asRectangle();
    expect(bakedCrop?.x).toBeCloseTo(10 * pt, 5);
    expect(bakedCrop?.y).toBeCloseTo((297 - 20 - 150) * pt, 5);
    expect(bakedCrop?.width).toBeCloseTo(100 * pt, 5);
    expect(bakedCrop?.height).toBeCloseTo(150 * pt, 5);

    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.pages[0]).toMatchObject({ cropBox: page.cropBox, appliedCropBox: true });
    expect(sidecar?.pages[0].sourceCropBox).toBeUndefined();

    const clean = await PDFDocument.load(await stripBakedInkStreams(bytes, sidecar));
    expect(clean.getPage(0).node.has(PDFName.of("CropBox"))).toBe(false);

    // A source that already had an explicit CropBox gets that one back.
    const croppedSource = await PDFDocument.create();
    croppedSource.addPage([595.28, 841.89]).setCropBox(30, 40, 400, 500);
    const second = await exportPdf({
      title: "Crop",
      mode: "editable",
      sourceBytes: await croppedSource.save(),
      pages: [page],
    });
    const secondSidecar = await loadSidecar(second);
    expect(secondSidecar?.pages[0].sourceCropBox).toEqual([30, 40, 400, 500]);
    const restored = (await PDFDocument.load(await stripBakedInkStreams(second, secondSidecar)))
      .getPage(0)
      .node.CropBox()
      ?.asRectangle();
    expect(restored).toMatchObject({ x: 30, y: 40, width: 400, height: 500 });
  });

  it("maps display space back to user space for every source rotation", () => {
    const crop = { x: 30, y: 40, width: 400, height: 500 };
    expect(sourcePageMatrix(0, crop)).toEqual([1, 0, 0, 1, 30, 40]);
    expect(sourcePageMatrix(90, crop)).toEqual([0, 1, -1, 0, 430, 40]);
    expect(sourcePageMatrix(180, crop)).toEqual([-1, 0, 0, -1, 430, 540]);
    expect(sourcePageMatrix(270, crop)).toEqual([0, -1, 1, 0, 30, 540]);
    expect(sourcePageMatrix(-90, crop)).toEqual([0, -1, 1, 0, 30, 540]);
  });

  it("maps a display crop through the source rotation", () => {
    const matrix = sourcePageMatrix(90, { x: 30, y: 40, width: 400, height: 500 });
    expect(displayRectToUser(10, 20, 100, 150, matrix)).toEqual([260, 50, 150, 100]);
  });

  it("wraps annotations in the source rotation matrix and transforms the crop", async () => {
    const source = await PDFDocument.create();
    const sourcePage = source.addPage([595.28, 841.89]);
    sourcePage.setCropBox(30, 40, 400, 500);
    sourcePage.setRotation(degrees(90));
    const page = {
      templateId: "paper-000",
      landscape: false,
      rotation: 0 as const,
      widthMm: 210,
      heightMm: 297,
      pdfPageIndex: 1,
      cropBox: { xMm: 10, yMm: 20, widthMm: 100, heightMm: 80 },
      annotations: [rectangle],
    };
    const bytes = await exportPdf({
      title: "Rotated source",
      mode: "editable",
      sourceBytes: await source.save(),
      pages: [page],
    });
    const pdf = await PDFDocument.load(bytes);
    expect(await decodedContents(pdf, 0)).toContain("0 1 -1 0 430 40 cm");
    const crop = pdf.getPage(0).node.CropBox()?.asRectangle();
    expect(crop?.x).toBeCloseTo(86.69, 1);
    expect(crop?.y).toBeCloseTo(68.35, 1);
    expect(crop?.width).toBeCloseTo(226.77, 1);
    expect(crop?.height).toBeCloseTo(283.46, 1);
    expect(pdf.getPage(0).getRotation().angle).toBe(90);
  });

  it("keeps an unrotated, unshifted page's annotation stream free of a matrix", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]);
    const page = {
      templateId: "paper-000",
      landscape: false,
      rotation: 0 as const,
      widthMm: 210,
      heightMm: 297,
      pdfPageIndex: 1,
      annotations: [rectangle],
    };
    const bytes = await exportPdf({ title: "Identity", mode: "editable", sourceBytes: await source.save(), pages: [page] });
    const content = await decodedContents(await PDFDocument.load(bytes), 0);
    expect(content).not.toMatch(/\b(?:0 1 -1 0|-1 0 0 -1|0 -1 1 0)\b/);
  });

  it("does not add a content stream to an unannotated rotated page", async () => {
    const source = await PDFDocument.create();
    const sourcePage = source.addPage([595.28, 841.89]);
    sourcePage.drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    sourcePage.setRotation(degrees(90));
    const sourceBytes = await source.save();
    const bytes = await exportPdf({
      title: "Rotated empty",
      mode: "flattened",
      sourceBytes,
      pages: [
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 1, annotations: [] },
      ],
    });
    expect(contentsOf(await PDFDocument.load(bytes), 0)).toHaveLength(1);
  });

  it("keeps original page content when stripping baked ink", async () => {
    const source = await PDFDocument.create();
    const font = await source.embedFont(StandardFonts.Helvetica);
    // Raw text operators keep the phrase literal in the decoded stream, unlike
    // `drawText`, which encodes it as a hex string.
    const addTextPage = (text: string) => {
      const page = source.addPage([595.28, 841.89]);
      const fontName = page.node.newFontDictionary("Anatomy", font.ref);
      page.pushOperators(
        PDFOperator.of(PDFOperatorNames.BeginText),
        PDFOperator.of(PDFOperatorNames.SetFontAndSize, [fontName, PDFNumber.of(18)]),
        PDFOperator.of(PDFOperatorNames.SetTextMatrix, [
          PDFNumber.of(1),
          PDFNumber.of(0),
          PDFNumber.of(0),
          PDFNumber.of(1),
          PDFNumber.of(40),
          PDFNumber.of(700),
        ]),
        PDFOperator.of(PDFOperatorNames.ShowText, [PDFString.of(text)]),
        PDFOperator.of(PDFOperatorNames.EndText),
      );
      // Real PDFs often store `/Contents` as an indirect array; `node.get()` sees
      // only the ref there, which is what broke marker detection before.
      const contents = page.node.Contents();
      if (contents instanceof PDFArray) {
        page.node.set(PDFName.of("Contents"), source.context.register(contents));
      }
    };
    addTextPage("ORIGINAL ANATOMY PAGE 1");
    addTextPage("ORIGINAL ANATOMY PAGE 2");
    // Saving and reloading produces real PDFRawStreams, so drawing makes pdf-lib
    // wrap `/Contents` as [q, original, Q] before appending the ink stream.
    const sourceBytes = await source.save();

    const pages = [
      { templateId: "paper-000", landscape: false, rotation: 0 as const, widthMm: 210, heightMm: 297, pdfPageIndex: 1, annotations: [rectangle] },
      { templateId: "paper-000", landscape: false, rotation: 0 as const, widthMm: 210, heightMm: 297, pdfPageIndex: 2, annotations: [] },
    ];
    const bytes = await exportPdf({ title: "Anatomy", mode: "editable", sourceBytes, pages });

    const baked = await PDFDocument.load(bytes);
    const bakedPage1 = await decodedContents(baked, 0);
    const bakedPage2 = await decodedContents(baked, 1);
    expect(bakedPage1).toContain("ORIGINAL ANATOMY PAGE 1");
    expect(bakedPage1).toContain("/PDFMasterInk");
    expect(bakedPage2).toContain("ORIGINAL ANATOMY PAGE 2");
    expect(bakedPage2).not.toContain("/PDFMasterInk");

    const sidecar = await loadSidecar(bytes);
    const cleanBytes = await stripBakedInkStreams(bytes, sidecar);
    const stripped = await PDFDocument.load(cleanBytes);
    const strippedPage1 = await decodedContents(stripped, 0);
    const strippedPage2 = await decodedContents(stripped, 1);
    // The whole point of Phase 25: page 1 keeps its original text, not just a `q`.
    expect(strippedPage1).toContain("ORIGINAL ANATOMY PAGE 1");
    expect(strippedPage1).not.toContain("/PDFMasterInk");
    expect(strippedPage2).toContain("ORIGINAL ANATOMY PAGE 2");

    // Second full save + strip cycle from the stripped bytes.
    const second = await exportPdf({
      title: "Anatomy",
      mode: "editable",
      sourceBytes: cleanBytes,
      pages,
    });
    const twice = await PDFDocument.load(await stripBakedInkStreams(second, await loadSidecar(second)));
    const twicePage1 = await decodedContents(twice, 0);
    expect(twicePage1).toContain("ORIGINAL ANATOMY PAGE 1");
    expect(twicePage1).not.toContain("/PDFMasterInk");
    expect(await decodedContents(twice, 1)).toContain("ORIGINAL ANATOMY PAGE 2");
  });

  it("round-trips a mixed document through save, reopen, edit and re-save", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 10, y: 10, width: 80, height: 60 });
    source.addPage([595.28, 841.89]).drawLine({ start: { x: 20, y: 20 }, end: { x: 200, y: 200 } });
    const sourceBytes = await source.save();

    const pen: PenAnnotation = {
      id: "pen-1",
      type: "pen",
      points: [
        [20, 40, 0.5],
        [90, 120, 0.5],
      ],
      color: "#d61f26",
      thicknessMm: 1.2,
      opacity: 1,
      sensitivity: true,
      smoothed: true,
    };
    const marker: MarkerAnnotation = {
      id: "marker-1",
      type: "marker",
      points: [
        [30, 200, 0.5],
        [150, 210, 0.5],
      ],
      color: "#ffe14d",
      thicknessMm: 8,
      opacity: 0.6,
      tipStyle: "horizontal",
    };
    const persian: TextAnnotation = { ...text, id: "text-fa", text: "بیوشیمی کلیه" };
    const page = { landscape: false, rotation: 0 as const, widthMm: 210, heightMm: 297 };
    const paperPage = { templateId: "paper-103", landscape: false, rotation: 0 as const, widthMm: 210, heightMm: 297 };

    const first = await exportPdf({
      title: "Mixed",
      mode: "editable",
      sourceBytes,
      pages: [
        { ...page, templateId: "paper-000", pdfPageIndex: 1, annotations: [pen, marker] },
        { ...page, templateId: "paper-000", pdfPageIndex: 2, annotations: [rectangle, persian] },
        { ...paperPage, annotations: [rectangle] },
      ],
    });
    const firstSidecar = await loadSidecar(first);
    expect(firstSidecar?.pages.map((entry) => entry.sourceKind)).toEqual(["pdf", "pdf", "paper"]);
    expect(firstSidecar?.pages[0].annotations.map((annotation) => annotation.id)).toEqual(["pen-1", "marker-1"]);
    expect(firstSidecar?.pages[1].annotations[1]).toMatchObject({ type: "text", text: "بیوشیمی کلیه" });
    const firstPdf = await PDFDocument.load(first);
    const ink = await decodeStream(firstPdf, contentsOf(firstPdf, 0)[contentsOf(firstPdf, 0).length - 1]);
    // The ink is really painted, so a viewer without the sidecar still shows it.
    expect(ink).toContain("/PDFMasterInk BMC");
    expect(ink.length).toBeGreaterThan(50);

    // Reopen: strip the baked ink, then rebuild pages the way openPdfBytes does.
    const clean = await stripBakedInkStreams(first, firstSidecar);
    const reopened = mergeSidecarPages(
      firstSidecar!.pages.map((entry, index) => ({
        id: `page-${index}`,
        templateId: "paper-000",
        rotation: 0,
        annotations: [],
        pdf: { url: "blob:test", pageNumber: index + 1, widthMm: entry.widthMm, heightMm: entry.heightMm },
      })),
      firstSidecar,
    );
    expect(reopened[2].pdf).toBeUndefined();
    expect(reopened[2].templateId).toBe("paper-103");
    expect(reopened[1].annotations.map((annotation) => annotation.id)).toEqual(["shape-1", "text-fa"]);

    // Edit after reopen, then save again from the clean bytes.
    const edited = reopened.map((entry, index) =>
      index === 0 ? { ...entry, annotations: [...entry.annotations, { ...pen, id: "pen-2" }] } : entry,
    );
    const tab: DocumentTab = {
      id: "doc-mixed",
      title: "Mixed",
      templateId: "paper-000",
      landscape: false,
      pageCount: edited.length,
      pages: edited,
      pdf: { url: "blob:test", name: "mixed.pdf", pageCount: edited.length, bytes: clean, bookmarks: [] },
    };
    const second = await exportPdf(await exportInputFromTab(tab, "editable"));
    const secondSidecar = await loadSidecar(second);
    expect(secondSidecar?.pages.map((entry) => entry.sourceKind)).toEqual(["pdf", "pdf", "paper"]);
    expect(secondSidecar?.pages[0].annotations.map((annotation) => annotation.id)).toEqual(["pen-1", "marker-1", "pen-2"]);
    expect(secondSidecar?.pages[2].cleanStreamCount).toBeUndefined();
    const secondPdf = await PDFDocument.load(second);
    // Ink never accumulates across cycles: one marked stream per annotated page.
    for (const index of [0, 1]) {
      const operators = await decodedContents(secondPdf, index);
      expect(operators.match(/\/PDFMasterInk BMC/g)).toHaveLength(1);
    }
    // Each strip now also removes pdf-lib's `q`/`Q` wrapper, so no nesting accumulates.
    expect(secondSidecar?.pages.slice(0, 2).map((entry) => entry.cleanStreamCount)).toEqual([1, 1]);
  });

  it("restores a saved paper page as a crisp parametric page", async () => {
    const pen: PenAnnotation = {
      id: "pen-1",
      type: "pen",
      points: [
        [20, 40, 0.5],
        [90, 120, 0.5],
      ],
      color: "#d61f26",
      thicknessMm: 1.2,
      opacity: 1,
      sensitivity: true,
      smoothed: true,
    };
    const bytes = await exportPdf({
      title: "Paper",
      mode: "editable",
      pages: [{ templateId: "paper-103", landscape: true, rotation: 90, widthMm: 297, heightMm: 210, annotations: [pen] }],
    });
    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.pages[0]).toMatchObject({ sourceKind: "paper", templateId: "paper-103", rotation: 90 });
    const [page] = mergeSidecarPages(
      [
        {
          id: "p",
          templateId: "paper-000",
          rotation: 0,
          annotations: [],
          pdf: { url: "blob:x", pageNumber: 1, widthMm: 297, heightMm: 210 },
        },
      ],
      sidecar,
    );
    expect(page.pdf).toBeUndefined();
    expect(page.templateId).toBe("paper-103");
    expect(page.annotations.map((annotation) => annotation.id)).toEqual(["pen-1"]);
    // The sheet and its ink are in the file itself, so external viewers match.
    expect(contentsOf(await PDFDocument.load(bytes), 0).length).toBeGreaterThan(0);
  });

  it("carries paper ink through export, sidecar and reopen", async () => {
    const base: DocumentTab = {
      id: "doc-ink",
      title: "Inked grid",
      templateId: "paper-001",
      landscape: false,
      pageCount: 1,
      pages: [{ id: "p", templateId: "paper-001", rotation: 0, annotations: [], paperInk: "#5b9bd5" }],
      paperInk: "#689f84",
    };
    const input = await exportInputFromTab(base, "editable");
    expect(input.pages[0].paperInk).toBe("#5b9bd5");
    const bytes = await exportPdf(input);
    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.pages[0].paperInk).toBe("#5b9bd5");
    const content = await decodedContents(await PDFDocument.load(bytes), 0);
    expect(content).toMatch(/0\.35686\d* 0\.60784\d* 0\.83529\d* RG/);
    expect(content).toContain("1 1 1 rg");

    const [reopened] = mergeSidecarPages(
      [{ id: "p2", templateId: "paper-000", rotation: 0, annotations: [] }],
      sidecar,
    );
    expect(reopened.templateId).toBe("paper-001");
    expect(reopened.paperInk).toBe("#5b9bd5");

    const tabOnly: DocumentTab = { ...base, pages: [{ ...base.pages[0], paperInk: undefined }] };
    const tabOnlyInput = await exportInputFromTab(tabOnly, "editable");
    expect(tabOnlyInput.pages[0].paperInk).toBe("#689f84");
    expect((await loadSidecar(await exportPdf(tabOnlyInput)))?.pages[0].paperInk).toBe("#689f84");
  });

  it("refuses to export a document with no pages", async () => {
    await expect(exportPdf({ title: "Empty", mode: "editable", pages: [] })).rejects.toThrow("no pages");
  });

  it("refuses to export a page whose source PDF is unavailable", async () => {
    const page = { ...input("flattened").pages[0], pdfPageIndex: 1 };
    await expect(
      exportPdf({ title: "Missing", mode: "flattened", pages: [page] }),
    ).rejects.toThrow("Source PDF bytes are unavailable or unreadable");
    await expect(
      exportPdf({ title: "Broken", mode: "flattened", sourceBytes: new Uint8Array([1, 2, 3]), pages: [page] }),
    ).rejects.toThrow("Source PDF bytes are unavailable or unreadable");
  });

  it("writes a real outline tree for the bookmarks", async () => {
    const bookmarks = [
      { id: "bm-1", title: "Chapter 1", pageIndex: 0, depth: 0 },
      { id: "bm-2", title: "Section", pageIndex: 0, depth: 1 },
    ];
    const pdf = await PDFDocument.load(await exportPdf({ ...input("flattened"), bookmarks }));
    const outlines = pdf.catalog.lookup(PDFName.of("Outlines"));
    expect(outlines).toBeInstanceOf(PDFDict);
    const first = (outlines as PDFDict).lookup(PDFName.of("First"));
    expect(first).toBeInstanceOf(PDFDict);
    const title = (first as PDFDict).lookup(PDFName.of("Title"));
    expect(title).toBeInstanceOf(PDFHexString);
    expect((title as PDFString | PDFHexString).decodeText()).toBe("Chapter 1");
    expect((first as PDFDict).lookup(PDFName.of("Dest"))).toBeInstanceOf(PDFArray);
    const child = (first as PDFDict).lookup(PDFName.of("First"));
    expect(((child as PDFDict).lookup(PDFName.of("Title")) as PDFHexString).decodeText()).toBe("Section");
  });

  it("writes Unicode bookmark titles as hex strings", async () => {
    const bookmarks = [{ id: "bm-fa", title: "فصل ۱ — مقدمه", pageIndex: 0, depth: 0 }];
    const pdf = await PDFDocument.load(await exportPdf({ ...input("flattened"), bookmarks }));
    const outlines = pdf.catalog.lookup(PDFName.of("Outlines")) as PDFDict;
    const first = outlines.lookup(PDFName.of("First")) as PDFDict;
    const title = first.lookup(PDFName.of("Title"));
    expect(title).toBeInstanceOf(PDFHexString);
    expect((title as PDFHexString | PDFString).decodeText()).toBe("فصل ۱ — مقدمه");
  });

  it("merges a sidecar so paper pages reopen without a PDF source", () => {
    const source: DocumentPage = {
      id: "p1",
      templateId: "paper-000",
      rotation: 0,
      annotations: [],
      pdf: { url: "blob:x", pageNumber: 1, widthMm: 210, heightMm: 297 },
    };
    const sidecar = {
      version: 1 as const,
      title: "Paper",
      savedAt: new Date().toISOString(),
      pages: [
        {
          templateId: "paper-103",
          landscape: false,
          rotation: 90,
          widthMm: 210,
          heightMm: 297,
          annotations: [rectangle],
        },
      ],
    };
    const [paper] = mergeSidecarPages([source], sidecar);
    expect(paper.pdf).toBeUndefined();
    expect(paper.templateId).toBe("paper-103");
    expect(paper.rotation).toBe(90);
    expect(paper.annotations).toHaveLength(1);

    const [fromPdf] = mergeSidecarPages([source], {
      ...sidecar,
      pages: [{ ...sidecar.pages[0], pdfPageIndex: 1 }],
    });
    expect(fromPdf.pdf).toEqual(source.pdf);
  });

  it("reopens a mixed-size page with the size saved in its sidecar", () => {
    const source: DocumentPage = {
      id: "p2",
      templateId: "paper-000",
      rotation: 0,
      annotations: [],
      pdf: { url: "blob:mixed", pageNumber: 2, widthMm: 210, heightMm: 297 },
    };
    const [page] = mergeSidecarPages([source], {
      version: 2,
      title: "Mixed",
      savedAt: new Date().toISOString(),
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 148,
          heightMm: 210,
          pdfPageIndex: 2,
          sourceKind: "pdf" as const,
          annotations: [],
        },
      ],
    });
    expect(page.pdf).toMatchObject({ widthMm: 148, heightMm: 210, pageNumber: 2 });
  });

  it("re-exports PDF-backed pages without duplicating them", async () => {
    const base = await exportPdf(input("flattened"));
    const bytes = await exportPdf({
      title: "Second pass",
      mode: "editable",
      sourceBytes: base,
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          pdfPageIndex: 1,
          annotations: [rectangle],
        },
      ],
    });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.pages[0].pdfPageIndex).toBe(1);
  });

  it("uses the source page size for a mixed-size page that was never visited", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]);
    source.addPage([419.53, 595.28]);
    const sourceBytes = await source.save();
    const pages = [
      {
        templateId: "paper-000",
        landscape: false,
        rotation: 0 as const,
        widthMm: 210,
        heightMm: 297,
        pdfPageIndex: 1,
        annotations: [],
      },
      {
        templateId: "paper-000",
        landscape: false,
        rotation: 0 as const,
        widthMm: 210,
        heightMm: 297,
        pdfPageIndex: 2,
        annotations: [],
        cropBox: { xMm: 0, yMm: 0, widthMm: 100, heightMm: 100 },
      },
    ];

    const bytes = await exportPdf({ title: "Mixed size", mode: "editable", sourceBytes, pages });
    const out = await PDFDocument.load(bytes);
    const crop = out.getPage(1).node.CropBox()?.asRectangle();

    expect(crop?.y).toBeCloseTo((210 - 100) * (72 / 25.4), 5);
  });

  it("exports a landscape page with a landscape MediaBox", async () => {
    const pt = 72 / 25.4;
    const bytes = await exportPdf({
      title: "Landscape",
      mode: "flattened",
      pages: [{ templateId: "paper-000", landscape: true, rotation: 0, widthMm: 297, heightMm: 210, annotations: [] }],
    });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(841.89, 1);
    expect(pdf.getPage(0).getHeight()).toBeCloseTo(595.28, 1);
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(297 * pt, 1);
  });

  it("exports text and formula annotations and keeps both in the sidecar", async () => {
    const bytes = await exportPdf({
      title: "Typography",
      mode: "editable",
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          annotations: [text, formula],
        },
      ],
    });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.pages[0].annotations.map((annotation) => annotation.id)).toEqual(["text-1", "formula-1"]);
    expect(sidecar?.pages[0].annotations[0]).toMatchObject({ type: "text", text: "Round trip" });
    expect(sidecar?.pages[0].annotations[1]).toMatchObject({ type: "formula", latex: "E = mc^2" });
  });

  it("round-trips rotated and filled formulas in sidecar and flattened exports", async () => {
    const styled: FormulaAnnotation = {
      ...formula,
      id: "formula-rotated",
      latex: "\\frac{a}{b}",
      rotation: 45,
      fillTransparent: false,
      fillColor: "#fff3b0",
      displayMode: false,
      opacity: 0.8,
    };
    const page = { templateId: "paper-000", landscape: false, rotation: 0 as const, widthMm: 210, heightMm: 297 };
    const editable = await exportPdf({
      title: "Formula styled",
      mode: "editable",
      pages: [{ ...page, annotations: [styled] }],
    });
    const sidecar = await loadSidecar(editable);
    const saved = sidecar?.pages[0].annotations[0];
    expect(saved).toMatchObject({
      id: "formula-rotated",
      type: "formula",
      latex: "\\frac{a}{b}",
      rotation: 45,
      fillTransparent: false,
      fillColor: "#fff3b0",
      displayMode: false,
      opacity: 0.8,
    });
    expect((await PDFDocument.load(editable)).getPageCount()).toBe(1);

    const flattened = await exportPdf({
      title: "Formula styled flat",
      mode: "flattened",
      pages: [{ ...page, annotations: [styled] }],
    });
    expect(flattened.byteLength).toBeGreaterThan(100);
    expect((await PDFDocument.load(flattened)).getPageCount()).toBe(1);
  });

  it("exports non-WinAnsi text without aborting the save", async () => {
    const samples = ["بیوشیمی کلیه", "中文", "Привет"];
    const annotations = samples.map((value, index) => ({
      ...text,
      id: `text-unicode-${index}`,
      text: value,
      yMm: 30 + index * 25,
    }));
    const page = { templateId: "paper-000", landscape: false, rotation: 0 as const, widthMm: 210, heightMm: 297 };
    const editable = await exportPdf({
      title: "Unicode",
      mode: "editable",
      pages: [{ ...page, annotations }],
    });
    const sidecar = await loadSidecar(editable);
    expect(sidecar?.pages[0].annotations.map((annotation) => (annotation.type === "text" ? annotation.text : ""))).toEqual(
      samples,
    );
    // Flattening has no canvas in the test runtime, so the raster fallback is a
    // no-op there; the export must still finish.
    const flattened = await exportPdf({
      title: "Unicode flat",
      mode: "flattened",
      pages: [{ ...page, annotations }],
    });
    expect(flattened.byteLength).toBeGreaterThan(100);
  });

  it("keeps non-standard font identities and rotated rounded frames exportable", async () => {
    const styled: TextAnnotation = {
      ...text,
      id: "text-styled",
      fontFamily: "Segoe UI",
      text: "Styled text",
      frameType: 2,
      rotation: 45,
      autoFit: true,
    };
    const page = { templateId: "paper-000", landscape: false, rotation: 0 as const, widthMm: 210, heightMm: 297 };
    const editable = await exportPdf({
      title: "Styled",
      mode: "editable",
      pages: [{ ...page, annotations: [styled] }],
    });
    const sidecar = await loadSidecar(editable);
    expect(sidecar?.pages[0].annotations[0]).toMatchObject({
      type: "text",
      fontFamily: "Segoe UI",
      frameType: 2,
      rotation: 45,
    });
    const flattened = await exportPdf({
      title: "Styled flat",
      mode: "flattened",
      pages: [{ ...page, annotations: [styled] }],
    });
    expect(flattened.byteLength).toBeGreaterThan(100);
  });

  it("keeps bookmarks in the sidecar across an export round-trip", async () => {
    const bookmarks = [
      { id: "bm-1", title: "Chapter 1", pageIndex: 0, depth: 0 },
      { id: "bm-2", title: "My note", pageIndex: 0, depth: 1, custom: true },
    ];
    const bytes = await exportPdf({ ...input("editable"), bookmarks });
    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.bookmarks).toEqual(bookmarks);
    expect((await loadSidecar(await exportPdf({ ...input("flattened"), bookmarks })))?.bookmarks).toBeUndefined();
  });

  it("maps a tab to export input, keeping crop boxes and PDF page indices", async () => {
    const tab: DocumentTab = {
      id: "doc-tab",
      title: "Tab",
      templateId: "paper-000",
      landscape: true,
      pageCount: 2,
      pages: [
        {
          id: "page-paper",
          templateId: "paper-000",
          rotation: 90,
          annotations: [rectangle],
          cropBox: { xMm: 5, yMm: 6, widthMm: 200, heightMm: 280 },
        },
        {
          id: "page-pdf",
          templateId: "paper-000",
          rotation: 0,
          annotations: [],
          pdf: { url: "blob:x", pageNumber: 3, widthMm: 100, heightMm: 200 },
        },
      ],
    };

    const result = await exportInputFromTab(tab, "editable");

    expect(result.title).toBe("Tab");
    expect(result.sourceBytes).toBeUndefined();
    expect(result.pages[0]).toEqual({
      templateId: "paper-000",
      landscape: true,
      rotation: 90,
      widthMm: 297,
      heightMm: 210,
      cropBox: { xMm: 5, yMm: 6, widthMm: 200, heightMm: 280 },
      annotations: [rectangle],
    });
    expect(result.pages[1]).toMatchObject({ pdfPageIndex: 3, widthMm: 100, heightMm: 200 });
  });

  it("mutates an untouched source page tree in place", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    source.addPage([595.28, 841.89]).drawCircle({ x: 200, y: 200, size: 40 });
    const sourceBytes = await source.save();
    const copyPages = vi.spyOn(PDFDocument.prototype, "copyPages");
    try {
      const bytes = await exportPdf({
        title: "In place",
        mode: "editable",
        sourceBytes,
        pages: [
          { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 1, annotations: [rectangle] },
          { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 2, annotations: [] },
        ],
      });
      expect(copyPages).not.toHaveBeenCalled();
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBe(2);
      // The untouched page keeps its one original content stream.
      expect(contentsOf(pdf, 1)).toHaveLength(1);
      expect((await loadSidecar(bytes))?.pages.map((page) => page.cleanStreamCount)).toEqual([1, 1]);
    } finally {
      copyPages.mockRestore();
    }
  });

  it("copies a rebuilt page tree once and keeps duplicate pages' ink apart", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    const sourceBytes = await source.save();
    const copyPages = vi.spyOn(PDFDocument.prototype, "copyPages");
    try {
      const bytes = await exportPdf({
        title: "Duplicates",
        mode: "editable",
        sourceBytes,
        pages: [
          { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 1, annotations: [rectangle] },
          { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 1, annotations: [] },
        ],
      });
      expect(copyPages).toHaveBeenCalledTimes(1);
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPage(0).ref.toString()).not.toBe(pdf.getPage(1).ref.toString());
      expect(await decodedContents(pdf, 0)).toContain("/PDFMasterInk");
      const second = await decodedContents(pdf, 1);
      expect(second).not.toContain("/PDFMasterInk");
      expect(second).toContain("0 0 0 rg");
    } finally {
      copyPages.mockRestore();
    }
  });

  it("loads and strips a sidecar in one parse and skips clean pages", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    source.addPage([595.28, 841.89]).drawCircle({ x: 200, y: 200, size: 40 });
    const bytes = await exportPdf({
      title: "One parse",
      mode: "editable",
      sourceBytes: await source.save(),
      pages: [
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 1, annotations: [rectangle] },
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 2, annotations: [] },
      ],
    });

    const load = vi.spyOn(PDFDocument, "load");
    let result!: Awaited<ReturnType<typeof loadAndStripSidecar>>;
    let loadCalls = 0;
    try {
      result = await loadAndStripSidecar(bytes);
      loadCalls = load.mock.calls.length;
    } finally {
      load.mockRestore();
    }
    expect(result.sidecar?.bakedInkStream).toBe(true);
    expect(loadCalls).toBe(1);
    const clean = await PDFDocument.load(result.bytes);
    expect(await decodedContents(clean, 0)).not.toContain("/PDFMasterInk");
    expect(contentsOf(clean, 1)).toHaveLength(1);
  });

  it("strips every baked stream from a mixed annotated PDF and reopens clean after erasing all", async () => {
    const source = await PDFDocument.create();
    const font = await source.embedFont(StandardFonts.Helvetica);
    const sourcePage = source.addPage([595.28, 841.89]);
    sourcePage.drawRectangle({ x: 20, y: 20, width: 120, height: 90 });
    sourcePage.drawText("ORIGINAL CLEAN SOURCE", { x: 40, y: 760, size: 14, font });
    const sourceBytes = await source.save();
    const originalContent = await decodedContents(await PDFDocument.load(sourceBytes), 0);

    const pen: PenAnnotation = {
      id: "pen-mixed",
      type: "pen",
      points: [
        [20, 40, 0.5],
        [90, 120, 0.5],
        [120, 80, 0.5],
      ],
      color: "#d61f26",
      thicknessMm: 1.2,
      opacity: 1,
      sensitivity: false,
      smoothed: false,
    };
    const marker: MarkerAnnotation = {
      id: "marker-mixed",
      type: "marker",
      points: [
        [30, 200, 0.5],
        [150, 210, 0.5],
      ],
      color: "#ffe14d",
      thicknessMm: 8,
      opacity: 0.6,
      tipStyle: "horizontal",
    };
    const english: TextAnnotation = { ...text, id: "text-en", text: "Mixed English label" };
    const persian: TextAnnotation = { ...text, id: "text-fa", text: "بیوشیمی کلیه" };
    const math: FormulaAnnotation = { ...formula, id: "formula-mixed" };
    const stampMixed: StampAnnotation = { ...stamp, id: "stamp-mixed" };
    const annotations = [pen, marker, rectangle, english, persian, math, stampMixed];
    const baked = await exportPdf({
      title: "Mixed clean",
      mode: "editable",
      sourceBytes,
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          pdfPageIndex: 1,
          annotations,
        },
      ],
    });

    const loaded = await loadAndStripSidecar(baked);
    expect(loaded.sidecar?.version).toBe(2);
    expect(loaded.sidecar?.bakedInkStream).toBe(true);
    expect(loaded.sidecar?.pages[0].annotations.map((annotation) => annotation.id)).toEqual(annotations.map((a) => a.id));
    expect(loaded.sidecar?.pages[0].annotations.find((a) => a.id === "text-fa")).toMatchObject({ text: "بیوشیمی کلیه" });

    const cleanPdf = await PDFDocument.load(loaded.bytes);
    const cleanContent = await decodedContents(cleanPdf, 0);
    expect(cleanContent).not.toContain("/PDFMasterInk");
    expect(cleanContent.replace(/\r\n/g, "\n").trim()).toBe(originalContent.replace(/\r\n/g, "\n").trim());

    // Reopen from the sidecar, erase everything, save and reopen once more.
    const merged = mergeSidecarPages(
      [
        {
          id: "mixed-page",
          templateId: "paper-000",
          rotation: 0,
          annotations: [],
          cropBox: { xMm: 2, yMm: 3, widthMm: 200, heightMm: 280 },
          pdf: { url: "blob:test", pageNumber: 1, widthMm: 210, heightMm: 297 },
        },
      ],
      loaded.sidecar,
    );
    expect(merged[0].annotations).toHaveLength(annotations.length);
    const erased = await exportPdf({
      title: "Mixed erased",
      mode: "editable",
      sourceBytes: loaded.bytes,
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          pdfPageIndex: 1,
          annotations: [],
        },
      ],
    });
    const erasedLoaded = await loadAndStripSidecar(erased);
    expect(erasedLoaded.sidecar?.pages[0].annotations).toEqual([]);
    const erasedPdf = await PDFDocument.load(erasedLoaded.bytes);
    const erasedContent = await decodedContents(erasedPdf, 0);
    expect(erasedContent).not.toContain("/PDFMasterInk");
    expect(erasedContent.replace(/\r\n/g, "\n").trim()).toBe(originalContent.replace(/\r\n/g, "\n").trim());
  });

  it("round-trips rotated pages, indirect Contents arrays and a blank 0-stream page", async () => {
    const source = await PDFDocument.create();
    const font = await source.embedFont(StandardFonts.Helvetica);
    const addPage = (label: string, rotation: 90 | 180 | 270) => {
      const page = source.addPage([595.28, 841.89]);
      page.setRotation(degrees(rotation));
      const fontName = page.node.newFontDictionary("Rotated", font.ref);
      page.pushOperators(
        PDFOperator.of(PDFOperatorNames.BeginText),
        PDFOperator.of(PDFOperatorNames.SetFontAndSize, [fontName, PDFNumber.of(16)]),
        PDFOperator.of(PDFOperatorNames.SetTextMatrix, [
          PDFNumber.of(1),
          PDFNumber.of(0),
          PDFNumber.of(0),
          PDFNumber.of(1),
          PDFNumber.of(36),
          PDFNumber.of(700),
        ]),
        PDFOperator.of(PDFOperatorNames.ShowText, [PDFString.of(label)]),
        PDFOperator.of(PDFOperatorNames.EndText),
      );
      // Store the page content as an indirect array, like many real PDFs.
      const contents = page.node.Contents();
      const array = PDFArray.withContext(source.context);
      if (contents instanceof PDFArray) {
        for (let at = 0; at < contents.size(); at += 1) array.push(contents.get(at));
      } else if (contents) {
        array.push(contents);
      }
      page.node.set(PDFName.of("Contents"), source.context.register(array));
    };
    addPage("ROTATED 90 CONTENT", 90);
    addPage("ROTATED 180 CONTENT", 180);
    addPage("ROTATED 270 CONTENT", 270);
    source.addPage([595.28, 841.89]);
    const sourceBytes = await source.save();

    const pen: PenAnnotation = {
      id: "pen-rot",
      type: "pen",
      points: [
        [10, 10, 0.5],
        [60, 10, 0.5],
        [30, 40, 0.5],
      ],
      color: "#101114",
      thicknessMm: 2,
      opacity: 1,
      sensitivity: false,
      smoothed: false,
    };
    const labels = ["ROTATED 90 CONTENT", "ROTATED 180 CONTENT", "ROTATED 270 CONTENT", ""];
    const baked = await exportPdf({
      title: "Rotated",
      mode: "editable",
      sourceBytes,
      pages: labels.map((_, index) => ({
        templateId: "paper-000",
        landscape: false,
        rotation: 0 as const,
        widthMm: 210,
        heightMm: 297,
        pdfPageIndex: index + 1,
        annotations: [pen],
      })),
    });
    const loaded = await loadAndStripSidecar(baked);
    expect(loaded.sidecar?.pages.map((page) => page.sourceKind)).toEqual(["pdf", "pdf", "pdf", "pdf"]);
    expect(loaded.sidecar?.pages.map((page) => page.cleanStreamCount)).toEqual([1, 1, 1, 0]);
    const cleanPdf = await PDFDocument.load(loaded.bytes);
    expect(cleanPdf.getPageCount()).toBe(4);
    expect(cleanPdf.getPages().map((page) => page.getRotation().angle)).toEqual([90, 180, 270, 0]);
    for (let index = 0; index < 3; index += 1) {
      const content = await decodedContents(cleanPdf, index);
      expect(content).toContain(labels[index]);
      expect(content).not.toContain("/PDFMasterInk");
    }
    expect(contentsOf(cleanPdf, 3)).toHaveLength(0);
  });

  it("does not accumulate or strand ink across three save, reopen and erase cycles", async () => {
    const source = await PDFDocument.create();
    const page = source.addPage([595.28, 841.89]);
    page.drawRectangle({ x: 20, y: 20, width: 120, height: 90 });
    const sourceBytes = await source.save();
    const originalContent = await decodedContents(await PDFDocument.load(sourceBytes), 0);

    const pen: PenAnnotation = {
      id: "pen-cycle",
      type: "pen",
      points: [
        [20, 40, 0.5],
        [90, 120, 0.5],
      ],
      color: "#d61f26",
      thicknessMm: 1.2,
      opacity: 1,
      sensitivity: false,
      smoothed: false,
    };
    const marker: MarkerAnnotation = {
      id: "marker-cycle",
      type: "marker",
      points: [
        [30, 200, 0.5],
        [150, 210, 0.5],
      ],
      color: "#ffe14d",
      thicknessMm: 8,
      opacity: 0.6,
      tipStyle: "horizontal",
    };
    let cleanBytes = sourceBytes;
    let annotations = [pen, rectangle] as typeof pen[] | (ShapeAnnotation | PenAnnotation)[];
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const baked = await exportPdf({
        title: `Cycle ${cycle + 1}`,
        mode: "editable",
        sourceBytes: cleanBytes,
        pages: [
          {
            templateId: "paper-000",
            landscape: false,
            rotation: 0,
            widthMm: 210,
            heightMm: 297,
            pdfPageIndex: 1,
            annotations,
          },
        ],
      });
      const bakedPdf = await PDFDocument.load(baked);
      const bakedContent = await decodedContents(bakedPdf, 0);
      if (annotations.length > 0) {
        expect(bakedContent.match(/\/PDFMasterInk BMC/g)).toHaveLength(1);
      } else {
        expect(bakedContent).not.toContain("/PDFMasterInk");
      }
      const loaded = await loadAndStripSidecar(baked);
      expect(loaded.sidecar?.pages[0].cleanStreamCount).toBe(1);
      const reopened = mergeSidecarPages(
        [
          {
            id: "cycle-page",
            templateId: "paper-000",
            rotation: 0,
            annotations: [],
            pdf: { url: "blob:test", pageNumber: 1, widthMm: 210, heightMm: 297 },
          },
        ],
        loaded.sidecar,
      );
      if (cycle === 0) reopened[0].annotations = [pen, rectangle, marker];
      if (cycle === 1) reopened[0].annotations = [rectangle, marker];
      if (cycle === 2) reopened[0].annotations = [];
      annotations = reopened[0].annotations.filter(
        (annotation): annotation is PenAnnotation | ShapeAnnotation => annotation.type === "pen" || annotation.type === "shape",
      );
      cleanBytes = loaded.bytes;
      const cleanPdf = await PDFDocument.load(cleanBytes);
      const cleanContent = await decodedContents(cleanPdf, 0);
      expect(cleanContent).not.toContain("/PDFMasterInk");
      expect(cleanContent.replace(/\r\n/g, "\n").trim()).toBe(originalContent.replace(/\r\n/g, "\n").trim());
      expect(contentsOf(cleanPdf, 0)).toHaveLength(1);
    }
  });

  it("decodes and strips a large sidecar without overflowing the call stack", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    const points: PenAnnotation["points"] = Array.from(
      { length: 7000 },
      (_, index): [number, number, number] => [
        20 + (index % 160) * 1.0123456789012345,
        40 + (index % 210) * 1.0123456789012345,
        0.5,
      ],
    );
    // Hidden keeps this a decoder regression: rendering thousands of points is covered elsewhere.
    const pen: PenAnnotation = {
      id: "pen-large",
      type: "pen",
      points,
      hidden: true,
      color: "#d61f26",
      thicknessMm: 1.2,
      opacity: 1,
      sensitivity: false,
      smoothed: false,
    };
    const baked = await exportPdf({
      title: "Large sidecar",
      mode: "editable",
      sourceBytes: await source.save(),
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          pdfPageIndex: 1,
          annotations: [pen],
        },
      ],
    });
    expect(baked.byteLength).toBeGreaterThan(300_000);

    const sidecar = await loadSidecar(baked);
    expect(sidecar?.pages[0].annotations[0]).toMatchObject({ id: "pen-large", points });

    const stripped = await loadAndStripSidecarCore(baked);
    expect(stripped.sidecar?.pages[0].annotations[0]).toMatchObject({ id: "pen-large", points });
    expect(await decodedContents(await PDFDocument.load(stripped.bytes), 0)).not.toContain("/PDFMasterInk");

    const tab: DocumentTab = {
      id: "doc-large-sidecar",
      title: "Large sidecar",
      templateId: "paper-000",
      landscape: false,
      pageCount: 1,
      pages: [
        {
          id: "p1",
          templateId: "paper-000",
          rotation: 0,
          annotations: [pen],
          pdf: { url: "blob:x", pageNumber: 1, widthMm: 210, heightMm: 297 },
        },
      ],
      pdf: { url: "blob:x", name: "large.pdf", pageCount: 1, bookmarks: [], bytes: baked },
    };
    const input = await exportInputFromTab(tab, "editable");
    expect(input.sourceBytes).toBeDefined();
    expect(input.sourceBytes).not.toBe(baked);
    expect(await decodedContents(await PDFDocument.load(input.sourceBytes!), 0)).not.toContain("/PDFMasterInk");
  });

  it("exports visible 4,000 and 15,000 point pen and marker strokes without dropping them", async () => {
    const makePoints = (count: number): PenAnnotation["points"] =>
      Array.from(
        { length: count },
        (_, index): [number, number, number] => [
          20 + (index % 160) * 0.9,
          40 + ((index * 7) % 210) * 0.9,
          0.5,
        ],
      );
    const largePen = (id: string, count: number, color: string, opacity: number, penStyle: "pro" | "calligraphy"): PenAnnotation => ({
      id,
      type: "pen",
      points: makePoints(count),
      color,
      thicknessMm: 1.2,
      opacity,
      sensitivity: false,
      smoothed: false,
      penStyle,
      pressureLevel: 55,
    });
    const largeMarker = (
      id: string,
      count: number,
      color: string,
      tipStyle: MarkerAnnotation["tipStyle"],
    ): MarkerAnnotation => ({
      id,
      type: "marker",
      points: makePoints(count),
      color,
      thicknessMm: 8,
      opacity: 0.6,
      tipStyle,
    });
    const annotations = [
      largePen("pen-4000", 4000, "#101114", 0.8, "pro"),
      largePen("pen-15000", 15000, "#d61f26", 1, "calligraphy"),
      largeMarker("marker-4000", 4000, "#ffe14d", "vertical"),
      largeMarker("marker-15000", 15000, "#8fe3c0", "horizontal"),
    ];
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    const { bytes, droppedCount } = await exportPdfWithReport({
      title: "Large ink",
      mode: "editable",
      sourceBytes: await source.save(),
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          pdfPageIndex: 1,
          annotations,
        },
      ],
    });
    expect(droppedCount).toBe(0);

    const sidecar = await loadSidecar(bytes);
    expect(
      sidecar?.pages[0].annotations.map((annotation) =>
        annotation.type === "pen" || annotation.type === "marker"
          ? [annotation.id, annotation.points.length]
          : [annotation.id, 0],
      ),
    ).toEqual([
      ["pen-4000", 4000],
      ["pen-15000", 15000],
      ["marker-4000", 4000],
      ["marker-15000", 15000],
    ]);
    const ink = await decodedContents(await PDFDocument.load(bytes), 0);
    expect(ink).toContain("/PDFMasterInk BMC");
    // All four strokes are painted, not just stored in the sidecar.
    expect(ink.length).toBeGreaterThan(1_000_000);

    const stripped = await loadAndStripSidecarCore(bytes);
    expect(stripped.sidecar?.pages[0].annotations.map((annotation) => annotation.id)).toEqual([
      "pen-4000",
      "pen-15000",
      "marker-4000",
      "marker-15000",
    ]);
    expect(await decodedContents(await PDFDocument.load(stripped.bytes), 0)).not.toContain("/PDFMasterInk");

    const tab: DocumentTab = {
      id: "doc-large-ink",
      title: "Large ink",
      templateId: "paper-000",
      landscape: false,
      pageCount: 1,
      pages: [
        {
          id: "p1",
          templateId: "paper-000",
          rotation: 0,
          annotations,
          pdf: { url: "blob:x", pageNumber: 1, widthMm: 210, heightMm: 297 },
        },
      ],
      pdf: { url: "blob:x", name: "large-ink.pdf", pageCount: 1, bookmarks: [], bytes },
    };
    const input = await exportInputFromTab(tab, "editable");
    expect(input.sourceBytes).toBeDefined();
    expect(input.sourceBytes).not.toBe(bytes);
    expect(await decodedContents(await PDFDocument.load(input.sourceBytes!), 0)).not.toContain("/PDFMasterInk");
  }, 60_000);

  it("decodes a sidecar stored as a PDF hex string with and without a UTF-16 BOM", async () => {
    const sidecarText = encodeSidecar({
      version: 2,
      title: "Hex",
      savedAt: new Date().toISOString(),
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          annotations: [rectangle],
        },
      ],
    });
    const utf16Doc = await PDFDocument.create();
    utf16Doc.addPage([595.28, 841.89]);
    utf16Doc.catalog.set(PDFName.of("PDFMasterAnnotations"), PDFHexString.fromText(sidecarText));
    const utf16 = await utf16Doc.save({ useObjectStreams: false });
    expect((await loadSidecar(utf16))?.pages[0].annotations[0]).toMatchObject({ id: "shape-1" });

    const asciiDoc = await PDFDocument.create();
    asciiDoc.addPage([595.28, 841.89]);
    const hex = Array.from(new TextEncoder().encode(sidecarText), (byte) => byte.toString(16).padStart(2, "0")).join("");
    asciiDoc.catalog.set(PDFName.of("PDFMasterAnnotations"), PDFHexString.of(hex));
    const ascii = await asciiDoc.save({ useObjectStreams: false });
    expect((await loadSidecar(ascii))?.pages[0].annotations[0]).toMatchObject({ id: "shape-1" });
  });

  it("throws instead of exporting a marked source PDF that cannot be stripped", async () => {
    const broken = new TextEncoder().encode("%PDF-1.4\n/PDFMasterAnnotations (pm1:broken)\n");
    const tab: DocumentTab = {
      id: "doc-broken-source",
      title: "Broken source",
      templateId: "paper-000",
      landscape: false,
      pageCount: 1,
      pages: [
        {
          id: "p1",
          templateId: "paper-000",
          rotation: 0,
          annotations: [rectangle],
          pdf: { url: "blob:x", pageNumber: 1, widthMm: 210, heightMm: 297 },
        },
      ],
      pdf: { url: "blob:x", name: "broken.pdf", pageCount: 1, bookmarks: [], bytes: broken },
    };
    await expect(exportInputFromTab(tab, "editable")).rejects.toThrow(
      "Could not clean saved annotations from the source PDF",
    );
  });

  it("keeps a legacy version 1 sidecar and its original content intact", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 120, height: 90 });
    source.catalog.set(
      PDFName.of("PDFMasterAnnotations"),
      PDFString.of(
        encodeSidecar({
          version: 1,
          title: "Legacy",
          savedAt: new Date().toISOString(),
          pages: [
            {
              templateId: "paper-000",
              landscape: false,
              rotation: 0,
              widthMm: 210,
              heightMm: 297,
              pdfPageIndex: 1,
              annotations: [rectangle],
            },
          ],
        }),
      ),
    );
    const bytes = await source.save({ useObjectStreams: false });
    const loaded = await loadAndStripSidecarCore(bytes);
    expect(loaded.sidecar).toMatchObject({ version: 1, title: "Legacy" });
    expect(loaded.bytes).toBe(bytes);
    const pdf = await PDFDocument.load(loaded.bytes);
    const content = await decodedContents(pdf, 0);
    expect(content).toContain("0 0 0 rg");
    expect(content).not.toContain("/PDFMasterInk");
    const [page] = mergeSidecarPages(
      [
        {
          id: "legacy-page",
          templateId: "paper-000",
          rotation: 0,
          annotations: [],
          pdf: { url: "blob:x", pageNumber: 1, widthMm: 210, heightMm: 297 },
        },
      ],
      loaded.sidecar,
    );
    expect(page.annotations.map((annotation) => annotation.id)).toEqual(["shape-1"]);
  });

  it("rebuilds the page tree in tab order, count and size", async () => {
    const pt = 72 / 25.4;
    const base = await exportPdf({
      title: "Source",
      mode: "flattened",
      pages: [
        { templateId: "paper-000", landscape: true, rotation: 0, widthMm: 297, heightMm: 210, annotations: [] },
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, annotations: [] },
      ],
    });
    const bytes = await exportPdf({
      title: "Rebuilt",
      mode: "editable",
      sourceBytes: base,
      pages: [
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 148, heightMm: 210, annotations: [rectangle] },
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 2, annotations: [] },
        { templateId: "paper-000", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, pdfPageIndex: 2, annotations: [] },
      ],
    });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(3);
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(148 * pt, 1);
    expect(pdf.getPage(1).getWidth()).toBeCloseTo(210 * pt, 1);
    expect(pdf.getPage(2).getWidth()).toBeCloseTo(210 * pt, 1);
    expect(pdf.getPage(0).getHeight()).toBeCloseTo(210 * pt, 1);
    const sidecar = await loadSidecar(bytes);
    expect(sidecar?.pages.map((page) => page.pdfPageIndex)).toEqual([undefined, 2, 3]);
    expect(sidecar?.pages[0].annotations[0].id).toBe("shape-1");
  });
});

describe("combinePdfs", () => {
  it("joins the pages of every source in order", async () => {
    const first = await PDFDocument.create();
    first.addPage([210 * 2.8346, 297 * 2.8346]);
    first.addPage([210 * 2.8346, 297 * 2.8346]);
    const second = await PDFDocument.create();
    second.addPage([100 * 2.8346, 200 * 2.8346]);

    const bytes = await combinePdfs([await first.save(), await second.save()]);
    const merged = await PDFDocument.load(bytes);

    expect(merged.getPageCount()).toBe(3);
    expect(merged.getPage(0).getWidth()).toBeCloseTo(595.28, 0);
    expect(merged.getPage(2).getWidth()).toBeCloseTo(283.46, 0);
    expect(merged.getPage(2).getHeight()).toBeCloseTo(566.93, 0);
  });

  it("combines annotated flattened exports", async () => {
    const first = await exportPdf(input("flattened"));
    const second = await exportPdf({ ...input("flattened"), pages: [{ ...input("flattened").pages[0], annotations: [rectangle] }] });

    const bytes = await combinePdfs([first, second]);
    const merged = await PDFDocument.load(bytes);

    expect(merged.getPageCount()).toBe(2);
    expect(await loadSidecar(bytes)).toBeNull();
  });

  it("needs at least two documents", async () => {
    const single = await PDFDocument.create();
    single.addPage([100, 100]);
    await expect(combinePdfs([await single.save()])).rejects.toThrow();
  });
});

describe("raw sidecar extraction on open", () => {
  const pen: PenAnnotation = {
    id: "pen-raw-1",
    type: "pen",
    points: [
      [10, 10, 0.5],
      [60, 10, 0.5],
      [30, 40, 0.5],
    ],
    color: "#101114",
    thicknessMm: 2,
    opacity: 1,
    sensitivity: false,
    smoothed: false,
  };

  it("extracts a pure-paper sidecar directly from raw bytes", async () => {
    const bytes = await exportPdf({
      title: "Paper raw",
      mode: "editable",
      pages: [{ templateId: "paper-103", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, annotations: [pen] }],
    });
    const raw = extractRawSidecar(bytes);
    expect(raw?.pages[0]).toMatchObject({ sourceKind: "paper", templateId: "paper-103" });
    expect(raw?.pages[0].annotations.map((annotation) => annotation.id)).toEqual(["pen-raw-1"]);
  });

  it("opens a pure-paper file via the raw path without parsing the raster", async () => {
    const bytes = await exportPdf({
      title: "Paper strip",
      mode: "editable",
      pages: [{ templateId: "paper-103", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, annotations: [pen] }],
    });
    const withJunk = new Uint8Array([...bytes, ...new TextEncoder().encode("trailing-junk")]);
    const loaded = await loadAndStripSidecarCore(withJunk);
    expect(loaded?.sidecar?.pages[0].sourceKind).toBe("paper");
    expect(loaded?.bytes.byteLength).toBe(withJunk.byteLength);
  });

  it("slices an incremental file to its valid base when the final trailer agrees", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595.28, 841.89]);
    const page = {
      templateId: "paper-000",
      landscape: false,
      rotation: 0 as const,
      widthMm: 210,
      heightMm: 297,
      sourceKind: "pdf" as const,
      pdfPageIndex: 1,
      annotations: [],
    };
    const base = await doc.save({ useObjectStreams: false });
    const encoder = new TextEncoder();
    const sidecar = encodeSidecar({
      version: 2,
      title: "Incremental",
      savedAt: new Date().toISOString(),
      baseByteLength: base.byteLength,
      pages: [page],
    });
    const xrefOffset = base.byteLength + `\n/DipionAnnotations (${sidecar})\n`.length;
    const tail = encoder.encode(
      `\n/DipionAnnotations (${sidecar})\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 1 /PDFMasterBase ${base.byteLength} >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
    );
    const incremental = new Uint8Array(base.byteLength + tail.byteLength);
    incremental.set(base, 0);
    incremental.set(tail, base.byteLength);

    const loaded = await loadAndStripSidecarCore(incremental);
    expect(loaded?.sidecar?.pages[0].sourceKind).toBe("pdf");
    expect(loaded?.bytes.byteLength).toBe(base.byteLength);
    expect(new TextDecoder().decode(loaded?.bytes.slice(-5))).toBe("%%EOF");
  });

  it("keeps edits appended by another PDF viewer instead of slicing to an older base", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595.28, 841.89]);
    const base = await doc.save({ useObjectStreams: false });
    doc.catalog.set(
      PDFName.of(SIDECAR_KEY),
      PDFString.of(
        encodeSidecar({
          version: 2,
          title: "Incremental",
          savedAt: new Date().toISOString(),
          baseByteLength: base.byteLength,
          pages: [
            {
              templateId: "paper-000",
              landscape: false,
              rotation: 0,
              widthMm: 210,
              heightMm: 297,
              sourceKind: "pdf",
              pdfPageIndex: 1,
              annotations: [],
            },
          ],
        }),
      ),
    );
    const foreignResave = await doc.save({ useObjectStreams: false });
    const loaded = await loadAndStripSidecarCore(foreignResave);
    expect(loaded?.bytes.byteLength).toBe(foreignResave.byteLength);
  });

  it("returns null from the raw extractor when no sidecar is present", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([100, 100]);
    expect(extractRawSidecar(await doc.save())).toBeNull();
  });

  it("still finds the sidecar when a slash byte trails near EOF (D15)", async () => {
    const bytes = await exportPdf({
      title: "Slash tail",
      mode: "editable",
      pages: [{ templateId: "paper-103", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, annotations: [pen] }],
    });
    const withSlash = new Uint8Array([...bytes, 0x2f]);
    expect(extractRawSidecar(withSlash)?.pages[0].annotations.map((a) => a.id)).toEqual(["pen-raw-1"]);
  });

  it("steps back past a bogus trailing sidecar key to the valid one (D15)", async () => {
    const bytes = await exportPdf({
      title: "Bogus tail",
      mode: "editable",
      pages: [{ templateId: "paper-103", landscape: false, rotation: 0, widthMm: 210, heightMm: 297, annotations: [pen] }],
    });
    const bogus = new Uint8Array([...bytes, ...new TextEncoder().encode("/PDFMasterAnnotations garbage")]);
    expect(extractRawSidecar(bogus)?.pages[0].annotations.map((a) => a.id)).toEqual(["pen-raw-1"]);
  });

  it("writes DipionAnnotations, migrates legacy PDFMasterAnnotations, and preserves page geometry/text", async () => {
    const base = await PDFDocument.create();
    const page = base.addPage([595.28, 841.89]);
    page.drawText("Preserved original text", { x: 40, y: 760, size: 12 });
    const baseBytes = await base.save({ useObjectStreams: false });

    const measure = buildMeasureAnnotations("distance", [[20, 40], [120, 40]], {
      scale: 1,
      unit: "mm",
      color: "#0a84ff",
      newId: (prefix) => `${prefix}-m`,
    });
    const stamp: StampAnnotation = {
      id: "stamp-hygiene",
      type: "stamp",
      stampId: "approved",
      imageUrl: PNG,
      xMm: 30,
      yMm: 80,
      widthMm: 40,
      heightMm: 16,
      rotation: 0,
      flipH: false,
      flipV: false,
      opacity: 1,
    };

    const saved = await exportPdf({
      title: "Hygiene",
      mode: "editable",
      sourceBytes: baseBytes,
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          pdfPageIndex: 1,
          annotations: [stamp, ...measure],
        },
      ],
    });
    const savedDoc = await PDFDocument.load(saved);
    expect(savedDoc.getPageCount()).toBe(1);
    const savedSize = savedDoc.getPage(0).getSize();
    expect(savedSize.width).toBeCloseTo(595.28, 1);
    expect(savedSize.height).toBeCloseTo(841.89, 1);
    expect(savedDoc.catalog.has(PDFName.of(SIDECAR_KEY))).toBe(true);
    expect(savedDoc.catalog.has(PDFName.of(LEGACY_SIDECAR_KEY))).toBe(false);

    const toHex = (text: string) =>
      Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, "0"))
        .join("")
        .toUpperCase();
    const content = await decodedContents(savedDoc, 0);
    expect(content.toUpperCase()).toContain(toHex("Preserved original text"));
    expect(content).toContain("Do"); // Baked stamp image XObject
    expect(content.toUpperCase()).toContain(toHex("100 mm")); // Baked measure readout label
    expect(content.match(/\/PDFMasterInk BMC/g)).toHaveLength(1);

    // Round-trip reopen and re-save: no duplicate /PDFMasterInk blocks or annotations.
    const reopened = await loadAndStripSidecarCore(saved);
    expect(reopened.sidecar?.pages[0].annotations.some((a) => a.id === "stamp-hygiene")).toBe(true);
    expect(reopened.sidecar?.pages[0].annotations.some((a) => a.type === "shape" && a.shapeType === "dimension")).toBe(true);
    const resaved = await exportPdf({
      title: "Hygiene",
      mode: "editable",
      sourceBytes: reopened.bytes,
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          pdfPageIndex: 1,
          annotations: reopened.sidecar!.pages[0].annotations,
        },
      ],
    });
    const resavedDoc = await PDFDocument.load(resaved);
    expect((await decodedContents(resavedDoc, 0)).match(/\/PDFMasterInk BMC/g)).toHaveLength(1);
    expect((await loadSidecar(resaved))?.pages[0].annotations.length).toBe(reopened.sidecar!.pages[0].annotations.length);

    // Re-saving a v1.0.0 PDF holding only PDFMasterAnnotations migrates it to DipionAnnotations.
    const legacyDoc = await PDFDocument.load(reopened.bytes);
    legacyDoc.catalog.set(
      PDFName.of(LEGACY_SIDECAR_KEY),
      PDFString.of(
        encodeSidecar({
          version: 1,
          title: "Legacy v1",
          savedAt: new Date().toISOString(),
          pages: [
            {
              templateId: "paper-000",
              landscape: false,
              rotation: 0,
              widthMm: 210,
              heightMm: 297,
              pdfPageIndex: 1,
              annotations: [stamp],
            },
          ],
        }),
      ),
    );
    const legacyBytes = await legacyDoc.save({ useObjectStreams: false });
    expect(hasSidecarMarker(legacyBytes)).toBe(true);
    const migratedOpen = await loadAndStripSidecarCore(legacyBytes);
    expect(migratedOpen.sidecar?.pages[0].annotations[0]?.id).toBe("stamp-hygiene");
    const migratedSaved = await exportPdf({
      title: "Legacy v1",
      mode: "editable",
      sourceBytes: migratedOpen.bytes,
      pages: [
        {
          templateId: "paper-000",
          landscape: false,
          rotation: 0,
          widthMm: 210,
          heightMm: 297,
          pdfPageIndex: 1,
          annotations: migratedOpen.sidecar!.pages[0].annotations,
        },
      ],
    });
    const migratedDoc = await PDFDocument.load(migratedSaved);
    expect(migratedDoc.catalog.has(PDFName.of(SIDECAR_KEY))).toBe(true);
    expect(migratedDoc.catalog.has(PDFName.of(LEGACY_SIDECAR_KEY))).toBe(false);
  });

  it("classifies PDF.js password errors distinctly from other failures", () => {
    expect(classifyPdfPasswordError({ name: "PasswordException", code: 1, message: "No password given" })).toBe("needed");
    expect(classifyPdfPasswordError({ name: "PasswordException", code: 2, message: "Incorrect Password" })).toBe("incorrect");
    expect(classifyPdfPasswordError(new Error("No password given"))).toBe("needed");
    expect(classifyPdfPasswordError(new Error("Incorrect password"))).toBe("incorrect");
    expect(classifyPdfPasswordError(new Error("Invalid PDF structure"))).toBeNull();
    expect(classifyPdfPasswordError(null)).toBeNull();
  });
});
