import type { DocumentPage, DocumentTab, PdfBookmark, PdfPageSource, ThemeName, ToolId } from "./types";
import type { AuthoringPayload, TabKind } from "../authoring-core/tabs/types";
import type { UdmDocument } from "../authoring-core/core-model/types";
import type { Annotation } from "./annotationTypes";
import { sanitizeAnnotation } from "./annotationSanitize";
import { useCustomStampStore, type CustomStamp } from "./customStamps";
import { MEASURE_UNITS, useScaleStore, type MeasurementScale } from "./measure";
import { useShortcutStore, type ShortcutAction } from "./shortcuts";
import { usePrefsStore, type Prefs } from "./prefs";
import { useFavoritesStore, type FavoriteTool } from "../stores/useFavoritesStore";
import { useUIStore } from "../stores/useUIStore";
import { base64ToBytes, bytesToBase64 } from "./base64";
import { nativeReadFile } from "./nativeFiles";
import { downloadBlob } from "./download";
import { TOOL_BY_ID } from "./tools";

/** Everything a `.pmbackup.json` carries besides tabs, pages and annotations. */
export interface WorkspaceStores {
  customStamps: CustomStamp[];
  customScales: MeasurementScale[];
  activeScaleId: string;
  shortcuts: Record<ShortcutAction, string>;
  prefs: Prefs;
  theme: ThemeName;
  /** Absent in backups written before the favourite tools dock. */
  favorites?: FavoriteTool[];
}

export interface SavedWorkspace {
  version: 1 | 2;
  savedAt: string;
  activeId: string;
  tabs: DocumentTab[];
  stores?: WorkspaceStores;
}

/** Version 1 files (before stores were included) still import. */
const DB_NAME = "pdf-master";
const STORE_NAME = "workspace";
const BLOB_STORE = "pdf-blobs";
const KEY = "current";
const THEMES: ThemeName[] = ["light", "dark", "sepia"];

/** Legacy single-record shape; current saves write one record per tab. */
export interface SavedWorkspaceRecord {
  version: 1 | 2;
  savedAt: string;
  activeId: string;
  tabs: DocumentTab[];
}

interface WorkspaceMeta {
  version: 2;
  savedAt: string;
  activeId: string;
  tabIds: string[];
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      if (!db.objectStoreNames.contains(BLOB_STORE)) db.createObjectStore(BLOB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    // Another tab holding an older version open blocks the upgrade; never hang startup.
    request.onblocked = () => resolve(null);
  });
}

/**
 * Structural data and PDF bytes live in separate stores: re-saving after an
 * annotation edit no longer rewrites every page of every document.
 */
const savedBlobs = new Map<string, Uint8Array>();
/** Last saved object per tab, so an unchanged tab is not serialised again. */
const savedTabRefs = new Map<string, DocumentTab>();

function requestValue<T>(store: IDBObjectStore, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve) => {
    const request = store.get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => resolve(undefined);
  });
}

/** Frees a closed tab's blob and any orphan key no open tab owns. */
export async function deleteWorkspaceBlob(tabId: string, keepIds?: string[]): Promise<void> {
  savedBlobs.delete(tabId);
  savedTabRefs.delete(tabId);
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const transaction = db.transaction([STORE_NAME, BLOB_STORE], "readwrite");
      const tabStore = transaction.objectStore(STORE_NAME);
      const blobStore = transaction.objectStore(BLOB_STORE);
      tabStore.delete(tabId);
      blobStore.delete(tabId);
      if (keepIds) {
        const keys = blobStore.getAllKeys();
        keys.onsuccess = () => {
          for (const key of keys.result) {
            if (typeof key === "string" && !keepIds.includes(key)) {
              blobStore.delete(key);
              savedBlobs.delete(key);
            }
          }
        };
        const tabKeys = tabStore.getAllKeys();
        tabKeys.onsuccess = () => {
          for (const key of tabKeys.result) {
            if (typeof key === "string" && key !== KEY && !keepIds.includes(key)) {
              tabStore.delete(key);
              savedTabRefs.delete(key);
            }
          }
        };
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    });
  } catch {
    // A failed transaction creation has nothing left to clean up.
  } finally {
    db.close();
  }
}

/**
 * The IndexedDB per-tab record: no native handle, and PDF bytes moved to the
 * blob store. Authoring payloads (kind + UDM) serialize as plain JSON.
 */
export function serializeTabRecord(tab: DocumentTab): DocumentTab {
  if (tab.pdf?.bytes) {
    return { ...tab, fileId: undefined, pdf: { ...tab.pdf, bytes: undefined } };
  }
  return { ...tab, fileId: undefined };
}

export async function saveWorkspace(tabs: DocumentTab[], activeId: string): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  const blobs = new Map<string, Uint8Array>();
  const changed: DocumentTab[] = [];
  const tabIds = tabs.map((tab) => tab.id);
  // Only tabs that still carry bytes keep an IndexedDB blob; a streaming native
  // tab must not resurrect a stale copy on the next launch.
  const keepBlobs = new Set<string>();
  for (const tab of tabs) {
    if (tab.pdf?.bytes) keepBlobs.add(tab.id);
    if (savedTabRefs.get(tab.id) === tab) continue;
    if (tab.pdf?.bytes) {
      blobs.set(tab.id, tab.pdf.bytes);
      changed.push(serializeTabRecord(tab));
    } else {
      changed.push(serializeTabRecord(tab));
    }
  }
  const meta: WorkspaceMeta = { version: 2, savedAt: new Date().toISOString(), activeId, tabIds };
  const prunedTabs: string[] = [];
  const prunedBlobs: string[] = [];
  let ok = false;
  try {
    ok = await new Promise<boolean>((resolve) => {
      const transaction = db.transaction([STORE_NAME, BLOB_STORE], "readwrite");
      const tabStore = transaction.objectStore(STORE_NAME);
      tabStore.put(meta, KEY);
      for (const tab of changed) tabStore.put(tab, tab.id);
      // Prune records for tabs that are no longer open.
      const tabKeys = tabStore.getAllKeys();
      tabKeys.onsuccess = () => {
        for (const key of tabKeys.result) {
          if (typeof key === "string" && key !== KEY && !tabIds.includes(key)) {
            tabStore.delete(key);
            prunedTabs.push(key);
          }
        }
      };
      const blobStore = transaction.objectStore(BLOB_STORE);
      for (const [id, bytes] of blobs) {
        if (savedBlobs.get(id) === bytes) continue;
        blobStore.put(bytes, id);
      }
      const blobKeys = blobStore.getAllKeys();
      blobKeys.onsuccess = () => {
        for (const key of blobKeys.result) {
          if (typeof key === "string" && !keepBlobs.has(key)) {
            blobStore.delete(key);
            prunedBlobs.push(key);
          }
        }
      };
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => resolve(false);
      transaction.onabort = () => resolve(false);
    });
  } catch {
    // A failed transaction creation is a failed save, never an open handle.
  } finally {
    db.close();
  }
  if (ok) {
    for (const tab of tabs) savedTabRefs.set(tab.id, tab);
    for (const [id, bytes] of blobs) savedBlobs.set(id, bytes);
    for (const key of prunedTabs) savedTabRefs.delete(key);
    for (const key of prunedBlobs) savedBlobs.delete(key);
  }
  return ok;
}

async function attachPdfBytes(db: IDBDatabase, tabs: DocumentTab[]): Promise<DocumentTab[]> {
  const transaction = db.transaction(BLOB_STORE, "readonly");
  const blobStore = transaction.objectStore(BLOB_STORE);
  const blobs = new Map<string, Uint8Array>();
  await Promise.all(
    tabs.map(async (tab) => {
      if (!tab.pdf || tab.pdf.bytes) return;
      const value = await requestValue<Uint8Array>(blobStore, tab.id);
      if (value instanceof Uint8Array) blobs.set(tab.id, value);
    }),
  );
  return tabs.map((tab) => {
    const bytes = blobs.get(tab.id) ?? tab.pdf?.bytes;
    if (!bytes) return tab;
    savedBlobs.set(tab.id, bytes);
    return {
      ...tab,
      pdf: {
        url: tab.pdf?.url ?? "",
        name: tab.pdf?.name ?? tab.title,
        pageCount: tab.pdf?.pageCount ?? tab.pages.length,
        bookmarks: tab.pdf?.bookmarks ?? [],
        bytes,
      },
    };
  });
}

export async function loadWorkspace(): Promise<SavedWorkspaceRecord | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const metaTx = db.transaction(STORE_NAME, "readonly");
    const meta = await requestValue<WorkspaceMeta | SavedWorkspaceRecord>(metaTx.objectStore(STORE_NAME), KEY);
    if (!meta) return null;
    let tabs: DocumentTab[];
    if ("tabs" in meta && Array.isArray(meta.tabs)) {
      // A workspace written before per-tab records.
      tabs = meta.tabs;
    } else {
      const ids = Array.isArray((meta as WorkspaceMeta).tabIds) ? (meta as WorkspaceMeta).tabIds : [];
      if (ids.length === 0) {
        return { version: meta.version, savedAt: meta.savedAt, activeId: "", tabs: [] };
      }
      // Issue every get in one turn: an IndexedDB transaction dies across awaits.
      const tabStore = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME);
      const fetched = await Promise.all(ids.map((id) => requestValue<DocumentTab>(tabStore, id)));
      tabs = fetched.filter((tab): tab is DocumentTab => Boolean(tab));
    }
    const withBytes = tabs.length > 0 ? await attachPdfBytes(db, tabs) : tabs;
    if (withBytes.length === 0) return null;
    for (const tab of withBytes) savedTabRefs.set(tab.id, tab);
    return {
      version: meta.version,
      savedAt: meta.savedAt,
      activeId: meta.activeId,
      tabs: withBytes,
    };
  } finally {
    db.close();
  }
}

/** Browser-quota figures for the autosave store; null where the API is missing. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
  const estimate = await navigator.storage.estimate();
  return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
}

/** Reads the localStorage-backed stores a backup must keep alongside the document. */
export function collectWorkspaceStores(): WorkspaceStores {
  const prefs = usePrefsStore.getState();
  return {
    customStamps: useCustomStampStore.getState().stamps,
    customScales: useScaleStore.getState().custom,
    activeScaleId: useScaleStore.getState().activeId,
    shortcuts: useShortcutStore.getState().map,
    prefs: {
      scratchOut: prefs.scratchOut,
      measureUnit: prefs.measureUnit,
      snapshotDpi: prefs.snapshotDpi,
      touchDrawEnabled: prefs.touchDrawEnabled,
      autoSave: prefs.autoSave,
    },
    theme: useUIStore.getState().theme,
    favorites: useFavoritesStore.getState().favorites,
  };
}

/** Restores the stores from a backup file, leaving absent sections untouched. */
export function applyWorkspaceStores(stores: WorkspaceStores | undefined): void {
  if (!stores) return;
  if (Array.isArray(stores.customStamps)) useCustomStampStore.getState().restore(stores.customStamps);
  if (Array.isArray(stores.customScales)) {
    useScaleStore.getState().restore(stores.customScales, stores.activeScaleId);
  }
  if (stores.shortcuts) useShortcutStore.getState().replace(stores.shortcuts);
  if (stores.prefs) usePrefsStore.getState().replace(stores.prefs);
  if (stores.theme && THEMES.includes(stores.theme)) useUIStore.getState().setTheme(stores.theme);
  if (Array.isArray(stores.favorites)) useFavoritesStore.getState().restore(stores.favorites);
}

/** 1.5 MiB, a multiple of 3 so each Base64 slice encodes independently. */
const BASE64_SLICE = 1_572_864;
const BYTES_BASE64_EMPTY = '"bytesBase64":""';

/**
 * Yields the backup JSON tab by tab. Only the current tab's bytes are held at
 * a time, and Base64 text is produced in slices, so a large workspace never
 * materialises as one giant string (the old `JSON.stringify` of everything).
 */
async function* workspaceBackupChunks(
  tabs: DocumentTab[],
  activeId: string,
  stores: WorkspaceStores,
): AsyncGenerator<BlobPart> {
  yield `{"version":2,"savedAt":${JSON.stringify(new Date().toISOString())},"activeId":${JSON.stringify(activeId)},"tabs":[`;
  for (let index = 0; index < tabs.length; index += 1) {
    if (index > 0) yield ",";
    const tab = tabs[index];
    // Streamed native tabs keep no bytes; read them only for this snapshot.
    let bytes: Uint8Array | undefined = tab.pdf?.bytes;
    if (!bytes && tab.pdf?.native && tab.fileId) bytes = await nativeReadFile(tab.fileId);
    const { fileId: _discardedId, ...rest } = tab;
    if (!bytes || !tab.pdf) {
      yield JSON.stringify(rest);
      continue;
    }
    const { bytes: _discardedBytes, ...meta } = tab.pdf;
    // Serialize with an empty bytesBase64, then stream the real slices into the gap.
    const text = JSON.stringify({ ...rest, pdf: { ...meta, bytesBase64: "" } });
    const markerAt = text.indexOf(BYTES_BASE64_EMPTY);
    if (markerAt < 0) {
      yield JSON.stringify({ ...rest, pdf: { ...meta, bytesBase64: bytesToBase64(bytes) } });
      continue;
    }
    const valueStart = markerAt + BYTES_BASE64_EMPTY.length - 1; // at the closing quote
    yield text.slice(0, valueStart);
    for (let offset = 0; offset < bytes.byteLength; offset += BASE64_SLICE) {
      yield bytesToBase64(bytes.subarray(offset, offset + BASE64_SLICE));
    }
    yield text.slice(valueStart);
  }
  yield `],"stores":${JSON.stringify(stores)}}`;
}

export async function workspaceBackup(
  tabs: DocumentTab[],
  activeId: string,
  stores: WorkspaceStores = collectWorkspaceStores(),
): Promise<Blob> {
  const parts: BlobPart[] = [];
  for await (const chunk of workspaceBackupChunks(tabs, activeId, stores)) parts.push(chunk);
  return new Blob(parts, { type: "application/json" });
}

interface BackupWritable {
  write(data: BlobPart): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

interface BackupSavePicker {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<{ createWritable: () => Promise<BackupWritable> }>;
}

/** Downloads the current workspace; shared by Settings and the autosave banner. */
export async function downloadWorkspaceBackup(tabs: DocumentTab[], activeId: string): Promise<void> {
  if (typeof document === "undefined") return;
  const filename = `pdf-master-${new Date().toISOString().slice(0, 10)}.pmbackup.json`;
  const picker = (window as unknown as BackupSavePicker).showSaveFilePicker;
  if (typeof picker === "function") {
    let writable: BackupWritable | undefined;
    try {
      const handle = await picker({
        suggestedName: filename,
        types: [{ description: "PDF Master backup", accept: { "application/json": [".pmbackup.json"] } }],
      });
      writable = await handle.createWritable();
      // Pass collected stores explicitly so the header/footer pair stays consistent.
      for await (const chunk of workspaceBackupChunks(tabs, activeId, collectWorkspaceStores())) {
        await writable.write(chunk);
      }
      await writable.close();
    } catch (error) {
      if (writable) {
        try {
          await writable.abort?.(error);
        } catch {
          // Best effort: the picker is already gone.
        }
      }
      if ((error as { name?: string } | null)?.name === "AbortError") return;
      throw error;
    }
    return;
  }
  downloadBlob(await workspaceBackup(tabs, activeId), filename, "application/json");
}

const ALLOWED_IMAGE_PREFIXES = ["data:image/", "blob:", "/assets/"];
const ROTATIONS = new Set([0, 90, 180, 270]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A backup may only point images at data, blob or bundled assets. */
function safeImageUrl(value: unknown): string | undefined {
  return typeof value === "string" && ALLOWED_IMAGE_PREFIXES.some((prefix) => value.startsWith(prefix))
    ? value
    : undefined;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function sanitizePagePdf(value: unknown): PdfPageSource | undefined {
  if (!isRecord(value)) return undefined;
  const { widthMm, heightMm, pageNumber } = value;
  if (!isFiniteNumber(widthMm) || widthMm <= 0 || widthMm > 5000) return undefined;
  if (!isFiniteNumber(heightMm) || heightMm <= 0 || heightMm > 5000) return undefined;
  if (typeof pageNumber !== "number" || !Number.isInteger(pageNumber) || pageNumber < 1) return undefined;
  return { url: typeof value.url === "string" ? value.url : "", pageNumber, widthMm, heightMm };
}

function sanitizeCropBox(value: unknown): DocumentPage["cropBox"] {
  if (!isRecord(value)) return undefined;
  const { xMm, yMm, widthMm, heightMm } = value;
  if (!isFiniteNumber(xMm) || xMm < 0) return undefined;
  if (!isFiniteNumber(yMm) || yMm < 0) return undefined;
  if (!isFiniteNumber(widthMm) || widthMm <= 0) return undefined;
  if (!isFiniteNumber(heightMm) || heightMm <= 0) return undefined;
  return { xMm, yMm, widthMm, heightMm };
}

function sanitizeBookmarks(value: unknown): PdfBookmark[] {
  if (!Array.isArray(value)) return [];
  const bookmarks: PdfBookmark[] = [];
  value.forEach((entry, index) => {
    if (!isRecord(entry) || typeof entry.title !== "string") return;
    if (typeof entry.pageIndex !== "number" || !Number.isInteger(entry.pageIndex) || entry.pageIndex < 0) return;
    if (!isFiniteNumber(entry.depth) || entry.depth < 0) return;
    bookmarks.push({
      id: typeof entry.id === "string" && entry.id ? entry.id : `imported-bookmark-${index}`,
      title: entry.title,
      pageIndex: entry.pageIndex,
      depth: entry.depth,
      ...(typeof entry.pageId === "string" ? { pageId: entry.pageId } : {}),
      ...(typeof entry.custom === "boolean" ? { custom: entry.custom } : {}),
    });
  });
  return bookmarks;
}

/** Rebuilds the tab-level pdf record; byte fields pass through for parseWorkspaceBackup. */
function sanitizeTabPdf(value: unknown, pageCount: number): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined;
  const pdf: Record<string, unknown> = { ...value };
  pdf.url = typeof value.url === "string" ? value.url : "";
  pdf.name = typeof value.name === "string" ? value.name : "document.pdf";
  pdf.pageCount =
    typeof value.pageCount === "number" && Number.isInteger(value.pageCount) && value.pageCount > 0
      ? value.pageCount
      : pageCount;
  pdf.bookmarks = sanitizeBookmarks(value.bookmarks);
  if (typeof value.native !== "boolean") delete pdf.native;
  if (typeof value.nativePath !== "string") delete pdf.nativePath;
  if (
    value.baseLength !== undefined &&
    !(typeof value.baseLength === "number" && Number.isInteger(value.baseLength) && value.baseLength > 0)
  ) {
    delete pdf.baseLength;
  }
  return pdf;
}

function sanitizePage(value: unknown): DocumentPage | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.templateId !== "string") return null;
  if (!Array.isArray(value.annotations)) return null;
  const rotation = typeof value.rotation === "number" && ROTATIONS.has(value.rotation) ? value.rotation : 0;
  const annotations = value.annotations.map(sanitizeAnnotation).filter((item): item is Annotation => item !== null);
  const page: DocumentPage = {
    ...(value as unknown as DocumentPage),
    rotation: rotation as DocumentPage["rotation"],
    annotations,
  };
  const pdf = sanitizePagePdf(value.pdf);
  if (pdf) page.pdf = pdf;
  else delete page.pdf;
  const cropBox = sanitizeCropBox(value.cropBox);
  if (cropBox) page.cropBox = cropBox;
  else delete page.cropBox;
  return page;
}

const MARKDOWN_MODES = new Set(["reader", "split", "edit"]);

/** `undefined` means the tab is not Markdown; `null` means a broken Markdown block. */
function sanitizeMarkdown(value: unknown): DocumentTab["markdown"] | null | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || typeof value.content !== "string") return null;
  const mode = typeof value.mode === "string" && MARKDOWN_MODES.has(value.mode) ? value.mode : "reader";
  return {
    content: value.content,
    mode: mode as NonNullable<DocumentTab["markdown"]>["mode"],
    ...(typeof value.fileName === "string" ? { fileName: value.fileName } : {}),
  };
}

const AUTHORING_KINDS = new Set<TabKind>(["board", "doc", "sheet", "deck"]);
const AUTHORING_FORMATS = new Set<NonNullable<AuthoringPayload["format"]>>(["sci", "docx", "xlsx", "pptx"]);

/** Validates the minimal UDM envelope; unknown node attrs pass through for forward compatibility. */
function sanitizeAuthoring(value: unknown, kind: unknown): AuthoringPayload | null {
  if (typeof kind !== "string" || !AUTHORING_KINDS.has(kind as TabKind)) return null;
  if (!isRecord(value) || !isRecord(value.udm)) return null;
  const udm = value.udm;
  if (typeof udm.schemaVersion !== "string" || !udm.schemaVersion.startsWith("udm@")) return null;
  if (typeof udm.documentId !== "string" || !udm.documentId) return null;
  if (typeof udm.rootId !== "string" || !udm.rootId) return null;
  if (!isRecord(udm.nodes) || !isRecord(udm.nodes[udm.rootId])) return null;
  const payload: AuthoringPayload = { udm: value.udm as unknown as UdmDocument };
  if (typeof value.format === "string" && AUTHORING_FORMATS.has(value.format as NonNullable<AuthoringPayload["format"]>)) {
    payload.format = value.format as AuthoringPayload["format"];
  }
  if (isRecord(value.shadow) && typeof value.shadow.packageHash === "string" && Array.isArray(value.shadow.unknownParts)) {
    payload.shadow = {
      packageHash: value.shadow.packageHash,
      unknownParts: value.shadow.unknownParts.filter((part): part is string => typeof part === "string"),
    };
  }
  return payload;
}

function sanitizeTab(value: unknown): DocumentTab | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.title !== "string") return null;
  if (typeof value.kind === "string" && AUTHORING_KINDS.has(value.kind as TabKind)) {
    const authoring = sanitizeAuthoring(value.authoring, value.kind);
    if (!authoring) return null;
    const tab: DocumentTab = {
      ...(value as unknown as DocumentTab),
      pages: [],
      pageCount: 0,
      landscape: typeof value.landscape === "boolean" ? value.landscape : false,
      kind: value.kind as TabKind,
      authoring,
    };
    // A backup from elsewhere must not name a file Ctrl+S would silently overwrite.
    delete tab.filePath;
    delete tab.fileId;
    delete tab.pdf;
    delete tab.markdown;
    return tab;
  }
  const markdown = sanitizeMarkdown(value.markdown);
  if (markdown === null) return null;
  if (markdown) {
    const tab: DocumentTab = {
      ...(value as unknown as DocumentTab),
      pages: [],
      pageCount: 0,
      landscape: typeof value.landscape === "boolean" ? value.landscape : false,
      markdown,
    };
    // A backup from elsewhere must not name a file Ctrl+S would silently overwrite.
    delete tab.filePath;
    delete tab.fileId;
    return tab;
  }
  if (!Array.isArray(value.pages) || value.pages.length === 0) return null;
  const pages = value.pages.map(sanitizePage);
  if (pages.some((page) => page === null)) return null;
  const valid = pages as DocumentPage[];
  const tab: DocumentTab = {
    ...(value as unknown as DocumentTab),
    pages: valid,
    pageCount: valid.length,
    landscape: typeof value.landscape === "boolean" ? value.landscape : false,
  };
  delete tab.filePath;
  delete tab.fileId;
  if (value.pdf !== undefined) {
    const pdf = sanitizeTabPdf(value.pdf, valid.length);
    if (pdf) tab.pdf = pdf as unknown as DocumentTab["pdf"];
    else delete tab.pdf;
  }
  return tab;
}

const SNAPSHOT_DPIS = new Set([72, 150, 300]);
const MEASURE_UNIT_VALUES = new Set(MEASURE_UNITS.map((unit) => unit.value));

/** Absent or malformed preferences are left untouched rather than half-applied. */
function sanitizePrefs(value: unknown): Prefs | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.scratchOut !== "boolean" || typeof value.touchDrawEnabled !== "boolean") return undefined;
  if (!MEASURE_UNIT_VALUES.has(value.measureUnit as Prefs["measureUnit"])) return undefined;
  if (!SNAPSHOT_DPIS.has(value.snapshotDpi as number)) return undefined;
  return {
    scratchOut: value.scratchOut,
    measureUnit: value.measureUnit as Prefs["measureUnit"],
    snapshotDpi: value.snapshotDpi as Prefs["snapshotDpi"],
    touchDrawEnabled: value.touchDrawEnabled,
    // Absent in v2 backups written before Auto Save existed: default off.
    autoSave: value.autoSave === true,
  };
}

function sanitizeStores(value: unknown): WorkspaceStores | undefined {
  if (!isRecord(value)) return undefined;
  const stores = { ...value } as unknown as WorkspaceStores;
  const prefs = sanitizePrefs(value.prefs);
  if (prefs) stores.prefs = prefs;
  else delete (stores as Partial<WorkspaceStores>).prefs;
  if (Array.isArray(stores.customStamps)) {
    stores.customStamps = stores.customStamps.filter(
      (stamp) => isRecord(stamp) && safeImageUrl(stamp.imageUrl) !== undefined,
    );
  }
  if (Array.isArray(stores.customScales)) {
    stores.customScales = stores.customScales.filter(
      (scale) =>
        isRecord(scale) &&
        typeof scale.id === "string" &&
        typeof scale.label === "string" &&
        typeof scale.denominator === "number" &&
        Number.isFinite(scale.denominator) &&
        scale.denominator > 0,
    );
  }
  if (Array.isArray(stores.favorites)) {
    stores.favorites = stores.favorites.filter(
      (item) =>
        isRecord(item) &&
        typeof item.id === "string" &&
        typeof item.label === "string" &&
        typeof item.tool === "string" &&
        TOOL_BY_ID.has(item.tool as ToolId),
    );
  }
  return stores;
}

/** A `.pmbackup` JSON file, checked before it is handed to the store. */
export function parseWorkspaceBackup(text: string): SavedWorkspace | null {
  try {
    const parsed = JSON.parse(text) as Partial<SavedWorkspace> & { version?: number };
    if ((parsed?.version !== 1 && parsed?.version !== 2) || !Array.isArray(parsed.tabs) || parsed.tabs.length === 0) {
      return null;
    }
    const tabs: DocumentTab[] = [];
    for (const value of parsed.tabs) {
      const tab = sanitizeTab(value);
      if (!tab) return null;
      const pdf = (tab as { pdf?: Record<string, unknown> }).pdf;
      if (pdf) {
        const { bytesBase64, bytes, ...rest } = pdf;
        let decoded: Uint8Array | undefined;
        if (bytesBase64 !== undefined) {
          if (typeof bytesBase64 !== "string" || !bytesBase64) return null;
          try {
            decoded = base64ToBytes(bytesBase64);
          } catch {
            return null;
          }
          if (decoded.length === 0) return null;
        } else if (bytes instanceof Uint8Array) {
          decoded = bytes;
        } else if (isRecord(bytes)) {
          // Legacy backups stringified the typed array into {"0":37,"1":80,...}.
          const values = Object.values(bytes);
          if (!values.every((item) => typeof item === "number")) return null;
          decoded = new Uint8Array(values as number[]);
        }
        // A PDF tab is useless without its bytes.
        if (!decoded || decoded.length === 0) return null;
        tab.pdf = { ...rest, bytes: decoded } as DocumentTab["pdf"];
      }
      tabs.push(tab);
    }
    const activeId = typeof parsed.activeId === "string" ? parsed.activeId : tabs[0].id;
    return {
      version: parsed.version,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : new Date().toISOString(),
      activeId,
      tabs,
      stores: sanitizeStores(parsed.stores),
    };
  } catch {
    return null;
  }
}
