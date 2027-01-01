import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentPage, DocumentTab } from "../lib/types";
import type { PenAnnotation } from "../lib/annotationTypes";
import { exportInputFromTab } from "../lib/pdfEngine";
import { useDocStore } from "./useDocStore";
import { useUIStore } from "./useUIStore";

function page(id: string, templateId = "paper-000"): DocumentPage {
  return { id, templateId, rotation: 0, annotations: [] };
}

function tabWith(pages: DocumentPage[]): DocumentTab {
  return {
    id: "doc-bookmarks",
    title: "Bookmarks",
    templateId: "paper-000",
    landscape: false,
    pageCount: pages.length,
    pages,
    pdf: { url: "", name: "doc.pdf", pageCount: pages.length, bookmarks: [] },
  };
}

function bookmarks() {
  return useDocStore.getState().tabs[0].pdf?.bookmarks ?? [];
}

describe("document store bookmarks", () => {
  beforeEach(() => {
    useDocStore.setState({
      tabs: [tabWith([page("p1"), page("p2"), page("p3")])],
      activeId: "doc-bookmarks",
      page: 1,
      history: {},
    });
  });

  it("adds a bookmark tied to the current page id", () => {
    useDocStore.getState().addBookmark("Start");
    expect(bookmarks()).toEqual([
      expect.objectContaining({ title: "Start", pageIndex: 0, pageId: "p1", custom: true }),
    ]);
  });

  it("follows a reorder, a duplicate and a delete", () => {
    useDocStore.getState().addBookmark("p1");
    useDocStore.getState().reorderPage(0, 2);
    expect(bookmarks()[0]).toMatchObject({ pageIndex: 2, pageId: "p1" });

    useDocStore.getState().duplicatePage(0);
    expect(bookmarks()[0]).toMatchObject({ pageIndex: 3, pageId: "p1" });

    useDocStore.getState().deletePage(0);
    expect(bookmarks()[0]).toMatchObject({ pageIndex: 2, pageId: "p1" });
  });

  it("shifts a bookmark when a page is inserted above it", () => {
    useDocStore.setState({ page: 2 });
    useDocStore.getState().addBookmark("second");
    useDocStore.setState({ page: 1 });
    useDocStore.getState().addPage();
    expect(bookmarks()[0]).toMatchObject({ pageIndex: 2, pageId: "p2" });
  });
});

describe("closing the last tab", () => {
  it("leaves an empty workspace instead of creating a blank tab", () => {
    const blank: DocumentTab = {
      id: "doc-last",
      title: "Last",
      templateId: "paper-000",
      landscape: false,
      pageCount: 1,
      pages: [page("only")],
    };
    useDocStore.setState({ tabs: [blank], activeId: blank.id, page: 1, history: {}, lastClosedTab: null });

    useDocStore.getState().closeTab(blank.id);

    const state = useDocStore.getState();
    expect(state.tabs).toHaveLength(0);
    expect(state.activeId).toBe("");
    expect(state.lastClosedTab).toBeNull();
  });

  it("keeps an annotated last tab recoverable for 15 s", () => {
    const annotated: DocumentPage = { ...page("inked"), annotations: [{ id: "a1", type: "pen" } as never] };
    const tab: DocumentTab = {
      id: "doc-inked",
      title: "Inked",
      templateId: "paper-000",
      landscape: false,
      pageCount: 1,
      pages: [annotated],
    };
    useDocStore.setState({ tabs: [tab], activeId: tab.id, page: 1, history: {}, lastClosedTab: null });

    useDocStore.getState().closeTab(tab.id);

    const state = useDocStore.getState();
    expect(state.tabs).toHaveLength(0);
    expect(state.lastClosedTab?.tab.id).toBe(tab.id);
    useDocStore.getState().undoCloseTab();
    expect(useDocStore.getState().tabs[0].id).toBe(tab.id);
  });
});

describe("page range deletion", () => {
  beforeEach(() => {
    useDocStore.setState({
      tabs: [tabWith([page("p1"), page("p2"), page("p3"), page("p4")])],
      activeId: "doc-bookmarks",
      page: 2,
      history: {},
      lastClosedTab: null,
    });
  });

  it("deletes pages after the current one in one undo step", () => {
    useDocStore.getState().addBookmark("two");
    useDocStore.getState().deletePagesAfter(1);

    const state = useDocStore.getState();
    expect(state.tabs[0].pages.map((item) => item.id)).toEqual(["p1", "p2"]);
    expect(bookmarks()[0]).toMatchObject({ pageIndex: 1, pageId: "p2" });
    expect(state.history["doc-bookmarks"].past).toHaveLength(1);
    expect(state.page).toBe(2);
  });

  it("clamps a bookmark whose trailing page was deleted", () => {
    useDocStore.setState({ page: 4 });
    useDocStore.getState().addBookmark("four");
    useDocStore.getState().deletePagesAfter(1);
    expect(bookmarks()[0]).toMatchObject({ pageIndex: 1 });
  });

  it("deletes pages before the current one in one undo step", () => {
    useDocStore.setState({ page: 3 });
    useDocStore.getState().addBookmark("three");
    useDocStore.getState().deletePagesBefore(2);

    const state = useDocStore.getState();
    expect(state.tabs[0].pages.map((item) => item.id)).toEqual(["p3", "p4"]);
    expect(bookmarks()[0]).toMatchObject({ pageIndex: 0, pageId: "p3" });
    expect(state.history["doc-bookmarks"].past).toHaveLength(1);
    expect(state.page).toBe(1);
  });

  it("does nothing on the last page or the first page", () => {
    useDocStore.setState({ page: 4 });
    useDocStore.getState().deletePagesAfter(3);
    expect(useDocStore.getState().tabs[0].pages).toHaveLength(4);

    useDocStore.setState({ page: 1 });
    useDocStore.getState().deletePagesBefore(0);
    expect(useDocStore.getState().tabs[0].pages).toHaveLength(4);
    expect(useDocStore.getState().history["doc-bookmarks"]).toBeUndefined();
  });
});

describe("page reordering", () => {
  beforeEach(() => {
    useDocStore.setState({
      tabs: [tabWith([page("p1"), page("p2"), page("p3")])],
      activeId: "doc-bookmarks",
      page: 1,
      history: {},
      lastClosedTab: null,
    });
  });

  it("moves a page with its bookmark in a single undo step", () => {
    useDocStore.getState().addBookmark("one");
    useDocStore.getState().movePage(0, 2);

    const state = useDocStore.getState();
    expect(state.tabs[0].pages.map((item) => item.id)).toEqual(["p2", "p3", "p1"]);
    expect(bookmarks()[0]).toMatchObject({ pageIndex: 2, pageId: "p1" });
    expect(state.history["doc-bookmarks"].past).toHaveLength(1);
    expect(state.page).toBe(3);

    useDocStore.getState().undo();
    expect(useDocStore.getState().tabs[0].pages.map((item) => item.id)).toEqual(["p1", "p2", "p3"]);
  });
});

describe("duplicating a tab", () => {
  it("drops the original file path so Ctrl+S cannot overwrite it", () => {
    const source: DocumentTab = { ...tabWith([page("p1")]), filePath: "C:\\docs\\original.pdf" };
    useDocStore.setState({ tabs: [source], activeId: source.id, page: 1, history: {}, lastClosedTab: null });

    useDocStore.getState().duplicateTab(source.id);

    const state = useDocStore.getState();
    const copy = state.tabs.find((tab) => tab.id === state.activeId);
    expect(copy?.title).toBe("Bookmarks copy");
    expect(copy?.filePath).toBeUndefined();
    expect(source.filePath).toBe("C:\\docs\\original.pdf");
  });

  it("drops native save targets so a duplicate cannot incrementally overwrite the original", () => {
    const source: DocumentTab = {
      ...tabWith([page("p1")]),
      filePath: "C:\\docs\\original.pdf",
      fileId: "file-7",
      pdf: {
        url: "pmpdf://file-7",
        name: "original.pdf",
        pageCount: 1,
        bookmarks: [],
        native: true,
        baseLength: 2048,
        nativePath: "C:\\docs\\original.pdf",
      },
    };
    useDocStore.setState({ tabs: [source], activeId: source.id, page: 1, history: {}, lastClosedTab: null });

    useDocStore.getState().duplicateTab(source.id);

    const state = useDocStore.getState();
    const copy = state.tabs.find((tab) => tab.id === state.activeId);
    const original = state.tabs.find((tab) => tab.id === source.id);
    expect(copy?.filePath).toBeUndefined();
    expect(copy?.fileId).toBe("file-7");
    expect(copy?.pdf?.native).toBe(true);
    expect(copy?.pdf?.nativePath).toBeUndefined();
    expect(copy?.pdf?.sourcePath).toBe("C:\\docs\\original.pdf");
    expect(copy?.pdf?.baseLength).toBeUndefined();
    expect(copy?.dirty).toBe(true);
    expect(original?.pdf?.nativePath).toBe("C:\\docs\\original.pdf");
    expect(original?.pdf?.baseLength).toBe(2048);
  });
});

describe("workspace restore", () => {
  it("accepts an empty workspace without an active tab", async () => {
    useDocStore.setState({
      tabs: [tabWith([page("p1")])],
      activeId: "doc-bookmarks",
      page: 2,
      history: {},
      lastClosedTab: null,
    });

    await expect(useDocStore.getState().restore([], "")).resolves.toBeUndefined();

    const state = useDocStore.getState();
    expect(state.tabs).toEqual([]);
    expect(state.activeId).toBe("");
    expect(state.page).toBe(1);
    expect(state.fitMode).toBeNull();
    expect(state.zoom).toBe(1);
  });

  it("starts a clean history instead of keeping undo entries for dead pages", async () => {
    const previous: DocumentTab = {
      id: "doc-previous",
      title: "Previous",
      templateId: "paper-000",
      landscape: false,
      pageCount: 1,
      pages: [page("old")],
    };
    const restored: DocumentTab = {
      id: "doc-restored",
      title: "Restored",
      templateId: "paper-000",
      landscape: false,
      pageCount: 1,
      pages: [page("fresh")],
    };
    useDocStore.setState({
      tabs: [previous],
      activeId: previous.id,
      page: 1,
      history: { [previous.id]: { past: [[page("old")]], future: [] } },
      lastClosedTab: { tab: previous, index: 0 },
    });

    await useDocStore.getState().restore([restored], restored.id);

    const state = useDocStore.getState();
    expect(state.history).toEqual({});
    expect(state.lastClosedTab).toBeNull();
    expect(state.activeId).toBe(restored.id);
    expect(state.page).toBe(1);
  });

  it("keeps annotations when a restored native PDF was moved or deleted", async () => {
    const pen: PenAnnotation = {
      id: "pen-1",
      type: "pen",
      points: [[10, 10, 0.5]],
      color: "#101114",
      thicknessMm: 1,
      opacity: 1,
      sensitivity: false,
      smoothed: false,
    };
    const stored: DocumentTab = {
      ...tabWith([
        {
          ...page("p1"),
          annotations: [pen],
          pdf: { url: "pmpdf://old", pageNumber: 1, widthMm: 210, heightMm: 297 },
        },
      ]),
      filePath: "C:\\docs\\moved.pdf",
      pdf: {
        url: "pmpdf://old",
        name: "moved.pdf",
        pageCount: 1,
        bookmarks: [],
        native: true,
        nativePath: "C:\\docs\\moved.pdf",
      },
    };
    useDocStore.setState({ tabs: [stored], activeId: stored.id, page: 1, history: {}, lastClosedTab: null });

    await useDocStore.getState().restore([stored], stored.id);

    const state = useDocStore.getState();
    const restored = state.tabs[0];
    expect(state.lastError).toBe("Could not reopen: Bookmarks");
    expect(restored.pages[0].annotations.map((annotation) => annotation.id)).toEqual(["pen-1"]);
    expect(restored.pages[0].pdf?.url).toBe("");
    expect(restored.pdf?.url).toBe("");
    expect(restored.fileId).toBeUndefined();
    await expect(exportInputFromTab(restored, "editable")).rejects.toThrow(
      "The source PDF file is missing or unavailable. Restore it before saving or exporting.",
    );
  });

  it("warns and never treats dirty bytes as an incremental base when stripping fails on restore", async () => {
    const broken = new TextEncoder().encode("%PDF-1.4\n/PDFMasterAnnotations (pm1:broken)\n");
    const invoke = vi.fn(async (command: string) => {
      if (command === "restore_native_file") {
        return {
          id: "file-side",
          path: "C:\\docs\\side.pdf",
          name: "side.pdf",
          size: 4096,
          hasSidecar: true,
        };
      }
      if (command === "read_file_raw") return broken.slice().buffer;
      throw new Error(`unexpected ${command}`);
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    useUIStore.setState({ toast: null, saving: false });
    const stored: DocumentTab = {
      ...tabWith([page("p1")]),
      filePath: "C:\\docs\\side.pdf",
      pdf: {
        url: "pmpdf://old",
        name: "side.pdf",
        pageCount: 1,
        bookmarks: [],
        native: true,
        nativePath: "C:\\docs\\side.pdf",
      },
    };
    useDocStore.setState({ tabs: [stored], activeId: stored.id, page: 1, history: {}, lastClosedTab: null });
    try {
      await useDocStore.getState().restore([stored], stored.id);

      const restored = useDocStore.getState().tabs[0];
      expect(useUIStore.getState().toast).toBe(
        "This Dipion Reader file could not be cleaned on open; annotations may appear baked in.",
      );
      expect(restored.fileId).toBe("file-side");
      expect(restored.pdf?.native).toBe(true);
      expect(restored.pdf?.nativePath).toBe("C:\\docs\\side.pdf");
      expect(restored.pdf?.baseLength).toBeUndefined();
      expect(restored.pdf?.bytes).toEqual(broken);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reopens a duplicated native tab read-only from sourcePath without setting filePath", async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === "restore_native_file") {
        return {
          id: "file-dup",
          path: "C:\\docs\\original.pdf",
          name: "original.pdf",
          size: 4096,
          hasSidecar: false,
        };
      }
      throw new Error(`unexpected ${command}`);
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    const stored: DocumentTab = {
      ...tabWith([page("p1")]),
      pdf: {
        url: "http://pmpdf.localhost/dead-id?copy=1",
        name: "original.pdf",
        pageCount: 1,
        bookmarks: [],
        native: true,
        sourcePath: "C:\\docs\\original.pdf",
      },
    };
    useDocStore.setState({ tabs: [stored], activeId: stored.id, page: 1, history: {}, lastClosedTab: null });
    try {
      await useDocStore.getState().restore([stored], stored.id);
      const restored = useDocStore.getState().tabs[0];
      expect(restored.fileId).toBe("file-dup");
      expect(restored.filePath).toBeUndefined();
      expect(restored.pdf?.nativePath).toBeUndefined();
      expect(restored.pdf?.baseLength).toBeUndefined();
      expect(restored.pdf?.sourcePath).toBe("C:\\docs\\original.pdf");
      expect(restored.pdf?.url).toContain("file-dup");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("clears a dead URL when a restored native tab has neither filePath nor sourcePath", async () => {
    const stored: DocumentTab = {
      ...tabWith([
        {
          ...page("p1"),
          pdf: { url: "http://pmpdf.localhost/dead-id?copy=1", pageNumber: 1, widthMm: 210, heightMm: 297 },
        },
      ]),
      pdf: {
        url: "http://pmpdf.localhost/dead-id?copy=1",
        name: "orphan.pdf",
        pageCount: 1,
        bookmarks: [],
        native: true,
      },
    };
    useDocStore.setState({ tabs: [stored], activeId: stored.id, page: 1, history: {}, lastClosedTab: null });

    await useDocStore.getState().restore([stored], stored.id);

    const restored = useDocStore.getState().tabs[0];
    expect(restored.pdf?.url).toBe("");
    expect(restored.pages[0].pdf?.url).toBe("");
    expect(useDocStore.getState().lastError).toBe("Could not reopen: Bookmarks");
  });
});

describe("PDF page size reconciliation", () => {
  function pdfPage(id: string, pageNumber: number): DocumentPage {
    return {
      ...page(id),
      pdf: { url: "blob:mixed", pageNumber, widthMm: 210, heightMm: 297 },
    };
  }

  it("updates every matching page silently", () => {
    const tab: DocumentTab = {
      ...tabWith([pdfPage("p1", 1), pdfPage("p2", 2), pdfPage("p3", 2)]),
      dirty: false,
    };
    useDocStore.setState({ tabs: [tab], activeId: tab.id, page: 1, history: {}, lastClosedTab: null });

    useDocStore.getState().reconcilePdfPageSize("blob:mixed", 2, 148.2, 210.1);

    const state = useDocStore.getState();
    expect(state.tabs[0].pages[0].pdf).toMatchObject({ widthMm: 210, heightMm: 297 });
    expect(state.tabs[0].pages[1].pdf).toMatchObject({ widthMm: 148.2, heightMm: 210.1 });
    expect(state.tabs[0].pages[2].pdf).toMatchObject({ widthMm: 148.2, heightMm: 210.1 });
    expect(state.tabs[0].dirty).toBe(false);
    expect(state.history[tab.id]).toBeUndefined();
  });

  it("ignores a difference of half a millimetre or less", () => {
    const tab = tabWith([pdfPage("p1", 1), pdfPage("p2", 2)]);
    useDocStore.setState({ tabs: [tab], activeId: tab.id, page: 1, history: {}, lastClosedTab: null });

    useDocStore.getState().reconcilePdfPageSize("blob:mixed", 2, 210.5, 297.5);

    expect(useDocStore.getState().tabs[0].pages[1].pdf).toMatchObject({ widthMm: 210, heightMm: 297 });
  });
});

describe("unsaved changes", () => {
  it("marks a real edit dirty and a successful save clean", () => {
    const tab = tabWith([page("p1")]);
    useDocStore.setState({ tabs: [tab], activeId: tab.id, page: 1, history: {} });

    // Renaming to the same title is not an edit.
    useDocStore.getState().renameTab(tab.id, tab.title);
    expect(useDocStore.getState().tabs[0].dirty).toBeUndefined();

    useDocStore.getState().renameTab(tab.id, "Renamed");
    expect(useDocStore.getState().tabs[0].dirty).toBe(true);

    useDocStore.getState().markSaved(tab.id);
    expect(useDocStore.getState().tabs[0].dirty).toBe(false);

    // A duplicate has no path yet, so it is unsaved even when its source is clean.
    useDocStore.getState().duplicateTab(tab.id);
    expect(useDocStore.getState().tabs[1].dirty).toBe(true);
  });
});

describe("page-delta history", () => {
  function annotationIds(pageIndex: number): string[] {
    return useDocStore.getState().tabs[0].pages[pageIndex].annotations.map((annotation) => annotation.id);
  }

  function annotated(): DocumentTab {
    return tabWith([
      { ...page("p1"), annotations: [{ id: "a1", type: "pen" } as never] },
      page("p2"),
    ]);
  }

  beforeEach(() => {
    const tab = annotated();
    useDocStore.setState({ tabs: [tab], activeId: tab.id, page: 1, history: {}, lastClosedTab: null });
  });

  it("undoes and redoes one page without snapshotting the others", () => {
    const tabId = useDocStore.getState().tabs[0].id;
    useDocStore.getState().pushPageHistory(tabId, 0);
    useDocStore.getState().updatePage(tabId, 0, { annotations: [{ id: "a2", type: "pen" } as never] });
    // A later edit on another page is a separate step and must survive the undo.
    useDocStore.getState().updatePage(tabId, 1, { annotations: [{ id: "b2", type: "pen" } as never] });

    useDocStore.getState().undo();
    expect(annotationIds(0)).toEqual(["a1"]);
    expect(annotationIds(1)).toEqual(["b2"]);

    useDocStore.getState().redo();
    expect(annotationIds(0)).toEqual(["a2"]);
    expect(annotationIds(1)).toEqual(["b2"]);
  });

  it("interleaves a page edit with a structural insert", () => {
    const tabId = useDocStore.getState().tabs[0].id;
    useDocStore.getState().pushPageHistory(tabId, 1);
    useDocStore.getState().updatePage(tabId, 1, { annotations: [{ id: "b1", type: "pen" } as never] });
    useDocStore.getState().addPage();

    const inserted = useDocStore.getState().tabs[0].pages;
    expect(inserted.map((item) => item.id)).toEqual(["p1", expect.any(String), "p2"]);
    expect(inserted[2].annotations.map((item) => item.id)).toEqual(["b1"]);

    useDocStore.getState().undo();
    expect(useDocStore.getState().tabs[0].pages).toHaveLength(2);
    expect(annotationIds(1)).toEqual(["b1"]);

    useDocStore.getState().undo();
    expect(annotationIds(1)).toEqual([]);

    useDocStore.getState().redo();
    expect(annotationIds(1)).toEqual(["b1"]);
    useDocStore.getState().redo();
    expect(useDocStore.getState().tabs[0].pages).toHaveLength(3);
  });

  it("finds a page by id after a reorder", () => {
    const tabId = useDocStore.getState().tabs[0].id;
    useDocStore.getState().pushPageHistory(tabId, 0);
    useDocStore.getState().updatePage(tabId, 0, { annotations: [{ id: "a2", type: "pen" } as never] });
    useDocStore.getState().reorderPage(0, 1);

    // The structural undo puts p1 back first, then the page undo restores its ink.
    useDocStore.getState().undo();
    useDocStore.getState().undo();
    expect(useDocStore.getState().tabs[0].pages.map((item) => item.id)).toEqual(["p1", "p2"]);
    expect(annotationIds(0)).toEqual(["a1"]);
  });
});

describe("per-tab view state", () => {
  function twoTabs() {
    const a: DocumentTab = {
      ...tabWith(Array.from({ length: 5 }, (_, i) => page(`a${i + 1}`))),
      id: "tab-a",
      title: "A",
    };
    const b: DocumentTab = {
      ...tabWith(Array.from({ length: 3 }, (_, i) => page(`b${i + 1}`))),
      id: "tab-b",
      title: "B",
    };
    useDocStore.setState({
      tabs: [a, b],
      activeId: "tab-a",
      page: 5,
      zoom: 1.75,
      fitMode: null,
      viewByTab: {},
      history: {},
      lastClosedTab: null,
    });
    return { a, b };
  }

  it("restores each tab's exact page, zoom, fit mode and scroll/pan across switches", () => {
    const { a, b } = twoTabs();
    useDocStore.getState().saveTabView(a.id, { scrollTop: 420, scrollLeft: 12, pan: { x: 3, y: 4 } });

    useDocStore.getState().setActive(b.id);
    let state = useDocStore.getState();
    expect(state.page).toBe(1);
    expect(state.zoom).toBeCloseTo(0.8);
    expect(state.fitMode).toBe("page");

    useDocStore.setState({ page: 2, zoom: 0.6, fitMode: "width" });
    useDocStore.getState().setActive(a.id);
    state = useDocStore.getState();
    expect(state.page).toBe(5);
    expect(state.zoom).toBeCloseTo(1.75);
    expect(state.fitMode).toBeNull();
    expect(state.viewByTab[a.id]).toMatchObject({ scrollTop: 420, scrollLeft: 12, pan: { x: 3, y: 4 } });

    useDocStore.getState().setActive(b.id);
    state = useDocStore.getState();
    expect(state.page).toBe(2);
    expect(state.zoom).toBeCloseTo(0.6);
    expect(state.fitMode).toBe("width");
  });

  it("clamps a restored page to the tab's page count", () => {
    const { a, b } = twoTabs();
    useDocStore.getState().saveTabView(a.id, { page: 99 });
    useDocStore.getState().setActive(b.id);
    useDocStore.getState().setActive(a.id);
    expect(useDocStore.getState().page).toBe(5);
  });

  it("cleans up the view entry when a tab closes and ignores unknown tabs", () => {
    const { a } = twoTabs();
    useDocStore.getState().saveTabView(a.id, { scrollTop: 10 });
    useDocStore.getState().saveTabView("tab-missing", { scrollTop: 10 });
    expect(useDocStore.getState().viewByTab["tab-missing"]).toBeUndefined();

    useDocStore.getState().closeTab(a.id);
    expect(useDocStore.getState().viewByTab[a.id]).toBeUndefined();
    // A late unmount flush for the closed tab must not resurrect its entry.
    useDocStore.getState().saveTabView(a.id, { scrollTop: 10 });
    expect(useDocStore.getState().viewByTab[a.id]).toBeUndefined();
  });

  it("clearTabBaseLength drops the incremental base after a full export", () => {
    const { a } = twoTabs();
    useDocStore.setState({
      tabs: useDocStore.getState().tabs.map((tab) =>
        tab.id === a.id
          ? { ...tab, pdf: { url: "", name: "a.pdf", pageCount: 5, bookmarks: [], baseLength: 12345 } }
          : tab,
      ),
    });
    useDocStore.getState().clearTabBaseLength(a.id);
    const tab = useDocStore.getState().tabs.find((item) => item.id === a.id);
    expect(tab?.pdf?.baseLength).toBeUndefined();
    // Unknown tabs and tabs without a base are untouched no-ops.
    useDocStore.getState().clearTabBaseLength("tab-missing");
    expect(useDocStore.getState().tabs.find((item) => item.id === a.id)?.pdf?.name).toBe("a.pdf");
  });
});
