import { create } from "zustand";
import type { MeasureUnit } from "./measure";
import { readStorage, writeStorage } from "./safeStorage";

export type SnapshotDpi = 72 | 150 | 300;

export interface Prefs {
  /** A rapid scribble erases what is underneath instead of drawing ink. */
  scratchOut: boolean;
  measureUnit: MeasureUnit;
  snapshotDpi: SnapshotDpi;
  /** Finger touch draws; off means single-finger touch pans and stylus/mouse still draw. */
  touchDrawEnabled: boolean;
  /** Writes dirty tabs back to their existing file automatically (debounced). */
  autoSave: boolean;
}

const PREFS_KEY = "pm.prefs";

const DEFAULTS: Prefs = { scratchOut: false, measureUnit: "mm", snapshotDpi: 150, touchDrawEnabled: false, autoSave: false };

function readPrefs(): Prefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(readStorage(PREFS_KEY) ?? "{}") as Partial<Prefs>) };
  } catch {
    return DEFAULTS;
  }
}

interface PrefState extends Prefs {
  set: (patch: Partial<Prefs>) => void;
  /** Replaces preferences from a workspace backup. */
  replace: (prefs: Partial<Prefs>) => void;
}

export const usePrefsStore = create<PrefState>((set, get) => ({
  ...readPrefs(),
  set: (patch) => {
    const next = { ...get(), ...patch };
    const value: Prefs = {
      scratchOut: next.scratchOut,
      measureUnit: next.measureUnit,
      snapshotDpi: next.snapshotDpi,
      touchDrawEnabled: next.touchDrawEnabled,
      autoSave: next.autoSave,
    };
    writeStorage(PREFS_KEY, JSON.stringify(value));
    set(patch);
  },
  replace: (prefs) => {
    const value: Prefs = { ...DEFAULTS, ...prefs };
    writeStorage(PREFS_KEY, JSON.stringify(value));
    set(value);
  },
}));
