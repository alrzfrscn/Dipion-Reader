import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  PDFRawStream,
  PDFString,
  StandardFonts,
  clip,
  closePath,
  decodePDFRawStream,
  degrees,
  drawSvgPath as svgPathOperators,
  endPath,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFObject,
  type PDFPage,
  type PDFRef,
} from "pdf-lib";
import type { DocumentPage, PaperTemplate, DocumentTab, PdfBookmark } from "./types";
import type { Annotation, FormulaAnnotation, Pt, TextAnnotation } from "./annotationTypes";
import { formatLength } from "./measure";
import { arrowGeometry, type ArrowGlyphGeometry } from "./arrowGeometry";
import { inkPath, markerOpacity, markerPath, penStyleOptions, polylinePath } from "./ink";
import { layoutText, measureTextWidthMm, needsTextRaster, TEXT_PADDING_MM, PT_TO_MM } from "./textLayout";
import { resolveLineAlign, resolveParagraphDir } from "./bidi";
import { paperById } from "./data";
import { paperGeometry } from "./paper";
import { pageSizeMm } from "./pageUtils";
import { formulaAssetKey, textAssetKey } from "./exportAssetKeys";
import { STAMP_URL_PREFIXES } from "./stampUrls";
import type { ExportAssets } from "./pdfAssets";
import { base64ToBytes, bytesToBase64 } from "./base64";
import { sanitizeAnnotation } from "./annotationSanitize";
import { nativeReadFile } from "./nativeFiles";
import { downloadBlob } from "./download";
import { createRenderQueue } from "./renderQueue";
import { normalizeSearchText } from "./searchText";
import type { LineStyleName } from "./types";

export const PT_PER_MM = 72 / 25.4;
export const SIDECAR_KEY = "DipionAnnotations";
export const LEGACY_SIDECAR_KEY = "PDFMasterAnnotations";
const SIDECAR_KEYS = [SIDECAR_KEY, LEGACY_SIDECAR_KEY] as const;
const SIDECAR_PREFIX = "pm1:";
const textEncoder = new TextEncoder();
const SIDECAR_KEY_BYTES = SIDECAR_KEYS.map((key) => textEncoder.encode(key));
const SLASH_SIDECAR_KEY_BYTES = SIDECAR_KEYS.map((key) => textEncoder.encode(`/${key}`));
const STARTXREF_BYTES = textEncoder.encode("startxref");
const BASE_KEY_BYTES = textEncoder.encode("/PDFMasterBase");
const INK_TAG = "PDFMasterInk";
const INK_MARKER = `/${INK_TAG}`;
const INK_MARKER_BYTES = textEncoder.encode(INK_MARKER);

export interface PdfOutlineEntry {
  title: string;
  pageIndex: number;
  depth: number;
}

export interface InspectedPdf {
  pages: { widthMm: number; heightMm: number }[];
  bookmarks: PdfOutlineEntry[];
}

type PdfjsModule = typeof import("pdfjs-dist");

let pdfjsPromise: Promise<PdfjsModule> | null = null;

async function loadPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const pdfjs = await import("pdfjs-dist");
      const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    })().catch((error) => {
      // A failed worker load must not poison every later attempt.
      pdfjsPromise = null;
      throw error;
    });
  }
  return pdfjsPromise;
}

/**
 * Classifies a PDF.js password failure so the UI can prompt or retry cleanly.
 * Returns null for non-password errors (corrupt PDF, network failure, etc.).
 */
export function classifyPdfPasswordError(error: unknown): "needed" | "incorrect" | null {
  if (!error || typeof error !== "object") return null;
  const record = error as { name?: unknown; code?: unknown; message?: unknown };
  const name = typeof record.name === "string" ? record.name : "";
  const message = typeof record.message === "string" ? record.message : "";
  if (name === "PasswordException") {
    if (record.code === 2 || /incorrect password/i.test(message)) return "incorrect";
    return "needed";
  }
  if (/incorrect password/i.test(message)) return "incorrect";
  if (/no password given/i.test(message)) return "needed";
  return null;
}

/**
 * Page sizes (in mm) and the outline of an opened PDF. The document stays in
 * the shared cache, so opening a tab opens the file once and renders from it.
 * `password` is passed directly to PDF.js and never stored by this app.
 */
export async function inspectPdf(url: string, password?: string): Promise<InspectedPdf> {
  const doc = await getPdfDocument(url, password);
  if (doc.numPages === 0) return { pages: [], bookmarks: [] };
  // Opening must stay instant on a 700-page book: read page 1 only and reuse
  // its size everywhere. Real sizes are reconciled lazily as pages render.
  const pages: InspectedPdf["pages"] = [];
  const first = await doc.getPage(1);
  let size = { widthMm: 210, heightMm: 297 };
  try {
    const viewport = first.getViewport({ scale: 1 });
    size = {
      widthMm: (viewport.width * 25.4) / 72,
      heightMm: (viewport.height * 25.4) / 72,
    };
  } finally {
    first.cleanup();
  }
  for (let index = 0; index < doc.numPages; index += 1) pages[index] = { ...size };
  const bookmarks: PdfOutlineEntry[] = [];
  const outline = await doc.getOutline();
  const walk = async (items: Awaited<ReturnType<typeof doc.getOutline>>, depth: number) => {
    if (!items) return;
    for (const item of items) {
      let pageIndex: number | null = null;
      try {
        const dest = typeof item.dest === "string" ? await doc.getDestination(item.dest) : item.dest;
        if (Array.isArray(dest) && dest[0]) pageIndex = await doc.getPageIndex(dest[0] as never);
      } catch {
        pageIndex = null;
      }
      if (pageIndex !== null) {
        bookmarks.push({ title: item.title || "Untitled", pageIndex, depth });
      }
      if (item.items?.length) await walk(item.items, depth + 1);
    }
  };
  await walk(outline, 0);
  return { pages, bookmarks };
}

type PdfDocument = import("pdfjs-dist").PDFDocumentProxy;
type PdfPage = import("pdfjs-dist").PDFPageProxy;

const documentCache = new Map<string, Promise<PdfDocument>>();
const renderTasks = new WeakMap<HTMLCanvasElement, { cancel: () => void }>();
const MAX_CANVAS_SIDE = 8192;
const MAX_CANVAS_PIXELS = 8_000_000;
/** Let PDF.js downscale oversized embedded images in the worker (4M RGBA px). */
const CANVAS_MAX_AREA_BYTES = 16_000_000;
const MAX_CACHED_PAGES = 6;
/** Idle window and render count that trigger a PDF.js worker cache purge. */
const DOC_CLEANUP_IDLE_MS = 600;
const DOC_CLEANUP_RENDER_THRESHOLD = 12;
/** A long continuous scroll purges earlier, before RAM and GPU memory pile up. */
const DOC_CLEANUP_FORCE_THRESHOLD = 10;
/** How recently a scroll event must have fired for the forced checkpoint. */
const DOC_SCROLL_ACTIVE_MS = 200;

/** Last scroll frame per document, so a mid-scroll cleanup can trigger itself. */
const lastScrollAt = new Map<string, number>();
/** Pending `active === 0` waiters, one list per URL. */
const idleWaiters = new Map<string, (() => void)[]>();

/** Called by the viewport on each scroll frame. */
export function markPdfScrollActivity(url: string): void {
  lastScrollAt.set(url, Date.now());
}

const pageKey = (url: string, pageNumber: number) => `${url}#${pageNumber}`;

/** Registered by the document store so a lazily opened page can fix its size. */
type PdfPageSizeHook = (url: string, pageNumber: number, widthMm: number, heightMm: number) => void;
let pdfPageSizeHook: PdfPageSizeHook | null = null;
export function setPdfPageSizeHook(hook: PdfPageSizeHook | null): void {
  pdfPageSizeHook = hook;
}
/** Max two pdf.js rasters at once; the newest scroll target starts first. */
const renderQueue = createRenderQueue(2);
/** Renders currently drawing a page; cleanup must wait for them. */
const activeRenders = new Map<string, number>();
/** Main-viewport pages; a mounted page keeps its operator list warm. */
const mountedPages = new Map<string, number>();
/** Pages evicted while busy, cleaned as soon as they go idle. */
const pendingCleanup = new Map<string, PdfPage>();

interface PageCache {
  pages: Map<number, PdfPage>;
  order: number[];
}
const pageCache = new Map<string, PageCache>();

interface DocumentRenderState {
  /** Renders drawing right now for this URL. */
  active: number;
  /** Renders waiting in the queue for this URL. */
  queued: number;
  /** Completed renders since the last doc.cleanup(true). */
  rendered: number;
  timer: number | null;
  cleaning: Promise<void> | null;
}
const documentRenders = new Map<string, DocumentRenderState>();

function documentRenderState(url: string): DocumentRenderState {
  let state = documentRenders.get(url);
  if (!state) {
    state = { active: 0, queued: 0, rendered: 0, timer: null, cleaning: null };
    documentRenders.set(url, state);
  }
  return state;
}

function cancelScheduledDocCleanup(state: DocumentRenderState): void {
  if (state.timer === null) return;
  window.clearTimeout(state.timer);
  state.timer = null;
}

/** After a scroll burst, purge non-mounted pages and PDF.js's worker image caches. */
function scheduleDocCleanup(url: string): void {
  const state = documentRenderState(url);
  if (state.timer !== null || state.cleaning) return;
  if (state.active > 0 || state.queued > 0) return;
  if (state.rendered < DOC_CLEANUP_RENDER_THRESHOLD) return;
  state.timer = window.setTimeout(() => {
    state.timer = null;
    void cleanDocumentIfIdle(url);
  }, DOC_CLEANUP_IDLE_MS);
}

async function purgeDocumentCaches(url: string): Promise<void> {
  const cache = pageCache.get(url);
  if (cache) {
    for (const pageNumber of [...cache.order]) {
      if ((mountedPages.get(pageKey(url, pageNumber)) ?? 0) > 0) continue;
      const page = cache.pages.get(pageNumber);
      cache.pages.delete(pageNumber);
      const at = cache.order.indexOf(pageNumber);
      if (at >= 0) cache.order.splice(at, 1);
      if (page) cleanupPageIfIdle(url, pageNumber, page);
    }
  }
  // Use the cached document only: a tab closed mid-cleanup must not be reopened.
  const cached = documentCache.get(url);
  if (!cached) return;
  const doc = await cached;
  await doc.cleanup(true);
}

async function cleanDocumentIfIdle(url: string): Promise<void> {
  const state = documentRenderState(url);
  if (state.cleaning || state.active > 0 || state.queued > 0) return;
  if (state.rendered < DOC_CLEANUP_RENDER_THRESHOLD) return;
  state.rendered = 0;
  const work = (async () => {
    await purgeDocumentCaches(url);
  })();
  // New renders wait on this gate: PDF.js forbids cleanup during a render.
  state.cleaning = work;
  try {
    await work;
  } catch {
    // Cleanup is best effort; the next render still works from a cold cache.
  } finally {
    state.cleaning = null;
  }
  scheduleDocCleanup(url);
}

/** Resolve once no render is drawing this document; no polling. */
function waitForNoActiveRenders(url: string, state: DocumentRenderState): Promise<void> {
  if (state.active === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const list = idleWaiters.get(url) ?? [];
    list.push(resolve);
    idleWaiters.set(url, list);
  });
}

function releaseIdleWaiters(url: string, state: DocumentRenderState): void {
  if (state.active > 0) return;
  const list = idleWaiters.get(url);
  if (!list) return;
  idleWaiters.delete(url);
  for (const resolve of list) resolve();
}

/**
 * Mid-scroll checkpoint: after enough painted pages, gate new jobs, let the
 * current ones finish, then purge. Started after the render count is released,
 * never from inside a queue slot, so it cannot deadlock.
 */
function maybeForceDocCleanup(url: string): void {
  const state = documentRenderState(url);
  if (state.cleaning || state.rendered < DOC_CLEANUP_FORCE_THRESHOLD) return;
  if (Date.now() - (lastScrollAt.get(url) ?? 0) > DOC_SCROLL_ACTIVE_MS) return;
  const work = (async () => {
    await waitForNoActiveRenders(url, state);
    try {
      await purgeDocumentCaches(url);
    } finally {
      state.rendered = 0;
    }
  })();
  // Gate queued jobs before the first await, exactly like the idle cleanup.
  state.cleaning = work;
  void work
    .catch(() => {
      // Cleanup is best effort; rendering resumes from a cold cache.
    })
    .finally(() => {
      if (state.cleaning === work) state.cleaning = null;
    });
}

/** True for the native range-backed URLs, including duplicate-tab `?copy=` variants. */
export function isStreamingPdfUrl(url: string): boolean {
  return (
    url.startsWith("pmpdf://") ||
    url.startsWith("http://pmpdf.localhost/") ||
    url.startsWith("https://pmpdf.localhost/")
  );
}

export function getPdfDocument(url: string, password?: string) {
  let cached = documentCache.get(url);
  if (!cached) {
    const auth = password !== undefined ? { password } : {};
    const promise = loadPdfjs().then((pdfjs) =>
      // Only the disk-backed `pmpdf` protocol streams with ranged reads; blob
      // URLs already hold their bytes and must keep the default loading mode.
      pdfjs.getDocument(
        isStreamingPdfUrl(url)
          ? {
              url,
              disableAutoFetch: true,
              disableStream: false,
              rangeChunkSize: 65536,
              canvasMaxAreaInBytes: CANVAS_MAX_AREA_BYTES,
              ...auth,
            }
          : { url, canvasMaxAreaInBytes: CANVAS_MAX_AREA_BYTES, ...auth },
      ).promise,
    );
    // A failed load must not poison the cache.
    void promise.catch(() => {
      if (documentCache.get(url) === promise) documentCache.delete(url);
    });
    documentCache.set(url, promise);
    cached = promise;
  }
  return cached;
}

/** Cancel the in-flight raster for a canvas and release its buffer. */
export function cancelPdfRender(canvas: HTMLCanvasElement): void {
  renderQueue.cancel(canvas);
  const task = renderTasks.get(canvas);
  if (!task) return;
  renderTasks.delete(canvas);
  task.cancel();
}

function documentPageCache(url: string): PageCache {
  let cache = pageCache.get(url);
  if (!cache) {
    cache = { pages: new Map(), order: [] };
    pageCache.set(url, cache);
  }
  return cache;
}

function touchPage(cache: PageCache, pageNumber: number): void {
  const at = cache.order.indexOf(pageNumber);
  if (at >= 0) cache.order.splice(at, 1);
  cache.order.push(pageNumber);
}

function pageIsBusy(key: string): boolean {
  return (activeRenders.get(key) ?? 0) > 0 || (mountedPages.get(key) ?? 0) > 0;
}

/** Clean once nothing can still be drawing or reusing the page. */
function cleanupPageIfIdle(url: string, pageNumber: number, page: PdfPage): void {
  const key = pageKey(url, pageNumber);
  if (pageIsBusy(key)) {
    pendingCleanup.set(key, page);
    return;
  }
  pendingCleanup.delete(key);
  page.cleanup();
}

function finishPendingCleanup(key: string): void {
  if ((activeRenders.get(key) ?? 0) > 0 || (mountedPages.get(key) ?? 0) > 0) return;
  const page = pendingCleanup.get(key);
  if (!page) return;
  pendingCleanup.delete(key);
  page.cleanup();
}

/** Called by the main viewport; thumbnail canvases must not register. */
export function markPdfPageMounted(url: string, pageNumber: number, mounted: boolean): void {
  const key = pageKey(url, pageNumber);
  const count = mountedPages.get(key) ?? 0;
  if (mounted) {
    mountedPages.set(key, count + 1);
    return;
  }
  if (count > 1) {
    mountedPages.set(key, count - 1);
    return;
  }
  mountedPages.delete(key);
  finishPendingCleanup(key);
}

async function getCachedPdfPage(url: string, pageNumber: number): Promise<PdfPage> {
  const doc = await getPdfDocument(url);
  const cache = documentPageCache(url);
  let page = cache.pages.get(pageNumber);
  let loaded = false;
  if (!page) {
    const loadedPage = await doc.getPage(pageNumber);
    // A concurrent caller may have inserted the same proxy while we awaited.
    page = cache.pages.get(pageNumber) ?? loadedPage;
    loaded = page === loadedPage;
    cache.pages.set(pageNumber, page);
  }
  // Mixed-size books lie about later pages until one is opened. Report the real
  // size once, so layout and export stop using page 1's guess.
  if (loaded && pageNumber > 1) {
    try {
      const viewport = page.getViewport({ scale: 1 });
      pdfPageSizeHook?.(url, pageNumber, (viewport.width * 25.4) / 72, (viewport.height * 25.4) / 72);
    } catch {
      // A size hint is best effort; rendering still works with the guess.
    }
  }
  pendingCleanup.delete(pageKey(url, pageNumber));
  touchPage(cache, pageNumber);
  while (cache.order.length > MAX_CACHED_PAGES) {
    const evicted = cache.order.shift();
    if (evicted === undefined) break;
    const evictedPage = cache.pages.get(evicted);
    cache.pages.delete(evicted);
    if (evictedPage) cleanupPageIfIdle(url, evicted, evictedPage);
  }
  return page;
}

/** Safe cleanup for thumbnail and text reads that bypass the LRU. */
export function cleanupPdfPageIfIdle(url: string, pageNumber: number): void {
  const page = pageCache.get(url)?.pages.get(pageNumber);
  if (page) cleanupPageIfIdle(url, pageNumber, page);
}

/** Drop a cached document (and its worker memory) when its tab closes. */
export function releasePdfDocument(url: string): void {
  const prefix = `${url}#`;
  for (const key of [...pageTextCache.keys()]) {
    if (key.startsWith(prefix)) pageTextCache.delete(key);
  }
  for (const key of [...pageTextPending.keys()]) {
    if (key.startsWith(prefix)) pageTextPending.delete(key);
  }
  for (const key of [...pagePlainTextCache.keys()]) {
    if (key.startsWith(prefix)) pagePlainTextCache.delete(key);
  }
  for (const key of [...activeRenders.keys()]) {
    if (key.startsWith(prefix)) activeRenders.delete(key);
  }
  for (const key of [...mountedPages.keys()]) {
    if (key.startsWith(prefix)) mountedPages.delete(key);
  }
  for (const key of [...pendingCleanup.keys()]) {
    if (key.startsWith(prefix)) pendingCleanup.delete(key);
  }
  const renderState = documentRenders.get(url);
  if (renderState) {
    cancelScheduledDocCleanup(renderState);
    documentRenders.delete(url);
  }
  lastScrollAt.delete(url);
  const waiters = idleWaiters.get(url);
  if (waiters) {
    idleWaiters.delete(url);
    for (const resolve of waiters) resolve();
  }
  pageCache.delete(url);
  const cached = documentCache.get(url);
  if (!cached) return;
  documentCache.delete(url);
  void cached
    .then((doc) => (doc as unknown as { destroy?: () => Promise<void> }).destroy?.())
    .catch(() => undefined);
}

export interface PdfPageText {
  items: unknown[];
  viewportHeight: number;
}

/** Search needs every page's text but only keeps a few pages' items in memory. */
const MAX_CACHED_PAGE_TEXT = 20;
const pageTextCache = new Map<string, PdfPageText>();
const pageTextPending = new Map<string, Promise<PdfPageText>>();
/** Normalized page text, capped: searching a whole book must not grow memory without bound. */
const MAX_CACHED_PLAIN_TEXT = 1200;
const pagePlainTextCache = new Map<string, string>();

function cachePageText(key: string, text: PdfPageText): void {
  pageTextCache.delete(key);
  pageTextCache.set(key, text);
  while (pageTextCache.size > MAX_CACHED_PAGE_TEXT) {
    const oldest = pageTextCache.keys().next().value;
    if (oldest === undefined) break;
    pageTextCache.delete(oldest);
  }
}

function cachePlainText(key: string, plain: string): void {
  pagePlainTextCache.delete(key);
  pagePlainTextCache.set(key, plain);
  while (pagePlainTextCache.size > MAX_CACHED_PLAIN_TEXT) {
    const oldest = pagePlainTextCache.keys().next().value;
    if (oldest === undefined) break;
    pagePlainTextCache.delete(oldest);
  }
}

export function getPdfPageText(url: string, pageNumber: number): Promise<PdfPageText> {
  const key = pageKey(url, pageNumber);
  const cached = pageTextCache.get(key);
  if (cached) {
    cachePageText(key, cached);
    return Promise.resolve(cached);
  }
  const pending = pageTextPending.get(key);
  if (pending) return pending;
  const request = getPdfDocument(url)
    .then(async (doc) => {
      const page = await doc.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        return { items: content.items as unknown[], viewportHeight: page.getViewport({ scale: 1 }).height };
      } finally {
        // Text extraction bypasses the render LRU; release the page as soon as it is idle.
        cleanupPageIfIdle(url, pageNumber, page);
        cleanupPdfPageIfIdle(url, pageNumber);
      }
    })
    .then((text) => {
      pageTextPending.delete(key);
      cachePageText(key, text);
      return text;
    })
    .catch((error: unknown) => {
      // A failed extraction must not poison the cache.
      pageTextPending.delete(key);
      throw error;
    });
  pageTextPending.set(key, request);
  return request;
}

/** Page text normalized for matching, without keeping the detailed items around. */
export function getPdfPagePlainText(url: string, pageNumber: number): Promise<string> {
  const key = pageKey(url, pageNumber);
  const cached = pagePlainTextCache.get(key);
  if (cached !== undefined) {
    cachePlainText(key, cached);
    return Promise.resolve(cached);
  }
  return getPdfPageText(url, pageNumber).then((text) => {
    const plain = normalizeSearchText(
      (text.items as { str?: string }[]).map((item) => (typeof item.str === "string" ? item.str : "")).join(" "),
    );
    cachePlainText(key, plain);
    return plain;
  });
}

/** One shared scratch canvas: only re-renders need it; it is serialized below. */
let scratchCanvas: HTMLCanvasElement | null = null;
let scratchLock: Promise<unknown> = Promise.resolve();

function getScratchCanvas(): HTMLCanvasElement {
  scratchCanvas ??= document.createElement("canvas");
  return scratchCanvas;
}

/** Serialize scratch use: two concurrent pdf.js rasters cannot share one buffer. */
function withScratch<T>(work: (scratch: HTMLCanvasElement) => Promise<T>): Promise<T> {
  const run = scratchLock.then(
    () => work(getScratchCanvas()),
    () => work(getScratchCanvas()),
  );
  scratchLock = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function zeroCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** Rasterise one page into a canvas at `quality` device pixels per CSS pixel. */
export async function renderPdfPage(
  url: string,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  cssWidthPx: number,
  cssHeightPx: number,
  quality: number,
): Promise<boolean> {
  const wasConnected = canvas.isConnected;
  const state = documentRenderState(url);
  state.queued += 1;
  let started = false;
  let paintedResult = false;
  try {
    await renderQueue.run({
      id: canvas,
      // Unmounted while queued: skip the raster. Offscreen snapshots were never
      // connected and must still render.
      isValid: () => !wasConnected || canvas.isConnected,
      run: async (isCancelled) => {
        started = true;
        state.queued -= 1;
        // PDF.js forbids doc.cleanup() during a render, so wait for the gate.
        if (state.cleaning) await state.cleaning;
        if (isCancelled() || (wasConnected && !canvas.isConnected)) return;
        cancelScheduledDocCleanup(state);
        state.active += 1;
        let painted = false;
        try {
          painted = await rasterizePage(url, pageNumber, canvas, cssWidthPx, cssHeightPx, quality, isCancelled, wasConnected);
          paintedResult = painted;
        } finally {
          state.active -= 1;
          if (painted) state.rendered += 1;
          releaseIdleWaiters(url, state);
          // Started only after the count is released; it never runs in this slot.
          if (painted) maybeForceDocCleanup(url);
          scheduleDocCleanup(url);
        }
      },
    });
  } finally {
    // A skipped job never entered `run`, so release its queued slot here.
    if (!started) {
      state.queued -= 1;
      scheduleDocCleanup(url);
    }
  }
  return paintedResult;
}

async function rasterizePage(
  url: string,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  cssWidthPx: number,
  cssHeightPx: number,
  quality: number,
  isCancelled: () => boolean,
  wasConnected: boolean,
): Promise<boolean> {
  // A newer render supersedes the in-flight one for this canvas.
  const previous = renderTasks.get(canvas);
  if (previous) {
    renderTasks.delete(canvas);
    previous.cancel();
  }
  const key = pageKey(url, pageNumber);
  activeRenders.set(key, (activeRenders.get(key) ?? 0) + 1);
  try {
    const page = await getCachedPdfPage(url, pageNumber);
    if (isCancelled() || (wasConnected && !canvas.isConnected)) return false;
    const base = page.getViewport({ scale: 1 });
    // 0.75 is deliberate: low zoom reuses a smaller raster instead of flooring at 1x.
    let pixelRatio = Math.max(0.75, Math.min(4, quality));
    // A huge page at high zoom would allocate a canvas the browser refuses.
    const limit = Math.min(
      MAX_CANVAS_SIDE / (cssWidthPx * pixelRatio),
      MAX_CANVAS_SIDE / (cssHeightPx * pixelRatio),
      Math.sqrt(MAX_CANVAS_PIXELS / (cssWidthPx * cssHeightPx * pixelRatio * pixelRatio)),
    );
    if (limit < 1) pixelRatio *= limit;
    const width = Math.max(1, Math.round(cssWidthPx * pixelRatio));
    const height = Math.max(1, Math.round(cssHeightPx * pixelRatio));
    const viewport = page.getViewport({ scale: width / base.width });
    // A zero backing store marks an unpainted canvas: paint it directly instead
    // of allocating a full offscreen buffer just to blit it over.
    if (canvas.width === 0 || canvas.height === 0) {
      return await renderDirect(page, canvas, viewport, width, height, isCancelled, wasConnected);
    }
    return await renderIntoScratch(page, canvas, viewport, width, height, isCancelled);
  } finally {
    const active = (activeRenders.get(key) ?? 1) - 1;
    if (active > 0) activeRenders.set(key, active);
    else {
      activeRenders.delete(key);
      finishPendingCleanup(key);
    }
  }
}

async function renderDirect(
  page: PdfPage,
  canvas: HTMLCanvasElement,
  viewport: ReturnType<PdfPage["getViewport"]>,
  width: number,
  height: number,
  isCancelled: () => boolean,
  wasConnected: boolean,
): Promise<boolean> {
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    zeroCanvas(canvas);
    return false;
  }
  // An alpha:false canvas resets to opaque black; white avoids a dark flash
  // while PDF.js paints.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  let task: { promise: Promise<void>; cancel: () => void } | null = null;
  try {
    task = page.render({ canvas, viewport });
    renderTasks.set(canvas, task);
    await task.promise;
    // A newer render owns the canvas, or the page scrolled away: drop it.
    // An offscreen canvas (snapshot export) was never connected and is valid.
    if (isCancelled() || (wasConnected && !canvas.isConnected) || renderTasks.get(canvas) !== task) {
      if (!renderTasks.get(canvas) || renderTasks.get(canvas) === task) zeroCanvas(canvas);
      return false;
    }
    return true;
  } catch {
    // A cancelled render is expected while zooming or switching pages.
    if (!renderTasks.get(canvas) || renderTasks.get(canvas) === task) zeroCanvas(canvas);
    return false;
  } finally {
    if (task && renderTasks.get(canvas) === task) renderTasks.delete(canvas);
  }
}

async function renderIntoScratch(
  page: PdfPage,
  canvas: HTMLCanvasElement,
  viewport: ReturnType<PdfPage["getViewport"]>,
  width: number,
  height: number,
  isCancelled: () => boolean,
): Promise<boolean> {
  return withScratch(async (scratch) => {
    scratch.width = width;
    scratch.height = height;
    const scratchContext = scratch.getContext("2d", { alpha: false });
    if (!scratchContext) {
      zeroCanvas(scratch);
      return false;
    }
    // Same black-reset guard as renderDirect; transparent PDF pixels stay white.
    scratchContext.fillStyle = "#ffffff";
    scratchContext.fillRect(0, 0, width, height);
    let task: { promise: Promise<void>; cancel: () => void } | null = null;
    try {
      task = page.render({ canvas: scratch, viewport });
      renderTasks.set(canvas, task);
      await task.promise;
      if (isCancelled() || renderTasks.get(canvas) !== task) return false;
      // Resize and blit in one synchronous step, so the old bitmap never disappears.
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d", { alpha: false })?.drawImage(scratch, 0, 0);
      return true;
    } catch {
      // A cancelled re-render keeps the previously painted bitmap.
      return false;
    } finally {
      if (task && renderTasks.get(canvas) === task) renderTasks.delete(canvas);
      // Free the backing store even when the render was cancelled.
      zeroCanvas(scratch);
    }
  });
}

export type PersistenceMode = "editable" | "flattened";

export interface PdfExportPage {
  templateId: string;
  landscape: boolean;
  rotation: 0 | 90 | 180 | 270;
  widthMm: number;
  heightMm: number;
  /** 1-based page in the source PDF, when this page came from one. */
  pdfPageIndex?: number;
  cropBox?: { xMm: number; yMm: number; widthMm: number; heightMm: number };
  paperInk?: string;
  annotations: Annotation[];
}

export interface PdfExportInput {
  title: string;
  pages: PdfExportPage[];
  sourceBytes?: Uint8Array;
  mode: PersistenceMode;
  /** Outline entries kept in the sidecar so a reopened tab has its bookmarks back. */
  bookmarks?: PdfBookmark[];
  /** True when sourceBytes is ephemeral and may be transferred, not copied. */
  transferSource?: boolean;
  /** Transparent annotation-only sheet: no paper, outlines or sidecar. */
  overlayOnly?: boolean;
  /** Called once per export when annotations could not be rendered into the PDF. */
  onDropped?: (count: number) => void;
}

export interface SerializedPage {
  templateId: string;
  landscape: boolean;
  rotation: number;
  widthMm: number;
  heightMm: number;
  pdfPageIndex?: number;
  cropBox?: { xMm: number; yMm: number; widthMm: number; heightMm: number };
  paperInk?: string;
  annotations: Annotation[];
  /** v2: whether this page came from the source PDF or a parametric paper sheet. */
  sourceKind?: "pdf" | "paper";
  /** v2: `/Contents` streams on the copied page before the ink stream was appended. */
  cleanStreamCount?: number;
  /** v2: rotation added on top of the copied page's own rotation. */
  addedRotation?: number;
  /** v2: a `/CropBox` was applied over the copied page. */
  appliedCropBox?: boolean;
  /** v2: the copied page's explicit `/CropBox` before ours, as `[x, y, width, height]` points. */
  sourceCropBox?: [number, number, number, number];
}

export interface SerializedDocument {
  version: 1 | 2;
  title: string;
  savedAt: string;
  pages: SerializedPage[];
  bookmarks?: PdfBookmark[];
  /** v2: annotated source pages carry one marked `/PDFMasterInk` content stream. */
  bakedInkStream?: boolean;
  /** An incremental save: the clean base's length inside the file. */
  baseByteLength?: number;
}

export function encodeSidecar(document: SerializedDocument): string {
  return SIDECAR_PREFIX + bytesToBase64(new TextEncoder().encode(JSON.stringify(document)));
}

export function decodeSidecar(value: string): SerializedDocument | null {
  if (!value.startsWith(SIDECAR_PREFIX)) return null;
  try {
    const json = new TextDecoder().decode(base64ToBytes(value.slice(SIDECAR_PREFIX.length)));
    const parsed = JSON.parse(json) as SerializedDocument;
    if (!((parsed.version === 1 || parsed.version === 2) && Array.isArray(parsed.pages))) return null;
    // A sidecar may come from an untrusted PDF: every annotation is validated and
    // colours are forced to plain hex, and stamps may only point at local images.
    for (const page of parsed.pages) {
      if (!page || !Array.isArray(page.annotations)) continue;
      page.annotations = page.annotations
        .map((annotation) => sanitizeAnnotation(annotation))
        .filter((annotation): annotation is Annotation => annotation !== null);
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Cheap ASCII scan: most PDFs have no sidecar, so avoid parsing those entirely. */
function containsAsciiBytes(bytes: Uint8Array, needle: Uint8Array): boolean {
  const limit = bytes.length - needle.length;
  let index = bytes.indexOf(needle[0]);
  while (index >= 0 && index <= limit) {
    let offset = 1;
    while (offset < needle.length && bytes[index + offset] === needle[offset]) offset += 1;
    if (offset === needle.length) return true;
    index = bytes.indexOf(needle[0], index + 1);
  }
  return false;
}

function containsAscii(bytes: Uint8Array, text: string): boolean {
  return containsAsciiBytes(bytes, textEncoder.encode(text));
}

/**
 * Stack-safe PDF text decoding: pdf-lib's `decodeText()` passes every byte to
 * `String.fromCodePoint.apply`, which overflows the call stack on large sidecars.
 */
function decodePdfStringText(value: PDFString | PDFHexString): string {
  const bytes = value.asBytes();
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  return bytesToLatin1(bytes);
}

function readSidecar(doc: PDFDocument): SerializedDocument | null {
  for (const key of SIDECAR_KEYS) {
    const value = doc.catalog.lookup(PDFName.of(key));
    if (value instanceof PDFString || value instanceof PDFHexString) {
      const decoded = decodeSidecar(decodePdfStringText(value));
      if (decoded) return decoded;
    }
  }
  return null;
}

/** Async sidecar reader used by the import path and tests. */
export async function loadSidecar(bytes: Uint8Array): Promise<SerializedDocument | null> {
  if (!hasSidecarMarker(bytes)) return null;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  return readSidecar(doc);
}

/** Cheap byte scan: does this file carry a Dipion Reader (or legacy v1.0.0) sidecar at all? */
export function hasSidecarMarker(bytes: Uint8Array): boolean {
  return SIDECAR_KEY_BYTES.some((needle) => containsAsciiBytes(bytes, needle));
}

/** Last index of an ASCII byte needle starting before `maxStartExclusive`, or -1. */
function lastIndexOfAsciiBytes(bytes: Uint8Array, needle: Uint8Array, maxStartExclusive = Infinity): number {
  const limit = Math.min(bytes.length - needle.length, maxStartExclusive - 1);
  let index = limit >= 0 ? bytes.lastIndexOf(needle[0], limit) : -1;
  while (index >= 0 && index <= limit) {
    let offset = 1;
    while (offset < needle.length && bytes[index + offset] === needle[offset]) offset += 1;
    if (offset === needle.length) return index;
    index = index > 0 ? bytes.lastIndexOf(needle[0], index - 1) : -1;
  }
  return -1;
}

function isPdfWhitespace(byte: number): boolean {
  return byte === 0 || byte === 9 || byte === 10 || byte === 12 || byte === 13 || byte === 32;
}

function bytesToLatin1(bytes: Uint8Array): string {
  let text = "";
  for (let index = 0; index < bytes.length; index += 8192) {
    text += String.fromCharCode(...bytes.subarray(index, Math.min(bytes.length, index + 8192)));
  }
  return text;
}

/** Parses the literal `(...)` or hex `<...>` string starting at `start`; null when malformed. */
function parseRawPdfString(bytes: Uint8Array, start: number): string | null {
  if (bytes[start] === 40) {
    const out: number[] = [];
    let depth = 1;
    let index = start + 1;
    while (index < bytes.length) {
      const byte = bytes[index];
      if (byte === 92) {
        const next = bytes[index + 1];
        if (next === undefined) return null;
        if (next === 10) {
          index += 2;
          continue;
        }
        if (next === 13) {
          index += bytes[index + 2] === 10 ? 3 : 2;
          continue;
        }
        if (next >= 48 && next <= 55) {
          let value = 0;
          let digits = 0;
          while (digits < 3 && index + 1 + digits < bytes.length) {
            const digit = bytes[index + 1 + digits];
            if (digit < 48 || digit > 55) break;
            value = value * 8 + (digit - 48);
            digits += 1;
          }
          out.push(value & 0xff);
          index += 1 + digits;
          continue;
        }
        const escapes: Record<number, number> = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 };
        out.push(escapes[next] ?? next);
        index += 2;
        continue;
      }
      if (byte === 40) depth += 1;
      else if (byte === 41) {
        depth -= 1;
        if (depth === 0) return bytesToLatin1(Uint8Array.from(out));
      }
      out.push(byte);
      index += 1;
    }
    return null;
  }
  if (bytes[start] === 60) {
    if (bytes[start + 1] === 60) return null;
    const hex: number[] = [];
    let index = start + 1;
    while (index < bytes.length && bytes[index] !== 62) {
      const byte = bytes[index];
      if (!isPdfWhitespace(byte)) {
        const digit =
          byte >= 48 && byte <= 57 ? byte - 48 : byte >= 65 && byte <= 70 ? byte - 55 : byte >= 97 && byte <= 102 ? byte - 87 : -1;
        if (digit < 0) return null;
        hex.push(digit);
      }
      index += 1;
    }
    if (index >= bytes.length) return null;
    if (hex.length % 2 === 1) hex.push(0);
    const out = new Uint8Array(hex.length / 2);
    for (let offset = 0; offset < out.length; offset += 1) out[offset] = hex[offset * 2] * 16 + hex[offset * 2 + 1];
    return bytesToLatin1(out);
  }
  return null;
}

/**
 * Finds the last `/DipionAnnotations` (or legacy `/PDFMasterAnnotations`)
 * string directly in raw bytes and decodes it — no PDF parser involved, so an
 * incremental file or a pure-paper document can be reopened even when pdf-lib
 * would choke on its xref chain.
 */
export function extractRawSidecar(bytes: Uint8Array): SerializedDocument | null {
  for (let keyIndex = 0; keyIndex < SIDECAR_KEYS.length; keyIndex += 1) {
    const key = SIDECAR_KEYS[keyIndex];
    const needle = SLASH_SIDECAR_KEY_BYTES[keyIndex];
    // Step backward: a later junk occurrence must not hide an earlier valid sidecar.
    let at = lastIndexOfAsciiBytes(bytes, needle);
    while (at >= 0) {
      let index = at + 1 + key.length;
      while (index < bytes.length && isPdfWhitespace(bytes[index])) index += 1;
      if (index < bytes.length && (bytes[index] === 40 || bytes[index] === 60)) {
        const value = parseRawPdfString(bytes, index);
        const decoded = value ? decodeSidecar(value) : null;
        if (decoded) return decoded;
      }
      at = lastIndexOfAsciiBytes(bytes, needle, at);
    }
  }
  return null;
}

const TAIL_SCAN_BYTES = 2 * 1024 * 1024;
const TRAILER_WINDOW_BYTES = 1024 * 1024;

function readAsciiNumber(bytes: Uint8Array, from: number): number | null {
  let at = from;
  while (at < bytes.length && isPdfWhitespace(bytes[at])) at += 1;
  let end = at;
  while (end < bytes.length && bytes[end] >= 48 && bytes[end] <= 57) end += 1;
  if (end === at) return null;
  const value = Number.parseInt(bytesToLatin1(bytes.subarray(at, end)), 10);
  return Number.isSafeInteger(value) ? value : null;
}

function trailerNumber(chunk: Uint8Array): number | null {
  let at = lastIndexOfAsciiBytes(chunk, BASE_KEY_BYTES);
  while (at >= 0) {
    const value = readAsciiNumber(chunk, at + BASE_KEY_BYTES.length);
    if (value !== null) return value;
    at = lastIndexOfAsciiBytes(chunk, BASE_KEY_BYTES, at);
  }
  return null;
}

/**
 * Matches Rust's `read_tail`: only slice an incremental base when the final
 * trailer still agrees on `/PDFMasterBase`. If another PDF editor appended
 * its own update afterward, slicing would throw those edits away.
 */
function trailerMatchesBaseLength(bytes: Uint8Array, baseLength: number): boolean {
  if (bytes.length < 128 || baseLength < 100 || baseLength >= bytes.length) return false;
  const tailStart = Math.max(0, bytes.length - TAIL_SCAN_BYTES);
  const tail = bytes.subarray(tailStart);
  const relStartxref = lastIndexOfAsciiBytes(tail, STARTXREF_BYTES);
  if (relStartxref < 0) return false;
  const xrefAt = readAsciiNumber(tail, relStartxref + STARTXREF_BYTES.length);
  const startxrefAbs = tailStart + relStartxref;
  if (xrefAt === null || xrefAt < 100 || xrefAt >= startxrefAbs || baseLength >= xrefAt) return false;
  const headChunk = bytes.subarray(xrefAt, Math.min(startxrefAbs, xrefAt + TRAILER_WINDOW_BYTES));
  let trailerBase = trailerNumber(headChunk);
  if (trailerBase === null) {
    const endStart = Math.max(xrefAt, startxrefAbs - TRAILER_WINDOW_BYTES);
    trailerBase = trailerNumber(bytes.subarray(endStart, startxrefAbs));
  }
  return trailerBase === baseLength;
}

function rawBytesEndWithEof(bytes: Uint8Array): boolean {
  let end = bytes.length;
  while (end > 0 && isPdfWhitespace(bytes[end - 1])) end -= 1;
  if (end < 5) return false;
  return bytesToLatin1(bytes.subarray(end - 5, end)) === "%%EOF";
}

/** Loads a saved PDF once, returning its sidecar and the bytes with baked ink removed. */
export async function loadAndStripSidecarCore(
  bytes: Uint8Array,
  knownMarked?: boolean,
): Promise<{ sidecar: SerializedDocument | null; bytes: Uint8Array }> {
  if (knownMarked === false || (knownMarked === undefined && !hasSidecarMarker(bytes))) {
    return { sidecar: null, bytes };
  }
  // Raw-byte fast paths first: neither file class below needs pdf-lib at all,
  // so a parser failure on an incremental xref chain can never block reopening
  // them as editable.
  const raw = extractRawSidecar(bytes);
  const rawBaseLength = raw?.baseByteLength;
  if (
    raw &&
    typeof rawBaseLength === "number" &&
    rawBaseLength >= 100 &&
    rawBaseLength < bytes.length &&
    rawBytesEndWithEof(bytes.subarray(0, rawBaseLength)) &&
    trailerMatchesBaseLength(bytes, rawBaseLength)
  ) {
    return { sidecar: raw, bytes: bytes.slice(0, rawBaseLength) };
  }
  // Pure paper documents discard the PDF raster on open anyway.
  if (raw && raw.pages.length > 0 && raw.pages.every((page) => (page.sourceKind ? page.sourceKind === "paper" : !page.pdfPageIndex))) {
    return { sidecar: raw, bytes };
  }
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  const sidecar = readSidecar(pdf);
  // An incremental file's first `baseByteLength` bytes are the untouched PDF
  // only while the final trailer still agrees on `/PDFMasterBase`. If another
  // viewer appended an update afterward, keep the full file intact.
  const baseLength = sidecar?.baseByteLength;
  if (
    baseLength &&
    baseLength > 0 &&
    baseLength < bytes.length &&
    rawBytesEndWithEof(bytes.subarray(0, baseLength)) &&
    trailerMatchesBaseLength(bytes, baseLength)
  ) {
    return { sidecar, bytes: bytes.slice(0, baseLength) };
  }
  if (!stripBakedInkInPlace(pdf, sidecar)) return { sidecar, bytes };
  return { sidecar, bytes: await pdf.save({ useObjectStreams: false }) };
}

/**
 * Opens a saved PDF: the parse and ink strip run in the worker when possible,
 * with the same core on the main thread as the fallback. Files without the
 * sidecar marker (almost all third-party PDFs) never leave this thread.
 */
export async function loadAndStripSidecar(
  bytes: Uint8Array,
  knownMarked?: boolean,
): Promise<{ sidecar: SerializedDocument | null; bytes: Uint8Array }> {
  if (knownMarked === false || (knownMarked === undefined && !hasSidecarMarker(bytes))) {
    return { sidecar: null, bytes };
  }
  if (typeof Worker === "undefined") return loadAndStripSidecarCore(bytes, true);
  try {
    const client = await import("./pdfWorkerClient");
    return await client.stripInWorker(bytes);
  } catch {
    return loadAndStripSidecarCore(bytes, true);
  }
}

function hexToRgb(hex: string) {
  const clean = hex.replace("#", "");
  const value = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0");
  const number = Number.parseInt(value.slice(0, 6), 16);
  return rgb(((number >> 16) & 255) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255);
}

const DASH: Record<LineStyleName, (width: number) => number[]> = {
  solid: () => [],
  dash: (width) => [Math.max(1.2, width * 4), Math.max(0.8, width * 2.4)],
  dot: (width) => [Math.max(0.2, width), Math.max(0.9, width * 2.2)],
  "dash-dot": (width) => [Math.max(1.4, width * 5), Math.max(0.8, width * 2), Math.max(0.2, width), Math.max(0.8, width * 2)],
};

interface DrawContext {
  pdf: PDFDocument;
  page: PDFPage;
  widthMm: number;
  heightMm: number;
  fonts: Map<StandardFonts, Promise<PDFFont>>;
  images: Map<string, Promise<PDFImage | null>>;
  formulas: Map<string, Promise<PDFImage | null>>;
  /** Present when running from precomputed assets (worker or its fallback). */
  assets?: ExportAssets;
  /** Precomputed raster for this annotation's non-WinAnsi text. */
  textRaster?: Uint8Array;
  /** Shared counter: annotations that fail to render are reported, never silent. */
  dropped: { count: number };
}

function reportDrop(dropped: { count: number }, annotation: Annotation, reason: string): void {
  dropped.count += 1;
  console.warn(`Dipion Reader: annotation ${annotation.id} (${annotation.type}) could not be rendered: ${reason}`);
}

/** One shared `/Multiply` graphics state per exported document. */
const multiplyGStates = new WeakMap<PDFDocument, PDFRef>();

function ensureMultiplyGState(pdf: PDFDocument, page: PDFPage): PDFName {
  let ref = multiplyGStates.get(pdf);
  if (!ref) {
    ref = pdf.context.register(pdf.context.obj({ Type: PDFName.of("ExtGState"), BM: PDFName.of("Multiply") }));
    multiplyGStates.set(pdf, ref);
  }
  let resources = page.node.Resources();
  if (!resources) {
    resources = pdf.context.obj({});
    page.node.set(PDFName.of("Resources"), resources);
  }
  let extGState = resources.lookupMaybe(PDFName.of("ExtGState"), PDFDict);
  if (!extGState) {
    extGState = PDFDict.withContext(pdf.context);
    resources.set(PDFName.of("ExtGState"), extGState);
  }
  extGState.set(PDFName.of("PMMultiply"), ref);
  return PDFName.of("PMMultiply");
}

function fontFor(context: DrawContext, name: StandardFonts): Promise<PDFFont> {
  let font = context.fonts.get(name);
  if (!font) {
    font = context.pdf.embedFont(name);
    context.fonts.set(name, font);
  }
  return font;
}

function standardFontFor(annotation: TextAnnotation): StandardFonts {
  if (annotation.fontFamily === "Courier") {
    if (annotation.bold && annotation.italic) return StandardFonts.CourierBoldOblique;
    if (annotation.bold) return StandardFonts.CourierBold;
    if (annotation.italic) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (annotation.fontFamily === "TimesRoman") {
    if (annotation.bold && annotation.italic) return StandardFonts.TimesRomanBoldItalic;
    if (annotation.bold) return StandardFonts.TimesRomanBold;
    if (annotation.italic) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (annotation.bold && annotation.italic) return StandardFonts.HelveticaBoldOblique;
  if (annotation.bold) return StandardFonts.HelveticaBold;
  if (annotation.italic) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

/** CSS-style clockwise rotation around a centre, in screen (y-down) millimetres. */
function rotateMm(point: Pt, center: Pt, rotation: number): Pt {
  const angle = (rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = point[0] - center[0];
  const dy = point[1] - center[1];
  return [center[0] + dx * cos - dy * sin, center[1] + dx * sin + dy * cos];
}

function toPdfPoint(point: Pt, heightMm: number): { x: number; y: number } {
  return { x: point[0] * PT_PER_MM, y: (heightMm - point[1]) * PT_PER_MM };
}

/** Lower-left corner of a box after rotating it around its own centre. */
function rotatedLowerLeft(
  box: { xMm: number; yMm: number; widthMm: number; heightMm: number },
  rotation: number,
  heightMm: number,
): { x: number; y: number } {
  const center: Pt = [box.xMm + box.widthMm / 2, box.yMm + box.heightMm / 2];
  return toPdfPoint(rotateMm([box.xMm, box.yMm + box.heightMm], center, rotation), heightMm);
}

/** An annotation keeps no copy when its library stamp still resolves. */
async function stampImageUrl(
  annotation: Extract<Annotation, { type: "stamp" }>,
  assets?: ExportAssets,
): Promise<string | undefined> {
  if (annotation.imageUrl) return annotation.imageUrl;
  if (assets) return assets.stampUrls[annotation.stampId];
  const { resolveStamp } = await import("./customStamps");
  return resolveStamp(annotation.stampId)?.imageUrl;
}

async function embedStampImage(pdf: PDFDocument, imageUrl: string, assets?: ExportAssets): Promise<PDFImage | null> {
  // Only self-produced stamps may be fetched; anything else is ignored.
  if (!STAMP_URL_PREFIXES.some((prefix) => imageUrl.startsWith(prefix))) return null;
  const embed = async (bytes: Uint8Array): Promise<PDFImage | null> => {
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    return isJpeg ? pdf.embedJpg(bytes) : pdf.embedPng(bytes);
  };
  if (assets) {
    const bytes = assets.stampBytes[imageUrl];
    if (!bytes) return null;
    try {
      return await embed(bytes);
    } catch {
      return null;
    }
  }
  try {
    if (imageUrl.startsWith("data:")) {
      const comma = imageUrl.indexOf(",");
      const meta = imageUrl.slice(0, comma);
      const payload = imageUrl.slice(comma + 1);
      if (meta.includes("svg")) return null;
      return await embed(base64ToBytes(payload));
    }
    const response = await fetch(imageUrl);
    if (!response.ok) return null;
    return await embed(new Uint8Array(await response.arrayBuffer()));
  } catch {
    return null;
  }
}

/**
 * pdf-lib's `drawSvgPath` passes every generated operator to
 * `contentStream.push.apply`, which overflows the call stack for long ink
 * strokes. Build the same operator list (one path, one fill) and push it in
 * bounded chunks instead.
 */
function drawFilledInkPath(
  pdf: PDFDocument,
  page: PDFPage,
  path: string,
  heightMm: number,
  color: ReturnType<typeof rgb>,
  opacity: number,
): void {
  const graphicsState =
    opacity < 1
      ? page.node.newExtGState(
          "PMOpacity",
          pdf.context.obj({ Type: PDFName.of("ExtGState"), ca: PDFNumber.of(opacity) }),
        )
      : undefined;
  const operators = svgPathOperators(path, {
    x: 0,
    y: heightMm * PT_PER_MM,
    scale: PT_PER_MM,
    color,
    borderColor: undefined,
    borderWidth: 0,
    graphicsState,
  });
  const chunk = 2000;
  for (let index = 0; index < operators.length; index += chunk) {
    page.pushOperators(...operators.slice(index, index + chunk));
  }
}

async function drawAnnotation(context: DrawContext, annotation: Annotation): Promise<void> {
  const { page, heightMm } = context;
  if (annotation.hidden) return;
  const svgOptions = { x: 0, y: heightMm * PT_PER_MM, scale: PT_PER_MM };

  switch (annotation.type) {
    case "pen": {
      const style = annotation.penStyle ?? (annotation.sensitivity ? "pro" : "basic");
      const path = inkPath(annotation.points, annotation.thicknessMm, {
        ...penStyleOptions(style, annotation.pressureLevel ?? (annotation.sensitivity ? 55 : 0)),
        simulatePressure: false,
      });
      if (!path) return;
      drawFilledInkPath(context.pdf, page, path, heightMm, hexToRgb(annotation.color), annotation.opacity);
      return;
    }
    case "marker": {
      const path = markerPath(annotation.points, annotation.thicknessMm, annotation.tipStyle);
      if (!path) return;
      page.pushOperators(
        PDFOperator.of(PDFOperatorNames.PushGraphicsState),
        PDFOperator.of(PDFOperatorNames.SetGraphicsStateParams, [ensureMultiplyGState(context.pdf, page)]),
      );
      drawFilledInkPath(context.pdf, page, path, heightMm, hexToRgb(annotation.color), markerOpacity(annotation.opacity));
      page.pushOperators(PDFOperator.of(PDFOperatorNames.PopGraphicsState));
      return;
    }
    case "shape": {
      await drawShape(context, annotation, svgOptions);
      return;
    }
    case "stamp": {
      const url = await stampImageUrl(annotation, context.assets);
      const image = url ? await context.images.get(url) : null;
      if (!image) {
        reportDrop(context.dropped, annotation, url ? "stamp image could not be loaded" : "stamp image not found");
        return;
      }
      const width = annotation.widthMm * PT_PER_MM;
      const height = annotation.heightMm * PT_PER_MM;
      const cx = (annotation.xMm + annotation.widthMm / 2) * PT_PER_MM;
      const cy = (heightMm - annotation.yMm - annotation.heightMm / 2) * PT_PER_MM;
      const radians = (-annotation.rotation * Math.PI) / 180;
      const x = cx - (width / 2) * Math.cos(radians) + (height / 2) * Math.sin(radians);
      const yPos = cy - (width / 2) * Math.sin(radians) - (height / 2) * Math.cos(radians);
      // A negative scale mirrors the image around its lower-left corner, so move that corner first.
      const shiftX = (annotation.flipH ? width * Math.cos(radians) : 0) - (annotation.flipV ? height * Math.sin(radians) : 0);
      const shiftY = (annotation.flipH ? width * Math.sin(radians) : 0) + (annotation.flipV ? height * Math.cos(radians) : 0);
      page.drawImage(image, {
        x: x + shiftX,
        y: yPos + shiftY,
        width: annotation.flipH ? -width : width,
        height: annotation.flipV ? -height : height,
        opacity: annotation.opacity,
        rotate: degrees(-annotation.rotation),
      });
      return;
    }
    case "text": {
      await drawTextBox(context, annotation);
      return;
    }
    case "formula": {
      await drawFormula(context, annotation);
      return;
    }
  }
}

interface BoxFrame {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  rotation: number;
}

function drawBoxFill(
  context: DrawContext,
  box: BoxFrame,
  options: { fillColor?: string; fillTransparent?: boolean; borderColor: string; borderWidth: number; rounded?: boolean; opacity?: number },
): void {
  const { page, heightMm } = context;
  const opacity = options.opacity ?? 1;
  const corner = rotatedLowerLeft(box, box.rotation, heightMm);
  const color = options.fillTransparent ? undefined : options.fillColor ? hexToRgb(options.fillColor) : undefined;
  if (options.rounded) {
    const radius = Math.min(3, box.widthMm / 4, box.heightMm / 4);
    const x = box.xMm;
    const y = box.yMm;
    const w = box.widthMm;
    const h = box.heightMm;
    const boxCenter: Pt = [x + w / 2, y + h / 2];
    const pt = (px: number, py: number) => {
      const rotated = box.rotation ? rotateMm([px, py], boxCenter, box.rotation) : [px, py];
      return `${rotated[0]} ${rotated[1]}`;
    };
    const path =
      `M ${pt(x + radius, y)} L ${pt(x + w - radius, y)} Q ${pt(x + w, y)} ${pt(x + w, y + radius)} ` +
      `L ${pt(x + w, y + h - radius)} Q ${pt(x + w, y + h)} ${pt(x + w - radius, y + h)} ` +
      `L ${pt(x + radius, y + h)} Q ${pt(x, y + h)} ${pt(x, y + h - radius)} ` +
      `L ${pt(x, y + radius)} Q ${pt(x, y)} ${pt(x + radius, y)} Z`;
    page.drawSvgPath(path, {
      x: 0,
      y: heightMm * PT_PER_MM,
      scale: PT_PER_MM,
      color,
      opacity: color ? opacity : undefined,
      borderColor: options.borderWidth > 0 ? hexToRgb(options.borderColor) : undefined,
      borderWidth: options.borderWidth > 0 ? options.borderWidth * PT_PER_MM : undefined,
      borderOpacity: opacity,
    });
    return;
  }
  page.drawRectangle({
    x: corner.x,
    y: corner.y,
    width: box.widthMm * PT_PER_MM,
    height: box.heightMm * PT_PER_MM,
    rotate: degrees(-box.rotation),
    color,
    opacity: color ? opacity : undefined,
    borderColor: options.borderWidth > 0 ? hexToRgb(options.borderColor) : undefined,
    borderWidth: options.borderWidth > 0 ? options.borderWidth * PT_PER_MM : undefined,
    borderOpacity: opacity,
  });
}

async function drawTextBox(context: DrawContext, annotation: TextAnnotation): Promise<void> {
  const { page, heightMm } = context;
  const box: BoxFrame = {
    xMm: annotation.xMm,
    yMm: annotation.yMm,
    widthMm: annotation.widthMm,
    heightMm: annotation.heightMm,
    rotation: annotation.rotation,
  };
  const opacity = annotation.opacity;
  const center: Pt = [annotation.xMm + annotation.widthMm / 2, annotation.yMm + annotation.heightMm / 2];

  if (annotation.frameType === 3) {
    drawBoxFill(
      context,
      { ...box, xMm: box.xMm + 1.3, yMm: box.yMm + 1.3 },
      {
        fillColor: "#14161b",
        fillTransparent: false,
        borderColor: annotation.frameColor,
        borderWidth: 0,
        rounded: true,
        opacity: 0.18 * annotation.opacity,
      },
    );
  }
  drawBoxFill(context, box, {
    fillColor: annotation.boxFillColor,
    fillTransparent: annotation.boxFillTransparent,
    borderColor: annotation.frameColor,
    borderWidth: annotation.frameType === 0 ? 0 : annotation.lineWidthMm,
    rounded: annotation.frameType === 2,
    opacity: annotation.opacity,
  });

  if (!annotation.text) return;
  const layout = layoutText(annotation);
  if (needsTextRaster(annotation)) {
    // Non-standard families and non-WinAnsi scripts are embedded as a raster.
    let rasterBytes: Uint8Array | null = null;
    if (context.assets) {
      rasterBytes = context.textRaster ?? null;
    } else {
      const { rasterizeTextAnnotation } = await import("./raster");
      const raster = await rasterizeTextAnnotation(annotation);
      const comma = raster?.dataUrl.indexOf(",") ?? -1;
      if (raster && comma >= 0) rasterBytes = base64ToBytes(raster.dataUrl.slice(comma + 1));
    }
    if (!rasterBytes) {
      reportDrop(context.dropped, annotation, "text raster could not be created");
      return;
    }
    try {
      const image = await context.pdf.embedPng(rasterBytes);
      const corner = rotatedLowerLeft(
        { xMm: annotation.xMm, yMm: annotation.yMm, widthMm: annotation.widthMm, heightMm: annotation.heightMm },
        annotation.rotation,
        heightMm,
      );
      page.drawImage(image, {
        x: corner.x,
        y: corner.y,
        width: annotation.widthMm * PT_PER_MM,
        height: annotation.heightMm * PT_PER_MM,
        opacity,
        rotate: degrees(-annotation.rotation),
      });
    } catch (error) {
      // A page that cannot take the raster still saves the vector frame.
      reportDrop(context.dropped, annotation, error instanceof Error ? error.message : String(error));
    }
    return;
  }
  const font = await fontFor(context, standardFontFor(annotation));
  const padding = TEXT_PADDING_MM;
  const fontSizeMm = layout.fontSizePt * PT_TO_MM;

  // Clip the text to its rotated box so wrapped lines can never paint outside.
  const corners: Pt[] = [
    [annotation.xMm, annotation.yMm],
    [annotation.xMm + annotation.widthMm, annotation.yMm],
    [annotation.xMm + annotation.widthMm, annotation.yMm + annotation.heightMm],
    [annotation.xMm, annotation.yMm + annotation.heightMm],
  ].map((corner) => rotateMm(corner as Pt, center, annotation.rotation));
  const pdfCorners = corners.map((corner) => toPdfPoint(corner, heightMm));
  page.pushOperators(pushGraphicsState());
  page.pushOperators(
    moveTo(pdfCorners[0].x, pdfCorners[0].y),
    lineTo(pdfCorners[1].x, pdfCorners[1].y),
    lineTo(pdfCorners[2].x, pdfCorners[2].y),
    lineTo(pdfCorners[3].x, pdfCorners[3].y),
    closePath(),
    clip(),
    endPath(),
  );
  try {
    for (const line of layout.lines) {
      if (!line.text) continue;
      const size = annotation.script === "normal" ? layout.fontSizePt : layout.fontSizePt * 0.72;
      const widthMm = font.widthOfTextAtSize(line.text, size) / PT_PER_MM;
      const paragraphDir = resolveParagraphDir(annotation.dir, line.text);
      const align = resolveLineAlign(annotation.align, annotation.dir, paragraphDir);
      let xMm = annotation.xMm + padding;
      if (align === "center") xMm = annotation.xMm + (annotation.widthMm - widthMm) / 2;
      if (align === "right") xMm = annotation.xMm + annotation.widthMm - padding - widthMm;
      const scriptShiftMm =
        annotation.script === "sub" ? fontSizeMm * 0.22 : annotation.script === "super" ? -fontSizeMm * 0.3 : 0;
      const baselineMm =
        annotation.yMm + padding + line.topMm + fontSizeMm * 0.82 + scriptShiftMm;
      const start = toPdfPoint(rotateMm([xMm, baselineMm], center, annotation.rotation), heightMm);
      page.drawText(line.text, {
        x: start.x,
        y: start.y,
        size,
        font,
        color: hexToRgb(annotation.textColor),
        opacity,
        rotate: degrees(-annotation.rotation),
      });
      const under = (offsetMm: number, thickness: number) => {
        const yMm = baselineMm + offsetMm;
        const a = rotateMm([xMm, yMm], center, annotation.rotation);
        const b = rotateMm([xMm + widthMm, yMm], center, annotation.rotation);
        page.drawLine({
          start: toPdfPoint(a, heightMm),
          end: toPdfPoint(b, heightMm),
          thickness,
          color: hexToRgb(annotation.textColor),
          opacity,
        });
      };
      if (annotation.underline) under(0.55, Math.max(0.35, fontSizeMm * 0.07 * PT_PER_MM));
      if (annotation.strikeOut) under(-fontSizeMm * 0.28, Math.max(0.3, fontSizeMm * 0.06 * PT_PER_MM));
    }
  } finally {
    page.pushOperators(popGraphicsState());
  }
}

async function formulaImage(context: DrawContext, annotation: FormulaAnnotation): Promise<PDFImage | null> {
  const key = formulaAssetKey(annotation);
  let pending = context.formulas.get(key);
  if (!pending) {
    if (context.assets) {
      const bytes = context.assets.formulaBytes[key];
      pending = bytes ? context.pdf.embedPng(bytes).catch(() => null) : Promise.resolve(null);
    } else {
      pending = import("./formulaRaster")
        .then(({ formulaRasterMetrics, latexToPng }) => {
          const metrics = formulaRasterMetrics(annotation.widthMm, annotation.heightMm, annotation.fontSizePt);
          return latexToPng(
            annotation.latex,
            metrics.fontSizePx,
            metrics.widthPx,
            metrics.heightPx,
            annotation.color,
            annotation.displayMode !== false,
          );
        })
        .then((raster) => (raster ? context.pdf.embedPng(raster.dataUrl) : null))
        .catch(() => null);
    }
    context.formulas.set(key, pending);
  }
  return pending;
}

async function drawFormula(context: DrawContext, annotation: FormulaAnnotation): Promise<void> {
  const { page, heightMm } = context;
  if (!annotation.fillTransparent) {
    drawBoxFill(
      context,
      {
        xMm: annotation.xMm,
        yMm: annotation.yMm,
        widthMm: annotation.widthMm,
        heightMm: annotation.heightMm,
        rotation: annotation.rotation,
      },
      { fillColor: annotation.fillColor, borderColor: annotation.fillColor, borderWidth: 0, opacity: annotation.opacity },
    );
  }
  const image = await formulaImage(context, annotation);
  const corner = rotatedLowerLeft(
    {
      xMm: annotation.xMm,
      yMm: annotation.yMm,
      widthMm: annotation.widthMm,
      heightMm: annotation.heightMm,
    },
    annotation.rotation,
    heightMm,
  );
  if (image) {
    page.drawImage(image, {
      x: corner.x,
      y: corner.y,
      width: annotation.widthMm * PT_PER_MM,
      height: annotation.heightMm * PT_PER_MM,
      opacity: annotation.opacity,
      rotate: degrees(-annotation.rotation),
    });
    return;
  }
  if (typeof document !== "undefined") {
    // A real browser could not rasterise the formula: report it instead of
    // silently replacing typeset maths with raw LaTeX source.
    reportDrop(context.dropped, annotation, "formula raster could not be created");
    return;
  }
  // A headless run has no canvas for KaTeX: lay the source out as plain text.
  const fallback: TextAnnotation = {
    ...annotation,
    type: "text",
    text: annotation.latex,
    fontFamily: "Helvetica",
    bold: false,
    italic: false,
    textColor: annotation.color,
    underline: false,
    strikeOut: false,
    align: "center",
    script: "normal",
    boxFillColor: annotation.fillColor,
    boxFillTransparent: true,
    frameType: 0,
    frameColor: annotation.fillColor,
    lineWidthMm: 0,
    autoFit: false,
  };
  const layout = layoutText(fallback);
  const font = await fontFor(context, StandardFonts.Helvetica);
  const center: Pt = [annotation.xMm + annotation.widthMm / 2, annotation.yMm + annotation.heightMm / 2];
  for (const line of layout.lines) {
    const widthMm = measureTextWidthMm(line.text, "Helvetica", false, layout.fontSizePt);
    const xMm = annotation.xMm + (annotation.widthMm - widthMm) / 2;
    const baselineMm = annotation.yMm + annotation.heightMm / 2 + line.topMm - (layout.lines.length * layout.lineHeightMm) / 2 + layout.lineHeightMm * 0.75;
    const start = toPdfPoint(rotateMm([xMm, baselineMm], center, annotation.rotation), heightMm);
    page.drawText(line.text, {
      x: start.x,
      y: start.y,
      size: layout.fontSizePt,
      font,
      color: hexToRgb(annotation.color),
      opacity: annotation.opacity,
      rotate: degrees(-annotation.rotation),
    });
  }
}

async function drawShape(
  context: DrawContext,
  annotation: Extract<Annotation, { type: "shape" }>,
  svgOptions: { x: number; y: number; scale: number },
): Promise<void> {
  const { page, heightMm } = context;
  const stroke = hexToRgb(annotation.strokeColor);
  const fill = annotation.fillColor && !annotation.fillTransparent ? hexToRgb(annotation.fillColor) : null;
  const dash = DASH[annotation.lineStyle](annotation.lineWidthMm);
  const options = {
    ...svgOptions,
    borderColor: stroke,
    borderWidth: annotation.lineWidthMm,
    borderOpacity: annotation.opacity,
    borderDashArray: dash.length ? dash : undefined,
    color: fill ?? undefined,
    opacity: fill ? annotation.opacity : undefined,
  };
  const drawGlyph = (head: ArrowGlyphGeometry) => {
    page.drawSvgPath(
      head.path,
      head.filled
        ? { ...svgOptions, color: stroke, opacity: annotation.opacity }
        : {
            ...svgOptions,
            borderColor: stroke,
            borderWidth: annotation.lineWidthMm,
            borderOpacity: annotation.opacity,
          },
    );
  };

  if (annotation.shapeType === "rectangle" || annotation.shapeType === "ellipse") {
    // Use the drawn corners, not the stroke-inflated bounds, or the saved shape
    // grows by half a line width on every round-trip.
    const x = Math.min(annotation.start[0], annotation.end[0]);
    const y = Math.min(annotation.start[1], annotation.end[1]);
    const width = Math.abs(annotation.end[0] - annotation.start[0]);
    const height = Math.abs(annotation.end[1] - annotation.start[1]);
    if (annotation.shapeType === "rectangle") {
      page.drawSvgPath(`M ${x} ${y} H ${x + width} V ${y + height} H ${x} Z`, options);
    } else {
      const rx = width / 2;
      const ry = height / 2;
      const cx = x + rx;
      const cy = y + ry;
      page.drawSvgPath(
        `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`,
        options,
      );
    }
    return;
  }

  if (annotation.shapeType === "polygon") {
    if (annotation.points.length < 2) return;
    page.drawSvgPath(polylinePath(annotation.points, annotation.points.length > 2), options);
    return;
  }

  if (annotation.shapeType === "dimension") {
    const [start, end] = [annotation.start, annotation.end];
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const length = Math.hypot(dx, dy) || 0.001;
    const nx = -dy / length;
    const ny = dx / length;
    const offset = Math.max(1.5, annotation.lineWidthMm * 5);
    const a: Pt = [start[0] + nx * offset, start[1] + ny * offset];
    const b: Pt = [end[0] + nx * offset, end[1] + ny * offset];
    page.drawSvgPath(`M ${start[0]} ${start[1]} L ${a[0]} ${a[1]}`, { ...options, borderWidth: annotation.lineWidthMm * 0.6 });
    page.drawSvgPath(`M ${end[0]} ${end[1]} L ${b[0]} ${b[1]}`, { ...options, borderWidth: annotation.lineWidthMm * 0.6 });
    const size = Math.max(2, annotation.lineWidthMm * 5);
    const geometry = arrowGeometry(a, b, 5, 5, size);
    page.drawSvgPath(`M ${geometry.start[0]} ${geometry.start[1]} L ${geometry.end[0]} ${geometry.end[1]}`, options);
    if (geometry.tail) drawGlyph(geometry.tail);
    if (geometry.head) drawGlyph(geometry.head);
    const label = formatLength(length, annotation.dimensionScale, annotation.dimensionUnit);
    const midpoint: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const textWidth = label.length * 3.4 * 0.55;
    page.drawText(label, {
      x: (midpoint[0] - textWidth / 2) * PT_PER_MM,
      y: (heightMm - midpoint[1] - 1.4) * PT_PER_MM,
      size: 7,
      font: await fontFor(context, StandardFonts.Helvetica),
      color: stroke,
      opacity: annotation.opacity,
    });
    return;
  }

  const [start, end] = [annotation.start, annotation.end];
  const size = Math.max(2.2, annotation.lineWidthMm * 5);
  const geometry =
    annotation.shapeType === "arrow"
      ? arrowGeometry(start, end, annotation.arrowHead ?? 5, annotation.arrowTail, size)
      : null;
  const from = geometry ? geometry.start : start;
  const to = geometry ? geometry.end : end;
  page.drawSvgPath(`M ${from[0]} ${from[1]} L ${to[0]} ${to[1]}`, options);
  if (geometry?.tail) drawGlyph(geometry.tail);
  if (geometry?.head) drawGlyph(geometry.head);
}

function roundedRectPath(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.min(radius, w / 2, h / 2);
  return (
    `M ${x + r} ${y} L ${x + w - r} ${y} Q ${x + w} ${y} ${x + w} ${y + r} ` +
    `L ${x + w} ${y + h - r} Q ${x + w} ${y + h} ${x + w - r} ${y + h} ` +
    `L ${x + r} ${y + h} Q ${x} ${y + h} ${x} ${y + h - r} ` +
    `L ${x} ${y + r} Q ${x} ${y} ${x + r} ${y} Z`
  );
}

const PAPER_PDF_LAYERS: Record<"base" | "minor" | "major", { opacity: number; weight: number }> = {
  base: { opacity: 0.42, weight: 0.7 },
  minor: { opacity: 0.62, weight: 0.85 },
  major: { opacity: 0.85, weight: 1 },
};

function drawPaperBackground(
  page: PDFPage, template: PaperTemplate, landscape: boolean, widthMm: number, heightMm: number, ink?: string,
) {
  const geometry = paperGeometry(template, landscape, ink);
  page.drawRectangle({
    x: 0,
    y: 0,
    width: widthMm * PT_PER_MM,
    height: heightMm * PT_PER_MM,
    color: rgb(1, 1, 1),
  });
  if (!geometry.hasGrid) return;
  const color = hexToRgb(geometry.color);
  for (const l of geometry.lines) {
    const style = PAPER_PDF_LAYERS[l.layer];
    page.drawLine({
      start: { x: l.x1 * PT_PER_MM, y: (heightMm - l.y1) * PT_PER_MM },
      end: { x: l.x2 * PT_PER_MM, y: (heightMm - l.y2) * PT_PER_MM },
      thickness: Math.max(0.25, geometry.widthStrokeMm * style.weight * PT_PER_MM),
      color,
      opacity: style.opacity,
      ...(l.dash?.length ? { dashArray: l.dash.map((v) => v * PT_PER_MM) } : {}),
    });
  }
  for (const d of geometry.dots) {
    page.drawCircle({
      x: d.cx * PT_PER_MM,
      y: (heightMm - d.cy) * PT_PER_MM,
      size: d.r * PT_PER_MM,
      color,
      opacity: d.layer === "major" ? 0.85 : 0.62,
    });
  }
  for (const r of geometry.rects) {
    const style = PAPER_PDF_LAYERS[r.layer];
    const thickness = Math.max(0.25, geometry.widthStrokeMm * style.weight * PT_PER_MM);
    if (r.rx && r.rx > 0) {
      page.drawSvgPath(roundedRectPath(r.x, r.y, r.width, r.height, r.rx), {
        x: 0,
        y: heightMm * PT_PER_MM,
        scale: PT_PER_MM,
        ...(r.fill ? { color, opacity: style.opacity } : {}),
        borderColor: color,
        borderWidth: thickness,
        borderOpacity: style.opacity,
      });
    } else {
      page.drawRectangle({
        x: r.x * PT_PER_MM,
        y: (heightMm - r.y - r.height) * PT_PER_MM,
        width: r.width * PT_PER_MM,
        height: r.height * PT_PER_MM,
        ...(r.fill ? { color, opacity: style.opacity } : { borderColor: color, borderWidth: thickness, borderOpacity: style.opacity }),
      });
    }
  }
}

interface PageTrace {
  sourceKind: "pdf" | "paper";
  cleanStreamCount?: number;
  addedRotation?: number;
  appliedCropBox?: boolean;
  sourceCropBox?: [number, number, number, number];
}

/** `/Contents` entries on a page: a single ref, an array, or nothing. */
function contentStreamCount(page: PDFPage): number {
  // `Contents()` resolves an indirect `/Contents N 0 R` array, which `get` does not.
  const entry = page.node.Contents();
  if (entry instanceof PDFArray) return entry.size();
  return entry ? 1 : 0;
}

/** `/Contents` entries exactly as stored, so kept refs can be written back verbatim. */
function contentStreamEntries(page: PDFPage): PDFObject[] {
  const entry = page.node.Contents();
  if (entry instanceof PDFArray) {
    return Array.from({ length: entry.size() }, (_, at) => entry.get(at));
  }
  const stored = page.node.get(PDFName.of("Contents"));
  return stored ? [stored] : [];
}

/** Decoded operator text of one `/Contents` entry, or null when it cannot be read. */
function contentStreamBytes(pdf: PDFDocument, entry: PDFObject): Uint8Array | null {
  try {
    const stream = pdf.context.lookup(entry);
    if (stream instanceof PDFContentStream) return stream.getUnencodedContents();
    if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
  } catch {
    // An unreadable stream must be kept, never dropped.
  }
  return null;
}

function isInkStream(pdf: PDFDocument, entry: PDFObject): boolean {
  const body = contentStreamBytes(pdf, entry);
  return body ? containsAsciiBytes(body, INK_MARKER_BYTES) : false;
}

/**
 * Opens a marked-content block around the stream pdf-lib just created for the
 * annotations, so a reopen can identify and strip exactly that ink. Handles
 * every `/Contents` shape (absent, single ref, array): pdf-lib normally
 * appends its session stream as the last array entry, but when no session
 * stream is found a dedicated tagged stream is appended instead. An original
 * stream is never tagged — stripping would delete real page content.
 */
function markInkStream(pdf: PDFDocument, page: PDFPage, before: PDFObject[]): void {
  const existing = new Set(before);
  const pushWrapper = pdf.context.getPushGraphicsStateContentStream();
  const popWrapper = pdf.context.getPopGraphicsStateContentStream();
  const entries = contentStreamEntries(page);
  const next = [...entries];
  const writeContents = (values: PDFObject[]) => {
    const array = PDFArray.withContext(pdf.context);
    for (const streamRef of values) array.push(streamRef);
    page.node.set(PDFName.of("Contents"), array);
  };
  let tagged = false;
  let changed = false;
  for (let index = 0; index < next.length; index += 1) {
    const entry = next[index];
    // Only streams created during this export may be tagged; originals and
    // pdf-lib's q/Q wrappers are never ours to delete.
    if (existing.has(entry) || entry === pushWrapper || entry === popWrapper) continue;
    if (isInkStream(pdf, entry)) {
      tagged = true;
      continue;
    }
    const stream = pdf.context.lookup(entry);
    if (stream instanceof PDFContentStream) {
      // shortcut: reads pdf-lib's private `operators`; upgrade if that field is renamed.
      const operators = (stream as unknown as { operators: PDFOperator[] }).operators;
      operators.unshift(PDFOperator.of(PDFOperatorNames.BeginMarkedContent, [PDFName.of(INK_TAG)]));
      stream.push(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
      tagged = true;
      changed = true;
      continue;
    }
    if (stream instanceof PDFRawStream) {
      const body = contentStreamBytes(pdf, entry);
      if (body && !containsAscii(body, INK_MARKER)) {
        const head = new TextEncoder().encode(`${INK_MARKER} BMC\n`);
        const tail = new TextEncoder().encode("\nEMC");
        const wrapped = new Uint8Array(head.length + body.length + tail.length);
        wrapped.set(head, 0);
        wrapped.set(body, head.length);
        wrapped.set(tail, head.length + body.length);
        next[index] = pdf.context.register(PDFRawStream.of(pdf.context.obj({}), wrapped));
        tagged = true;
        changed = true;
        continue;
      }
      if (body && containsAscii(body, INK_MARKER)) tagged = true;
    }
  }
  if (changed) writeContents(next);
  if (tagged) return;
  // No session stream to tag (draws produced nothing): append a dedicated
  // tagged stream so the page still carries a strippable ink marker last.
  const marker = new TextEncoder().encode(`${INK_MARKER} BMC\nEMC`);
  writeContents([...entries, pdf.context.register(PDFRawStream.of(pdf.context.obj({}), marker))]);
}

function serializedFromInput(input: PdfExportInput, traces: PageTrace[]): SerializedDocument {
  return {
    version: 2,
    bakedInkStream: true,
    title: input.title,
    savedAt: new Date().toISOString(),
    ...(input.bookmarks?.length ? { bookmarks: input.bookmarks } : {}),
    pages: input.pages.map((page, index) => {
      const trace = traces[index] ?? { sourceKind: page.pdfPageIndex === undefined ? "paper" : "pdf" };
      return {
        templateId: page.templateId,
        landscape: page.landscape,
        rotation: page.rotation,
        widthMm: page.widthMm,
        heightMm: page.heightMm,
        sourceKind: trace.sourceKind,
        // In the rebuilt file every page sits at its new 1-based position.
        ...(trace.sourceKind === "pdf"
          ? {
              pdfPageIndex: index + 1,
              cleanStreamCount: trace.cleanStreamCount ?? 0,
              ...(trace.addedRotation ? { addedRotation: trace.addedRotation } : {}),
              ...(trace.appliedCropBox
                ? {
                    appliedCropBox: true,
                    ...(trace.sourceCropBox ? { sourceCropBox: trace.sourceCropBox } : {}),
                  }
                : {}),
            }
          : {}),
        ...(page.cropBox ? { cropBox: page.cropBox } : {}),
        ...(page.paperInk ? { paperInk: page.paperInk } : {}),
        annotations: JSON.parse(JSON.stringify(page.annotations)) as Annotation[],
      };
    }),
  };
}

/** Copies annotations and page settings from a sidecar back onto freshly opened pages. */
export function mergeSidecarPages(pages: DocumentPage[], sidecar: SerializedDocument | null): DocumentPage[] {
  if (!sidecar) return pages;
  return pages.map((page, index) => {
    const saved = sidecar.pages[index];
    if (!saved) return page;
    const merged: DocumentPage = {
      ...page,
      annotations: saved.annotations ?? [],
      rotation: ((((saved.rotation ?? 0) % 360) + 360) % 360) as DocumentPage["rotation"],
      ...(saved.cropBox ? { cropBox: saved.cropBox } : {}),
    };
    // A parametric page shows paper, not the copied raster. v1 has no sourceKind,
    // so a missing pdfPageIndex still means paper.
    const paper = saved.sourceKind ? saved.sourceKind === "paper" : !saved.pdfPageIndex;
    if (paper) {
      return {
        ...merged,
        templateId: saved.templateId || page.templateId,
        pdf: undefined,
        ...(saved.paperInk ? { paperInk: saved.paperInk } : {}),
      };
    }
    // The sidecar remembers each page's real size; reopening must not wait for
    // every mixed-size page to be rendered before the layout is right.
    if (page.pdf && saved.widthMm > 0 && saved.heightMm > 0) {
      return { ...merged, pdf: { ...page.pdf, widthMm: saved.widthMm, heightMm: saved.heightMm } };
    }
    return merged;
  });
}

/**
 * Drops the marked ink stream this app appended, leaving the original page
 * content so a reopen renders it once and annotations stay editable.
 *
 * pdf-lib wraps a loaded page's `/Contents` as `[q, original…, Q]` before
 * appending ink, so the marked streams are removed by their `/PDFMasterInk`
 * tag — never by index. Keeping a `q`/`Q` wrapper is harmless; deleting an
 * original stream is not.
 */
export async function stripBakedInkStreams(
  bytes: Uint8Array,
  sidecar: SerializedDocument | null,
): Promise<Uint8Array> {
  if (!sidecar?.bakedInkStream) return bytes;
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  return stripBakedInkInPlace(pdf, sidecar) ? pdf.save({ useObjectStreams: false }) : bytes;
}

function stripBakedInkInPlace(pdf: PDFDocument, sidecar: SerializedDocument | null): boolean {
  // An incremental file's clean base is sliced off by the caller; there is no
  // marked ink inside it to remove.
  if (!sidecar?.bakedInkStream || sidecar.baseByteLength) return false;
  let changed = false;
  const setContents = (page: PDFPage, entries: PDFObject[]) => {
    if (entries.length === 0) {
      page.node.delete(PDFName.of("Contents"));
    } else if (entries.length === 1) {
      page.node.set(PDFName.of("Contents"), entries[0]);
    } else {
      const array = PDFArray.withContext(pdf.context);
      for (const stream of entries) array.push(stream);
      page.node.set(PDFName.of("Contents"), array);
    }
  };
  const trimmedContent = (entry: PDFObject): string | null => {
    const body = contentStreamBytes(pdf, entry);
    return body ? new TextDecoder().decode(body).replace(/^[ \t\r\n\f\v]+|[ \t\r\n\f\v]+$/g, "") : null;
  };

  pdf.getPages().forEach((page, index) => {
    const saved = sidecar.pages[index];
    if (!saved || saved.sourceKind !== "pdf") return;
    let keep = contentStreamEntries(page);
    // Remove every marked stream on the page, wherever it sits; an original
    // stream never carries the tag. If that would leave a page that claims
    // original content with nothing, the file is corrupt: keep it untouched.
    const withoutInk = keep.filter((entry) => !isInkStream(pdf, entry));
    if (withoutInk.length !== keep.length) {
      if (!(withoutInk.length === 0 && (saved.cleanStreamCount ?? 0) > 0)) {
        keep = withoutInk;
        changed = true;
        setContents(page, keep);
      }
    }

    // pdf-lib wraps a copied page in `q`/`Q` streams before appending ink.
    // Remove that wrapper as well, or every save/reopen cycle nests another pair.
    // Run this after the ink removal so the last remaining stream is the Q.
    while (keep.length >= 2) {
      const first = trimmedContent(keep[0]);
      const last = trimmedContent(keep[keep.length - 1]);
      if (first !== "q" || last !== "Q") break;
      keep.shift();
      keep.pop();
      changed = true;
      setContents(page, keep);
    }

    if (saved.addedRotation) {
      const nextRot = (((page.getRotation().angle - saved.addedRotation) % 360) + 360) % 360;
      page.setRotation(degrees(nextRot));
      changed = true;
    }

    if (saved.appliedCropBox) {
      if (saved.sourceCropBox) {
        page.setCropBox(...saved.sourceCropBox);
      } else {
        page.node.delete(PDFName.of("CropBox"));
      }
      changed = true;
    }
  });
  return changed;
}

/** Writes a real outline tree so viewers list the bookmarks, not only the sidecar. */
function writeOutlines(pdf: PDFDocument, bookmarks: PdfBookmark[] | undefined): void {
  if (!bookmarks?.length) return;
  const entries = bookmarks.filter(
    (bookmark) => bookmark.pageIndex >= 0 && bookmark.pageIndex < pdf.getPageCount(),
  );
  if (!entries.length) return;
  const context = pdf.context;
  const rootRef = context.nextRef();
  const root = context.obj({ Type: "Outlines" });
  context.assign(rootRef, root);
  pdf.catalog.set(PDFName.of("Outlines"), rootRef);
  pdf.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));

  const parents: PDFRef[] = [rootRef];
  const lastChild = new Map<PDFRef, PDFRef>();
  const descendants = new Map<PDFRef, number>();
  for (const entry of entries) {
    const depth = Math.min(Math.max(0, entry.depth), parents.length - 1);
    parents.length = depth + 1;
    const parentRef = parents[depth];
    const ref = context.nextRef();
    const dict = context.obj({
      Title: PDFHexString.fromText(entry.title || "Untitled"),
      Parent: parentRef,
      Dest: context.obj([pdf.getPage(entry.pageIndex).ref, PDFName.of("Fit")]),
    });
    const previous = lastChild.get(parentRef);
    if (previous) {
      dict.set(PDFName.of("Prev"), previous);
      (context.lookup(previous) as PDFDict).set(PDFName.of("Next"), ref);
    }
    context.assign(ref, dict);
    const parent = context.lookup(parentRef) as PDFDict;
    if (!previous) parent.set(PDFName.of("First"), ref);
    parent.set(PDFName.of("Last"), ref);
    lastChild.set(parentRef, ref);
    // Every enclosing node counts this entry, so /Count matches the open subtree.
    for (const ancestor of parents) descendants.set(ancestor, (descendants.get(ancestor) ?? 0) + 1);
    parents.push(ref);
  }
  for (const [ref, count] of descendants) {
    (context.lookup(ref) as PDFDict).set(PDFName.of("Count"), PDFNumber.of(count));
  }
}

/**
 * Maps display space (source `/Rotate` applied, crop origin at 0,0) to the
 * page's user space. `[a b c d e f]` is the PDF `cm` order.
 */
export type PdfMatrix = [number, number, number, number, number, number];

export function sourcePageMatrix(
  rotation: number,
  crop: { x: number; y: number; width: number; height: number },
): PdfMatrix {
  const angle = ((rotation % 360) + 360) % 360;
  const { x, y, width, height } = crop;
  switch (angle) {
    case 90:
      return [0, 1, -1, 0, x + width, y];
    case 180:
      return [-1, 0, 0, -1, x + width, y + height];
    case 270:
      return [0, -1, 1, 0, x, y + height];
    default:
      return [1, 0, 0, 1, x, y];
  }
}

/** Axis-aligned user-space rectangle covering a display-space rectangle. */
export function displayRectToUser(
  left: number,
  bottom: number,
  width: number,
  height: number,
  matrix: PdfMatrix,
): [number, number, number, number] {
  const [a, b, c, d, e, f] = matrix;
  const corners: [number, number][] = [
    [left, bottom],
    [left + width, bottom],
    [left, bottom + height],
    [left + width, bottom + height],
  ];
  const xs = corners.map(([x, y]) => a * x + c * y + e);
  const ys = corners.map(([x, y]) => b * x + d * y + f);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return [minX, minY, Math.max(...xs) - minX, Math.max(...ys) - minY];
}

function isIdentityMatrix(matrix: PdfMatrix): boolean {
  return matrix[0] === 1 && matrix[1] === 0 && matrix[2] === 0 && matrix[3] === 1 && matrix[4] === 0 && matrix[5] === 0;
}

/**
 * Applies tab-side settings and annotations to one output page and records
 * what a reopen needs in order to undo them.
 */
async function applyExportPage(
  pdf: PDFDocument,
  page: PDFPage,
  pageInput: PdfExportPage,
  pageIndex: number,
  fromPdf: boolean,
  flatten: boolean,
  fonts: Map<StandardFonts, Promise<PDFFont>>,
  images: Map<string, Promise<PDFImage | null>>,
  formulas: Map<string, Promise<PDFImage | null>>,
  assets: ExportAssets | undefined,
  dropped: { count: number },
): Promise<PageTrace> {
  let addedRotation: number | undefined;
  let appliedCropBox = false;
  let sourceCropBox: [number, number, number, number] | undefined;
  // Capture the source page's own view before the tab rotation is added: the
  // annotations live in that display space, so the content needs its inverse.
  const sourceRotation = fromPdf ? ((page.getRotation().angle % 360) + 360) % 360 : 0;
  const matrix = fromPdf ? sourcePageMatrix(sourceRotation, page.getCropBox()) : null;
  if (pageInput.rotation) {
    page.setRotation(degrees((page.getRotation().angle + pageInput.rotation) % 360));
    addedRotation = pageInput.rotation;
  }

  if (pageInput.cropBox) {
    // Remember the copied page's own crop before ours replaces it, so a
    // reopen can restore the untouched source page.
    if (fromPdf) {
      const existing = page.node.has(PDFName.of("CropBox")) ? page.node.CropBox() : undefined;
      if (existing) {
        const rect = existing.asRectangle();
        sourceCropBox = [rect.x, rect.y, rect.width, rect.height];
      }
      appliedCropBox = true;
    }
    const crop = pageInput.cropBox;
    let x = crop.xMm * PT_PER_MM;
    let y = (pageInput.heightMm - crop.yMm - crop.heightMm) * PT_PER_MM;
    let width = crop.widthMm * PT_PER_MM;
    let height = crop.heightMm * PT_PER_MM;
    if (matrix) [x, y, width, height] = displayRectToUser(x, y, width, height, matrix);
    page.setCropBox(x, y, width, height);
  }

  const cleanStreamCount = fromPdf ? contentStreamCount(page) : undefined;
  const beforeInk = fromPdf ? contentStreamEntries(page) : [];
  const wrapInSourceSpace = Boolean(matrix && pageInput.annotations.length > 0 && !isIdentityMatrix(matrix));
  if (wrapInSourceSpace && matrix) {
    page.pushOperators(PDFOperator.of(PDFOperatorNames.PushGraphicsState));
    page.pushOperators(
      PDFOperator.of(
        PDFOperatorNames.ConcatTransformationMatrix,
        matrix.map((value) => PDFNumber.of(value)),
      ),
    );
  }
  for (let annotationIndex = 0; annotationIndex < pageInput.annotations.length; annotationIndex += 1) {
    const annotation = pageInput.annotations[annotationIndex];
    try {
      await drawAnnotation(
        {
          pdf,
          page,
          widthMm: pageInput.widthMm,
          heightMm: pageInput.heightMm,
          fonts,
          images,
          formulas,
          assets,
          textRaster: assets?.textBytes[textAssetKey(pageIndex, annotationIndex)],
          dropped,
        },
        annotation,
      );
    } catch (error) {
      // One unencodable annotation must never abort the whole save or print,
      // but it must not vanish silently either.
      reportDrop(dropped, annotation, error instanceof Error ? error.message : String(error));
    }
  }
  if (wrapInSourceSpace) page.pushOperators(PDFOperator.of(PDFOperatorNames.PopGraphicsState));
  // Editable pages bake their ink for other viewers, inside a stream a reopen strips.
  if (!flatten && fromPdf && pageInput.annotations.length > 0) {
    markInkStream(pdf, page, beforeInk);
  }
  return {
    sourceKind: fromPdf ? "pdf" : "paper",
    ...(cleanStreamCount !== undefined ? { cleanStreamCount } : {}),
    ...(addedRotation ? { addedRotation } : {}),
    ...(appliedCropBox
      ? { appliedCropBox: true, ...(sourceCropBox ? { sourceCropBox } : {}) }
      : {}),
  };
}

/**
 * Duplicate pages from one `copyPages` call share indirect `/Contents`
 * arrays. Give each occurrence its own array before any ink is drawn, or the
 * baked annotations of one copy would appear on the other.
 */
function detachPageContents(pdf: PDFDocument, page: PDFPage): void {
  const entries = contentStreamEntries(page);
  if (entries.length === 0) return;
  const array = PDFArray.withContext(pdf.context);
  for (const entry of entries) array.push(entry);
  page.node.set(PDFName.of("Contents"), array);
}

function savePdfChecked(pdf: PDFDocument): Promise<Uint8Array> {
  // Object streams would hide the sidecar key from the cheap byte scan on import.
  return pdf.save({ useObjectStreams: false }).then((outBytes) => {
    const header =
      outBytes[0] === 0x25 && outBytes[1] === 0x50 && outBytes[2] === 0x44 && outBytes[3] === 0x46 && outBytes[4] === 0x2d;
    if (outBytes.length <= 100 || !header) throw new Error("Export produced an empty or invalid PDF");
    return outBytes;
  });
}

/**
 * Exports a tab. When the page order still matches the source PDF exactly the
 * source document is mutated in place: no copy of a 600-page document is made.
 * Reordering, duplicating, deleting or paper pages rebuild the page tree with
 * a single batched `copyPages`. Editable mode bakes annotations into one
 * marked ink stream per source page (so other viewers show them) and records
 * how to strip that stream on reopen.
 */
export async function exportPdfWithReport(
  input: PdfExportInput,
  assets?: ExportAssets,
): Promise<{ bytes: Uint8Array; droppedCount: number }> {
  // A tab with no pages would otherwise produce a valid, blank PDF.
  if (input.pages.length === 0) throw new Error("Nothing to export: the document has no pages");
  const dropped = { count: 0 };
  const finish = (bytes: Uint8Array): { bytes: Uint8Array; droppedCount: number } => {
    if (dropped.count > 0) input.onDropped?.(dropped.count);
    return { bytes, droppedCount: dropped.count };
  };
  const flatten = input.mode === "flattened";

  const needsSource = input.pages.some((page) => page.pdfPageIndex !== undefined);
  let source: PDFDocument | null = null;
  if (needsSource) {
    try {
      if (!input.sourceBytes) throw new Error("missing source bytes");
      source = await PDFDocument.load(input.sourceBytes, { updateMetadata: false, ignoreEncryption: true });
    } catch {
      throw new Error("Source PDF bytes are unavailable or unreadable");
    }
    // A page that was never opened still carries page 1's guessed size. Use the
    // real CropBox (swapped for a quarter turn) so crops and ink land correctly.
    const toMm = (pt: number) => Math.round((pt / PT_PER_MM) * 100) / 100;
    for (const pageInput of input.pages) {
      if (pageInput.pdfPageIndex === undefined) continue;
      const sourcePage = source.getPage(pageInput.pdfPageIndex - 1);
      const box = sourcePage.getCropBox();
      const angle = ((sourcePage.getRotation().angle % 360) + 360) % 360;
      const quarterTurn = angle === 90 || angle === 270;
      pageInput.widthMm = toMm(quarterTurn ? box.height : box.width);
      pageInput.heightMm = toMm(quarterTurn ? box.width : box.height);
    }
  }

  const inPlace =
    source !== null &&
    input.pages.length === source.getPageCount() &&
    input.pages.every((page, index) => page.pdfPageIndex === index + 1);

  const pdf = inPlace ? source! : await PDFDocument.create();
  pdf.setTitle(input.title);
  pdf.setCreator("DipionReader");
  pdf.setProducer("Dipion Reader");

  const images = new Map<string, Promise<PDFImage | null>>();
  for (const pageInput of input.pages) {
    for (const annotation of pageInput.annotations) {
      if (annotation.type !== "stamp") continue;
      const url = await stampImageUrl(annotation, assets);
      if (url && !images.has(url)) images.set(url, embedStampImage(pdf, url, assets));
    }
  }

  const fonts = new Map<StandardFonts, Promise<PDFFont>>();
  const formulas = new Map<string, Promise<PDFImage | null>>();
  const traces: PageTrace[] = [];

  if (inPlace) {
    const pages = pdf.getPages();
    for (let index = 0; index < input.pages.length; index += 1) {
      traces.push(
        await applyExportPage(pdf, pages[index], input.pages[index], index, true, flatten, fonts, images, formulas, assets, dropped),
      );
    }
    // The fast path keeps the source catalog; drop stale outlines a rebuild would not have.
    if (!input.bookmarks?.length) {
      pdf.catalog.delete(PDFName.of("Outlines"));
      pdf.catalog.delete(PDFName.of("PageMode"));
    }
  } else {
    const sourceIndices: number[] = [];
    for (const pageInput of input.pages) {
      const sourceIndex = pageInput.pdfPageIndex;
      if (sourceIndex === undefined) continue;
      if (!source || sourceIndex < 1 || sourceIndex > source.getPageCount()) {
        throw new Error("Source PDF bytes are unavailable or unreadable");
      }
      sourceIndices.push(sourceIndex - 1);
    }
    // One copier pass: shared fonts, images and original streams are copied once.
    const copies = sourceIndices.length > 0 ? await pdf.copyPages(source!, sourceIndices) : [];
    const occurrences = new Map<number, number>();
    for (const index of sourceIndices) occurrences.set(index, (occurrences.get(index) ?? 0) + 1);
    let copyIndex = 0;
    for (const pageInput of input.pages) {
      if (pageInput.pdfPageIndex === undefined) continue;
      const copy = copies[copyIndex++];
      if ((occurrences.get(pageInput.pdfPageIndex - 1) ?? 0) > 1) detachPageContents(pdf, copy);
    }

    copyIndex = 0;
    for (let index = 0; index < input.pages.length; index += 1) {
      const pageInput = input.pages[index];
      if (pageInput.pdfPageIndex !== undefined) {
        const page = pdf.addPage(copies[copyIndex++]);
        traces.push(await applyExportPage(pdf, page, pageInput, index, true, flatten, fonts, images, formulas, assets, dropped));
      } else {
        const page = pdf.addPage([pageInput.widthMm * PT_PER_MM, pageInput.heightMm * PT_PER_MM]);
        // An incremental overlay must stay transparent: the source page beneath
        // it already carries the paper, and an opaque sheet would hide it.
        const template = input.overlayOnly ? undefined : paperById.get(pageInput.templateId);
        if (template) {
          drawPaperBackground(page, template, pageInput.landscape, pageInput.widthMm, pageInput.heightMm, pageInput.paperInk);
        }
        traces.push(await applyExportPage(pdf, page, pageInput, index, false, flatten, fonts, images, formulas, assets, dropped));
      }
    }
  }

  if (input.overlayOnly) return finish(await savePdfChecked(pdf));

  writeOutlines(pdf, input.bookmarks);
  if (input.mode === "editable") {
    pdf.catalog.delete(PDFName.of(LEGACY_SIDECAR_KEY));
    pdf.catalog.set(PDFName.of(SIDECAR_KEY), PDFString.of(encodeSidecar(serializedFromInput(input, traces))));
  }

  return finish(await savePdfChecked(pdf));
}

/** Byte-only export used by existing callers; dropped annotations still report via `input.onDropped`. */
export async function exportPdfCore(input: PdfExportInput, assets?: ExportAssets): Promise<Uint8Array> {
  return (await exportPdfWithReport(input, assets)).bytes;
}

/**
 * Public export: precomputes DOM-only assets on the main thread and runs the
 * pdf-lib work in a module worker when the platform has one. Tests and jsdom
 * fall back to the same core on the main thread.
 */
export async function exportPdf(input: PdfExportInput): Promise<Uint8Array> {
  if (typeof Worker === "undefined") return exportPdfCore(input);
  let assets: Awaited<ReturnType<typeof import("./pdfAssets").prepareExportAssets>>;
  let client: typeof import("./pdfWorkerClient");
  try {
    const [pdfAssets, pdfClient] = await Promise.all([import("./pdfAssets"), import("./pdfWorkerClient")]);
    assets = await pdfAssets.prepareExportAssets(input);
    client = pdfClient;
  } catch {
    // Worker or asset preparation failed before any transfer; the core path still works.
    return exportPdfCore(input);
  }
  try {
    const detailed = await client.exportInWorkerDetailed(input, assets);
    if (detailed.droppedCount > 0) input.onDropped?.(detailed.droppedCount);
    return detailed.bytes;
  } catch (error) {
    // A transferred source belongs to the worker now; only retry when the job
    // never left this thread (for example a worker that could not start).
    if (input.transferSource && !(error instanceof client.WorkerJobError && !error.transferred)) throw error;
    return exportPdfCore(input);
  }
}

/** Merges PDFs page by page into one flat document, in the order given. */
export async function combinePdfs(parts: Uint8Array[]): Promise<Uint8Array> {
  if (parts.length < 2) throw new Error("Combining documents needs at least two PDFs");
  const merged = await PDFDocument.create();
  merged.setCreator("DipionReader");
  merged.setProducer("Dipion Reader");
  for (const bytes of parts) {
    const source = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
    const pages = await merged.copyPages(source, source.getPageIndices());
    for (const page of pages) merged.addPage(page);
  }
  return merged.save();
}

/** Convenience wrapper used by Save, Print, Combine and the tests. */
export async function exportInputFromTab(tab: DocumentTab, mode: PersistenceMode): Promise<PdfExportInput> {
  // A streaming native tab has no bytes; read them only for this export, then
  // let the caller release them. A sidecar file is cleaned before pdf-lib sees it.
  let sourceBytes = tab.pdf?.bytes;
  let transferSource = false;
  if (!sourceBytes && tab.pdf?.native && tab.fileId) {
    sourceBytes = await nativeReadFile(tab.fileId);
    // A full export must copy only the clean base; drawing the tail's ink too
    // would bake every annotation twice.
    if (tab.pdf.baseLength && sourceBytes.length > tab.pdf.baseLength) {
      sourceBytes = sourceBytes.slice(0, tab.pdf.baseLength);
    }
    // Freshly read for this export only, so the worker may take ownership.
    transferSource = true;
  }
  if (sourceBytes && hasSidecarMarker(sourceBytes)) {
    try {
      sourceBytes = (await loadAndStripSidecar(sourceBytes)).bytes;
    } catch (error) {
      throw new Error(
        `Could not clean saved annotations from the source PDF: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (!sourceBytes && tab.pdf?.native && tab.pages.some((page) => page.pdf?.pageNumber !== undefined)) {
    throw new Error("The source PDF file is missing or unavailable. Restore it before saving or exporting.");
  }
  return {
    title: tab.title,
    mode,
    sourceBytes,
    ...(transferSource ? { transferSource } : {}),
    bookmarks: tab.pdf?.bookmarks,
    pages: tab.pages.map((page) => {
      const size = pageSizeMm(tab, page);
      return {
        templateId: page.templateId,
        landscape: tab.landscape,
        rotation: page.rotation,
        widthMm: size.widthMm,
        heightMm: size.heightMm,
        pdfPageIndex: page.pdf?.pageNumber,
        ...(page.cropBox ? { cropBox: page.cropBox } : {}),
        ...((page.paperInk ?? tab.paperInk) ? { paperInk: page.paperInk ?? tab.paperInk } : {}),
        annotations: page.annotations,
      };
    }),
  };
}

export function downloadPdf(bytes: Uint8Array, filename: string, mime = "application/pdf"): void {
  downloadBlob(
    new Uint8Array(bytes),
    mime === "application/pdf" && !/\.pdf$/i.test(filename) ? `${filename}.pdf` : filename,
    mime,
  );
}
