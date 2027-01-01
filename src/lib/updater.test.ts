import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  relaunch: vi.fn(async () => undefined),
  flushDiskAutoSave: vi.fn(async () => undefined),
  flushAutosave: vi.fn(async () => undefined),
  downloadAndInstall: vi.fn(async () => undefined),
}));

vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: mocks.relaunch }));
vi.mock("@tauri-apps/plugin-updater", () => ({
  check: async () => ({
    version: "1.1.0",
    body: "notes",
    downloadAndInstall: mocks.downloadAndInstall,
  }),
}));
vi.mock("./autoSave", () => ({ flushDiskAutoSave: mocks.flushDiskAutoSave }));
vi.mock("./save", () => ({ flushAutosave: mocks.flushAutosave }));

import { useDocStore } from "../stores/useDocStore";
import { useUIStore } from "../stores/useUIStore";
import { useUpdaterStore } from "./updater";

describe("updater installUpdate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("window", {
      __TAURI_INTERNALS__: { invoke: vi.fn() },
      confirm: vi.fn(() => true),
    });
    useDocStore.setState({
      tabs: [{ id: "t1", title: "Doc", templateId: "paper-000", landscape: false, pageCount: 0, pages: [], dirty: false }],
      activeId: "t1",
    });
    useUIStore.setState({ toast: null });
    useUpdaterStore.setState({ status: "idle", version: null, notes: null, progress: null, error: null, dismissed: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("flushes disk and workspace autosaves before relaunching", async () => {
    await useUpdaterStore.getState().checkForUpdates({ silent: true });
    await useUpdaterStore.getState().installUpdate();

    expect(mocks.downloadAndInstall).toHaveBeenCalledTimes(1);
    expect(mocks.flushDiskAutoSave).toHaveBeenCalledTimes(1);
    expect(mocks.flushAutosave).toHaveBeenCalledTimes(1);
    expect(mocks.relaunch).toHaveBeenCalledTimes(1);
  });

  it("cancels relaunch when dirty tabs remain and the user declines", async () => {
    (window.confirm as ReturnType<typeof vi.fn>).mockReturnValueOnce(false);
    useDocStore.setState({
      tabs: [{ id: "t1", title: "Doc", templateId: "paper-000", landscape: false, pageCount: 0, pages: [], dirty: true }],
    });

    await useUpdaterStore.getState().checkForUpdates({ silent: true });
    await useUpdaterStore.getState().installUpdate();

    expect(mocks.flushDiskAutoSave).toHaveBeenCalledTimes(1);
    expect(mocks.flushAutosave).toHaveBeenCalledTimes(1);
    expect(mocks.relaunch).not.toHaveBeenCalled();
    expect(useUpdaterStore.getState().status).toBe("idle");
  });
});
