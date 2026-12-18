import { create } from "zustand";
import type { PenStyle } from "../lib/annotationTypes";
import { readStorage, writeStorage } from "../lib/safeStorage";
import { TOOL_BY_ID } from "../lib/tools";
import type { ToolId, ToolProps } from "../lib/types";

export interface FavoriteTool {
  id: string;
  label: string;
  tool: ToolId;
  props: Partial<ToolProps>;
  penStyle?: PenStyle;
}

const KEY = "pm.favoriteTools";
const VERSION_KEY = "pm.favoriteTools.defaults";
/**
 * Bump this whenever DEFAULT_FAVORITES changes: an installed app keeps its
 * stored list, so only a version change brings the new shipped shortcuts in.
 */
export const DEFAULTS_VERSION = 2;

/** The ten shortcuts every install starts with. */
export const DEFAULT_FAVORITES: FavoriteTool[] = [
  { id: "fav-pen-05", label: "Blue Pen 0.5 mm", tool: "pen", penStyle: "pro", props: { color: "#0044FF", thicknessMm: 0.5, opacity: 1, pressureSensitive: true, pressureLevel: 75 } },
  { id: "fav-pen-1", label: "Blue Pen 1 mm", tool: "pen", penStyle: "pro", props: { color: "#0044FF", thicknessMm: 1, opacity: 1, pressureSensitive: true, pressureLevel: 75 } },
  { id: "fav-pen-15", label: "Blue Pen 1.5 mm", tool: "pen", penStyle: "pro", props: { color: "#0044FF", thicknessMm: 1.5, opacity: 1, pressureSensitive: true, pressureLevel: 75 } },
  { id: "fav-marker-yellow", label: "Yellow Highlighter", tool: "marker", props: { color: "#FFE600", thicknessMm: 5, opacity: 0.6, straightHighlight: false, tipStyle: "ball" } },
  { id: "fav-marker-green", label: "Green Highlighter", tool: "marker", props: { color: "#10B981", thicknessMm: 5, opacity: 0.6, straightHighlight: false, tipStyle: "ball" } },
  { id: "fav-marker-cyan", label: "Cyan Highlighter", tool: "marker", props: { color: "#06B6D4", thicknessMm: 5, opacity: 0.6, straightHighlight: false, tipStyle: "ball" } },
  { id: "fav-marker-red", label: "Red Highlighter", tool: "marker", props: { color: "#EF4444", thicknessMm: 5, opacity: 0.6, straightHighlight: false, tipStyle: "ball" } },
  { id: "fav-line-blue", label: "Blue Line", tool: "line", props: { color: "#2563EB", thicknessMm: 0.7, lineStyle: "solid" } },
  { id: "fav-arrow-blue", label: "Blue Arrow", tool: "arrow", props: { color: "#2563EB", thicknessMm: 0.2, lineStyle: "solid", arrowHead: 3, arrowTail: 0 } },
  { id: "fav-text-blue", label: "Blue Text", tool: "text", props: { color: "#2563EB", fontSize: 12, fontName: "Arial", textAlign: "right", dir: "auto" } },
];

function validFavorite(item: FavoriteTool): boolean {
  // An unknown tool would crash FavoriteGlyph on the next reload.
  return Boolean(item?.id && item?.tool && item?.label && TOOL_BY_ID.has(item.tool));
}

export function readFavorites(): FavoriteTool[] {
  if (readStorage(VERSION_KEY) !== String(DEFAULTS_VERSION)) {
    persist(DEFAULT_FAVORITES);
    return DEFAULT_FAVORITES;
  }
  try {
    const raw = readStorage(KEY);
    if (!raw) return DEFAULT_FAVORITES;
    const parsed = JSON.parse(raw) as FavoriteTool[];
    return Array.isArray(parsed) ? parsed.filter(validFavorite) : DEFAULT_FAVORITES;
  } catch {
    return DEFAULT_FAVORITES;
  }
}

function persist(favorites: FavoriteTool[]): void {
  writeStorage(KEY, JSON.stringify(favorites));
  writeStorage(VERSION_KEY, String(DEFAULTS_VERSION));
}

interface FavoritesState {
  favorites: FavoriteTool[];
  /** The favourite currently applied from the dock; cleared by any manual tool edit. */
  activeFavoriteId: string | null;
  setActiveFavorite: (id: string | null) => void;
  add: (favorite: Omit<FavoriteTool, "id">) => void;
  remove: (id: string) => void;
  /** Moves a dock item and keeps the localStorage/backup order in sync. */
  reorder: (fromIndex: number, toIndex: number) => void;
  /** Replaces the dock from a workspace backup. */
  restore: (favorites: FavoriteTool[]) => void;
}

export const useFavoritesStore = create<FavoritesState>((set, get) => ({
  favorites: readFavorites(),
  activeFavoriteId: null,
  setActiveFavorite: (activeFavoriteId) => set({ activeFavoriteId }),
  add: (favorite) => {
    const created: FavoriteTool = {
      ...favorite,
      id: `fav-${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Date.now().toString(36)}`,
    };
    const favorites = [...get().favorites, created];
    persist(favorites);
    set({ favorites });
  },
  remove: (id) => {
    const favorites = get().favorites.filter((item) => item.id !== id);
    persist(favorites);
    set({ favorites, activeFavoriteId: get().activeFavoriteId === id ? null : get().activeFavoriteId });
  },
  reorder: (fromIndex, toIndex) => {
    const favorites = [...get().favorites];
    if (fromIndex < 0 || fromIndex >= favorites.length || toIndex < 0 || toIndex >= favorites.length) return;
    if (fromIndex === toIndex) return;
    const [moved] = favorites.splice(fromIndex, 1);
    favorites.splice(toIndex, 0, moved);
    persist(favorites);
    set({ favorites });
  },
  restore: (favorites) => {
    const valid = favorites.filter(validFavorite);
    persist(valid);
    set({ favorites: valid, activeFavoriteId: null });
  },
}));
