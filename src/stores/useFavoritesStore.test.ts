// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { readStorage, writeStorage } from "../lib/safeStorage";
import { applyWorkspaceStores, collectWorkspaceStores, parseWorkspaceBackup, workspaceBackup } from "../lib/storage";
import type { DocumentTab } from "../lib/types";
import { DEFAULT_FAVORITES, DEFAULTS_VERSION, readFavorites, useFavoritesStore } from "./useFavoritesStore";

const tabs: DocumentTab[] = [
  {
    id: "doc-a",
    title: "A4 Blank",
    templateId: "paper-000",
    landscape: false,
    pageCount: 1,
    pages: [{ id: "page-a", templateId: "paper-000", rotation: 0, annotations: [] }],
  },
];

beforeEach(() => {
  useFavoritesStore.getState().restore(DEFAULT_FAVORITES);
});

describe("favourite tools", () => {
  it("starts with the ten shipped shortcuts", () => {
    expect(DEFAULT_FAVORITES).toHaveLength(10);
    expect(useFavoritesStore.getState().favorites.map((item) => item.tool)).toEqual([
      "pen", "pen", "pen", "marker", "marker", "marker", "marker", "line", "arrow", "text",
    ]);
  });

  it("ships v2 defaults with straight highlight off on all four markers", () => {
    expect(DEFAULTS_VERSION).toBe(2);
    const markers = DEFAULT_FAVORITES.filter((item) => item.tool === "marker");
    expect(markers).toHaveLength(4);
    for (const marker of markers) expect(marker.props.straightHighlight, marker.id).toBe(false);
  });

  it("replaces an installed list when the shipped defaults change", () => {
    writeStorage("pm.favoriteTools", JSON.stringify([{ id: "fav-old", label: "Old", tool: "pen", props: {} }]));
    writeStorage("pm.favoriteTools.defaults", "0");
    expect(readFavorites().map((item) => item.id)).toEqual(DEFAULT_FAVORITES.map((item) => item.id));
    expect(readStorage("pm.favoriteTools.defaults")).toBe(String(DEFAULTS_VERSION));
  });

  it("adds and removes a favourite", () => {
    useFavoritesStore.getState().add({
      label: "Signature pen",
      tool: "pen",
      penStyle: "calligraphy",
      props: { color: "#123456", thicknessMm: 2.4, pressureLevel: 85 },
    });
    const added = useFavoritesStore.getState().favorites.find((item) => item.label === "Signature pen");
    expect(added).toMatchObject({ tool: "pen", penStyle: "calligraphy", props: { color: "#123456", thicknessMm: 2.4 } });
    expect(useFavoritesStore.getState().favorites).toHaveLength(11);

    useFavoritesStore.getState().remove(added?.id ?? "");
    expect(useFavoritesStore.getState().favorites).toHaveLength(10);
  });

  it("reorders the dock without mutating other items", () => {
    const before = useFavoritesStore.getState().favorites.map((item) => item.id);
    useFavoritesStore.getState().reorder(0, 2);
    expect(useFavoritesStore.getState().favorites.map((item) => item.id)).toEqual([
      before[1],
      before[2],
      before[0],
      ...before.slice(3),
    ]);
    useFavoritesStore.getState().reorder(0, 99);
    expect(useFavoritesStore.getState().favorites.map((item) => item.id)).toEqual([
      before[1],
      before[2],
      before[0],
      ...before.slice(3),
    ]);
  });

  it("clears the active ring when its favourite is removed or restored", () => {
    const id = useFavoritesStore.getState().favorites[0].id;
    useFavoritesStore.getState().setActiveFavorite(id);
    expect(useFavoritesStore.getState().activeFavoriteId).toBe(id);
    useFavoritesStore.getState().remove(id);
    expect(useFavoritesStore.getState().activeFavoriteId).toBeNull();

    useFavoritesStore.getState().setActiveFavorite(useFavoritesStore.getState().favorites[0].id);
    useFavoritesStore.getState().restore(DEFAULT_FAVORITES);
    expect(useFavoritesStore.getState().activeFavoriteId).toBeNull();
  });

  it("drops a favourite whose tool no longer exists", () => {
    useFavoritesStore.getState().restore([
      ...DEFAULT_FAVORITES,
      { id: "fav-bad", label: "Bad tool", tool: "not-a-tool" } as unknown as (typeof DEFAULT_FAVORITES)[number],
    ]);
    expect(useFavoritesStore.getState().favorites.some((item) => item.id === "fav-bad")).toBe(false);
    expect(useFavoritesStore.getState().favorites).toHaveLength(DEFAULT_FAVORITES.length);
  });

  it("travels inside the workspace backup", async () => {
    const favorites = [
      ...DEFAULT_FAVORITES,
      { id: "fav-signature", label: "Signature pen", tool: "pen" as const, penStyle: "calligraphy" as const, props: { color: "#123456", thicknessMm: 2.4 } },
    ];
    const parsed = parseWorkspaceBackup(await (await workspaceBackup(tabs, "doc-a", { ...collectWorkspaceStores(), favorites })).text());
    expect(parsed?.stores?.favorites).toHaveLength(11);

    useFavoritesStore.getState().restore([]);
    applyWorkspaceStores(parsed?.stores);
    const restored = useFavoritesStore.getState().favorites;
    expect(restored).toHaveLength(11);
    expect(restored.find((item) => item.id === "fav-signature")?.props.color).toBe("#123456");
    expect(restored.find((item) => item.id === "fav-signature")?.penStyle).toBe("calligraphy");
  });
});
