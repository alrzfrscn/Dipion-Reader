import { create } from "zustand";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { useDocStore } from "../stores/useDocStore";
import { useUIStore } from "../stores/useUIStore";
import { flushDiskAutoSave } from "./autoSave";
import { isNativeShell } from "./nativeFiles";
import { flushAutosave } from "./save";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "up-to-date"
  | "downloading"
  | "ready"
  | "error";

interface UpdaterState {
  status: UpdateStatus;
  version: string | null;
  notes: string | null;
  progress: number | null;
  error: string | null;
  dismissed: boolean;
  checkForUpdates: (options?: { silent?: boolean }) => Promise<void>;
  installUpdate: () => Promise<void>;
  dismissPopup: () => void;
}

let pendingUpdate: Update | null = null;

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  status: "idle",
  version: null,
  notes: null,
  progress: null,
  error: null,
  dismissed: false,

  dismissPopup: () => set({ dismissed: true }),

  checkForUpdates: async (options) => {
    const silent = options?.silent ?? false;
    if (!isNativeShell()) {
      if (!silent) {
        set({
          status: "error",
          error: "Updates are only available in the desktop app.",
          dismissed: true,
        });
      }
      return;
    }

    const current = get().status;
    if (current === "checking" || current === "downloading") return;

    set({ status: "checking", error: null });

    try {
      const update = await check();
      if (update) {
        pendingUpdate = update;
        set({
          status: "available",
          version: update.version,
          notes: update.body ?? null,
          progress: null,
          error: null,
          dismissed: false,
        });
      } else {
        pendingUpdate = null;
        set({
          status: "up-to-date",
          version: null,
          notes: null,
          progress: null,
          error: null,
        });
      }
    } catch (err) {
      pendingUpdate = null;
      if (silent) {
        set({ status: "idle", error: null });
        return;
      }
      const message = err instanceof Error ? err.message : "Could not check for updates.";
      set({
        status: "error",
        error: message,
      });
    }
  },

  installUpdate: async () => {
    if (!pendingUpdate) return;
    set({ status: "downloading", progress: 0, error: null, dismissed: false });

    let downloaded = 0;
    let total = 0;

    try {
      await pendingUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
          downloaded = 0;
          set({ progress: total > 0 ? 0 : null });
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total > 0) {
            const pct = Math.min(100, Math.round((downloaded / total) * 100));
            set({ progress: pct });
          }
        } else if (event.event === "Finished") {
          set({ progress: 100, status: "ready" });
        }
      });

      set({ status: "ready", progress: 100 });
      // Commit any pending disk or workspace edits before the process restarts.
      await flushDiskAutoSave();
      await flushAutosave();
      if (
        useDocStore.getState().tabs.some((tab) => tab.dirty) &&
        typeof window !== "undefined" &&
        typeof window.confirm === "function" &&
        !window.confirm("Some tabs still have unsaved edits. Restart now to finish updating?")
      ) {
        set({ status: "idle", progress: null, dismissed: true });
        useUIStore.getState().setToast("Update installed — restart when you're ready");
        return;
      }
      await relaunch();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Update download failed.";
      set({ status: "error", error: message, progress: null });
    }
  },
}));
