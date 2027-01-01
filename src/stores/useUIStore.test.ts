// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocStore } from "./useDocStore";
import { requestPdfPassword, useUIStore } from "./useUIStore";

const openings = () => useUIStore.getState().openings;

describe("document opening lifecycle", () => {
  beforeEach(() => {
    useUIStore.setState({ openings: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("ref-counts concurrent openings and updates the stage of one", () => {
    const first = useUIStore.getState().beginOpening("a.pdf", "Reading file…");
    const second = useUIStore.getState().beginOpening("b.pdf", "Loading document…");
    expect(openings().map((entry) => entry.name)).toEqual(["a.pdf", "b.pdf"]);

    useUIStore.getState().updateOpening(first, "Indexing pages…");
    expect(openings()[0].stage).toBe("Indexing pages…");
    expect(openings()[1].stage).toBe("Loading document…");

    useUIStore.getState().endOpening(first);
    expect(openings().map((entry) => entry.id)).toEqual([second]);
    useUIStore.getState().endOpening(second);
    expect(openings()).toEqual([]);
  });

  it("clears the opening when reading a file fails", async () => {
    const file = { name: "broken.pdf", arrayBuffer: () => Promise.reject(new Error("denied")) } as unknown as File;
    await expect(useDocStore.getState().openPdfFile(file)).rejects.toThrow("denied");
    expect(openings()).toEqual([]);
  });

  it("clears the opening and records the error when fetching a URL fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    await useDocStore.getState().openPdfUrl("https://example.test/doc.pdf", "doc.pdf");
    expect(useDocStore.getState().lastError).toContain("offline");
    expect(openings()).toEqual([]);
  });
});

describe("requestPdfPassword", () => {
  beforeEach(() => {
    useUIStore.setState({ passwordPrompt: null });
  });

  it("resolves submitted password and clears the prompt", async () => {
    const promise = requestPdfPassword("secret.pdf", false);
    const prompt = useUIStore.getState().passwordPrompt;
    expect(prompt).toMatchObject({ fileName: "secret.pdf", incorrect: false });
    prompt!.submit("hunter2");
    await expect(promise).resolves.toBe("hunter2");
    expect(useUIStore.getState().passwordPrompt).toBeNull();
  });

  it("supports wrong-password retry state and clean cancel", async () => {
    const retry = requestPdfPassword("secret.pdf", true);
    const prompt = useUIStore.getState().passwordPrompt;
    expect(prompt?.incorrect).toBe(true);
    prompt!.cancel();
    await expect(retry).resolves.toBeNull();
    expect(useUIStore.getState().passwordPrompt).toBeNull();
  });
});
