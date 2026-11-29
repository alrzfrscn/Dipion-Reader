import { afterEach, describe, expect, it, vi } from "vitest";
import { nativeCloseRequestedListener, nativeForceClose, nativeOpenFileListener } from "./nativeFiles";

const file = { path: "C:\\docs\\a.pdf", name: "a.pdf", base64: "JVBERi0=" };

afterEach(() => {
  vi.unstubAllGlobals();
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
    const callbacks: ((event: { payload: typeof file }) => void)[] = [];
    const invoke = vi.fn(async () => 11);
    vi.stubGlobal("window", {
      __TAURI_INTERNALS__: {
        invoke,
        transformCallback: (next: (event: { payload: typeof file }) => void) => {
          callbacks.push(next);
          return 7;
        },
      },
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
    vi.stubGlobal("window", {
      __TAURI_INTERNALS__: {
        invoke,
        transformCallback: (next: () => void) => {
          callbacks.push(next);
          return 8;
        },
      },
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
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
    await nativeForceClose();
    expect(invoke).toHaveBeenCalledWith("force_close_window", undefined);
  });
});
