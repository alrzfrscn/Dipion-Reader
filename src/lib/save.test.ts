import { afterEach, describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { clearSaveHandle, rememberSaveHandle, saveActiveDocument } from "./save";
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
});
