import { useEffect, useRef } from "react";
import { useDocStore } from "../stores/useDocStore";
import { useUIStore } from "../stores/useUIStore";
import { usePrefsStore } from "./prefs";
import { canAutoSaveTab, saveActiveDocument, saveMarkdownDocument } from "./save";
import { isMarkdownTab } from "./types";

const AUTOSAVE_DEBOUNCE_MS = 1500;

/**
 * Disk Auto Save: while the preference is on, a dirty tab that already has a
 * writable destination is written back silently ~1.5 s after the last edit.
 * Never fires mid-stroke (pm:stroke-begin/end) or during another save; an
 * untitled tab with no file yet stays quiet (workspace autosave still covers it).
 */
export function useDiskAutoSave(): void {
  const autoSave = usePrefsStore((state) => state.autoSave);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!autoSave) return;
    let strokeActive = false;
    let timer: number | null = null;

    const fire = () => {
      timer = null;
      if (strokeActive || useUIStore.getState().saving) {
        schedule();
        return;
      }
      const state = useDocStore.getState();
      const tab = state.tabs.find((item) => item.id === state.activeId);
      if (!tab?.dirty || !canAutoSaveTab(tab)) return;
      if (isMarkdownTab(tab)) void saveMarkdownDocument(false, { silent: true });
      else void saveActiveDocument("editable", false, { silent: true });
    };
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(fire, AUTOSAVE_DEBOUNCE_MS);
      timerRef.current = timer;
    };
    const onStrokeBegin = () => {
      strokeActive = true;
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    const onStrokeEnd = () => {
      strokeActive = false;
      schedule();
    };
    window.addEventListener("pm:stroke-begin", onStrokeBegin);
    window.addEventListener("pm:stroke-end", onStrokeEnd);

    // Only edits to the active tab (or switching to a dirty one) matter;
    // zoom/pan/scroll state changes must not keep resetting the debounce.
    const unsubscribe = useDocStore.subscribe((state, previous) => {
      const tab = state.tabs.find((item) => item.id === state.activeId);
      const previousTab = previous.tabs.find((item) => item.id === previous.activeId);
      if (state.activeId !== previous.activeId || tab?.dirty !== previousTab?.dirty || tab?.pages !== previousTab?.pages) {
        if (tab?.dirty) schedule();
      }
    });
    // A tab restored dirty (or Auto Save just switched on) saves promptly.
    const initial = useDocStore.getState();
    if (initial.tabs.find((item) => item.id === initial.activeId)?.dirty) schedule();

    return () => {
      window.removeEventListener("pm:stroke-begin", onStrokeBegin);
      window.removeEventListener("pm:stroke-end", onStrokeEnd);
      unsubscribe();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [autoSave]);
}
