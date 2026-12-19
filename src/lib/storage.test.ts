import { describe, expect, it } from "vitest";
import { DEFAULT_SHORTCUTS } from "./shortcuts";
import {
  applyWorkspaceStores,
  collectWorkspaceStores,
  parseWorkspaceBackup,
  workspaceBackup,
  type WorkspaceStores,
} from "./storage";
import type { DocumentTab } from "./types";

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

const stores: WorkspaceStores = {
  customStamps: [
    {
      id: "custom-1",
      name: "Selection 10:00",
      imageUrl: "data:image/png;base64,iVBORw0KGgo=",
      width: 240,
      height: 120,
      createdAt: "2026-01-01T10:00:00.000Z",
    },
  ],
  customScales: [{ id: "scale-2.5", label: "1:2.5", denominator: 2.5 }],
  activeScaleId: "scale-2.5",
  shortcuts: { ...DEFAULT_SHORTCUTS, pen: "Ctrl+Shift+9" },
  prefs: { scratchOut: false, measureUnit: "in", snapshotDpi: 300, touchDrawEnabled: false, autoSave: false },
  theme: "sepia",
};

describe("workspace backup", () => {
  it("round-trips tabs and every preference store", async () => {
    const text = await (await workspaceBackup(tabs, "doc-a", stores)).text();
    const parsed = parseWorkspaceBackup(text);

    expect(parsed?.version).toBe(2);
    expect(parsed?.activeId).toBe("doc-a");
    expect(parsed?.tabs).toEqual(tabs);
    expect(parsed?.stores).toEqual(stores);
  });

  it("restores the stores from a backup and reads them back", () => {
    applyWorkspaceStores(stores);
    const restored = collectWorkspaceStores();

    expect(restored.customStamps).toEqual(stores.customStamps);
    expect(restored.customScales).toEqual(stores.customScales);
    expect(restored.activeScaleId).toBe("scale-2.5");
    expect(restored.shortcuts.pen).toBe("Ctrl+Shift+9");
    expect(restored.prefs).toEqual(stores.prefs);
    expect(restored.theme).toBe("sepia");
  });

  it("still accepts a version 1 file without stores", () => {
    const legacy = JSON.stringify({ version: 1, savedAt: "2025-01-01", activeId: "doc-a", tabs });
    const parsed = parseWorkspaceBackup(legacy);
    expect(parsed?.tabs).toHaveLength(1);
    expect(parsed?.stores).toBeUndefined();
  });

  it("rejects malformed or empty backups", () => {
    expect(parseWorkspaceBackup("not json")).toBeNull();
    expect(parseWorkspaceBackup(JSON.stringify({ version: 2, tabs: [] }))).toBeNull();
    expect(parseWorkspaceBackup(JSON.stringify({ version: 3, tabs }))).toBeNull();
  });

  it("ignores absent stores on import", () => {
    expect(() => applyWorkspaceStores(undefined)).not.toThrow();
  });

  it("collects the autoSave preference from the prefs store", () => {
    applyWorkspaceStores({ ...stores, prefs: { ...stores.prefs, autoSave: true } });
    expect(collectWorkspaceStores().prefs.autoSave).toBe(true);
    applyWorkspaceStores(stores);
    expect(collectWorkspaceStores().prefs.autoSave).toBe(false);
  });

  it("sanitizes autoSave in backups, defaulting v2 files that omit it to false", async () => {
    const onText = await (await workspaceBackup(tabs, "doc-a", { ...stores, prefs: { ...stores.prefs, autoSave: true } })).text();
    expect(parseWorkspaceBackup(onText)?.stores?.prefs.autoSave).toBe(true);

    const legacy = JSON.stringify({
      version: 2,
      savedAt: "2025-01-01",
      activeId: "doc-a",
      tabs,
      stores: { ...stores, prefs: { scratchOut: false, measureUnit: "mm", snapshotDpi: 150, touchDrawEnabled: false } },
    });
    expect(parseWorkspaceBackup(legacy)?.stores?.prefs.autoSave).toBe(false);
  });

  it("keeps valid hex paper ink and strips malformed ink", async () => {
    const inked: DocumentTab[] = [
      {
        ...tabs[0],
        paperInk: "#5b9bd5",
        pages: [{ ...tabs[0].pages[0], paperInk: "#689f84" }],
      },
    ];
    const roundTrip = parseWorkspaceBackup(await (await workspaceBackup(inked, "doc-a", stores)).text());
    expect(roundTrip?.tabs[0].paperInk).toBe("#5b9bd5");
    expect(roundTrip?.tabs[0].pages[0].paperInk).toBe("#689f84");

    const bad = JSON.stringify({
      version: 2,
      savedAt: "2025-01-01",
      activeId: "doc-a",
      tabs: [
        {
          ...tabs[0],
          paperInk: "url(javascript:1)",
          pages: [{ ...tabs[0].pages[0], paperInk: "red" }],
        },
      ],
    });
    const stripped = parseWorkspaceBackup(bad);
    expect("paperInk" in stripped!.tabs[0]).toBe(false);
    expect("paperInk" in stripped!.tabs[0].pages[0]).toBe(false);
  });

  it("round-trips PDF bytes as base64", async () => {
    const bytes = new Uint8Array([37, 80, 68, 70, 45, 49]);
    const withPdf: DocumentTab[] = [
      { ...tabs[0], id: "doc-pdf", pdf: { url: "", name: "source.pdf", pageCount: 1, bookmarks: [], bytes } },
    ];
    const text = await (await workspaceBackup(withPdf, "doc-pdf", stores)).text();

    expect(text).toContain("bytesBase64");
    const parsed = parseWorkspaceBackup(text);
    expect(parsed?.tabs[0].pdf?.bytes).toEqual(bytes);
  });

  it("reads bytes from a legacy numeric-key object", () => {
    const legacy = JSON.stringify({
      version: 2,
      savedAt: "2025-01-01",
      activeId: "doc-pdf",
      tabs: [
        {
          ...tabs[0],
          id: "doc-pdf",
          pdf: { url: "", name: "source.pdf", pageCount: 1, bookmarks: [], bytes: { 0: 37, 1: 80, 2: 68 } },
        },
      ],
    });

    expect(parseWorkspaceBackup(legacy)?.tabs[0].pdf?.bytes).toEqual(new Uint8Array([37, 80, 68]));
  });

  it("rejects a PDF tab whose bytes cannot be decoded", () => {
    const bad = JSON.stringify({
      version: 2,
      savedAt: "2025-01-01",
      activeId: "doc-pdf",
      tabs: [
        {
          ...tabs[0],
          id: "doc-pdf",
          pdf: { url: "", name: "source.pdf", pageCount: 1, bookmarks: [], bytesBase64: "!!!" },
        },
      ],
    });
    expect(parseWorkspaceBackup(bad)).toBeNull();
  });

  it("rejects a tab with a malformed page or annotation list", () => {
    const badPage = JSON.stringify({
      version: 2,
      savedAt: "2025-01-01",
      activeId: "doc-a",
      tabs: [{ ...tabs[0], pages: [{}] }],
    });
    const badAnnotations = JSON.stringify({
      version: 2,
      savedAt: "2025-01-01",
      activeId: "doc-a",
      tabs: [{ ...tabs[0], pages: [{ ...tabs[0].pages[0], annotations: "nope" }] }],
    });
    expect(parseWorkspaceBackup(badPage)).toBeNull();
    expect(parseWorkspaceBackup(badAnnotations)).toBeNull();
  });

  it("drops a remote image URL from a stamp annotation", () => {
    const remote = JSON.stringify({
      version: 2,
      savedAt: "2025-01-01",
      activeId: "doc-a",
      tabs: [
        {
          ...tabs[0],
          pages: [
            {
              ...tabs[0].pages[0],
              annotations: [
                {
                  id: "stamp-remote",
                  type: "stamp",
                  stampId: "factory-1",
                  imageUrl: "https://evil.example/x.png",
                  xMm: 10,
                  yMm: 10,
                  widthMm: 10,
                  heightMm: 10,
                  rotation: 0,
                  opacity: 1,
                },
              ],
            },
          ],
        },
      ],
    });
    const parsed = parseWorkspaceBackup(remote);
    const annotation = parsed?.tabs[0].pages[0].annotations[0];
    expect(annotation).toMatchObject({ id: "stamp-remote", stampId: "factory-1" });
    expect(annotation).not.toHaveProperty("imageUrl");
  });

  it("drops a remote image URL from a restored custom stamp", () => {
    const remote = JSON.stringify({
      version: 2,
      savedAt: "2025-01-01",
      activeId: "doc-a",
      tabs,
      stores: { ...stores, customStamps: [{ ...stores.customStamps[0], imageUrl: "https://evil.example/x.png" }] },
    });
    expect(parseWorkspaceBackup(remote)?.stores?.customStamps).toEqual([]);
  });

  it("drops annotations with missing geometry and sanitises colour payloads", () => {
    const payload = '"><img src=x onerror=alert(1)>';
    const backup = JSON.stringify({
      version: 2,
      savedAt: "2025-01-01",
      activeId: "doc-a",
      tabs: [
        {
          ...tabs[0],
          pages: [
            {
              ...tabs[0].pages[0],
              annotations: [
                // A pen without points would crash the ink renderer on reload.
                { id: "pen-bad", type: "pen", color: payload, thicknessMm: 1, opacity: 1 },
                {
                  id: "formula-xss",
                  type: "formula",
                  latex: "x",
                  xMm: 0,
                  yMm: 0,
                  widthMm: 10,
                  heightMm: 10,
                  color: payload,
                  fontSizePt: 12,
                  fillColor: "#fff",
                  fillTransparent: true,
                  rotation: 0,
                  opacity: 1,
                },
              ],
            },
          ],
        },
      ],
    });
    const annotations = parseWorkspaceBackup(backup)?.tabs[0].pages[0].annotations ?? [];
    expect(annotations.map((annotation) => annotation.id)).toEqual(["formula-xss"]);
    expect(annotations[0]).toMatchObject({ color: "#101114" });
  });

  it("rejects malformed prefs, custom scales and favourite tools from a backup", () => {
    const badStores: Record<string, unknown> = {
      ...stores,
      prefs: { ...stores.prefs, snapshotDpi: 999 },
      customScales: [
        { id: "bad", label: "1:x", denominator: 0 },
        { id: "ok", label: "1:2", denominator: 2 },
      ],
      favorites: [{ id: "fav-bad", label: "Bad", tool: "not-a-tool" }],
    };
    const parsed = parseWorkspaceBackup(
      JSON.stringify({ version: 2, savedAt: "2025-01-01", activeId: "doc-a", tabs, stores: badStores }),
    );
    expect(parsed?.stores?.prefs).toBeUndefined();
    expect(parsed?.stores?.customScales).toEqual([{ id: "ok", label: "1:2", denominator: 2 }]);
    expect(parsed?.stores?.favorites).toEqual([]);
  });

  function pdfBackup(pdf: Record<string, unknown>, page: Record<string, unknown>): string {
    return JSON.stringify({
      version: 2,
      savedAt: "2025-01-01",
      activeId: "doc-pdf",
      tabs: [
        {
          ...tabs[0],
          id: "doc-pdf",
          pdf: { url: "", name: "source.pdf", pageCount: 1, bookmarks: [], bytesBase64: "JVBERg==", ...pdf },
          pages: [{ id: "page-pdf", templateId: "paper-000", rotation: 0, annotations: [], ...page }],
        },
      ],
    });
  }

  const pdfPage = { url: "blob:x", pageNumber: 1, widthMm: 210, heightMm: 297 };

  it("drops a non-array bookmarks field and invalid bookmark entries", () => {
    expect(parseWorkspaceBackup(pdfBackup({ bookmarks: "x" }, { pdf: pdfPage }))?.tabs[0].pdf?.bookmarks).toEqual(
      [],
    );
    const parsed = parseWorkspaceBackup(
      pdfBackup(
        {
          bookmarks: [
            null,
            { title: 123 },
            { title: "Chapter 2", pageIndex: 1, depth: 0 },
            { id: "bm-3", title: "Chapter 3", pageIndex: 2, depth: 1.5, pageId: "page-pdf", custom: true },
          ],
        },
        { pdf: pdfPage },
      ),
    );
    expect(parsed?.tabs[0].pdf?.bookmarks).toEqual([
      { id: "imported-bookmark-2", title: "Chapter 2", pageIndex: 1, depth: 0 },
      { id: "bm-3", title: "Chapter 3", pageIndex: 2, depth: 1.5, pageId: "page-pdf", custom: true },
    ]);
  });

  it("drops malformed page.pdf sizes instead of trusting them", () => {
    for (const bad of [{ ...pdfPage, widthMm: -5 }, { ...pdfPage, widthMm: "210" }, { ...pdfPage, heightMm: 99999 }]) {
      expect(parseWorkspaceBackup(pdfBackup({}, { pdf: bad }))?.tabs[0].pages[0].pdf).toBeUndefined();
    }
    expect(parseWorkspaceBackup(pdfBackup({}, { pdf: pdfPage }))?.tabs[0].pages[0].pdf).toEqual(pdfPage);
  });

  it("drops an invalid cropBox and keeps a valid one", () => {
    const bad = { xMm: -1, yMm: 0, widthMm: 100, heightMm: 100 };
    expect(parseWorkspaceBackup(pdfBackup({}, { pdf: pdfPage, cropBox: bad }))?.tabs[0].pages[0].cropBox).toBeUndefined();
    const good = { xMm: 1, yMm: 2, widthMm: 100, heightMm: 100 };
    expect(parseWorkspaceBackup(pdfBackup({}, { pdf: pdfPage, cropBox: good }))?.tabs[0].pages[0].cropBox).toEqual(good);
  });
});
