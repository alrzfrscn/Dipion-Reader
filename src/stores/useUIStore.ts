import { create } from "zustand";
import type { ThemeName } from "../lib/types";
import { readStorage, writeStorage } from "../lib/safeStorage";

const THEMES: ThemeName[] = ["light", "dark", "sepia"];
const stored = readStorage("pa.theme");
const systemDark = typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches;
const initialTheme: ThemeName =
  stored && THEMES.includes(stored as ThemeName) ? (stored as ThemeName) : systemDark ? "dark" : "light";

if (typeof document !== "undefined") document.documentElement.dataset.theme = initialTheme;

export type SidebarTab = "pages" | "bookmarks" | "annotations" | "stamps";

export type MeasureModeUi = "distance" | "perimeter" | "area" | "angle";

export type ViewMode = "one-page" | "one-continuous" | "two-page" | "two-continuous";

export type GridStyle = "none" | "squared-5" | "squared-10" | "ruled-8" | "dots-5" | "millimeter";

export interface DocumentOpening {
  id: number;
  name: string;
  stage: string;
}

/** Transient measurement state published by the page layer for the viewport bar. */
export interface MeasureReadout {
  owner: string;
  summary: string | null;
  canCommit: boolean;
  commit: () => void;
  clear: () => void;
}

export interface PasswordPromptState {
  fileName: string;
  incorrect: boolean;
  submit: (password: string) => void;
  cancel: () => void;
}

let nextOpeningId = 1;

interface UIState {
  theme: ThemeName;
  sidebarOpen: boolean;
  sidebarTab: SidebarTab;
  drawerPinned: boolean;
  favoritesOpen: boolean;
  toolPopoverOpen: boolean;
  toolPopoverPinned: boolean;
  auxLines: boolean;
  paletteOpen: boolean;
  libraryOpen: boolean;
  newDocOpen: boolean;
  presentation: boolean;
  settingsOpen: boolean;
  measureMode: MeasureModeUi;
  measureReadout: MeasureReadout | null;
  setMeasureReadout: (readout: MeasureReadout) => void;
  clearMeasureReadout: (owner: string) => void;
  toast: string | null;
  /** Optional action rendered as an Undo button inside the toast. */
  toastAction: (() => void) | null;
  saving: boolean;
  /** Sticky banner text while workspace autosave keeps failing. */
  autosaveError: string | null;
  /** Transient password dialog for encrypted PDFs; passwords are never stored. */
  passwordPrompt: PasswordPromptState | null;
  setPasswordPrompt: (prompt: PasswordPromptState | null) => void;
  eraserSplit: boolean;
  eraserSizeMm: number;
  viewMode: ViewMode;
  separateCoverPage: boolean;
  gridStyle: GridStyle;
  searchOpen: boolean;
  /** The Pages drawer shrinks to a narrow thumbnail strip. */
  pagesCompactMode: boolean;
  /** Ref-counted file openings; the newest entry drives the loading overlay. */
  openings: DocumentOpening[];
  beginOpening: (name: string, stage: string) => number;
  updateOpening: (id: number, stage: string) => void;
  endOpening: (id: number) => void;
  setViewMode: (mode: ViewMode) => void;
  toggleSeparateCoverPage: () => void;
  togglePagesCompactMode: () => void;
  setGridStyle: (style: GridStyle) => void;
  setSearchOpen: (open: boolean) => void;
  setEraserSplit: (split: boolean) => void;
  setEraserSize: (sizeMm: number) => void;
  setTheme: (theme: ThemeName) => void;
  toggleSidebar: () => void;
  setSidebarTab: (tab: SidebarTab) => void;
  toggleSidebarTab: (tab: SidebarTab) => void;
  toggleDrawerPinned: () => void;
  toggleFavorites: () => void;
  setFavoritesOpen: (open: boolean) => void;
  openToolPopover: () => void;
  closeToolPopover: () => void;
  toggleToolPopover: () => void;
  toggleToolPopoverPinned: () => void;
  toggleAuxLines: () => void;
  setPaletteOpen: (open: boolean) => void;
  setLibraryOpen: (open: boolean) => void;
  setNewDocOpen: (open: boolean) => void;
  setPresentation: (on: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setMeasureMode: (mode: MeasureModeUi) => void;
  setToast: (toast: string | null, action?: (() => void) | null) => void;
  setSaving: (saving: boolean) => void;
  setAutosaveError: (error: string | null) => void;
}

export const useUIStore = create<UIState>((set) => ({
  theme: initialTheme,
  sidebarOpen: false,
  sidebarTab: "pages",
  drawerPinned: false,
  favoritesOpen: true,
  toolPopoverOpen: true,
  toolPopoverPinned: false,
  auxLines: false,
  paletteOpen: false,
  libraryOpen: false,
  newDocOpen: false,
  presentation: false,
  settingsOpen: false,
  measureMode: "distance",
  measureReadout: null,
  setMeasureReadout: (measureReadout) => set({ measureReadout }),
  clearMeasureReadout: (owner) =>
    set((state) => (state.measureReadout?.owner === owner ? { measureReadout: null } : state)),
  toast: null,
  toastAction: null,
  saving: false,
  autosaveError: null,
  passwordPrompt: null,
  setPasswordPrompt: (passwordPrompt) => set({ passwordPrompt }),
  eraserSplit: false,
  eraserSizeMm: 1,
  viewMode: "one-continuous",
  separateCoverPage: false,
  gridStyle: "none",
  searchOpen: false,
  pagesCompactMode: false,
  openings: [],
  beginOpening: (name, stage) => {
    const id = nextOpeningId++;
    set((state) => ({ openings: [...state.openings, { id, name, stage }] }));
    return id;
  },
  updateOpening: (id, stage) =>
    set((state) => ({
      openings: state.openings.map((opening) => (opening.id === id ? { ...opening, stage } : opening)),
    })),
  endOpening: (id) =>
    set((state) => {
      const openings = state.openings.filter((opening) => opening.id !== id);
      return openings.length === state.openings.length ? state : { openings };
    }),
  setViewMode: (viewMode) => set({ viewMode }),
  toggleSeparateCoverPage: () => set((state) => ({ separateCoverPage: !state.separateCoverPage })),
  togglePagesCompactMode: () => set((state) => ({ pagesCompactMode: !state.pagesCompactMode })),
  setGridStyle: (gridStyle) => set({ gridStyle }),
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  setEraserSplit: (eraserSplit) => set({ eraserSplit }),
  setEraserSize: (eraserSizeMm) => set({ eraserSizeMm }),
  setSaving: (saving) => set({ saving }),
  setAutosaveError: (autosaveError) => set({ autosaveError }),
  setTheme: (theme) => {
    if (typeof document !== "undefined") document.documentElement.dataset.theme = theme;
    writeStorage("pa.theme", theme);
    set({ theme });
  },
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  setSidebarTab: (sidebarTab) => set({ sidebarTab, sidebarOpen: true }),
  toggleSidebarTab: (sidebarTab) =>
    set((state) => ({
      sidebarTab,
      sidebarOpen: state.sidebarOpen && state.sidebarTab === sidebarTab ? false : true,
    })),
  toggleDrawerPinned: () => set((state) => ({ drawerPinned: !state.drawerPinned })),
  toggleFavorites: () => set((state) => ({ favoritesOpen: !state.favoritesOpen })),
  setFavoritesOpen: (favoritesOpen) => set({ favoritesOpen }),
  openToolPopover: () => set({ toolPopoverOpen: true }),
  closeToolPopover: () => set({ toolPopoverOpen: false }),
  toggleToolPopover: () => set((state) => ({ toolPopoverOpen: !state.toolPopoverOpen })),
  toggleToolPopoverPinned: () => set((state) => ({ toolPopoverPinned: !state.toolPopoverPinned })),
  toggleAuxLines: () => set((state) => ({ auxLines: !state.auxLines })),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setLibraryOpen: (libraryOpen) => set({ libraryOpen }),
  setNewDocOpen: (newDocOpen) => set({ newDocOpen }),
  setPresentation: (presentation) => set({ presentation }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setMeasureMode: (measureMode) => set({ measureMode }),
  setToast: (toast, action = null) => set({ toast, toastAction: toast ? action : null }),
}));

/**
 * Opens the password dialog and waits for a password or cancellation.
 * The entered password is handed only to the caller and never persisted.
 */
export function requestPdfPassword(fileName: string, incorrect: boolean): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    const store = useUIStore.getState();
    // Cancel any previous unresolved prompt so its caller cannot hang forever.
    store.passwordPrompt?.cancel();
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      useUIStore.getState().setPasswordPrompt(null);
      resolve(value);
    };
    store.setPasswordPrompt({
      fileName,
      incorrect,
      submit: (password) => finish(password),
      cancel: () => finish(null),
    });
  });
}
