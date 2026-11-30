// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { latexToPng } from "./formulaRaster";
import { rasterizeHtml } from "./raster";

vi.mock("./raster", () => ({
  rasterizeHtml: vi.fn(async () => ({ dataUrl: "data:image/png;base64,AA", width: 1, height: 1 })),
}));

const mocked = vi.mocked(rasterizeHtml);

describe("formula rasterisation", () => {
  beforeEach(() => mocked.mockClear());

  it("builds the wrapper with DOM APIs so a colour payload cannot inject markup", async () => {
    const payload = '"><img src=x onerror=alert(1)>';
    await latexToPng("E = mc^2", 16, 200, 80, payload);

    expect(mocked).toHaveBeenCalledTimes(1);
    const wrapper = mocked.mock.calls[0][0];
    expect(wrapper).toBeInstanceOf(HTMLElement);
    const element = wrapper as HTMLElement;
    expect(element.querySelector("img")).toBeNull();
    expect(element.outerHTML).not.toContain("onerror");
    expect(element.style.color).not.toContain(payload);
    expect(element.style.color.replace(/\s/g, "")).toBe("rgb(16,17,20)");
  });

  it("keeps a valid hex colour and a sane font size", async () => {
    await latexToPng("x", 12, 100, 40, "#0a84ff");
    const element = mocked.mock.calls[0][0] as HTMLElement;
    expect(element.style.color.replace(/\s/g, "")).toBe("rgb(10,132,255)");
    expect(element.style.fontSize).toBe("12px");
  });
});
