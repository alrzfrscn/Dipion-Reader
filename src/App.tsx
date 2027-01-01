import { useEffect, useRef, useState } from "react";
import { CommandPalette } from "./components/CommandPalette";
import { ContextMenu } from "./components/ContextMenu";
import { DocumentLoadingOverlay } from "./components/DocumentLoadingOverlay";
import { FavoriteToolsBar } from "./components/FavoriteToolsBar";
import { Inspector } from "./components/Inspector";
import { NewDocumentModal } from "./components/NewDocumentModal";
import { SearchBar } from "./components/SearchBar";
import { SettingsModal } from "./components/SettingsModal";
import { PaperViewport } from "./components/canvas/PaperViewport";
import { PasswordModal } from "./components/PasswordModal";
import { PresentationBar } from "./components/PresentationBar";
import { Sidebar } from "./components/Sidebar";
import { StampLibrary } from "./components/StampLibrary";
import { ToolBar } from "./components/ToolBar";
import { TopBar } from "./components/TopBar";
import { UpdatePopup } from "./components/UpdatePopup";
import { addImageStamp } from "./lib/images";
import { parseBootArgs, resolvePaperTarget } from "./lib/bootArgs";
import { paperTemplates } from "./lib/data";
import { loadMirroredStamps, useCustomStampStore } from "./lib/customStamps";
import { factoryStamps, loadStampCatalog } from "./lib/stampCatalog";
import { readImageFile } from "./lib/raster";
import {
  nativeBootQuery,
  nativeCloseRequestedListener,
  nativeForceClose,
  nativeOpenFileListener,
  nativeStartupFile,
} from "./lib/nativeFiles";
import { openDocumentFile, openNativeFile, pickAndOpenDocuments } from "./lib/openFiles";
import { flushAutosave, printActiveDocument, saveActiveDocument, saveMarkdownDocument, saveTabDocument, setAutosaveFlush } from "./lib/save";
import { flushDiskAutoSave, useDiskAutoSave } from "./lib/autoSave";
import { bindingFromEvent, normalizeBinding, useShortcutStore } from "./lib/shortcuts";
import { loadWorkspace, downloadWorkspaceBackup, saveWorkspace } from "./lib/storage";
import { TOOL_BY_ID } from "./lib/tools";
import type { ToolId } from "./lib/types";
import { isMarkdownTab } from "./lib/types";
import { useAnnotationStore } from "./stores/useAnnotationStore";
import { keepsNativeMenu } from "./stores/useContextMenuStore";
import { initialTabs, useDocStore } from "./stores/useDocStore";
import { useToolStore } from "./stores/useToolStore";
import { useUIStore } from "./stores/useUIStore";
import { useUpdaterStore } from "./lib/updater";

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  );
}

/** Shortcuts that need an open document; on the welcome screen they do nothing. */
const DOCUMENT_ACTIONS = new Set([
  "save",
  "print",
  "undo",
  "redo",
  "copy",
  "cut",
  "paste",
  "duplicate",
  "select-all",
  "group",
  "ungroup",
  "search",
  "fit-page",
  "view-one-page",
  "view-one-continuous",
  "view-two-continuous",
  "view-two-page",
  "toggle-cover-page",
  "presentation",
]);

/**
 * A `.pdf`/`.md` opened from Windows Explorer reaches the desktop shell as a
 * positional argument; `openNativeFile` turns its registered handle into a tab.
 * A second desktop launch hands its file over the same way.
 */
async function openStartupPdf(): Promise<void> {
  const file = await nativeStartupFile();
  if (file) await openNativeFile(file);
}

/** `--new` / `--print` / `--fullscreen` from the shell, or the URL query in a browser. */
async function readBootQuery(): Promise<string> {
  return (await nativeBootQuery()) ?? window.location.search;
}

/** Destroys the shell window after a native close request, or says why it could not. */
async function forceCloseWindow(): Promise<void> {
  try {
    await nativeForceClose();
  } catch {
    useUIStore.getState().setToast("The window could not be closed");
  }
}

export default function App() {
  const presentation = useUIStore((state) => state.presentation);
  const setPresentation = useUIStore((state) => state.setPresentation);
  const setPaletteOpen = useUIStore((state) => state.setPaletteOpen);
  const toast = useUIStore((state) => state.toast);
  const toastAction = useUIStore((state) => state.toastAction);
  const autosaveError = useUIStore((state) => state.autosaveError);
  const setTool = useToolStore((state) => state.setTool);
  const zoomBy = useDocStore((state) => state.zoomBy);
  const setFit = useDocStore((state) => state.setFit);
  const setPage = useDocStore((state) => state.setPage);
  const dirtyCount = useDocStore((state) => state.tabs.filter((tab) => tab.dirty).length);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [savingClose, setSavingClose] = useState(false);
  const ready = useRef(false);
  const saveFailed = useRef(false);
  useDiskAutoSave();

  // Silently check GitHub Releases for a newer version shortly after launch.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void useUpdaterStore.getState().checkForUpdates({ silent: true });
    }, 3000);
    return () => window.clearTimeout(timer);
  }, []);

  // Restore the last workspace, then autosave every change to IndexedDB.
  useEffect(() => {
    let cancelled = false;
    // Stamps are a separate chunk; the editor is usable before they arrive.
    void loadStampCatalog().then(() => {
      if (cancelled || useToolStore.getState().selectedStampId) return;
      const first = factoryStamps()[0];
      if (first) useToolStore.getState().setStamp(first.id);
    });
    void Promise.all([readBootQuery(), loadWorkspace()]).then(async ([query, saved]) => {
      if (cancelled) return;
      const boot = parseBootArgs(query);
      if (saved) {
        // The user may have opened a file or edited a default tab while the async
        // restore was loading; never let the restore overwrite that work.
        const current = useDocStore.getState();
        const early = current.tabs.filter(
          (tab) => tab.dirty || !initialTabs.some((base) => base.id === tab.id),
        );
        // An early tab wins over its older restored copy with the same id.
        const earlyIds = new Set(early.map((tab) => tab.id));
        const keepActive = early.some((tab) => tab.id === current.activeId);
        const restored = saved.tabs.filter((tab) => !earlyIds.has(tab.id));
        await useDocStore
          .getState()
          .restore([...restored, ...early], keepActive ? current.activeId : saved.activeId);
        if (keepActive) useDocStore.setState({ page: current.page });
      }
      // The IndexedDB mirror survives a cleared localStorage; only a newer copy wins.
      void loadMirroredStamps().then((mirrored) => {
        if (!cancelled && mirrored) useCustomStampStore.getState().restoreIfNewer(mirrored);
      });
      ready.current = true;
      // Flush any early edits or restored tabs that landed before subscriptions went live.
      const postRestore = useDocStore.getState();
      if (postRestore.tabs !== lastTabs || postRestore.activeId !== lastActiveId) {
        lastTabs = postRestore.tabs;
        lastActiveId = postRestore.activeId;
        pending = { tabs: postRestore.tabs, activeId: postRestore.activeId };
        void flush();
      }
      // Desktop launch contract: a requested paper size, presentation, or print run.
      if (boot.newDoc) {
        const target = resolvePaperTarget(boot.newDoc, paperTemplates);
        if (target) useDocStore.getState().newTab(target.templateId, boot.newDoc.trim(), target.landscape);
      }
      if (boot.fullscreen) useUIStore.getState().setPresentation(true);
      // After the workspace restore, so a file opened from Explorer becomes the active tab.
      await openStartupPdf();
      if (cancelled) return;
      if (boot.print) void printActiveDocument();
    });
    let timer = 0;
    let pending: { tabs: import("./lib/types").DocumentTab[]; activeId: string } | null = null;
    // One save at a time: overlapping IndexedDB writes can finish out of order.
    let flushing: Promise<void> | null = null;
    // Structural changes only: zoom, page and tool updates do not touch `tabs`.
    let lastTabs = useDocStore.getState().tabs;
    let lastActiveId = useDocStore.getState().activeId;
    const flush = (): Promise<void> => {
      window.clearTimeout(timer);
      timer = 0;
      if (ready.current) {
        const current = useDocStore.getState();
        if (current.tabs !== lastTabs || current.activeId !== lastActiveId) {
          lastTabs = current.tabs;
          lastActiveId = current.activeId;
          pending = { tabs: current.tabs, activeId: current.activeId };
        }
      }
      // Wait for the running write, then drain anything queued behind it.
      if (flushing) return flushing.then(() => flush());
      const promise = (async () => {
        while (pending) {
          const value = pending;
          pending = null;
          const ok = await saveWorkspace(value.tabs, value.activeId);
          if (ok) {
            saveFailed.current = false;
            useUIStore.getState().setAutosaveError(null);
          } else if (!saveFailed.current) {
            saveFailed.current = true;
            useUIStore
              .getState()
              .setAutosaveError("Workspace autosave failed — storage may be full. Export a backup.");
          }
        }
      })();
      flushing = promise;
      void promise.finally(() => {
        if (flushing === promise) flushing = null;
        // A change that landed during the last write still needs its own flush.
        if (pending) void flush();
      });
      return promise;
    };
    // Save/Ctrl+S commits the new file path to IndexedDB before it returns.
    setAutosaveFlush(flush);
    const unsubscribe = useDocStore.subscribe((state) => {
      if (!ready.current) return;
      if (state.tabs === lastTabs && state.activeId === lastActiveId) return;
      lastTabs = state.tabs;
      lastActiveId = state.activeId;
      pending = { tabs: state.tabs, activeId: state.activeId };
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void flush(), 1000);
    });
    // A hidden page or a closed window must not lose the last second of edits.
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      cancelled = true;
      setAutosaveFlush(null);
      unsubscribe();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
    };
  }, []);

  // Closing with unsaved changes asks the browser/shell to confirm first.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      // Pending autosaves flush even when the window closes without a prompt.
      void flushAutosave();
      if (!useDocStore.getState().tabs.some((tab) => tab.dirty)) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // A second desktop launch opens its file here instead of a second process.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void nativeOpenFileListener((file) => {
      void openNativeFile(file).catch(() => useUIStore.getState().setToast("That file could not be opened"));
    }).then((unlisten) => {
      if (cancelled) unlisten();
      else stop = unlisten;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  // The shell's X asks here first: no unsaved edits closes at once, otherwise
  // the window waits behind the confirm dialog.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void nativeCloseRequestedListener(() => {
      void (async () => {
        await flushDiskAutoSave();
        await flushAutosave();
        if (useDocStore.getState().tabs.some((tab) => tab.dirty)) {
          setCloseConfirmOpen(true);
          return;
        }
        await forceCloseWindow();
      })();
    }).then((unlisten) => {
      if (cancelled) unlisten();
      else stop = unlisten;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => useUIStore.getState().setToast(null), toastAction ? 10000 : 3500);
    return () => window.clearTimeout(timer);
  }, [toast, toastAction]);

  // The workspace owns its context menus; only text fields keep the browser's.
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (!keepsNativeMenu(event.target)) event.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  // An unpinned tool popover collapses as soon as the next stroke starts.
  useEffect(() => {
    const onStrokeBegin = () => {
      const ui = useUIStore.getState();
      if (!ui.toolPopoverPinned) ui.closeToolPopover();
    };
    window.addEventListener("pm:stroke-begin", onStrokeBegin);
    return () => window.removeEventListener("pm:stroke-begin", onStrokeBegin);
  }, []);

  // Ctrl/⌘+wheel is document zoom everywhere, never WebView2 chrome scaling.
  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) event.preventDefault();
    };
    window.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => window.removeEventListener("wheel", onWheel, true);
  }, []);

  // Images arrive through the clipboard as files, not annotations.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isTyping(event.target)) return;
      const items = [...(event.clipboardData?.items ?? [])];
      const item = items.find((entry) => entry.type.startsWith("image/"));
      const file = item?.getAsFile();
      if (!file) return;
      event.preventDefault();
      void readImageFile(file)
        .then((image) => addImageStamp(image))
        .catch(() => useUIStore.getState().setToast("That clipboard image could not be read"));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  // WebView2 claims Ctrl/⌘ +/-/0 for its own UI scaling before the app sees it.
  // Capture the keys, stop the default zoom, and let the app's shortcuts run.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const zoomKey = ["+", "=", "-", "_", "0"].includes(event.key) ||
        ["Equal", "Minus", "NumpadAdd", "NumpadSubtract", "Digit0", "Numpad0"].includes(event.code);
      if (zoomKey) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // The close guard owns the keyboard until it is answered.
      if (closeConfirmOpen) {
        if (event.key === "Escape") {
          event.preventDefault();
          setCloseConfirmOpen(false);
        }
        return;
      }
      // An editor or menu that already handled this key must not also trigger a
      // global action. Ctrl/⌘ zoom is exempt: the capture listener above only
      // stops the WebView's own zoom and expects the app to act on it.
      if (event.defaultPrevented && !event.ctrlKey && !event.metaKey) return;
      const pressed = bindingFromEvent(event);
      const action = pressed ? useShortcutStore.getState().resolve().get(normalizeBinding(pressed)) : undefined;
      // The Markdown editor is a textarea, but its save/print/search/palette keys still work.
      const markdownEditor =
        event.target instanceof HTMLTextAreaElement && event.target.getAttribute("aria-label") === "Markdown editor";
      const ui = useUIStore.getState();
      const modalOpen =
        ui.paletteOpen ||
        ui.libraryOpen ||
        ui.settingsOpen ||
        ui.newDocOpen ||
        Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
      // Escape must work from a modal's own search field, before the typing guard.
      if (event.key === "Escape" && modalOpen) {
        event.preventDefault();
        if (ui.paletteOpen) ui.setPaletteOpen(false);
        else if (ui.libraryOpen) ui.setLibraryOpen(false);
        else if (ui.settingsOpen) ui.setSettingsOpen(false);
        else if (ui.newDocOpen) ui.setNewDocOpen(false);
        return;
      }
      if (isTyping(event.target) && !(markdownEditor && ["save", "print", "search", "palette"].includes(action ?? ""))) return;
      const annotations = useAnnotationStore.getState();
      if (action && DOCUMENT_ACTIONS.has(action) && useDocStore.getState().tabs.length === 0) return;
      const activeState = useDocStore.getState();
      const markdownActive = isMarkdownTab(activeState.tabs.find((item) => item.id === activeState.activeId));
      // A modal owns the keyboard; only an already-open palette can toggle itself.
      if (modalOpen) {
        if (action === "palette" && ui.paletteOpen) {
          event.preventDefault();
          ui.setPaletteOpen(false);
        }
        return;
      }

      switch (action) {
        case "palette":
          event.preventDefault();
          useUIStore.getState().setPaletteOpen(!useUIStore.getState().paletteOpen);
          return;
        case "settings":
          event.preventDefault();
          useUIStore.getState().setSettingsOpen(true);
          return;
        case "presentation":
          event.preventDefault();
          setPresentation(true);
          return;
        case "open":
          event.preventDefault();
          void pickAndOpenDocuments();
          return;
        case "save": {
          event.preventDefault();
          const state = useDocStore.getState();
          const tab = state.tabs.find((item) => item.id === state.activeId);
          void (isMarkdownTab(tab) ? saveMarkdownDocument() : saveActiveDocument("editable"));
          return;
        }
        case "print":
          event.preventDefault();
          void printActiveDocument();
          return;
        case "undo":
          event.preventDefault();
          useDocStore.getState().undo();
          return;
        case "redo":
          event.preventDefault();
          useDocStore.getState().redo();
          return;
        case "copy":
          if (annotations.selection.length === 0) return;
          event.preventDefault();
          annotations.copySelection();
          return;
        case "cut":
          if (annotations.selection.length === 0) return;
          event.preventDefault();
          annotations.cutSelection();
          return;
        case "paste":
          if (annotations.clipboard.length === 0) return;
          event.preventDefault();
          annotations.paste();
          return;
        case "duplicate":
          event.preventDefault();
          annotations.duplicateSelection();
          return;
        case "select-all": {
          if (markdownActive) return;
          event.preventDefault();
          const state = useDocStore.getState();
          const tab = state.tabs.find((item) => item.id === state.activeId);
          const page = tab?.pages[state.page - 1];
          if (page) {
            annotations.select(
              page.annotations.filter((annotation) => !annotation.hidden && !annotation.locked).map((annotation) => annotation.id),
            );
          }
          return;
        }
        case "group":
          event.preventDefault();
          annotations.groupSelection();
          return;
        case "ungroup":
          event.preventDefault();
          annotations.ungroupSelection();
          return;
        case "search":
          event.preventDefault();
          useUIStore.getState().setSearchOpen(true);
          return;
        case "view-one-page":
          if (markdownActive) return;
          event.preventDefault();
          useUIStore.getState().setViewMode("one-page");
          return;
        case "view-one-continuous":
          if (markdownActive) return;
          event.preventDefault();
          useUIStore.getState().setViewMode("one-continuous");
          return;
        case "view-two-continuous":
          if (markdownActive) return;
          event.preventDefault();
          useUIStore.getState().setViewMode("two-continuous");
          return;
        case "view-two-page":
          if (markdownActive) return;
          event.preventDefault();
          useUIStore.getState().setViewMode("two-page");
          return;
        case "toggle-cover-page":
          if (markdownActive) return;
          event.preventDefault();
          useUIStore.getState().toggleSeparateCoverPage();
          return;
      }

      if (event.key === "Escape") {
        const ui = useUIStore.getState();
        if (ui.searchOpen) ui.setSearchOpen(false);
        else if (ui.paletteOpen) ui.setPaletteOpen(false);
        else if (ui.libraryOpen) ui.setLibraryOpen(false);
        else if (ui.settingsOpen) ui.setSettingsOpen(false);
        else if (ui.newDocOpen) ui.setNewDocOpen(false);
        else if (ui.presentation) setPresentation(false);
        else if (ui.toolPopoverOpen) ui.closeToolPopover();
        else if (ui.sidebarOpen) ui.toggleSidebar();
        else useAnnotationStore.getState().clearSelection();
        return;
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        if (modalOpen) return;
        if (annotations.selection.length === 0) return;
        event.preventDefault();
        annotations.deleteSelection();
        return;
      }

      if (event.key.startsWith("Arrow")) {
        if (modalOpen) return;
        if (annotations.selection.length === 0) {
          if (useUIStore.getState().presentation && !markdownActive && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
            event.preventDefault();
            setPage(useDocStore.getState().page + (event.key === "ArrowRight" ? 1 : -1));
          }
          return;
        }
        event.preventDefault();
        const step = event.shiftKey ? 5 : 1;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        annotations.nudge(dx, dy);
        return;
      }

      if (action === "fit-page") {
        if (!markdownActive) setFit("page");
        return;
      }
      if (action && TOOL_BY_ID.has(action as ToolId)) {
        if (!markdownActive && !modalOpen) {
          setTool(action as ToolId);
          if (action === "formula") window.dispatchEvent(new Event("pm:open-formula"));
        }
        return;
      }

      if (event.altKey) return;

      if ((event.ctrlKey || event.metaKey) && (event.code === "Digit0" || event.code === "Numpad0")) {
        useDocStore.getState().setZoom(1);
        return;
      }

      if (event.code === "Equal" || event.code === "NumpadAdd" || event.key === "+") {
        zoomBy(1);
        return;
      }
      if (event.code === "Minus" || event.code === "NumpadSubtract" || event.key === "-") {
        zoomBy(-1);
        return;
      }
      if (event.key === "PageDown" || event.key === "PageUp") {
        if (markdownActive) return;
        event.preventDefault();
        setPage(useDocStore.getState().page + (event.key === "PageDown" ? 1 : -1));
        return;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setFit, setPage, setPaletteOpen, setPresentation, setTool, zoomBy, closeConfirmOpen]);

  return (
    <div className="app-bg flex h-full flex-col overflow-hidden">
      <input
        id="pm-pdf-input"
        type="file"
        accept="application/pdf,.pdf,.md,.markdown,text/markdown"
        multiple
        className="hidden"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          void (async () => {
            for (const file of files) await openDocumentFile(file);
          })();
        }}
      />
      {presentation ? (
        <div className="relative h-full w-full overflow-hidden">
          <PaperViewport />
          <PresentationBar />
        </div>
      ) : (
        <>
          <TopBar />
          {autosaveError && (
            <div
              className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-[11px]"
              style={{ background: "var(--track)", color: "var(--warning, #b26a00)" }}
            >
              <span className="min-w-0 flex-1">{autosaveError}</span>
              <button
                type="button"
                className="chip h-6 px-2"
                onClick={() => {
                  const state = useDocStore.getState();
                  void downloadWorkspaceBackup(state.tabs, state.activeId).catch(() =>
                    useUIStore.getState().setToast("Could not read a native file for the backup"),
                  );
                }}
              >
                Export Backup
              </button>
              <button
                type="button"
                className="chip h-6 px-2"
                onClick={() => {
                  const state = useDocStore.getState();
                  void saveWorkspace(state.tabs, state.activeId).then((ok) => {
                    if (!ok) return;
                    saveFailed.current = false;
                    useUIStore.getState().setAutosaveError(null);
                  });
                }}
              >
                Retry
              </button>
            </div>
          )}
          <div className="relative flex min-h-0 flex-1">
            <Sidebar />
            <FavoriteToolsBar />
            <main className="relative h-full min-w-0 flex-1 overflow-hidden">
              <PaperViewport />
              <ToolBar />
              <Inspector />
            </main>
            <SearchBar />
          </div>
          <CommandPalette />
          <StampLibrary />
          <NewDocumentModal />
          <SettingsModal />
        </>
      )}
      <DocumentLoadingOverlay />
      <PasswordModal />
      <ContextMenu />
      {closeConfirmOpen && (
        <div className="fixed inset-0 z-[170] flex items-center justify-center bg-black/25 p-4 backdrop-blur-[3px]">
          <div
            className="glass-strong anim-in w-full max-w-[380px] rounded-2xl p-5"
            role="dialog"
            aria-modal="true"
            aria-label="Unsaved changes"
          >
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Unsaved changes</h2>
            <p className="mt-1 text-[12.5px] text-muted">
              You have unsaved edits in {dirtyCount} {dirtyCount === 1 ? "tab" : "tabs"}.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="chip" onClick={() => setCloseConfirmOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="chip"
                disabled={savingClose}
                onClick={() => {
                  void (async () => {
                    setSavingClose(true);
                    try {
                      const ids = useDocStore
                        .getState()
                        .tabs.filter((tab) => tab.dirty)
                        .map((tab) => tab.id);
                      for (const id of ids) {
                        if (!(await saveTabDocument(id, "editable"))) return;
                      }
                      setCloseConfirmOpen(false);
                      await flushAutosave();
                      await forceCloseWindow();
                    } finally {
                      setSavingClose(false);
                    }
                  })();
                }}
              >
                {savingClose ? "Saving…" : "Save & Close"}
              </button>
              <button
                type="button"
                className="chip"
                style={{ color: "var(--danger)" }}
                onClick={() => {
                  setCloseConfirmOpen(false);
                  void (async () => {
                    await flushAutosave();
                    await forceCloseWindow();
                  })();
                }}
              >
                Close without saving
              </button>
            </div>
          </div>
        </div>
      )}
      <UpdatePopup />
      {toast && (
        <div className={`fixed bottom-5 left-1/2 z-[160] -translate-x-1/2 ${toastAction ? "pointer-events-auto" : "pointer-events-none"}`}>
          <div className="glass-strong flex items-center gap-2 rounded-xl px-3.5 py-2 text-[11.5px] shadow-lg">
            <span>{toast}</span>
            {toastAction && (
              <button
                type="button"
                className="chip h-6 px-2"
                onClick={() => {
                  toastAction();
                  useUIStore.getState().setToast(null);
                }}
              >
                Undo
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
