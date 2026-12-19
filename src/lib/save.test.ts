import { afterEach, describe, expect, it, vi } from "vitest";
import { PDFArray, PDFDocument, PDFName } from "pdf-lib";
import { clearSaveHandle, rememberSaveHandle, saveActiveDocument, saveTabDocument } from "./save";
import { loadAndStripSidecar } from "./pdfEngine";
import type { PenAnnotation } from "./annotationTypes";
import { useDocStore } from "../stores/useDocStore";
import { useUIStore } from "../stores/useUIStore";

function tabFor(id: string, title: string) {
  return {
    id,
    title,
    templateId: "paper-000",
    landscape: false,
    pageCount: 1,
    pages: [{ id: `page-${id}`, templateId: "paper-000", rotation: 0 as const, annotations: [] }],
  };
}

async function decodedPdfContents(bytes: Uint8Array): Promise<string> {
  const pdf = await PDFDocument.load(bytes);
  const parts: string[] = [];
  for (let index = 0; index < pdf.getPageCount(); index += 1) {
    const node = pdf.getPage(index).node;
    const entry = node.Contents();
    const refs = entry instanceof PDFArray
      ? Array.from({ length: entry.size() }, (_, at) => entry.get(at))
      : node.get(PDFName.of("Contents"))
        ? [node.get(PDFName.of("Contents"))!]
        : [];
    for (const ref of refs) {
      const stream = pdf.context.lookup(ref) as unknown as { asUint8Array: () => Uint8Array };
      const raw = stream.asUint8Array();
      try {
        parts.push(
          await new Response(new Blob([new Uint8Array(raw)]).stream().pipeThrough(new DecompressionStream("deflate"))).text(),
        );
      } catch {
        parts.push(new TextDecoder().decode(raw));
      }
    }
  }
  return parts.join("\n");
}

describe("saveActiveDocument", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearSaveHandle("doc-save-test");
    clearSaveHandle("doc-save-mode");
    clearSaveHandle("doc-native");
    clearSaveHandle("doc-handle");
    clearSaveHandle("doc-flat");
    clearSaveHandle("doc-save-toast");
    clearSaveHandle("doc-native-denied");
    clearSaveHandle("doc-silent");
    clearSaveHandle("doc-silent-none");
    clearSaveHandle("doc-silent-handle");
    clearSaveHandle("doc-silent-quiet");
    clearSaveHandle("doc-queue");
    clearSaveHandle("doc-mid-title");
    clearSaveHandle("doc-mid-bookmarks");
    clearSaveHandle("doc-flat-guard");
    clearSaveHandle("doc-copy-as");
    clearSaveHandle("doc-write-abort");
    useUIStore.setState({ toast: null, saving: false });
  });

  it("writes in place through the remembered file handle", async () => {
    const writes: Uint8Array[] = [];
    const createWritable = vi.fn(async () => ({
      write: async (data: Uint8Array) => {
        writes.push(data);
      },
      close: async () => {},
    }));
    const picker = vi.fn(async () => ({ createWritable }));
    vi.stubGlobal("window", { showSaveFilePicker: picker });

    useDocStore.setState({
      activeId: "doc-save-test",
      tabs: [tabFor("doc-save-test", "Save test")],
      page: 1,
    });

    await saveActiveDocument("flattened");
    await saveActiveDocument("flattened");

    expect(picker).toHaveBeenCalledTimes(1);
    expect(createWritable).toHaveBeenCalledTimes(2);
    expect(writes).toHaveLength(2);
    expect(writes[0].byteLength).toBeGreaterThan(100);
  });

  it("keeps a separate target file for each save mode", async () => {
    const createWritable = vi.fn(async () => ({ write: async () => {}, close: async () => {} }));
    const picker = vi.fn(async () => ({ createWritable }));
    vi.stubGlobal("window", { showSaveFilePicker: picker });

    useDocStore.setState({
      activeId: "doc-save-mode",
      tabs: [tabFor("doc-save-mode", "Modes")],
      page: 1,
    });

    await saveActiveDocument("editable");
    await saveActiveDocument("flattened");
    expect(picker).toHaveBeenCalledTimes(2);

    // Each mode writes in place to its own remembered handle.
    await saveActiveDocument("editable");
    await saveActiveDocument("flattened");
    expect(picker).toHaveBeenCalledTimes(2);
    expect(createWritable).toHaveBeenCalledTimes(4);
  });

  it("overwrites the opened file in place in the desktop shell", async () => {
    const invoke = vi.fn(async (command: string, _args?: unknown, _options?: unknown) =>
      command === "pick_save_file" ? "C:\\docs\\renamed.pdf" : undefined,
    );
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    useDocStore.setState({
      activeId: "doc-native",
      tabs: [{ ...tabFor("doc-native", "Native"), filePath: "C:\\docs\\native.pdf" }],
      page: 1,
    });

    await saveActiveDocument("editable");
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(["write_file_atomic"]);
    expect(invoke.mock.calls[0][2]).toMatchObject({
      headers: { "x-file-path": encodeURIComponent("C:\\docs\\native.pdf") },
    });

    // Save As always asks, then remembers the new path for Ctrl+S.
    await saveActiveDocument("editable", true);
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      "write_file_atomic",
      "pick_save_file",
      "write_file_atomic",
    ]);
    expect(useDocStore.getState().tabs[0].filePath).toBe("C:\\docs\\renamed.pdf");
  });

  it("silent auto-save writes in place without any picker or toast", async () => {
    const invoke = vi.fn(async (command: string) => (command === "pick_save_file" ? "C:\\docs\\picked.pdf" : undefined));
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    useDocStore.setState({
      activeId: "doc-silent",
      tabs: [{ ...tabFor("doc-silent", "Silent"), filePath: "C:\\docs\\silent.pdf" }],
      page: 1,
    });

    await saveActiveDocument("editable", false, { silent: true });

    expect(invoke.mock.calls.map(([command]) => command)).toEqual(["write_file_atomic"]);
    expect(useUIStore.getState().toast).toBeNull();
  });

  it("silent auto-save stays quiet when the tab has no file to write to", async () => {
    const invoke = vi.fn(async (command: string) => (command === "pick_save_file" ? "C:\\docs\\picked.pdf" : undefined));
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    useDocStore.setState({
      activeId: "doc-silent-none",
      tabs: [tabFor("doc-silent-none", "Untitled")],
      page: 1,
    });

    await saveActiveDocument("editable", false, { silent: true });

    expect(invoke).not.toHaveBeenCalled();
    expect(useUIStore.getState().toast).toBeNull();
  });

  it("browser silent auto-save writes via the remembered handle with no picker or toast", async () => {
    const writes: Uint8Array[] = [];
    const createWritable = vi.fn(async () => ({
      write: async (data: Uint8Array) => {
        writes.push(data);
      },
      close: async () => {},
    }));
    const picker = vi.fn(async () => ({ createWritable }));
    vi.stubGlobal("window", { showSaveFilePicker: picker });
    rememberSaveHandle("doc-silent-handle", "editable", { createWritable } as unknown as Parameters<typeof rememberSaveHandle>[2]);

    useDocStore.setState({
      activeId: "doc-silent-handle",
      tabs: [tabFor("doc-silent-handle", "Silent handle")],
      page: 1,
    });

    await saveActiveDocument("editable", false, { silent: true });

    expect(picker).not.toHaveBeenCalled();
    expect(createWritable).toHaveBeenCalledTimes(1);
    expect(writes).toHaveLength(1);
    expect(useUIStore.getState().toast).toBeNull();
  });

  it("browser silent auto-save stays completely quiet without a remembered handle", async () => {
    const picker = vi.fn(async () => {
      throw new Error("picker must not open for a silent save");
    });
    vi.stubGlobal("window", { showSaveFilePicker: picker });

    useDocStore.setState({
      activeId: "doc-silent-quiet",
      tabs: [tabFor("doc-silent-quiet", "Quiet")],
      page: 1,
    });

    await saveActiveDocument("editable", false, { silent: true });

    expect(picker).not.toHaveBeenCalled();
    expect(useUIStore.getState().toast).toBeNull();
  });

  it("re-asks for a restored native path the shell no longer allows", async () => {
    const calls: string[] = [];
    let writes = 0;
    const invoke = vi.fn(async (command: string, _args?: unknown, options?: { headers?: Record<string, string> }) => {
      calls.push(command);
      if (command === "pick_save_file") return "C:\\docs\\picked.pdf";
      writes += 1;
      if (writes === 1) throw new Error("Access denied: file was not selected by the user");
      expect(options?.headers?.["x-file-path"]).toBe(encodeURIComponent("C:\\docs\\picked.pdf"));
      return undefined;
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    useDocStore.setState({
      activeId: "doc-native-denied",
      tabs: [{ ...tabFor("doc-native-denied", "Restored"), filePath: "C:\\docs\\restored.pdf" }],
      page: 1,
    });

    await saveActiveDocument("editable");

    expect(calls).toEqual(["write_file_atomic", "pick_save_file", "write_file_atomic"]);
    expect(useDocStore.getState().tabs[0].filePath).toBe("C:\\docs\\picked.pdf");
    expect(useUIStore.getState().toast).toBe("Saved Restored.pdf");
  });

  it("saves through the handle remembered when the file was opened", async () => {
    const createWritable = vi.fn(async () => ({ write: async () => {}, close: async () => {} }));
    const picker = vi.fn(async () => ({ createWritable }));
    vi.stubGlobal("window", { showSaveFilePicker: picker });
    useDocStore.setState({
      activeId: "doc-handle",
      tabs: [tabFor("doc-handle", "Handle")],
      page: 1,
    });
    rememberSaveHandle("doc-handle", "editable", { createWritable });

    await saveActiveDocument("editable");
    expect(picker).not.toHaveBeenCalled();
    expect(createWritable).toHaveBeenCalledTimes(1);
  });

  it("never writes a flattened export over the editable path", async () => {
    const paths: string[] = [];
    const invoke = vi.fn(async (command: string, _args?: unknown, options?: { headers?: Record<string, string> }) => {
      if (command === "pick_save_file") return "C:\\out\\flat.pdf";
      const encoded = options?.headers?.["x-file-path"];
      paths.push(encoded ? decodeURIComponent(encoded) : "");
      return undefined;
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    useDocStore.setState({
      activeId: "doc-flat",
      tabs: [{ ...tabFor("doc-flat", "Flat"), filePath: "C:\\docs\\editable.pdf" }],
      page: 1,
    });

    await saveActiveDocument("editable");
    await saveActiveDocument("flattened");
    // The flattened target is remembered on its own, so the second export asks nothing.
    await saveActiveDocument("flattened");

    expect(paths).toEqual(["C:\\docs\\editable.pdf", "C:\\out\\flat.pdf", "C:\\out\\flat.pdf"]);
    expect(invoke.mock.calls.filter(([command]) => command === "pick_save_file")).toHaveLength(1);
    expect(useDocStore.getState().tabs[0].filePath).toBe("C:\\docs\\editable.pdf");
  });

  it("confirms a completed save with a visible toast", async () => {
    const createWritable = vi.fn(async () => ({ write: async () => {}, close: async () => {} }));
    vi.stubGlobal("window", { showSaveFilePicker: vi.fn(async () => ({ createWritable })) });
    useDocStore.setState({
      activeId: "doc-save-toast",
      tabs: [tabFor("doc-save-toast", "Toast test")],
      page: 1,
    });
    useUIStore.setState({ toast: null, saving: false });

    await saveActiveDocument("editable");

    expect(useUIStore.getState().toast).toBe("Saved Toast test.pdf");
    expect(useUIStore.getState().saving).toBe(false);
  });

  it("reports a failed save instead of staying silent", async () => {
    useDocStore.setState({
      activeId: "doc-save-toast",
      tabs: [
        {
          ...tabFor("doc-save-toast", "Broken"),
          pages: [
            {
              id: "page-broken",
              templateId: "paper-000",
              rotation: 0 as const,
              annotations: [],
              pdf: { url: "blob:x", pageNumber: 1, widthMm: 210, heightMm: 297 },
            },
          ],
        },
      ],
      page: 1,
    });
    useUIStore.setState({ toast: null, saving: false });

    await saveActiveDocument("editable");

    expect(useUIStore.getState().toast).toMatch(/^Save failed: /);
    expect(useUIStore.getState().saving).toBe(false);
  });

  it("appends an incremental tail instead of exporting the whole PDF", async () => {
    const invoke = vi.fn(async (command: string, _args?: unknown, _options?: unknown) => {
      if (command === "save_pdf_incremental") return 4096;
      throw new Error(`unexpected ${command}`);
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    const base = tabFor("doc-incremental", "Incremental");
    useDocStore.setState({
      activeId: "doc-incremental",
      tabs: [
        {
          ...base,
          filePath: "C:\\docs\\incremental.pdf",
          fileId: "file-1",
          pages: [
            {
              id: "page-incremental",
              templateId: "paper-000",
              rotation: 0 as const,
              annotations: [],
              pdf: { url: "pmpdf://file-1", pageNumber: 1, widthMm: 210, heightMm: 297 },
            },
          ],
          pdf: {
            url: "pmpdf://file-1",
            name: "incremental.pdf",
            pageCount: 1,
            bookmarks: [],
            native: true,
            baseLength: 2048,
            nativePath: "C:\\docs\\incremental.pdf",
          },
        },
      ],
      page: 1,
    });

    await saveActiveDocument("editable");

    expect(invoke.mock.calls.map(([command]) => command)).toEqual(["save_pdf_incremental"]);
    expect(invoke.mock.calls[0][2]).toMatchObject({ headers: { "x-file-id": "file-1" } });
    expect(useUIStore.getState().toast).toBe("Saved Incremental.pdf");
  });

  it("falls back to the full export when the incremental save fails", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595.28, 841.89]);
    const source = await doc.save();
    const calls: string[] = [];
    const invoke = vi.fn(async (command: string) => {
      calls.push(command);
      if (command === "save_pdf_incremental") throw new Error("This page has its own rotation");
      return source.length;
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    const base = tabFor("doc-incremental", "Incremental");
    useDocStore.setState({
      activeId: "doc-incremental",
      tabs: [
        {
          ...base,
          filePath: "C:\\docs\\incremental.pdf",
          fileId: "file-1",
          pages: [
            {
              id: "page-incremental",
              templateId: "paper-000",
              rotation: 0 as const,
              annotations: [],
              pdf: { url: "pmpdf://file-1", pageNumber: 1, widthMm: 210, heightMm: 297 },
            },
          ],
          pdf: {
            url: "pmpdf://file-1",
            name: "incremental.pdf",
            pageCount: 1,
            bookmarks: [],
            bytes: source,
            native: true,
            baseLength: source.length,
            nativePath: "C:\\docs\\incremental.pdf",
          },
        },
      ],
      page: 1,
    });

    await saveActiveDocument("editable");

    expect(calls).toEqual(["save_pdf_incremental", "write_file_atomic"]);
    expect(useUIStore.getState().toast).toBe("Saved Incremental.pdf");
  });

  it("serializes a manual save behind an in-flight silent auto-save", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writes: Uint8Array[] = [];
    let call = 0;
    const createWritable = vi.fn(async () => {
      call += 1;
      const current = call;
      return {
        write: async (data: Uint8Array) => {
          if (current === 1) await gate;
          writes.push(data);
        },
        close: async () => {},
      };
    });
    rememberSaveHandle("doc-queue", "editable", { createWritable });
    vi.stubGlobal("window", { showSaveFilePicker: vi.fn(async () => ({ createWritable })) });
    useDocStore.setState({
      activeId: "doc-queue",
      tabs: [{ ...tabFor("doc-queue", "Queued"), dirty: true }],
      page: 1,
    });

    const silent = saveActiveDocument("editable", false, { silent: true });
    await vi.waitFor(() => expect(createWritable).toHaveBeenCalledTimes(1));
    const manual = saveActiveDocument("editable");
    await Promise.resolve();
    release();

    await expect(silent).resolves.toBe(true);
    await expect(manual).resolves.toBe(true);
    expect(createWritable).toHaveBeenCalledTimes(2);
    expect(writes).toHaveLength(2);
    expect(useDocStore.getState().tabs[0].dirty).toBe(false);
  });

  it("keeps a PDF tab dirty when the title changes during a save", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const invoke = vi.fn(async (command: string) => {
      if (command === "write_file_atomic") {
        await gate;
        return undefined;
      }
      throw new Error(`unexpected ${command}`);
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    useDocStore.setState({
      activeId: "doc-mid-title",
      tabs: [{ ...tabFor("doc-mid-title", "Before"), filePath: "C:\\docs\\mid-title.pdf", dirty: true }],
      page: 1,
    });

    const first = saveActiveDocument("editable");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    useDocStore.getState().renameTab("doc-mid-title", "After");
    release();

    await expect(first).resolves.toBe(true);
    expect(useDocStore.getState().tabs[0].title).toBe("After");
    expect(useDocStore.getState().tabs[0].dirty).toBe(true);

    await expect(saveActiveDocument("editable")).resolves.toBe(true);
    expect(useDocStore.getState().tabs[0].dirty).toBe(false);
  });

  it("keeps a PDF tab dirty when bookmarks change during a save", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const invoke = vi.fn(async (command: string) => {
      if (command === "write_file_atomic") {
        await gate;
        return undefined;
      }
      throw new Error(`unexpected ${command}`);
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    const base = tabFor("doc-mid-bookmarks", "Bookmarks");
    const bookmarks = [{ id: "bm-1", title: "Start", pageIndex: 0, depth: 0 }];
    useDocStore.setState({
      activeId: "doc-mid-bookmarks",
      tabs: [
        {
          ...base,
          filePath: "C:\\docs\\mid-bookmarks.pdf",
          dirty: true,
          pdf: {
            url: "",
            name: "mid-bookmarks.pdf",
            pageCount: 1,
            bookmarks,
            native: true,
            nativePath: "C:\\docs\\mid-bookmarks.pdf",
          },
        },
      ],
      page: 1,
    });

    const first = saveActiveDocument("editable");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    useDocStore.setState((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === "doc-mid-bookmarks" && tab.pdf
          ? { ...tab, pdf: { ...tab.pdf, bookmarks: [...tab.pdf.bookmarks, { id: "bm-2", title: "End", pageIndex: 0, depth: 0 }] } }
          : tab,
      ),
    }));
    release();

    await expect(first).resolves.toBe(true);
    expect(useDocStore.getState().tabs[0].pdf?.bookmarks).toHaveLength(2);
    expect(useDocStore.getState().tabs[0].dirty).toBe(true);

    useDocStore.setState((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === "doc-mid-bookmarks" ? { ...tab, dirty: true } : tab)),
    }));
    await expect(saveActiveDocument("editable")).resolves.toBe(true);
    expect(useDocStore.getState().tabs[0].dirty).toBe(false);
  });

  it("asks before writing a flattened export over an open editable PDF path", async () => {
    const paths: string[] = [];
    const invoke = vi.fn(async (command: string, _args?: unknown, options?: { headers?: Record<string, string> }) => {
      if (command === "pick_save_file") return "c:/DOCS/Editable.PDF";
      if (command === "write_file_atomic") {
        const encoded = options?.headers?.["x-file-path"];
        paths.push(encoded ? decodeURIComponent(encoded) : "");
        return undefined;
      }
      throw new Error(`unexpected ${command}`);
    });
    const confirm = vi.fn((_message?: string) => false);
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke }, confirm });
    useDocStore.setState({
      activeId: "doc-flat-guard",
      tabs: [{ ...tabFor("doc-flat-guard", "Guard"), filePath: "C:\\docs\\editable.pdf" }],
      page: 1,
    });

    await expect(saveTabDocument("doc-flat-guard", "flattened")).resolves.toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(String(confirm.mock.calls[0][0])).toMatch(/permanently bake/i);
    expect(paths).toEqual([]);

    confirm.mockReturnValue(true);
    await expect(saveTabDocument("doc-flat-guard", "flattened")).resolves.toBe(true);
    expect(paths).toEqual(["c:/DOCS/Editable.PDF"]);
  });

  it("syncs the new path after Save As so Ctrl+S never double-bakes or touches the original", async () => {
    const sourceDoc = await PDFDocument.create();
    sourceDoc.addPage([595.28, 841.89]).drawRectangle({ x: 20, y: 20, width: 100, height: 80 });
    const source = await sourceDoc.save();
    const originalPath = "C:\\docs\\original.pdf";
    const copyPath = "C:\\docs\\copy.pdf";
    const commands: string[] = [];
    const writes: { path: string; bytes: Uint8Array }[] = [];
    const invoke = vi.fn(async (command: string, args?: unknown, options?: { headers?: Record<string, string> }) => {
      commands.push(command);
      if (command === "pick_save_file") return copyPath;
      if (command === "read_file_raw") return source.slice().buffer;
      if (command === "write_file_atomic") {
        const path = decodeURIComponent(options?.headers?.["x-file-path"] ?? "");
        writes.push({ path, bytes: args as Uint8Array });
        return (args as Uint8Array).byteLength;
      }
      throw new Error(`unexpected ${command}`);
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    const pen: PenAnnotation = {
      id: "pen-copy",
      type: "pen",
      points: [
        [20, 40, 0.5],
        [90, 120, 0.5],
      ],
      color: "#d61f26",
      thicknessMm: 1.2,
      opacity: 1,
      sensitivity: false,
      smoothed: false,
    };
    useDocStore.setState({
      activeId: "doc-copy-as",
      tabs: [
        {
          id: "doc-copy-as",
          title: "Copy",
          templateId: "paper-000",
          landscape: false,
          pageCount: 1,
          filePath: originalPath,
          fileId: "file-1",
          dirty: true,
          pages: [
            {
              id: "page-copy",
              templateId: "paper-000",
              rotation: 0 as const,
              annotations: [],
              pdf: { url: "pmpdf://file-1", pageNumber: 1, widthMm: 210, heightMm: 297 },
            },
          ],
          pdf: {
            url: "pmpdf://file-1",
            name: "original.pdf",
            pageCount: 1,
            bookmarks: [],
            native: true,
            baseLength: source.length,
            nativePath: originalPath,
          },
        },
      ],
      page: 1,
    });

    await expect(saveActiveDocument("editable", true)).resolves.toBe(true);
    let tab = useDocStore.getState().tabs[0];
    expect(tab.filePath).toBe(copyPath);
    expect(tab.pdf?.nativePath).toBe(copyPath);
    expect(tab.pdf?.baseLength).toBeUndefined();
    expect(tab.fileId).toBe("file-1");
    expect(tab.dirty).toBe(false);
    expect(writes.map((write) => write.path)).toEqual([copyPath]);
    expect(commands).not.toContain("save_pdf_incremental");

    useDocStore.setState((state) => ({
      tabs: state.tabs.map((item) =>
        item.id === "doc-copy-as"
          ? {
              ...item,
              dirty: true,
              pages: item.pages.map((page, index) => (index === 0 ? { ...page, annotations: [pen] } : page)),
            }
          : item,
      ),
    }));
    commands.length = 0;
    await expect(saveActiveDocument("editable")).resolves.toBe(true);
    tab = useDocStore.getState().tabs[0];
    expect(tab.dirty).toBe(false);
    expect(tab.fileId).toBe("file-1");
    expect(commands).not.toContain("save_pdf_incremental");
    expect(commands).not.toContain("pick_save_file");
    expect(writes.map((write) => write.path)).toEqual([copyPath, copyPath]);

    const lastBytes = writes[writes.length - 1].bytes;
    const bakedContent = await decodedPdfContents(lastBytes);
    expect(bakedContent.match(/\/PDFMasterInk BMC/g)).toHaveLength(1);
    const loaded = await loadAndStripSidecar(lastBytes);
    expect(loaded.sidecar?.pages[0].annotations.map((annotation) => annotation.id)).toEqual(["pen-copy"]);
    expect(await decodedPdfContents(loaded.bytes)).not.toContain("/PDFMasterInk");
    expect(writes.some((write) => write.path === originalPath)).toBe(false);
  });

  it("aborts the writable when writing bytes fails", async () => {
    const abort = vi.fn(async () => {});
    const close = vi.fn(async () => {});
    const createWritable = vi.fn(async () => ({
      write: async () => {
        throw new Error("disk full");
      },
      close,
      abort,
    }));
    rememberSaveHandle("doc-write-abort", "editable", { createWritable });
    const picker = vi.fn(async () => {
      const error = new Error("cancelled");
      error.name = "AbortError";
      throw error;
    });
    vi.stubGlobal("window", { showSaveFilePicker: picker });
    useDocStore.setState({
      activeId: "doc-write-abort",
      tabs: [{ ...tabFor("doc-write-abort", "Abort"), dirty: true }],
      page: 1,
    });

    await expect(saveActiveDocument("editable")).resolves.toBe(false);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });
});
