import { useEffect } from "react";
import { useDocStore } from "../stores/useDocStore";
import { useUIStore } from "../stores/useUIStore";
import { usePrefsStore } from "./prefs";
import { canAutoSaveTab, isSilentSavePaused, saveTabDocument } from "./save";

const AUTOSAVE_DEBOUNCE_MS = 1500;

/** Dirty tabs owed a silent disk write, tracked per tab so switching tabs never abandons one. */
const pendingDirty = new Set<string>();

let drainer: (() => Promise<void>) | null = null;

/** Flushes every pending tab's silent disk save now (window hide/close). */
export async function flushDiskAutoSave(): Promise<void> {
  try {
    await drainer?.();
  } catch {
    // A failed silent flush keeps its pending entry for the next attempt.
  }
}

/**
 * Disk Auto Save: while the preference is on, every dirty tab that already has
 * a writable destination is written back silently ~1.5 s after its last edit.
 * Never fires mid-stroke (pm:stroke-begin/end) or during another save; a tab
 * whose target is not writable pauses quietly until a manual save succeeds.
 */
export function useDiskAutoSave(): void {
  const autoSave = usePrefsStore((state) => state.autoSave);

  useEffect(() => {
    if (!autoSave) return;
    let strokeActive = false;
    let timer: number | null = null;
    let pendingSaveUnsub: (() => void) | null = null;

    const flushTab = async (id: string): Promise<void> => {
      if (strokeActive) return; // pm:stroke-end reschedules.
      if (useUIStore.getState().saving) {
        schedule();
        return;
      }
      const tab = useDocStore.getState().tabs.find((item) => item.id === id);
      if (!tab || !tab.dirty) {
        pendingDirty.delete(id);
        return;
      }
      if (isSilentSavePaused(id) || !canAutoSaveTab(tab)) {
        pendingDirty.delete(id);
        return;
      }
      const saved = await saveTabDocument(id, "editable", false, { silent: true });
      const current = useDocStore.getState().tabs.find((item) => item.id === id);
      if (!current?.dirty) {
        pendingDirty.delete(id);
      } else if (isSilentSavePaused(id) || !canAutoSaveTab(current)) {
        pendingDirty.delete(id);
      } else if (saved || useUIStore.getState().saving) {
        // An edit landed while the silent save was running (or another save
        // blocked it): retry once the current save is done.
        schedule();
      }
    };

    const drain = async (): Promise<void> => {
      for (const id of [...pendingDirty]) await flushTab(id);
    };
    drainer = drain;

    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        if (strokeActive) return; // pm:stroke-end reschedules.
        if (useUIStore.getState().saving) {
          // Re-schedule cleanly once the running save finishes.
          pendingSaveUnsub?.();
          pendingSaveUnsub = useUIStore.subscribe((state, previous) => {
            if (previous.saving && !state.saving) {
              const unsubscribe = pendingSaveUnsub;
              pendingSaveUnsub = null;
              unsubscribe?.();
              schedule();
            }
          });
          return;
        }
        void drain();
      }, AUTOSAVE_DEBOUNCE_MS);
    };

    const onStrokeBegin = () => {
      strokeActive = true;
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    const onStrokeEnd = () => {
      strokeActive = false;
      if (pendingDirty.size > 0) schedule();
    };
    const onVisibilityChange = () => {
      if (document.hidden) void drain();
    };
    window.addEventListener("pm:stroke-begin", onStrokeBegin);
    window.addEventListener("pm:stroke-end", onStrokeEnd);
    document.addEventListener("visibilitychange", onVisibilityChange);

    // Watch every tab's editable content — pages, Markdown source, title and
    // bookmarks — so continuous typing keeps resetting the debounce, and an
    // edit to a background tab is queued, never dropped.
    const unsubscribe = useDocStore.subscribe((state, previous) => {
      if (state.activeId !== previous.activeId && pendingDirty.has(previous.activeId)) {
        // A save is already running: queue the outgoing tab for the re-schedule
        // above instead of stranding it until the next edit.
        if (useUIStore.getState().saving) schedule();
        else void flushTab(previous.activeId);
      }
      let changed = false;
      for (const tab of state.tabs) {
        if (!tab.dirty) {
          pendingDirty.delete(tab.id);
          continue;
        }
        const previousTab = previous.tabs.find((item) => item.id === tab.id);
        const relevant =
          !previousTab ||
          tab.pages !== previousTab.pages ||
          tab.markdown !== previousTab.markdown ||
          tab.title !== previousTab.title ||
          tab.pdf?.bookmarks !== previousTab.pdf?.bookmarks ||
          tab.dirty !== previousTab.dirty;
        if (relevant) {
          pendingDirty.add(tab.id);
          changed = true;
        }
      }
      for (const id of [...pendingDirty]) {
        if (!state.tabs.some((tab) => tab.id === id)) pendingDirty.delete(id);
      }
      if (changed) schedule();
    });

    // A tab restored dirty (or Auto Save just switched on) saves promptly.
    const initial = useDocStore.getState();
    for (const tab of initial.tabs) {
      if (tab.dirty) pendingDirty.add(tab.id);
    }
    if (pendingDirty.size > 0) schedule();

    return () => {
      window.removeEventListener("pm:stroke-begin", onStrokeBegin);
      window.removeEventListener("pm:stroke-end", onStrokeEnd);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unsubscribe();
      pendingSaveUnsub?.();
      pendingSaveUnsub = null;
      if (timer !== null) window.clearTimeout(timer);
      if (drainer === drain) drainer = null;
    };
  }, [autoSave]);
}
