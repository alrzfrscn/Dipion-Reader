// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FORMULA_EXPORT_PX_PER_MM, formulaRasterMetrics, latexToPng } from "./formulaRaster";
import { MAX_RASTER_SIDE, rasterizeHtml } from "./raster";

vi.mock("./raster", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./raster")>();
  return {
    ...actual,
    rasterizeHtml: vi.fn(async () => ({ dataUrl: "data:image/png;base64,AA", width: 1, height: 1 })),
  };
});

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

  it("renders native MathML with a math font stack and honours displayMode", async () => {
    await latexToPng("\\frac{a}{b}", 24, 200, 80, "#101114", true);
    const display = mocked.mock.calls[0][0] as HTMLElement;
    expect(display.innerHTML).toContain("<math");
    expect(display.innerHTML).toContain("display=\"block\"");
    expect(display.style.fontFamily).toContain("Cambria Math");
    expect(display.style.fontSize).toBe("24px");
    expect(mocked.mock.calls[0][3]).toBe(2);

    await latexToPng("\\frac{a}{b}", 24, 200, 80, "#101114", false);
    const inline = mocked.mock.calls[1][0] as HTMLElement;
    expect(inline.innerHTML).toContain("<math");
    expect(inline.innerHTML).not.toContain("display=\"block\"");
    expect(inline.innerHTML).not.toBe(display.innerHTML);
  });

  it("targets 300 DPI and caps the raster at 4096 px per side", () => {
    expect(FORMULA_EXPORT_PX_PER_MM).toBeCloseTo(300 / 25.4, 5);
    const metrics = formulaRasterMetrics(50, 20, 16);
    expect(metrics.widthPx).toBe(Math.ceil(50 * (300 / 25.4)));
    expect(metrics.heightPx).toBe(Math.ceil(20 * (300 / 25.4)));
    expect(metrics.fontSizePx).toBeCloseTo(16 * (25.4 / 72) * (300 / 25.4), 5);

    const huge = formulaRasterMetrics(2000, 100, 16);
    expect(huge.widthPx).toBeLessThanOrEqual(MAX_RASTER_SIDE);
    expect(huge.widthPx).toBe(MAX_RASTER_SIDE);
    expect(huge.heightPx).toBeLessThanOrEqual(MAX_RASTER_SIDE);
  });
});
