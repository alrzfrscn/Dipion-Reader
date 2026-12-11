import { downloadPdf, exportInputFromTab, exportPdf, type PersistenceMode } from "./pdfEngine";
import { exportMarkdownToPdf, renderMarkdown } from "./markdown";
import { isMarkdownTab, type DocumentTab } from "./types";
import { useDocStore } from "../stores/useDocStore";
import { useUIStore } from "../stores/useUIStore";
import { isNativeShell, nativePickSaveFile, nativeWriteFile } from "./nativeFiles";
import { canSaveIncrementally, saveIncrementally } from "./incrementalSave";

export interface SaveFileHandle {
  createWritable: () => Promise<{ write: (data: Uint8Array) => Promise<void>; close: () => Promise<void> }>;
}

interface SaveFilePickerWindow {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<SaveFileHandle>;
}

type SaveKind = "pdf" | "markdown";

const FILE_TYPES: Record<SaveKind, { description: string; accept: Record<string, string[]>; extension: string }> = {
  pdf: { description: "PDF document", accept: { "application/pdf": [".pdf"] }, extension: ".pdf" },
  markdown: {
    description: "Markdown document",
    accept: { "text/markdown": [".md", ".markdown"] },
    extension: ".md",
  },
};

function cleanTitle(title: string): string {
  return title.replace(/[\\/:*?"<>|]+/g, "-").trim() || "document";
}

function fileName(title: string, mode: PersistenceMode): string {
  return `${cleanTitle(title)}${mode === "flattened" ? "-flattened" : ""}.pdf`;
}

/**
 * Reused by Save and Ctrl+S so a saved tab writes in place instead of reopening
 * the picker. Keyed per tab and mode: an editable save and a flattened export
 * are different files.
 */
const saveHandles = new Map<string, SaveFileHandle>();
/** Native targets for exports that must not touch the editable document. */
const nativeTargets = new Map<string, string>();

function handleKey(tabId: string, mode: string): string {
  return `${tabId}:${mode}`;
}

/** Remembers the handle of a file opened through `showOpenFilePicker`. */
export function rememberSaveHandle(tabId: string, mode: "editable" | "markdown", handle: SaveFileHandle): void {
  saveHandles.set(handleKey(tabId, mode), handle);
}

/** Forgets a tab's saved targets (close, restore, permanent dispose). */
export function clearSaveHandle(tabId: string): void {
  for (const key of [...saveHandles.keys()]) {
    if (key.startsWith(`${tabId}:`)) saveHandles.delete(key);
  }
  for (const key of [...nativeTargets.keys()]) {
    if (key.startsWith(`${tabId}:`)) nativeTargets.delete(key);
  }
}

/** True when the tab already has a writable destination, so a silent save never asks. */
export function canAutoSaveTab(tab: DocumentTab): boolean {
  if (isNativeShell()) return Boolean(tab.filePath);
  return saveHandles.has(handleKey(tab.id, isMarkdownTab(tab) ? "markdown" : "editable"));
}

async function writeHandle(handle: SaveFileHandle, bytes: Uint8Array): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(bytes);
  await writable.close();
}

interface WriteTarget {
  bytes: Uint8Array;
  name: string;
  kind: SaveKind;
  /** Browser handle key; a picked handle is remembered under it. */
  key?: string;
  /** A known native path to overwrite without a dialog. */
  nativePath?: string;
  alwaysAsk?: boolean;
  /** Auto Save: only ever write to an existing target; never ask, prompt or download. */
  silent?: boolean;
}

interface WriteResult {
  saved: boolean;
  /** The chosen native path, when the desktop shell wrote the file. */
  path?: string;
}

/**
 * Writes through the remembered target, otherwise asks once. The desktop shell
 * always uses its native dialog: WebView2 has no File System Access API and a
 * download would pop Windows' own Save As on every Ctrl+S.
 */
async function writeFile({ bytes, name, kind, key, nativePath, alwaysAsk = false, silent = false }: WriteTarget): Promise<WriteResult> {
  const type = FILE_TYPES[kind];
  const cached = key && !alwaysAsk ? saveHandles.get(key) : undefined;
  if (cached) {
    try {
      await writeHandle(cached, bytes);
      return { saved: true };
    } catch {
      if (key) saveHandles.delete(key);
      if (silent) return { saved: false };
    }
  }
  if (isNativeShell()) {
    // A path restored from IndexedDB is not in Rust's allow-list until the user
    // picks it again, so retry through the dialog instead of losing the save.
    if (!alwaysAsk && nativePath) {
      try {
        await nativeWriteFile(nativePath, bytes);
        return { saved: true, path: nativePath };
      } catch (error) {
        if (silent) throw error;
        const message = error instanceof Error ? error.message : String(error);
        if (!/access denied/i.test(message)) throw error;
      }
    }
    if (silent) return { saved: false };
    const picked = await nativePickSaveFile(name, kind);
    if (!picked) return { saved: false };
    await nativeWriteFile(picked, bytes);
    return { saved: true, path: picked };
  }
  if (silent) return { saved: false };
  const picker = (window as unknown as SaveFilePickerWindow).showSaveFilePicker;
  if (typeof picker === "function") {
    try {
      const handle = await picker({ suggestedName: name, types: [type] });
      await writeHandle(handle, bytes);
      if (key) saveHandles.set(key, handle);
      return { saved: true };
    } catch (error) {
      if ((error as DOMException | undefined)?.name === "AbortError") return { saved: false };
      // An unavailable picker falls through to the download path.
    }
  }
  let target = name;
  if (alwaysAsk) {
    const answer = window.prompt("Save as", name);
    if (answer === null) return { saved: false };
    target = answer.trim() || name;
    if (!target.toLowerCase().endsWith(type.extension)) target += type.extension;
  }
  downloadPdf(bytes, target, kind === "markdown" ? "text/markdown" : "application/pdf");
  return { saved: true };
}

type AutosaveFlusher = () => Promise<void> | void;

let autosaveFlusher: AutosaveFlusher | null = null;

/** Registered by App so a save can commit the new path to IndexedDB at once. */
export function setAutosaveFlush(flusher: AutosaveFlusher | null): void {
  autosaveFlusher = flusher;
}

/** Writes pending tab state now, so closing right after Save loses nothing. */
export async function flushAutosave(): Promise<void> {
  try {
    await autosaveFlusher?.();
  } catch {
    // The autosave banner already reports storage failures.
  }
}

/** One place for both Save buttons and Ctrl+S. */
export async function saveActiveDocument(
  mode: PersistenceMode,
  alwaysAsk = false,
  options?: { silent?: boolean },
): Promise<void> {
  const silent = options?.silent === true;
  const ask = silent ? false : alwaysAsk;
  const ui = useUIStore.getState();
  if (ui.saving) return;
  const state = useDocStore.getState();
  const tab = state.tabs.find((item) => item.id === state.activeId);
  if (!tab) return;
  if (silent && !canAutoSaveTab(tab)) return;
  // The File menu has one Save entry; a Markdown tab saves its `.md` source.
  if (isMarkdownTab(tab)) return saveMarkdownDocument(alwaysAsk, options);
  ui.setSaving(true);
  if (!silent) ui.setToast(mode === "flattened" ? "Flattening PDF…" : "Preparing editable PDF…");
  let saved = false;
  try {
    const name = fileName(tab.title, mode);
    if (canSaveIncrementally(tab, mode, ask)) {
      try {
        await saveIncrementally(tab);
        saved = true;
        const current = useDocStore.getState().tabs.find((item) => item.id === tab.id);
        // An edit made while the save ran is not in the file just written.
        if (current?.pages === tab.pages) useDocStore.getState().markSaved(tab.id);
        if (!silent) useUIStore.getState().setToast(`Saved ${name}`);
      } catch (error) {
        // The fast path is an optimisation: any failure falls back to the full
        // export, so a save can never fail because of it.
        console.warn("Incremental save failed; falling back to a full export.", error);
        if (!silent) useUIStore.getState().setToast(mode === "flattened" ? "Flattening PDF…" : "Preparing editable PDF…");
      }
    }
    if (!saved) {
      const bytes = await exportPdf(await exportInputFromTab(tab, mode));
      const key = handleKey(tab.id, mode);
      const result = await writeFile({
        bytes,
        name,
        kind: "pdf",
        key,
        alwaysAsk: ask,
        silent,
        // A flattened export never overwrites the editable document.
        nativePath: mode === "editable" ? tab.filePath : nativeTargets.get(key),
      });
      saved = result.saved;
      if (result.saved) {
        if (mode === "editable") {
          const current = useDocStore.getState().tabs.find((item) => item.id === tab.id);
          // An edit made while the export ran is not in the file just written.
          if (current?.pages === tab.pages) useDocStore.getState().markSaved(tab.id);
          if (result.path) useDocStore.getState().setFilePath(tab.id, result.path);
          // The full export rewrote the whole file; the old save base no longer
          // matches it, so the next save must not take the incremental path.
          useDocStore.getState().clearTabBaseLength(tab.id);
        } else if (result.path) {
          nativeTargets.set(key, result.path);
        }
      }
      // Confirm before the autosave flush: a slow IndexedDB write must not hide it.
      const label = (mode === "flattened" || ask) ? `Saved to ${result.path ?? name}` : `Saved ${name}`;
      if (!silent) useUIStore.getState().setToast(result.saved ? label : "Save cancelled");
    }
  } catch (error) {
    useUIStore
      .getState()
      .setToast(`Save failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    useUIStore.getState().setSaving(false);
  }
  if (saved) await flushAutosave();
}

/** Writes the active Markdown tab as a `.md` file; Ctrl+S reuses its target. */
export async function saveMarkdownDocument(alwaysAsk = false, options?: { silent?: boolean }): Promise<void> {
  const silent = options?.silent === true;
  const ask = silent ? false : alwaysAsk;
  const ui = useUIStore.getState();
  if (ui.saving) return;
  const state = useDocStore.getState();
  const tab = state.tabs.find((item) => item.id === state.activeId);
  if (!isMarkdownTab(tab)) return;
  if (silent && !canAutoSaveTab(tab)) return;
  const name =
    tab.markdown.fileName && /\.(md|markdown)$/i.test(tab.markdown.fileName)
      ? tab.markdown.fileName
      : `${cleanTitle(tab.title)}.md`;
  ui.setSaving(true);
  if (!silent) ui.setToast("Saving Markdown…");
  let saved = false;
  try {
    const bytes = new TextEncoder().encode(tab.markdown.content);
    const result = await writeFile({
      bytes,
      name,
      kind: "markdown",
      key: handleKey(tab.id, "markdown"),
      nativePath: tab.filePath,
      alwaysAsk: ask,
      silent,
    });
    saved = result.saved;
    if (result.saved) {
      const current = useDocStore.getState().tabs.find((item) => item.id === tab.id);
      // An edit made while the write ran is not in the file just written.
      if (current?.markdown?.content === tab.markdown.content) useDocStore.getState().markSaved(tab.id);
      if (result.path) useDocStore.getState().setFilePath(tab.id, result.path);
    }
    const label = ask ? `Saved to ${result.path ?? name}` : `Saved ${name}`;
    if (!silent) useUIStore.getState().setToast(result.saved ? label : "Save cancelled");
  } catch (error) {
    useUIStore.getState().setToast(`Save failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    useUIStore.getState().setSaving(false);
  }
  if (saved) await flushAutosave();
}

/**
 * Converts the active Markdown tab to A4 PDF. `annotate` opens the result as a
 * new PDF tab (pen/highlighter ready) instead of asking for a file name.
 */
export async function exportMarkdownAsPdf(annotate = false): Promise<void> {
  const ui = useUIStore.getState();
  if (ui.saving) return;
  const state = useDocStore.getState();
  const tab = state.tabs.find((item) => item.id === state.activeId);
  if (!isMarkdownTab(tab)) return;
  ui.setSaving(true);
  ui.setToast(annotate ? "Preparing annotatable PDF…" : "Exporting PDF…");
  try {
    const bytes = await exportMarkdownToPdf(tab.title, renderMarkdown(tab.markdown.content));
    const name = `${cleanTitle(tab.title)}.pdf`;
    if (annotate) {
      await useDocStore.getState().openPdfBytes(bytes, `${cleanTitle(tab.title)} (PDF).pdf`);
      useUIStore.getState().setToast("Markdown opened as an annotatable PDF");
    } else {
      const result = await writeFile({ bytes, name, kind: "pdf", key: handleKey(tab.id, "markdown-pdf"), alwaysAsk: true });
      useUIStore.getState().setToast(result.saved ? `Exported ${name}` : "Export cancelled");
    }
  } catch (error) {
    useUIStore.getState().setToast(`Could not export: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    useUIStore.getState().setSaving(false);
  }
}

/** Prints a flattened PDF through a hidden frame; the frame lives until the print dialog closes. */
function printPdfBytes(bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  frame.src = url;
  frame.onload = () => {
    frame.contentWindow?.print();
    window.setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 60000);
  };
  document.body.appendChild(frame);
}

/** Prints every page by handing the flattened export to the browser. */
export async function printActiveDocument(): Promise<void> {
  const ui = useUIStore.getState();
  const state = useDocStore.getState();
  const tab = state.tabs.find((item) => item.id === state.activeId);
  if (!tab || ui.saving) return;
  // Markdown prints its reader column through the `@media print` sheet.
  if (isMarkdownTab(tab)) {
    window.print();
    return;
  }
  ui.setSaving(true);
  try {
    printPdfBytes(await exportPdf(await exportInputFromTab(tab, "flattened")));
  } catch (error) {
    ui.setToast(`Could not print: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    ui.setSaving(false);
  }
}

/** Prints only the page in view, with its annotations. */
export async function printCurrentPage(): Promise<void> {
  const ui = useUIStore.getState();
  const state = useDocStore.getState();
  const tab = state.tabs.find((item) => item.id === state.activeId);
  if (!tab || ui.saving) return;
  if (isMarkdownTab(tab)) {
    window.print();
    return;
  }
  const index = state.page - 1;
  if (!tab.pages[index]) return;
  ui.setSaving(true);
  try {
    const input = await exportInputFromTab(tab, "flattened");
    printPdfBytes(await exportPdf({ ...input, title: `${tab.title} page ${index + 1}`, pages: [input.pages[index]] }));
  } catch (error) {
    ui.setToast(`Could not print: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    ui.setSaving(false);
  }
}
