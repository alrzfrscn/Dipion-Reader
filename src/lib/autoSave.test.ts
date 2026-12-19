// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushDiskAutoSave, useDiskAutoSave } from "./autoSave";
import { clearSaveHandle, isSilentSavePaused, saveActiveDocument } from "./save";
import { usePrefsStore } from "./prefs";
import { useDocStore } from "../stores/useDocStore";
import { useUIStore } from "../stores/useUIStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function AutoSaveHarness() {
  useDiskAutoSave();
  return null;
}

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

interface NativeInvoke {
  (command: string, args?: unknown, options?: unknown): Promise<unknown>;
}

function installNativeInvoke(invoke: NativeInvoke): void {
  (window as unknown as { __TAURI_INTERNALS__?: { invoke: NativeInvoke } }).__TAURI_INTERNALS__ = { invoke };
}

describe("useDiskAutoSave", () => {
  let root: Root | null = null;
  let host: HTMLElement | null = null;

  afterEach(() => {
    vi.useRealTimers();
    if (root) act(() => root?.unmount());
    root = null;
    host?.remove();
    host = null;
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    usePrefsStore.getState().set({ autoSave: false });
    useDocStore.setState({ tabs: [], activeId: "", page: 1 });
    useUIStore.setState({ toast: null, saving: false });
    clearSaveHandle("doc-auto-retry");
    clearSaveHandle("doc-auto-paused");
    clearSaveHandle("doc-auto-flush");
  });

  async function mount(): Promise<void> {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(createElement(AutoSaveHarness));
    });
  }

  it("retries a silent auto-save when an edit lands while it is writing", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let writes = 0;
    const invoke = vi.fn(async (command: string) => {
      if (command === "write_file_atomic") {
        writes += 1;
        if (writes === 1) await gate;
        return undefined;
      }
      throw new Error(`unexpected ${command}`);
    });
    installNativeInvoke(invoke);
    usePrefsStore.getState().set({ autoSave: true });
    useDocStore.setState({
      activeId: "doc-auto-retry",
      tabs: [{ ...tabFor("doc-auto-retry", "Auto"), filePath: "C:\\docs\\auto.pdf", dirty: true }],
      page: 1,
    });
    await mount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(useDocStore.getState().tabs[0].dirty).toBe(true);

    act(() => {
      useDocStore.getState().renameTab("doc-auto-retry", "Auto edited");
    });
    await act(async () => {
      release();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(useDocStore.getState().tabs[0].dirty).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(useDocStore.getState().tabs[0].title).toBe("Auto edited");
    expect(useDocStore.getState().tabs[0].dirty).toBe(false);
  });

  it("pauses after an access-denied silent save and resumes after a manual save", async () => {
    vi.useFakeTimers();
    let writeCalls = 0;
    const invoke = vi.fn(async (command: string) => {
      if (command !== "write_file_atomic") throw new Error(`unexpected ${command}`);
      writeCalls += 1;
      if (writeCalls === 1) throw new Error("Access denied: target is not allowed");
      return undefined;
    });
    installNativeInvoke(invoke);
    usePrefsStore.getState().set({ autoSave: true });
    useDocStore.setState({
      activeId: "doc-auto-paused",
      tabs: [{ ...tabFor("doc-auto-paused", "Paused"), filePath: "C:\\docs\\paused.pdf", dirty: true }],
      page: 1,
    });
    await mount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(isSilentSavePaused("doc-auto-paused")).toBe(true);
    expect(useDocStore.getState().tabs[0].dirty).toBe(true);

    await act(async () => {
      await saveActiveDocument("editable");
    });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(isSilentSavePaused("doc-auto-paused")).toBe(false);
    expect(useDocStore.getState().tabs[0].dirty).toBe(false);

    act(() => {
      useDocStore.getState().renameTab("doc-auto-paused", "Paused again");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(useDocStore.getState().tabs[0].dirty).toBe(false);
  });

  it("flushes a pending silent save immediately", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn(async (command: string) => {
      if (command !== "write_file_atomic") throw new Error(`unexpected ${command}`);
      return undefined;
    });
    installNativeInvoke(invoke);
    usePrefsStore.getState().set({ autoSave: true });
    useDocStore.setState({
      activeId: "doc-auto-flush",
      tabs: [{ ...tabFor("doc-auto-flush", "Flush"), filePath: "C:\\docs\\flush.pdf", dirty: true }],
      page: 1,
    });
    await mount();

    await act(async () => {
      await flushDiskAutoSave();
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(useDocStore.getState().tabs[0].dirty).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
