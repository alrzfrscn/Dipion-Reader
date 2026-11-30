import type { DocumentPage, DocumentTab, ThemeName, ToolId } from "./types";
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
      changed.push({ ...tab, fileId: undefined, pdf: { ...tab.pdf, bytes: undefined } });
    } else {
      changed.push({ ...tab, fileId: undefined });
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

export async function workspaceBackup(
  tabs: DocumentTab[],
  activeId: string,
  stores: WorkspaceStores = collectWorkspaceStores(),
): Promise<Blob> {
  const serialized = await Promise.all(
    tabs.map(async (tab) => {
      // Streamed native tabs keep no bytes; read them only for this snapshot.
      let pdf = tab.pdf;
      if (pdf?.native && !pdf.bytes && tab.fileId) {
        const bytes = await nativeReadFile(tab.fileId);
        pdf = { ...pdf, bytes };
      }
      const { fileId: _discardedId, ...rest } = tab;
      if (!pdf?.bytes) return rest;
      const { bytes, ...meta } = pdf;
      return { ...rest, pdf: { ...meta, bytesBase64: bytesToBase64(bytes) } };
    }),
  );
  const payload: SavedWorkspace = {
    version: 2,
    savedAt: new Date().toISOString(),
    activeId,
    tabs: serialized as DocumentTab[],
    stores,
  };
  return new Blob([JSON.stringify(payload)], { type: "application/json" });
}

/** Downloads the current workspace; shared by Settings and the autosave banner. */
export async function downloadWorkspaceBackup(tabs: DocumentTab[], activeId: string): Promise<void> {
  if (typeof document === "undefined") return;
  const anchor = document.createElement("a");
  const url = URL.createObjectURL(await workspaceBackup(tabs, activeId));
  anchor.href = url;
  anchor.download = `pdf-master-${new Date().toISOString().slice(0, 10)}.pmbackup.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoking immediately can cancel the download in some browsers.
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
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

function sanitizePage(value: unknown): DocumentPage | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.templateId !== "string") return null;
  if (!Array.isArray(value.annotations)) return null;
  const rotation = typeof value.rotation === "number" && ROTATIONS.has(value.rotation) ? value.rotation : 0;
  const annotations = value.annotations.map(sanitizeAnnotation).filter((item): item is Annotation => item !== null);
  return { ...(value as unknown as DocumentPage), rotation: rotation as DocumentPage["rotation"], annotations };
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

function sanitizeTab(value: unknown): DocumentTab | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.title !== "string") return null;
  const markdown = sanitizeMarkdown(value.markdown);
  if (markdown === null) return null;
  if (markdown) {
    const tab: DocumentTab = { ...(value as unknown as DocumentTab), pages: [], pageCount: 0, markdown };
    // A backup from elsewhere must not name a file Ctrl+S would silently overwrite.
    delete tab.filePath;
    delete tab.fileId;
    return tab;
  }
  if (!Array.isArray(value.pages) || value.pages.length === 0) return null;
  const pages = value.pages.map(sanitizePage);
  if (pages.some((page) => page === null)) return null;
  const valid = pages as DocumentPage[];
  const tab: DocumentTab = { ...(value as unknown as DocumentTab), pages: valid, pageCount: valid.length };
  delete tab.filePath;
  delete tab.fileId;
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
