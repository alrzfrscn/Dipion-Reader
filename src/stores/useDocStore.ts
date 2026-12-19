import { create } from "zustand";
import { DEFAULT_TEMPLATE_ID, paperById } from "../lib/data";
import { scaleAnnotation } from "../lib/annotationGeometry";
import type { Annotation } from "../lib/annotationTypes";
import { clamp } from "../lib/paper";
import { deleteWorkspaceBlob } from "../lib/storage";
import { ZOOM_STEPS } from "../lib/tools";
import { isMarkdownTab, type DocumentPage, type DocumentTab, type MarkdownMode, type PdfBookmark } from "../lib/types";
import { createAuthoringTab, isAuthoringTab, newUlid, type AuthoringKind, type AuthoringPayload } from "../authoring-core/tabs/types";
import {
  pushAuthoringHistory,
  redoAuthoringHistory,
  undoAuthoringHistory,
  type AuthoringHistoryEntry,
} from "../authoring-core/tabs/history";
import { createPdfPageNode, mmToWorld } from "../authoring-core/whiteboard/pdfPageNode";
import { pageSizeMm } from "../lib/pageUtils";
import type { UdmDocument } from "../authoring-core/core-model/types";
import {
  decodeSidecar,
  hasSidecarMarker,
  inspectPdf,
  loadAndStripSidecar,
  loadAndStripSidecarCore,
  mergeSidecarPages,
  releasePdfDocument,
  setPdfPageSizeHook,
  type InspectedPdf,
} from "../lib/pdfEngine";
import { useUIStore } from "./useUIStore";
import { nativePdfUrl, nativeReadFile, nativeReleaseFile, restoreNativeFile, type NativeFileMeta } from "../lib/nativeFiles";
import { remapBookmarksOnPageOp, type PageOp } from "../lib/bookmarks";
import { clearSaveHandle, rememberSaveHandle, type SaveFileHandle } from "../lib/save";

/**
 * useAnnotationStore registers this at import time. A direct import here would
 * close a module cycle: that store subscribes to this one while loading.
 */
let resetSelection: (() => void) | null = null;

export function setSelectionResetHook(fn: () => void): void {
  resetSelection = fn;
}

const MILLIMETER_TEMPLATE_ID = "paper-103";

export function makeId(prefix: string): string {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);
  return `${prefix}-${random}`;
}

/**
 * Single resilient sidecar strip shared by openPdfBytes and workspace restore:
 * worker first, main-thread core second, real error always logged, null only
 * when every attempt failed.
 */
async function stripSidecarResilient(
  bytes: Uint8Array,
): Promise<{ sidecar: import("../lib/pdfEngine").SerializedDocument | null; bytes: Uint8Array } | null> {
  try {
    return await loadAndStripSidecar(bytes);
  } catch (error) {
    console.error("Failed to load/strip PDF Master sidecar:", error);
  }
  try {
    return await loadAndStripSidecarCore(bytes);
  } catch (error) {
    console.error("Failed to load/strip PDF Master sidecar:", error);
    return null;
  }
}

/** Copies annotations as independent objects with fresh ids; one map keeps groups shared. */
export function cloneAnnotationsWithNewIds(
  annotations: Annotation[],
  groups = new Map<string, string>(),
): Annotation[] {
  return annotations.map((annotation) => {
    const copy = structuredClone(annotation);
    copy.id = makeId("a");
    if (annotation.groupId) {
      const groupId = groups.get(annotation.groupId) ?? makeId("g");
      groups.set(annotation.groupId, groupId);
      copy.groupId = groupId;
    }
    return copy;
  });
}

export function newPage(templateId: string, annotations: DocumentPage["annotations"] = []): DocumentPage {
  return { id: makeId("page"), templateId, rotation: 0, annotations };
}

export const initialTabs: DocumentTab[] = [
  {
    id: "doc-a4",
    title: "A4 Blank",
    templateId: DEFAULT_TEMPLATE_ID,
    landscape: false,
    pageCount: 1,
    pages: [newPage(DEFAULT_TEMPLATE_ID)],
  },
  {
    id: "doc-mm",
    title: "A4 Millimeter 1 mm",
    templateId: MILLIMETER_TEMPLATE_ID,
    landscape: false,
    pageCount: 1,
    pages: [newPage(MILLIMETER_TEMPLATE_ID)],
  },
];

/**
 * One undo entry: a single page's annotations for an annotation edit, or every
 * page for a structural change that a page snapshot cannot describe.
 */
export type HistorySnapshot =
  | { kind: "page"; pageIndex: number; pageId: string; annotations: DocumentPage["annotations"] }
  | { kind: "pages"; pages: DocumentPage[] };

export interface HistoryEntry {
  /** Legacy snapshots are bare page arrays; they stay readable so old sessions undo. */
  past: (HistorySnapshot | DocumentPage[])[];
  future: (HistorySnapshot | DocumentPage[])[];
  /** Markdown tabs undo by content snapshot; a tab uses one pair or the other. */
  mdPast?: string[];
  mdFuture?: string[];
  /** Authoring tabs undo by UDM snapshot (ADR-0006). */
  udmPast?: UdmDocument[];
  udmFuture?: UdmDocument[];
}

function udmHistoryOf(entry: HistoryEntry | undefined): AuthoringHistoryEntry {
  return { past: entry?.udmPast ?? [], future: entry?.udmFuture ?? [] };
}

const DEFAULT_AUTHORING_TITLES: Record<AuthoringKind, string> = {
  board: "Whiteboard",
  doc: "Document",
  sheet: "Workbook",
  deck: "Presentation",
};

/** The same shape as the entry being undone, taken from the tab as it is now. */
function currentSnapshot(tab: DocumentTab, like: HistorySnapshot): HistorySnapshot {
  if (like.kind === "page") {
    const at = tab.pages.findIndex((page) => page.id === like.pageId);
    const page = tab.pages[at >= 0 ? at : like.pageIndex];
    if (page) {
      return { kind: "page", pageIndex: at >= 0 ? at : like.pageIndex, pageId: page.id, annotations: page.annotations.slice() };
    }
  }
  return { kind: "pages", pages: clonePages(tab.pages) };
}

function restoreSnapshot(tab: DocumentTab, snapshot: HistorySnapshot | DocumentPage[]): DocumentTab {
  if (Array.isArray(snapshot)) return withPageCount(tab, clonePages(snapshot));
  if (snapshot.kind === "pages") return withPageCount(tab, snapshot.pages);
  // Structural edits can move a page; the id keeps the ink on the right one.
  const byId = tab.pages.findIndex((page) => page.id === snapshot.pageId);
  const at = byId >= 0 ? byId : snapshot.pageIndex;
  if (!tab.pages[at]) return tab;
  const pages = tab.pages.map((page, index) => (index === at ? { ...page, annotations: snapshot.annotations.slice() } : page));
  return withPageCount(tab, pages);
}

/** Typing coalesces into one undo step; a pause longer than this starts a new one. */
const MARKDOWN_HISTORY_GAP_MS = 700;
const markdownHistoryAt = new Map<string, number>();

/** Exactly where a tab's reader was left: page, zoom, fit and scroll/pan offsets. */
export interface TabViewState {
  page: number;
  zoom: number;
  fitMode: "page" | "width" | null;
  scrollTop: number;
  scrollLeft: number;
  pan: { x: number; y: number };
}

interface DocState {
  tabs: DocumentTab[];
  activeId: string;
  zoom: number;
  fitMode: "page" | "width" | null;
  /** Bumped by an explicit fit request so the same fit mode re-applies. */
  fitEpoch: number;
  page: number;
  /** Per-tab reader position, so switching back restores it exactly. */
  viewByTab: Record<string, TabViewState>;
  history: Record<string, HistoryEntry>;
  lastError: string | null;
  /** The tab closed most recently; kept for 15 s so Undo can put it back. */
  lastClosedTab: { tab: DocumentTab; index: number } | null;
  setActive: (id: string) => void;
  /** Merges a tab's live scroll/pan/zoom into its saved view; unknown tabs are ignored. */
  saveTabView: (tabId: string, patch: Partial<TabViewState>) => void;
  newTab: (templateId: string, title: string, landscape?: boolean) => void;
  /** Creates an authoring tab (`board`/`doc`/`sheet`/`deck`), activates it and returns its id. */
  newAuthoringTab: (kind: AuthoringKind, title?: string) => string;
  /** Copies a PDF page onto a board tab as a pdf-page scene node. */
  sendPageToWhiteboard: (tabId: string, pageIndex: number, boardTabId?: string) => string | null;
  /** Replaces an authoring tab's UDM and (by default) records one undo step. */
  updateAuthoringUdm: (tabId: string, next: UdmDocument, opts?: { history?: boolean }) => void;
  duplicateTab: (id?: string) => void;
  renameTab: (id: string, title: string) => void;
  closeTab: (id: string) => void;
  closeOtherTabs: (id?: string) => void;
  undoCloseTab: () => void;
  applyTemplate: (templateId: string, title: string, landscape?: boolean) => void;
  setLandscape: (landscape: boolean) => void;
  setZoom: (zoom: number) => void;
  zoomBy: (direction: 1 | -1) => void;
  setFit: (mode: "page" | "width" | null) => void;
  setPage: (page: number) => void;
  /** Without an index, inserts after the current page; `index` inserts before that page. */
  addPage: (templateId?: string, index?: number) => void;
  duplicatePage: (index?: number) => void;
  rotatePage: (index?: number, delta?: number) => void;
  reorderPage: (from: number, to: number) => void;
  /** Smooth drag-and-drop reordering; same single undo step as `reorderPage`. */
  movePage: (from: number, to: number) => void;
  deletePage: (index?: number) => void;
  deletePagesAfter: (index?: number) => void;
  deletePagesBefore: (index?: number) => void;
  setPages: (tabId: string, pages: DocumentPage[]) => void;
  updatePage: (tabId: string, index: number, patch: Partial<DocumentPage>) => void;
  /** Silently corrects a PDF page's size once its real viewport is known. */
  reconcilePdfPageSize: (url: string, pageNumber: number, widthMm: number, heightMm: number) => void;
  openPdfBytes: (bytes: Uint8Array, name: string, filePath?: string, handle?: SaveFileHandle, fileId?: string) => Promise<void>;
  openPdfFile: (file: File, filePath?: string, handle?: SaveFileHandle) => Promise<void>;
  openPdfUrl: (url: string, name: string) => Promise<void>;
  /** Streams a disk-backed PDF, or reads it once when a sidecar needs stripping. */
  openNativePdf: (file: NativeFileMeta) => Promise<void>;
  openMarkdownFile: (file: File, filePath?: string, handle?: SaveFileHandle) => Promise<void>;
  openMarkdownText: (content: string, title: string, filePath?: string, handle?: SaveFileHandle) => void;
  newMarkdownTab: (title?: string) => void;
  updateMarkdownContent: (tabId: string, content: string, recordHistory?: boolean) => void;
  setMarkdownMode: (tabId: string, mode: MarkdownMode) => void;
  /** Remembers where Save/Ctrl+S writes without asking. */
  setFilePath: (tabId: string, filePath: string) => void;
  /** Drops the incremental-save base after a full export rewrote the file. */
  clearTabBaseLength: (tabId: string) => void;
  /** A successful save clears the tab's unsaved-changes mark. */
  markSaved: (tabId: string) => void;
  addBookmark: (title: string) => void;
  restore: (tabs: DocumentTab[], activeId: string) => Promise<void>;
  /** Structural change: snapshots every page. */
  pushHistory: (tabId?: string) => void;
  /** Annotation edit: snapshots one page's annotations only. */
  pushPageHistory: (tabId: string, pageIndex: number) => void;
  undo: (tabId?: string) => void;
  redo: (tabId?: string) => void;
}

const HISTORY_LIMIT = 40;

/** Opening a tab remembers where the reader was in the tab it leaves. */
function rememberView(state: DocState): Record<string, TabViewState> {
  if (!state.activeId) return state.viewByTab;
  const previous = state.viewByTab[state.activeId];
  return {
    ...state.viewByTab,
    [state.activeId]: {
      page: state.page,
      zoom: state.zoom,
      fitMode: state.fitMode,
      scrollTop: previous?.scrollTop ?? 0,
      scrollLeft: previous?.scrollLeft ?? 0,
      pan: previous?.pan ?? { x: 0, y: 0 },
    },
  };
}

/** Structural history stores page snapshots; every mutation replaces objects, so a shallow copy is enough. */
function clonePages(pages: DocumentPage[]): DocumentPage[] {
  return pages.map((page) => ({ ...page, annotations: page.annotations.slice() }));
}

function releaseTab(tab: DocumentTab): void {
  const urls = new Set<string>();
  if (tab.pdf?.url) urls.add(tab.pdf.url);
  for (const page of tab.pages) if (page.pdf?.url) urls.add(page.pdf.url);
  for (const url of urls) {
    if (!url) continue;
    releasePdfDocument(url);
    if (url.startsWith("blob:") && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
  }
}

/** Frees the Rust handle once no surviving tab still streams or exports it. */
function releaseNativeHandle(tab: DocumentTab, liveTabs: DocumentTab[]): void {
  const id = tab.fileId;
  if (!id) return;
  if (liveTabs.some((other) => other.id !== tab.id && other.fileId === id)) return;
  void nativeReleaseFile(id).catch(() => {});
}

/** Permanent close: free the rendered document and its autosaved blob. */
function disposeTab(tab: DocumentTab, liveTabs: DocumentTab[]): void {
  markdownHistoryAt.delete(tab.id);
  releaseTab(tab);
  clearSaveHandle(tab.id);
  releaseNativeHandle(tab, liveTabs);
  void deleteWorkspaceBlob(tab.id, liveTabs.map((item) => item.id));
}

let closeTimer = 0;

/** Applies a page op to the tab's bookmarks, keeping `pageId` authoritative. */
function withRemappedBookmarks(tab: DocumentTab, pages: DocumentPage[], op: PageOp): DocumentTab {
  if (!tab.pdf?.bookmarks.length) return tab;
  return { ...tab, pdf: { ...tab.pdf, bookmarks: remapBookmarksOnPageOp(tab.pdf.bookmarks, pages, op) } };
}

function withPageCount(tab: DocumentTab, pages: DocumentPage[]): DocumentTab {
  return { ...tab, pages, pageCount: pages.length };
}

function tabOf(state: DocState, tabId?: string): DocumentTab | undefined {
  return state.tabs.find((tab) => tab.id === (tabId ?? state.activeId));
}

/** A Markdown tab carries its own text and no pages; PDF/paper fields stay inert. */
function markdownTab(content: string, title: string, fileName?: string, mode: MarkdownMode = "reader"): DocumentTab {
  return {
    id: makeId("doc"),
    title,
    templateId: DEFAULT_TEMPLATE_ID,
    landscape: false,
    pageCount: 0,
    pages: [],
    markdown: { content, mode, ...(fileName ? { fileName } : {}) },
  };
}

function markdownTitle(title: string): string {
  const clean = title.replace(/\.(md|markdown)$/i, "").trim();
  return clean || "Untitled";
}

function pdfPages(info: InspectedPdf, url: string): DocumentPage[] {
  return info.pages.map((size, index) => ({
    id: makeId("page"),
    templateId: DEFAULT_TEMPLATE_ID,
    rotation: 0 as const,
    annotations: [],
    pdf: { url, pageNumber: index + 1, widthMm: size.widthMm, heightMm: size.heightMm },
  }));
}

/** Sidecar bookmarks win: they include custom ones an export round-trip kept. */
function pdfBookmarks(
  pages: DocumentPage[],
  sidecar: ReturnType<typeof decodeSidecar>,
  info: InspectedPdf,
): PdfBookmark[] {
  return (
    sidecar?.bookmarks?.length
      ? sidecar.bookmarks
      : info.bookmarks.map((entry) => ({
          id: makeId("bm"),
          title: entry.title,
          pageIndex: entry.pageIndex,
          depth: entry.depth,
        }))
  ).map((entry) => ({ ...entry, id: entry.id || makeId("bm"), pageId: pages[entry.pageIndex]?.id }));
}

/** A copy gets its own URL so closing one tab cannot destroy the other's document. */
function duplicatePdfUrl(tab: DocumentTab): string {
  const pdf = tab.pdf;
  if (!pdf) return "";
  if (pdf.native && tab.fileId) return `${nativePdfUrl(tab.fileId)}?copy=${makeId("copy")}`;
  if (pdf.bytes && typeof URL.createObjectURL === "function") {
    // Blob accepts the view itself; copying the whole PDF here is pointless.
    return URL.createObjectURL(new Blob([pdf.bytes as BlobPart], { type: "application/pdf" }));
  }
  return pdf.url;
}

export const useDocStore = create<DocState>((set, get) => ({
  tabs: initialTabs,
  activeId: initialTabs[0].id,
  zoom: 0.8,
  fitMode: "page",
  fitEpoch: 0,
  page: 1,
  viewByTab: {},
  history: {},
  lastError: null,
  lastClosedTab: null,

  setActive: (activeId) => {
    set((state) => {
      const target = state.tabs.find((tab) => tab.id === activeId);
      const saved = state.viewByTab[activeId];
      const markdown = isMarkdownTab(target);
      return {
        activeId,
        fitMode: saved ? saved.fitMode : markdown ? null : "page",
        zoom: saved ? saved.zoom : markdown ? 1 : 0.8,
        page:
          activeId === state.activeId
            ? state.page
            : saved
              ? clamp(saved.page, 1, Math.max(1, target?.pages.length ?? 1))
              : 1,
        viewByTab: rememberView(state),
      };
    });
  },
  saveTabView: (tabId, patch) => {
    const state = get();
    const tab = state.tabs.find((item) => item.id === tabId);
    if (!tab) return;
    const previous = state.viewByTab[tabId];
    const isActive = tabId === state.activeId;
    const base: TabViewState = previous ?? {
      page: isActive ? state.page : 1,
      zoom: isActive ? state.zoom : isMarkdownTab(tab) ? 1 : 0.8,
      fitMode: isActive ? state.fitMode : isMarkdownTab(tab) ? null : "page",
      scrollTop: 0,
      scrollLeft: 0,
      pan: { x: 0, y: 0 },
    };
    const next: TabViewState = { ...base, ...patch, pan: patch.pan ?? base.pan };
    if (
      previous &&
      previous.page === next.page &&
      previous.zoom === next.zoom &&
      previous.fitMode === next.fitMode &&
      previous.scrollTop === next.scrollTop &&
      previous.scrollLeft === next.scrollLeft &&
      previous.pan.x === next.pan.x &&
      previous.pan.y === next.pan.y
    ) {
      return;
    }
    set({ viewByTab: { ...state.viewByTab, [tabId]: next } });
  },
  newTab: (templateId, title, landscape = false) => {
    const tab: DocumentTab = {
      id: makeId("doc"),
      title,
      templateId,
      landscape,
      pageCount: 1,
      pages: [newPage(templateId)],
    };
    set((state) => ({
      tabs: [...state.tabs, tab],
      activeId: tab.id,
      fitMode: "page",
      page: 1,
      viewByTab: rememberView(state),
    }));
  },
  newAuthoringTab: (kind, title) => {
    const tab = createAuthoringTab(kind, title?.trim() || DEFAULT_AUTHORING_TITLES[kind]);
    set((state) => ({
      tabs: [...state.tabs, tab],
      activeId: tab.id,
      fitMode: null,
      zoom: 1,
      page: 1,
      viewByTab: rememberView(state),
    }));
    return tab.id;
  },
  sendPageToWhiteboard: (tabId, pageIndex, boardTabId) => {
    const state = get();
    const sourceTab = tabOf(state, tabId);
    if (!sourceTab) return null;
    const page = sourceTab.pages[pageIndex];
    if (!page?.pdf) return null;
    const size = pageSizeMm(sourceTab, page);
    const origin = { x: -(mmToWorld(size.widthMm) / 2), y: -(mmToWorld(size.heightMm) / 2) };
    const node = createPdfPageNode(
      {
        tabId: sourceTab.id,
        pageId: page.id,
        pdfUrl: page.pdf.url,
        pageNumber: page.pdf.pageNumber,
        widthMm: size.widthMm,
        heightMm: size.heightMm,
      },
      origin,
    );

    // Append to an existing board tab when requested and valid.
    if (boardTabId) {
      const target = tabOf(state, boardTabId);
      if (isAuthoringTab(target) && target.kind === 'board') {
        const existing = target.authoring.udm;
        // Offset duplicates so repeated sends don't stack exactly.
        const offset = Object.values(existing.nodes).filter((n) => n.type === 'image').length * 40;
        const placed = { ...node, transform: { ...node.transform, x: node.transform.x + offset, y: node.transform.y + offset }, bounds: { ...node.bounds, x: node.bounds.x + offset, y: node.bounds.y + offset } };
        const root = existing.nodes[existing.rootId];
        if (!root) return null;
        const nextUdm = {
          ...existing,
          nodes: {
            ...existing.nodes,
            [existing.rootId]: { ...root, children: [...(root.children ?? []), placed.id] },
            [placed.id]: { ...placed, parent: existing.rootId },
          },
        };
        get().updateAuthoringUdm(target.id, nextUdm);
        set({ activeId: target.id, viewByTab: rememberView(get()) });
        return target.id;
      }
    }

    const board = createAuthoringTab('board', `Board — ${sourceTab.title}`);
    const udm = board.authoring!.udm;
    const root = udm.nodes[udm.rootId];
    if (root) {
      udm.nodes[udm.rootId] = { ...root, children: [...(root.children ?? []), node.id] };
      udm.nodes[node.id] = { ...node, parent: udm.rootId };
    }
    board.authoring = { ...board.authoring!, udm };
    set((s) => ({
      tabs: [...s.tabs, board],
      activeId: board.id,
      fitMode: null,
      zoom: 1,
      page: 1,
      viewByTab: rememberView(s),
    }));
    return board.id;
  },
  updateAuthoringUdm: (tabId, next, opts) => {
    const state = get();
    const tab = tabOf(state, tabId);
    if (!isAuthoringTab(tab) || !next || typeof next !== "object") return;
    if (tab.authoring.udm === next) return;
    const entry = state.history[tab.id];
    const pushed =
      opts?.history === false ? undefined : pushAuthoringHistory(udmHistoryOf(entry), tab.authoring.udm);
    set({
      tabs: state.tabs.map((item) =>
        item.id === tab.id && isAuthoringTab(item)
          ? { ...item, authoring: { ...item.authoring, udm: next }, dirty: true }
          : item,
      ),
      ...(pushed
        ? {
            history: {
              ...state.history,
              [tab.id]: {
                past: entry?.past ?? [],
                future: entry?.future ?? [],
                udmPast: pushed.past,
                udmFuture: pushed.future,
              },
            },
          }
        : {}),
    });
  },
  duplicateTab: (id) => {
    const source = tabOf(get(), id);
    if (!source) return;
    if (isAuthoringTab(source)) {
      const { filePath: _discardedPath, fileId: _discardedId, ...rest } = source;
      const authoring: AuthoringPayload = {
        ...structuredClone(source.authoring),
        udm: { ...structuredClone(source.authoring.udm), documentId: newUlid() },
      };
      const tab: DocumentTab = {
        ...rest,
        id: makeId("doc"),
        title: `${source.title} copy`,
        pages: [],
        pageCount: 0,
        dirty: true,
        authoring,
      };
      set((state) => ({
        tabs: [...state.tabs, tab],
        activeId: tab.id,
        fitMode: null,
        zoom: 1,
        page: 1,
        viewByTab: rememberView(state),
      }));
      return;
    }
    const pageIds = new Map<string, string>();
    const groups = new Map<string, string>();
    const pages = source.pages.map((page) => {
      const copy = structuredClone(page);
      copy.id = makeId("page");
      pageIds.set(page.id, copy.id);
      copy.annotations = cloneAnnotationsWithNewIds(page.annotations, groups);
      return copy;
    });
    // A shared object URL would be revoked while the other tab still shows it.
    const pdf = source.pdf
      ? {
          ...source.pdf,
          url: duplicatePdfUrl(source),
          bookmarks: source.pdf.bookmarks.map((bookmark) => ({
            ...bookmark,
            id: makeId("bm"),
            pageId: bookmark.pageId ? pageIds.get(bookmark.pageId) ?? bookmark.pageId : undefined,
          })),
        }
      : null;
    // A duplicate is a new document: Ctrl+S on it must never overwrite the original file.
    const { filePath: _discardedPath, ...sourceWithoutPath } = source;
    const tab: DocumentTab = {
      ...sourceWithoutPath,
      id: makeId("doc"),
      title: `${source.title} copy`,
      pages: pdf ? pages.map((page) => (page.pdf ? { ...page, pdf: { ...page.pdf, url: pdf.url } } : page)) : pages,
      pageCount: pages.length,
      // No path yet, so the copy is unsaved work even when the source was saved.
      dirty: true,
      ...(pdf ? { pdf } : {}),
    };
    set((state) => ({
      tabs: [...state.tabs, tab],
      activeId: tab.id,
      fitMode: isMarkdownTab(tab) ? null : "page",
      page: 1,
      viewByTab: rememberView(state),
      ...(isMarkdownTab(tab) ? { zoom: 1 } : {}),
    }));
  },
  renameTab: (id, title) => {
    const next = title.trim();
    const tab = get().tabs.find((item) => item.id === id);
    if (!tab || !next || tab.title === next) return;
    set((state) => ({ tabs: state.tabs.map((item) => (item.id === id ? { ...item, title: next, dirty: true } : item)) }));
  },
  closeTab: (id) => {
    const { tabs, activeId, history, lastClosedTab, viewByTab } = get();
    const index = tabs.findIndex((tab) => tab.id === id);
    const closing = tabs[index];
    if (!closing) return;
    // A closed tab forgets its target file; undo-close starts from a fresh picker.
    clearSaveHandle(id);
    // The previous closed tab is now beyond undo: free its document and blob.
    if (lastClosedTab) disposeTab(lastClosedTab.tab, tabs.filter((tab) => tab.id !== lastClosedTab.tab.id));
    const nextHistory = { ...history };
    delete nextHistory[id];
    const nextViewByTab = { ...viewByTab };
    delete nextViewByTab[id];

    // Closing the last tab leaves a calm empty workspace; it is recoverable for 15 s.
    if (tabs.length === 1) {
      const annotated =
        closing.pages.some((page) => page.annotations.length > 0) ||
        Boolean(closing.markdown?.content.trim()) ||
        Boolean(closing.authoring);
      set({
        tabs: [],
        history: nextHistory,
        activeId: "",
        page: 1,
        viewByTab: nextViewByTab,
        lastClosedTab: annotated ? { tab: closing, index: 0 } : null,
      });
      if (!annotated) {
        disposeTab(closing, []);
        return;
      }
      if (closeTimer) globalThis.clearTimeout(closeTimer);
      closeTimer = globalThis.setTimeout(() => {
        closeTimer = 0;
        const state = get();
        if (state.lastClosedTab?.tab.id !== id) return;
        disposeTab(state.lastClosedTab.tab, state.tabs);
        set({ lastClosedTab: null });
      }, 15000);
      return;
    }

    const next = tabs.filter((tab) => tab.id !== id);
    const closingActive = activeId === id;
    const nextActiveId = closingActive ? next[Math.max(0, index - 1)].id : activeId;
    const neighborTab = next.find((tab) => tab.id === nextActiveId);
    const neighborView = closingActive ? nextViewByTab[nextActiveId] : undefined;
    set({
      tabs: next,
      history: nextHistory,
      activeId: nextActiveId,
      page: closingActive
        ? neighborView
          ? clamp(neighborView.page, 1, Math.max(1, neighborTab?.pages.length ?? 1))
          : 1
        : get().page,
      ...(neighborView ? { zoom: neighborView.zoom, fitMode: neighborView.fitMode } : {}),
      viewByTab: nextViewByTab,
      lastClosedTab: { tab: closing, index },
    });
    if (closeTimer) globalThis.clearTimeout(closeTimer);
    closeTimer = globalThis.setTimeout(() => {
      closeTimer = 0;
      const state = get();
      if (state.lastClosedTab?.tab.id !== id) return;
      disposeTab(state.lastClosedTab.tab, state.tabs);
      set({ lastClosedTab: null });
    }, 15000);
  },
  closeOtherTabs: (id) => {
    const state = get();
    const keep = id ?? state.activeId;
    if (!state.tabs.some((tab) => tab.id === keep)) return;
    for (const tab of state.tabs) if (tab.id !== keep) get().closeTab(tab.id);
    const after = get();
    const keepView = after.viewByTab[keep];
    const keepTab = after.tabs.find((tab) => tab.id === keep);
    set({
      activeId: keep,
      page:
        after.activeId === keep
          ? after.page
          : keepView
            ? clamp(keepView.page, 1, Math.max(1, keepTab?.pages.length ?? 1))
            : 1,
    });
  },
  undoCloseTab: () => {
    const closed = get().lastClosedTab;
    if (!closed) return;
    if (closeTimer) {
      globalThis.clearTimeout(closeTimer);
      closeTimer = 0;
    }
    const tabs = [...get().tabs];
    tabs.splice(Math.min(closed.index, tabs.length), 0, closed.tab);
    set({ tabs, activeId: closed.tab.id, page: 1, lastClosedTab: null });
  },
  applyTemplate: (templateId, title, landscape = false) => {
    const state = get();
    const tab = tabOf(state);
    // A PDF page's size comes from the source document, not from a paper recipe.
    if (!tab || tab.pdf || isMarkdownTab(tab) || isAuthoringTab(tab)) return;
    state.pushHistory(tab.id);
    const nextTemplate = paperById.get(templateId);
    const pages = tab.pages.map((page) => {
      if (page.pdf) return page;
      const previous = paperById.get(page.templateId);
      if (!nextTemplate || !previous) return { ...page, templateId };
      const scale = Math.min(
        1,
        nextTemplate.page.widthMm / previous.page.widthMm,
        nextTemplate.page.heightMm / previous.page.heightMm,
      );
      const annotations =
        scale < 1 ? page.annotations.map((annotation) => scaleAnnotation(annotation, [0, 0], scale, scale)) : page.annotations;
      return { ...page, templateId, annotations };
    });
    set((current) => ({
      tabs: current.tabs.map((item) =>
        item.id === tab.id
          ? withPageCount({ ...item, templateId, title: item.pdf ? item.title : title, landscape, dirty: true }, pages)
          : item,
      ),
      fitMode: "page",
    }));
  },
  setLandscape: (landscape) => {
    const tab = tabOf(get());
    // PDF pages keep the source orientation; flipping them would be a no-op undo entry.
    if (!tab || tab.pdf || isMarkdownTab(tab) || isAuthoringTab(tab)) return;
    get().pushHistory(tab.id);
    set((state) => ({
      tabs: state.tabs.map((item) => (item.id === tab.id ? { ...item, landscape, dirty: true } : item)),
      fitMode: "page",
    }));
  },
  setZoom: (zoom) => set({ zoom: clamp(zoom, 0.1, 6), fitMode: null }),
  zoomBy: (direction) => {
    const zoom = get().zoom;
    const next =
      direction === 1
        ? ZOOM_STEPS.find((step) => step > zoom + 0.001) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]
        : [...ZOOM_STEPS].reverse().find((step) => step < zoom - 0.001) ?? ZOOM_STEPS[0];
    set({ zoom: next, fitMode: null });
  },
  setFit: (fitMode) => set((state) => ({ fitMode, fitEpoch: state.fitEpoch + 1 })),
  setPage: (page) => {
    const tab = tabOf(get());
    const next = clamp(page, 1, tab?.pages.length ?? 1);
    set({ page: next });
    // The continuous viewport listens for explicit navigation and scrolls there.
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("pm:goto-page", { detail: { page: next } }));
    }
  },

  addPage: (templateId, index) => {
    const tab = tabOf(get());
    if (!tab || isAuthoringTab(tab)) return;
    const at = index === undefined ? get().page : Math.max(0, Math.min(index, tab.pages.length));
    get().pushHistory(tab.id);
    const source = tab.pages[at - 1] ?? tab.pages[0];
    const page = newPage(templateId ?? source?.templateId ?? tab.templateId);
    const pages = [...tab.pages];
    pages.splice(at, 0, page);
    set((state) => ({
      tabs: state.tabs.map((item) =>
        item.id === tab.id
          ? { ...withPageCount(withRemappedBookmarks(item, pages, { kind: "add", index: at }), pages), dirty: true }
          : item,
      ),
      page: at + 1,
    }));
  },
  duplicatePage: (index) => {
    const tab = tabOf(get());
    if (!tab) return;
    const sourceIndex = index ?? get().page - 1;
    const source = tab.pages[sourceIndex];
    if (!source) return;
    get().pushHistory(tab.id);
    const copy = structuredClone(source);
    copy.id = makeId("page");
    const groups = new Map<string, string>();
    copy.annotations = cloneAnnotationsWithNewIds(source.annotations, groups);
    const pages = [...tab.pages];
    pages.splice(sourceIndex + 1, 0, copy);
    set((state) => ({
      tabs: state.tabs.map((item) =>
        item.id === tab.id
          ? { ...withPageCount(withRemappedBookmarks(item, pages, { kind: "duplicate", index: sourceIndex }), pages), dirty: true }
          : item,
      ),
      page: sourceIndex + 2,
    }));
  },
  rotatePage: (index, delta = 90) => {
    const tab = tabOf(get());
    if (!tab) return;
    const target = index ?? get().page - 1;
    if (!tab.pages[target]) return;
    get().pushHistory(tab.id);
    const pages = tab.pages.map((page, pageIndex) =>
      pageIndex === target
        ? { ...page, rotation: (((page.rotation + delta) % 360 + 360) % 360) as DocumentPage["rotation"] }
        : page,
    );
    set((state) => ({
      tabs: state.tabs.map((item) => (item.id === tab.id ? { ...withPageCount(item, pages), dirty: true } : item)),
    }));
  },
  reorderPage: (from, to) => {
    const tab = tabOf(get());
    if (!tab || from === to || !tab.pages[from] || to < 0 || to >= tab.pages.length) return;
    get().pushHistory(tab.id);
    const pages = [...tab.pages];
    const [moved] = pages.splice(from, 1);
    pages.splice(to, 0, moved);
    set((state) => ({
      tabs: state.tabs.map((item) =>
        item.id === tab.id
          ? { ...withPageCount(withRemappedBookmarks(item, pages, { kind: "reorder", from, to }), pages), dirty: true }
          : item,
      ),
      page: to + 1,
    }));
  },
  movePage: (from, to) => get().reorderPage(from, to),
  deletePage: (index) => {
    const tab = tabOf(get());
    if (!tab || tab.pages.length <= 1) return;
    const target = index ?? get().page - 1;
    if (!tab.pages[target]) return;
    get().pushHistory(tab.id);
    const pages = tab.pages.filter((_, pageIndex) => pageIndex !== target);
    set((state) => ({
      tabs: state.tabs.map((item) =>
        item.id === tab.id
          ? { ...withPageCount(withRemappedBookmarks(item, pages, { kind: "delete", index: target }), pages), dirty: true }
          : item,
      ),
      page: clamp(get().page, 1, pages.length),
    }));
  },
  deletePagesAfter: (index) => {
    const tab = tabOf(get());
    if (!tab) return;
    const from = (index ?? get().page - 1) + 1;
    if (from <= 0 || from >= tab.pages.length) return;
    get().pushHistory(tab.id);
    const pages = tab.pages.slice(0, from);
    const to = tab.pages.length - 1;
    set((state) => ({
      tabs: state.tabs.map((item) =>
        item.id === tab.id
          ? { ...withPageCount(withRemappedBookmarks(item, pages, { kind: "delete-range", from, to }), pages), dirty: true }
          : item,
      ),
      page: clamp(get().page, 1, pages.length),
    }));
  },
  deletePagesBefore: (index) => {
    const tab = tabOf(get());
    if (!tab) return;
    const to = index ?? get().page - 1;
    if (to <= 0 || to >= tab.pages.length) return;
    get().pushHistory(tab.id);
    const pages = tab.pages.slice(to);
    set((state) => ({
      tabs: state.tabs.map((item) =>
        item.id === tab.id
          ? { ...withPageCount(withRemappedBookmarks(item, pages, { kind: "delete-range", from: 0, to: to - 1 }), pages), dirty: true }
          : item,
      ),
      page: 1,
    }));
  },

  setPages: (tabId, pages) => {
    set((state) => ({
      tabs: state.tabs.map((item) => (item.id === tabId ? { ...withPageCount(item, pages), dirty: true } : item)),
      page: clamp(get().page, 1, pages.length),
    }));
  },
  updatePage: (tabId, index, patch) => {
    set((state) => ({
      tabs: state.tabs.map((item) =>
        item.id === tabId
          ? {
              ...withPageCount(item, item.pages.map((page, pageIndex) => (pageIndex === index ? { ...page, ...patch } : page))),
              dirty: true,
            }
          : item,
      ),
    }));
  },
  reconcilePdfPageSize: (url, pageNumber, widthMm, heightMm) => {
    const differs = (page: DocumentPage) =>
      page.pdf?.url === url &&
      page.pdf.pageNumber === pageNumber &&
      (Math.abs(page.pdf.widthMm - widthMm) > 0.5 || Math.abs(page.pdf.heightMm - heightMm) > 0.5);
    // A lazily learned size is not an edit: no dirty flag, no undo step.
    if (!get().tabs.some((tab) => tab.pages.some(differs))) return;
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (!tab.pages.some(differs)) return tab;
        return {
          ...tab,
          pages: tab.pages.map((page) =>
            differs(page) ? { ...page, pdf: { ...page.pdf!, widthMm, heightMm } } : page,
          ),
        };
      }),
    }));
  },

  openPdfBytes: async (bytes, name, filePath, handle, fileId) => {
    set({ lastError: null });
    let url = "";
    try {
      // A PDF saved by this app bakes its ink for other viewers; strip it before
      // pdf.js sees the file so live annotations are not drawn twice.
      // Worker strip first; if that fails on a marked file, retry on the main
      // thread and warn rather than silently baking annotations into the page.
      const loaded = await stripSidecarResilient(bytes);
      if (!loaded && hasSidecarMarker(bytes)) {
        useUIStore
          .getState()
          .setToast("This PDF Master file could not be cleaned on open; annotations may appear baked in.");
      }
      const sidecar = loaded?.sidecar ?? null;
      const clean = loaded?.bytes ?? bytes;
      // Blob accepts the typed array view directly; copying the PDF here would
      // double memory before the tab even opens.
      url = URL.createObjectURL(new Blob([clean as BlobPart], { type: "application/pdf" }));
      const info = await inspectPdf(url);
      const pages = mergeSidecarPages(pdfPages(info, url), sidecar);
      const title = name.replace(/\.pdf$/i, "");
      // A PDF that only ever held paper pages reopens as paper, not as a PDF tab.
      const purePaper = pages.every((page) => !page.pdf);
      const firstPdf = pages[0]?.pdf;
      const firstSaved = sidecar?.pages[0];
      const bookmarks = pdfBookmarks(pages, sidecar, info);
      const tab: DocumentTab = {
        id: makeId("doc"),
        title,
        templateId: pages[0]?.templateId ?? DEFAULT_TEMPLATE_ID,
        landscape: (firstPdf?.widthMm ?? firstSaved?.widthMm ?? 210) > (firstPdf?.heightMm ?? firstSaved?.heightMm ?? 297),
        pageCount: pages.length,
        pages,
        ...(purePaper
          ? {}
          : {
              pdf: {
                url,
                name,
                pageCount: pages.length,
                bytes: clean,
                bookmarks,
                ...(fileId ? { native: true } : {}),
              },
            }),
        ...(filePath ? { filePath } : {}),
        ...(fileId && !purePaper ? { fileId } : {}),
      };
      if (purePaper) {
        releasePdfDocument(url);
        URL.revokeObjectURL(url);
        if (fileId) void nativeReleaseFile(fileId).catch(() => {});
      }
      set((state) => ({
        tabs: [...state.tabs, tab],
        activeId: tab.id,
        page: 1,
        fitMode: "page",
        zoom: 0.8,
        viewByTab: rememberView(state),
      }));
      if (handle) rememberSaveHandle(tab.id, "editable", handle);
    } catch (error) {
      if (url) {
        releasePdfDocument(url);
        URL.revokeObjectURL(url);
      }
      if (fileId) void nativeReleaseFile(fileId).catch(() => {});
      set({ lastError: `Could not open ${name}: ${error instanceof Error ? error.message : String(error)}` });
    }
  },
  openPdfFile: async (file, filePath, handle) => {
    await get().openPdfBytes(new Uint8Array(await file.arrayBuffer()), file.name, filePath, handle);
  },
  openPdfUrl: async (url, name) => {
    set({ lastError: null });
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await get().openPdfBytes(new Uint8Array(await response.arrayBuffer()), name);
    } catch (error) {
      set({ lastError: `Could not open ${name}: ${error instanceof Error ? error.message : String(error)}` });
    }
  },
  openNativePdf: async (file) => {
    // An incremental file streams its clean base through `pmpdf`; the sidecar
    // comes from the Rust tail, so neither a 70 MB read nor an ink strip is needed.
    if (file.inlineSidecar) {
      set({ lastError: null });
      try {
        const sidecar = decodeSidecar(file.inlineSidecar);
        if (!sidecar) {
          const bytes = await nativeReadFile(file.id);
          await get().openPdfBytes(bytes, file.name, file.path, undefined, file.id);
          return;
        }
        const url = nativePdfUrl(file.id);
        const info = await inspectPdf(url);
        const pages = mergeSidecarPages(pdfPages(info, url), sidecar);
        const title = file.name.replace(/\.pdf$/i, "");
        const firstPdf = pages[0]?.pdf;
        const firstSaved = sidecar.pages[0];
        const tab: DocumentTab = {
          id: makeId("doc"),
          title,
          templateId: pages[0]?.templateId ?? DEFAULT_TEMPLATE_ID,
          landscape:
            (firstPdf?.widthMm ?? firstSaved?.widthMm ?? 210) > (firstPdf?.heightMm ?? firstSaved?.heightMm ?? 297),
          pageCount: pages.length,
          pages,
          pdf: {
            url,
            name: file.name,
            pageCount: pages.length,
            bookmarks: pdfBookmarks(pages, sidecar, info),
            native: true,
            baseLength: file.size,
            nativePath: file.path,
          },
          filePath: file.path,
          fileId: file.id,
        };
        set((state) => ({
          tabs: [...state.tabs, tab],
          activeId: tab.id,
          page: 1,
          fitMode: "page",
          zoom: 0.8,
          viewByTab: rememberView(state),
        }));
      } catch (error) {
        void nativeReleaseFile(file.id).catch(() => {});
        set({ lastError: `Could not open ${file.name}: ${error instanceof Error ? error.message : String(error)}` });
      }
      return;
    }
    // A file this app saved carries its annotations twice; read it once to strip
    // the baked ink. Untouched PDFs stream straight from disk with no buffer.
    if (file.hasSidecar) {
      try {
        const bytes = await nativeReadFile(file.id);
        await get().openPdfBytes(bytes, file.name, file.path, undefined, file.id);
      } catch (error) {
        void nativeReleaseFile(file.id).catch(() => {});
        set({ lastError: `Could not open ${file.name}: ${error instanceof Error ? error.message : String(error)}` });
      }
      return;
    }
    set({ lastError: null });
    const url = nativePdfUrl(file.id);
    try {
      const info = await inspectPdf(url);
      const pages = pdfPages(info, url);
      const title = file.name.replace(/\.pdf$/i, "");
      const bookmarks = pdfBookmarks(pages, null, info);
      const first = pages[0]?.pdf;
      const tab: DocumentTab = {
        id: makeId("doc"),
        title,
        templateId: DEFAULT_TEMPLATE_ID,
        landscape: (first?.widthMm ?? 210) > (first?.heightMm ?? 297),
        pageCount: pages.length,
        pages,
        pdf: {
          url,
          name: file.name,
          pageCount: pages.length,
          bookmarks,
          native: true,
          // A clean file is all base: the first Ctrl+S can append a tail.
          baseLength: file.size,
          nativePath: file.path,
        },
        filePath: file.path,
        fileId: file.id,
      };
      set((state) => ({
        tabs: [...state.tabs, tab],
        activeId: tab.id,
        page: 1,
        fitMode: "page",
        zoom: 0.8,
        viewByTab: rememberView(state),
      }));
    } catch (error) {
      void nativeReleaseFile(file.id).catch(() => {});
      set({ lastError: `Could not open ${file.name}: ${error instanceof Error ? error.message : String(error)}` });
    }
  },

  openMarkdownFile: async (file, filePath, handle) => {
    get().openMarkdownText(await file.text(), file.name, filePath, handle);
  },
  openMarkdownText: (content, title, filePath, handle) => {
    const fileName = /\.(md|markdown)$/i.test(title) ? title : undefined;
    const tab: DocumentTab = {
      ...markdownTab(content, markdownTitle(title), fileName),
      ...(filePath ? { filePath } : {}),
    };
    set((state) => ({
      tabs: [...state.tabs, tab],
      activeId: tab.id,
      page: 1,
      fitMode: null,
      zoom: 1,
      viewByTab: rememberView(state),
    }));
    if (handle) rememberSaveHandle(tab.id, "markdown", handle);
  },
  newMarkdownTab: (title = "Untitled") => {
    const tab = markdownTab(`# ${title}\n\n`, title, undefined, "split");
    set((state) => ({
      tabs: [...state.tabs, tab],
      activeId: tab.id,
      page: 1,
      fitMode: null,
      zoom: 1,
      viewByTab: rememberView(state),
    }));
  },
  updateMarkdownContent: (tabId, content, recordHistory = true) => {
    const tab = tabOf(get(), tabId);
    if (!isMarkdownTab(tab) || tab.markdown.content === content) return;
    if (recordHistory) {
      const now = Date.now();
      if (now - (markdownHistoryAt.get(tab.id) ?? 0) > MARKDOWN_HISTORY_GAP_MS) {
        get().pushHistory(tab.id);
        markdownHistoryAt.set(tab.id, now);
      }
    }
    set((state) => ({
      tabs: state.tabs.map((item) =>
        item.id === tab.id && item.markdown ? { ...item, markdown: { ...item.markdown, content }, dirty: true } : item,
      ),
    }));
  },
  setMarkdownMode: (tabId, mode) => {
    set((state) => ({
      tabs: state.tabs.map((item) =>
        item.id === tabId && item.markdown ? { ...item, markdown: { ...item.markdown, mode } } : item,
      ),
    }));
  },
  setFilePath: (tabId, filePath) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, filePath } : tab)),
    }));
  },
  clearTabBaseLength: (tabId) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId || !tab.pdf?.baseLength) return tab;
        const { baseLength: _dropped, ...pdf } = tab.pdf;
        return { ...tab, pdf };
      }),
    }));
  },
  markSaved: (tabId) => {
    if (!get().tabs.some((tab) => tab.id === tabId && tab.dirty)) return;
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, dirty: false } : tab)),
    }));
  },

  addBookmark: (title) => {
    const state = get();
    const tab = tabOf(state);
    if (!tab?.pdf) return;
    const bookmark = {
      id: makeId("bm"),
      title,
      pageIndex: state.page - 1,
      depth: 0,
      pageId: tab.pages[state.page - 1]?.id,
      custom: true,
    };
    set({
      tabs: state.tabs.map((item) =>
        item.id === tab.id && item.pdf
          ? { ...item, pdf: { ...item.pdf, bookmarks: [...item.pdf.bookmarks, bookmark] }, dirty: true }
          : item,
      ),
    });
  },

  restore: async (tabs, activeId) => {
    const previousTabs = get().tabs;
    const missing: string[] = [];
    const restored: DocumentTab[] = new Array(tabs.length);
    const restoreStored = async (stored: DocumentTab) => {
        // Every restored native tab is re-registered with a fresh handle; ids in
        // IndexedDB died with the previous process.
        const tab: DocumentTab = { ...stored, fileId: undefined };
        if (isAuthoringTab(tab)) return { ...tab, pages: tab.pages ?? [], pageCount: 0 };
        if (isMarkdownTab(tab)) return { ...tab, pages: tab.pages ?? [], pageCount: 0 };
        const pages = tab.pages?.length ? tab.pages : [newPage(tab.templateId)];
        if (tab.pdf?.bytes) {
          const url = URL.createObjectURL(new Blob([tab.pdf.bytes as BlobPart], { type: "application/pdf" }));
          return {
            ...tab,
            pageCount: pages.length,
            pages: pages.map((page) => (page.pdf ? { ...page, pdf: { ...page.pdf, url } } : page)),
            pdf: { ...tab.pdf, url },
          };
        }
        if (!tab.pdf?.native || !tab.filePath) return { ...tab, pages, pageCount: pages.length };
        const meta = await restoreNativeFile(tab.filePath).catch(() => null);
        if (!meta) {
          // The file was moved or deleted; keep the annotations and let the user
          // re-link it later instead of dropping the tab.
          missing.push(tab.title);
          return {
            ...tab,
            pageCount: pages.length,
            pages: pages.map((page) => (page.pdf ? { ...page, pdf: { ...page.pdf, url: "" } } : page)),
            pdf: { ...tab.pdf, url: "" },
          };
        }
        try {
          if (meta.inlineSidecar) {
            const url = nativePdfUrl(meta.id);
            return {
              ...tab,
              fileId: meta.id,
              pageCount: pages.length,
              pages: pages.map((page) => (page.pdf ? { ...page, pdf: { ...page.pdf, url } } : page)),
              pdf: { ...tab.pdf, url, native: true, baseLength: meta.size, nativePath: meta.path },
              filePath: meta.path,
            };
          }
          if (meta.hasSidecar) {
            let bytes = await nativeReadFile(meta.id);
            bytes = (await stripSidecarResilient(bytes))?.bytes ?? bytes;
            const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
            return {
              ...tab,
              fileId: meta.id,
              pageCount: pages.length,
              pages: pages.map((page) => (page.pdf ? { ...page, pdf: { ...page.pdf, url } } : page)),
              // A full export baked its base, so only the full export is safe here.
              pdf: { ...tab.pdf, url, bytes, native: true, baseLength: undefined, nativePath: meta.path },
              filePath: meta.path,
            };
          }
          const url = nativePdfUrl(meta.id);
          return {
            ...tab,
            fileId: meta.id,
            pageCount: pages.length,
            pages: pages.map((page) => (page.pdf ? { ...page, pdf: { ...page.pdf, url } } : page)),
            pdf: { ...tab.pdf, url, native: true, baseLength: meta.size, nativePath: meta.path },
            filePath: meta.path,
          };
        } catch {
          void nativeReleaseFile(meta.id).catch(() => {});
          missing.push(tab.title);
          return {
            ...tab,
            pageCount: pages.length,
            pages: pages.map((page) => (page.pdf ? { ...page, pdf: { ...page.pdf, url: "" } } : page)),
            pdf: { ...tab.pdf, url: "" },
          };
        }
    };
    // Bounded batches: restoring every tab at once reads all native files into
    // RAM simultaneously; order is preserved by writing back by index.
    for (let start = 0; start < tabs.length; start += 3) {
      await Promise.all(
        tabs.slice(start, start + 3).map(async (stored, index) => {
          restored[start + index] = await restoreStored(stored);
        }),
      );
    }
    for (const tab of previousTabs) {
      releaseTab(tab);
      clearSaveHandle(tab.id);
      releaseNativeHandle(tab, restored);
    }
    // Restored pages are a new starting point: old undo entries point at dead URLs.
    markdownHistoryAt.clear();
    resetSelection?.();
    const activeTab = restored.find((tab) => tab.id === activeId) ?? restored[0];
    set({
      tabs: restored,
      activeId: activeTab?.id ?? "",
      page: 1,
      fitMode: !activeTab || isMarkdownTab(activeTab) || isAuthoringTab(activeTab) ? null : "page",
      zoom: !activeTab || isMarkdownTab(activeTab) || isAuthoringTab(activeTab) ? 1 : 0.8,
      history: {},
      lastClosedTab: null,
      lastError: missing.length ? `Could not reopen: ${missing.join(", ")}` : null,
      viewByTab: {},
    });
  },

  pushHistory: (tabId) => {
    const state = get();
    const tab = tabOf(state, tabId);
    if (!tab) return;
    if (isAuthoringTab(tab)) {
      const entry = state.history[tab.id];
      const pushed = pushAuthoringHistory(udmHistoryOf(entry), tab.authoring.udm);
      set({
        history: {
          ...state.history,
          [tab.id]: {
            past: entry?.past ?? [],
            future: entry?.future ?? [],
            udmPast: pushed.past,
            udmFuture: pushed.future,
          },
        },
      });
      return;
    }
    if (isMarkdownTab(tab)) {
      const entry = state.history[tab.id] ?? { past: [], future: [] };
      const mdPast = [...(entry.mdPast ?? []), tab.markdown.content].slice(-HISTORY_LIMIT);
      set({ history: { ...state.history, [tab.id]: { past: entry.past, future: entry.future, mdPast, mdFuture: [] } } });
      return;
    }
    const entry = state.history[tab.id] ?? { past: [], future: [] };
    const snapshot: HistorySnapshot = { kind: "pages", pages: clonePages(tab.pages) };
    const past = [...entry.past, snapshot].slice(-HISTORY_LIMIT);
    set({ history: { ...state.history, [tab.id]: { past, future: [] } } });
  },
  pushPageHistory: (tabId, pageIndex) => {
    const state = get();
    const tab = tabOf(state, tabId);
    const page = tab?.pages[pageIndex];
    if (!tab || !page || isAuthoringTab(tab)) return;
    const entry = state.history[tab.id] ?? { past: [], future: [] };
    const snapshot: HistorySnapshot = {
      kind: "page",
      pageIndex,
      pageId: page.id,
      annotations: page.annotations.slice(),
    };
    const past = [...entry.past, snapshot].slice(-HISTORY_LIMIT);
    set({ history: { ...state.history, [tab.id]: { past, future: [] } } });
  },
  undo: (tabId) => {
    const state = get();
    const tab = tabOf(state, tabId);
    if (!tab) return;
    if (isAuthoringTab(tab)) {
      const entry = state.history[tab.id];
      const resolved = undoAuthoringHistory(udmHistoryOf(entry), tab.authoring.udm);
      if (!entry || !resolved) return;
      set({
        tabs: state.tabs.map((item) =>
          item.id === tab.id && isAuthoringTab(item)
            ? { ...item, authoring: { ...item.authoring, udm: resolved.next }, dirty: true }
            : item,
        ),
        history: {
          ...state.history,
          [tab.id]: {
            past: entry.past,
            future: entry.future,
            udmPast: resolved.entry.past,
            udmFuture: resolved.entry.future,
          },
        },
      });
      return;
    }
    if (isMarkdownTab(tab)) {
      const entry = state.history[tab.id];
      const previous = entry?.mdPast?.[entry.mdPast.length - 1];
      if (!entry || previous === undefined) return;
      set({
        tabs: state.tabs.map((item) =>
          item.id === tab.id && item.markdown
            ? { ...item, markdown: { ...item.markdown, content: previous }, dirty: true }
            : item,
        ),
        history: {
          ...state.history,
          [tab.id]: {
            past: entry.past,
            future: entry.future,
            mdPast: entry.mdPast?.slice(0, -1) ?? [],
            mdFuture: [tab.markdown.content, ...(entry.mdFuture ?? [])],
          },
        },
      });
      return;
    }
    const entry = state.history[tab.id];
    const previous = entry?.past[entry.past.length - 1];
    if (!entry || !previous) return;
    const snapshot: HistorySnapshot = Array.isArray(previous) ? { kind: "pages", pages: previous } : previous;
    const restored = restoreSnapshot(tab, snapshot);
    set({
      tabs: state.tabs.map((item) => (item.id === tab.id ? { ...restored, dirty: true } : item)),
      history: {
        ...state.history,
        [tab.id]: { past: entry.past.slice(0, -1), future: [currentSnapshot(tab, snapshot), ...entry.future] },
      },
      page: clamp(state.page, 1, restored.pages.length),
    });
  },
  redo: (tabId) => {
    const state = get();
    const tab = tabOf(state, tabId);
    if (!tab) return;
    if (isAuthoringTab(tab)) {
      const entry = state.history[tab.id];
      const resolved = redoAuthoringHistory(udmHistoryOf(entry), tab.authoring.udm);
      if (!entry || !resolved) return;
      set({
        tabs: state.tabs.map((item) =>
          item.id === tab.id && isAuthoringTab(item)
            ? { ...item, authoring: { ...item.authoring, udm: resolved.next }, dirty: true }
            : item,
        ),
        history: {
          ...state.history,
          [tab.id]: {
            past: entry.past,
            future: entry.future,
            udmPast: resolved.entry.past,
            udmFuture: resolved.entry.future,
          },
        },
      });
      return;
    }
    if (isMarkdownTab(tab)) {
      const entry = state.history[tab.id];
      const next = entry?.mdFuture?.[0];
      if (!entry || next === undefined) return;
      set({
        tabs: state.tabs.map((item) =>
          item.id === tab.id && item.markdown
            ? { ...item, markdown: { ...item.markdown, content: next }, dirty: true }
            : item,
        ),
        history: {
          ...state.history,
          [tab.id]: {
            past: entry.past,
            future: entry.future,
            mdPast: [...(entry.mdPast ?? []), tab.markdown.content],
            mdFuture: entry.mdFuture?.slice(1) ?? [],
          },
        },
      });
      return;
    }
    const entry = state.history[tab.id];
    const next = entry?.future[0];
    if (!entry || !next) return;
    const snapshot: HistorySnapshot = Array.isArray(next) ? { kind: "pages", pages: next } : next;
    const restored = restoreSnapshot(tab, snapshot);
    set({
      tabs: state.tabs.map((item) => (item.id === tab.id ? { ...restored, dirty: true } : item)),
      history: {
        ...state.history,
        [tab.id]: { past: [...entry.past, currentSnapshot(tab, snapshot)], future: entry.future.slice(1) },
      },
      page: clamp(state.page, 1, restored.pages.length),
    });
  },
}));

setPdfPageSizeHook((url, pageNumber, widthMm, heightMm) => {
  useDocStore.getState().reconcilePdfPageSize(url, pageNumber, widthMm, heightMm);
});
