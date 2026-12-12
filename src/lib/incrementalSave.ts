import { exportPdf, encodeSidecar, type PdfExportInput, type PersistenceMode, type SerializedDocument } from "./pdfEngine";
import { nativeSaveIncremental } from "./nativeFiles";
import { pageSizeMm } from "./pageUtils";
import type { DocumentTab, PdfBookmark } from "./types";

interface ManifestPage {
  pageIndex: number;
  overlayIndex: number | null;
  rotation: number;
  cropBox: { xMm: number; yMm: number; widthMm: number; heightMm: number } | null;
  widthMm: number;
  heightMm: number;
}

interface Manifest {
  baseByteLength: number;
  basePageCount: number;
  sidecar: string;
  bookmarks: { title: string; pageIndex: number; depth: number }[];
  pages: ManifestPage[];
}

/**
 * The incremental fast path only applies while the tab still mirrors the
 * source PDF one-to-one: no reorder, delete, duplicate or paper page. The
 * file must also be the same one the native id was registered for, so a
 * Save As elsewhere can never append to the original.
 */
export function canSaveIncrementally(tab: DocumentTab, mode: PersistenceMode, alwaysAsk: boolean): boolean {
  const pdf = tab.pdf;
  if (mode !== "editable" || alwaysAsk) return false;
  if (!pdf?.native || !tab.fileId || !pdf.baseLength || pdf.baseLength <= 0) return false;
  if (!tab.filePath || tab.filePath !== pdf.nativePath) return false;
  if (pdf.pageCount !== tab.pages.length) return false;
  return tab.pages.every((page, index) => page.pdf?.pageNumber === index + 1);
}

function sidecarFor(tab: DocumentTab, baseLength: number, bookmarks: PdfBookmark[] | undefined): string {
  const pages = tab.pages.map((page, index) => {
    const size = pageSizeMm(tab, page);
    return {
      templateId: page.templateId,
      landscape: tab.landscape,
      rotation: page.rotation,
      widthMm: size.widthMm,
      heightMm: size.heightMm,
      pdfPageIndex: index + 1,
      sourceKind: "pdf" as const,
      ...(page.cropBox ? { cropBox: page.cropBox } : {}),
      annotations: page.annotations,
    };
  });
  const document: SerializedDocument = {
    version: 2,
    title: tab.title,
    savedAt: new Date().toISOString(),
    baseByteLength: baseLength,
    ...(bookmarks?.length ? { bookmarks } : {}),
    pages,
  };
  return encodeSidecar(document);
}

/** One transparent sheet per page that carries ink, at the page's sheet size. */
async function overlayFor(
  tab: DocumentTab,
  annotated: { page: DocumentTab["pages"][number] }[],
  onDropped?: (count: number) => void,
): Promise<Uint8Array> {
  if (annotated.length === 0) return new Uint8Array();
  const input: PdfExportInput = {
    title: tab.title,
    mode: "flattened",
    overlayOnly: true,
    ...(onDropped ? { onDropped } : {}),
    pages: annotated.map(({ page }) => {
      const size = pageSizeMm(tab, page);
      return {
        templateId: page.templateId,
        landscape: tab.landscape,
        // Rust applies the tab rotation and crop to the source page itself.
        rotation: 0 as const,
        widthMm: size.widthMm,
        heightMm: size.heightMm,
        annotations: page.annotations,
      };
    }),
  };
  return exportPdf(input);
}

/**
 * Appends the current page settings, annotations and sidecar to the file's
 * clean base. Throws on any failure; the caller must fall back to a full
 * export so a save never fails.
 */
export async function saveIncrementally(tab: DocumentTab, onDropped?: (count: number) => void): Promise<void> {
  const pdf = tab.pdf;
  const fileId = tab.fileId;
  const baseLength = pdf?.baseLength;
  if (!pdf || !fileId || !baseLength) throw new Error("This document cannot be saved incrementally");

  const annotated: { page: DocumentTab["pages"][number] }[] = [];
  const pages: ManifestPage[] = [];
  for (let pageIndex = 0; pageIndex < tab.pages.length; pageIndex += 1) {
    const page = tab.pages[pageIndex];
    const hasInk = page.annotations.length > 0;
    if (!hasInk && page.rotation === 0 && !page.cropBox) continue;
    const size = pageSizeMm(tab, page);
    pages.push({
      pageIndex,
      overlayIndex: hasInk ? annotated.length : null,
      rotation: page.rotation,
      cropBox: page.cropBox ?? null,
      widthMm: size.widthMm,
      heightMm: size.heightMm,
    });
    if (hasInk) annotated.push({ page });
  }

  const bookmarks = (pdf.bookmarks ?? [])
    .filter((entry) => entry.pageIndex >= 0 && entry.pageIndex < tab.pages.length)
    .map((entry) => ({
      title: entry.title,
      pageIndex: entry.pageIndex,
      depth: entry.depth,
    }));
  const overlay = await overlayFor(tab, annotated, onDropped);
  const manifest: Manifest = {
    baseByteLength: baseLength,
    basePageCount: pdf.pageCount,
    sidecar: sidecarFor(tab, baseLength, pdf.bookmarks),
    bookmarks,
    pages,
  };

  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const body = new Uint8Array(4 + manifestBytes.length + overlay.length);
  new DataView(body.buffer).setUint32(0, manifestBytes.length, true);
  body.set(manifestBytes, 4);
  body.set(overlay, 4 + manifestBytes.length);
  await nativeSaveIncremental(fileId, body);
}
