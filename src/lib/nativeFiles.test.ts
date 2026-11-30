import { afterEach, describe, expect, it, vi } from "vitest";
import {
  nativeCloseRequestedListener,
  nativeForceClose,
  nativeOpenFileListener,
  nativePdfUrl,
  nativeReadFile,
  nativeReleaseFile,
  nativeSaveIncremental,
  nativeWriteFile,
  pmpdfUrl,
  restoreNativeFile,
  type NativeFileMeta,
} from "./nativeFiles";

const file: NativeFileMeta = {
  id: "file-1",
  path: "C:\\docs\\a.pdf",
  name: "a.pdf",
  size: 1234,
  hasSidecar: false,
};

function shell(invoke: ReturnType<typeof vi.fn>, transformCallback?: unknown) {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke, transformCallback } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("binary file bridge", () => {
  it("reads raw bytes and never decodes Base64", async () => {
    const buffer = new Uint8Array([37, 80, 68, 70]).buffer;
    const invoke = vi.fn(async () => buffer);
    shell(invoke);

    expect(await nativeReadFile("file-1")).toEqual(new Uint8Array([37, 80, 68, 70]));
    expect(invoke).toHaveBeenCalledWith("read_file_raw", { id: "file-1" }, undefined);
  });

  it("writes raw bytes with the percent-encoded path in a header", async () => {
    const invoke = vi.fn(async () => 4);
    shell(invoke);
    const bytes = new Uint8Array([37, 80, 68, 70]);

    await nativeWriteFile("C:\\docs\\A B + 100%.pdf", bytes);

    expect(invoke).toHaveBeenCalledWith("write_file_atomic", bytes, {
      headers: { "x-file-path": encodeURIComponent("C:\\docs\\A B + 100%.pdf") },
    });
  });

  it("sends an incremental payload as raw bytes with the file id", async () => {
    const invoke = vi.fn(async () => 12);
    shell(invoke);
    const body = new Uint8Array([4, 0, 0, 0, 123]);

    expect(await nativeSaveIncremental("file-7", body)).toBe(12);
    expect(invoke).toHaveBeenCalledWith("save_pdf_incremental", body, {
      headers: { "x-file-id": "file-7" },
    });
  });

  it("re-registers and releases handles by command", async () => {
    const invoke = vi.fn(async (command: string) => (command === "restore_native_file" ? file : undefined));
    shell(invoke);

    expect(await restoreNativeFile(file.path)).toEqual(file);
    await nativeReleaseFile(file.id);
    expect(invoke).toHaveBeenCalledWith("restore_native_file", { path: file.path }, undefined);
    expect(invoke).toHaveBeenCalledWith("release_native_file", { id: file.id }, undefined);
  });

  it("uses a localhost origin on WebView2 and the scheme elsewhere", () => {
    expect(pmpdfUrl("file-1", true)).toBe("http://pmpdf.localhost/file-1");
    expect(pmpdfUrl("file-1", false)).toBe("pmpdf://localhost/file-1");
    expect(nativePdfUrl("file-1")).toMatch(/^pmpdf:\/\/localhost\/file-1$|^http:\/\/pmpdf\.localhost\/file-1$/);
  });
});

describe("nativeOpenFileListener", () => {
  it("does nothing outside the desktop shell", async () => {
    vi.stubGlobal("window", {});
    const handler = vi.fn();
    const stop = await nativeOpenFileListener(handler);
    stop();
    expect(handler).not.toHaveBeenCalled();
  });

  it("delivers a second-launch file and unlistens", async () => {
    const callbacks: ((event: { payload: NativeFileMeta }) => void)[] = [];
    const invoke = vi.fn(async () => 11);
    shell(invoke, (next: (event: { payload: NativeFileMeta }) => void) => {
      callbacks.push(next);
      return 7;
    });
    const handler = vi.fn();
    const stop = await nativeOpenFileListener(handler);
    callbacks[0]({ payload: file });
    expect(handler).toHaveBeenCalledWith(file);
    expect(invoke).toHaveBeenCalledWith("plugin:event|listen", {
      event: "pm:open-native-file",
      target: { kind: "WebviewWindow", label: "main" },
      handler: 7,
    });
    stop();
    expect(invoke).toHaveBeenCalledWith("plugin:event|unlisten", { event: "pm:open-native-file", eventId: 11 });
  });
});

describe("nativeCloseRequestedListener", () => {
  it("does nothing outside the desktop shell", async () => {
    vi.stubGlobal("window", {});
    const handler = vi.fn();
    const stop = await nativeCloseRequestedListener(handler);
    stop();
    expect(handler).not.toHaveBeenCalled();
  });

  it("delivers a close request and unlistens", async () => {
    const callbacks: (() => void)[] = [];
    const invoke = vi.fn(async () => 12);
    shell(invoke, (next: (event: { payload: NativeFileMeta }) => void) => {
      callbacks.push(() => next({ payload: file }));
      return 8;
    });
    const handler = vi.fn();
    const stop = await nativeCloseRequestedListener(handler);
    callbacks[0]();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("plugin:event|listen", {
      event: "pm:close-requested",
      target: { kind: "WebviewWindow", label: "main" },
      handler: 8,
    });
    stop();
    expect(invoke).toHaveBeenCalledWith("plugin:event|unlisten", { event: "pm:close-requested", eventId: 12 });
  });
});

describe("nativeForceClose", () => {
  it("invokes the force-close command", async () => {
    const invoke = vi.fn(async () => undefined);
    shell(invoke);
    await nativeForceClose();
    expect(invoke).toHaveBeenCalledWith("force_close_window", undefined, undefined);
  });
});
