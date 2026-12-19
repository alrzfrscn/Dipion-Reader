// @vitest-environment jsdom
import katex from "katex";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fitFormulaBox,
  formulaError,
  getFormulaHtml,
  latexToHtml,
  measureFormulaSize,
  preloadKatex,
} from "./formula";

const renderSpy = vi.spyOn(katex, "renderToString");

describe("formula rendering cache", () => {
  beforeEach(async () => {
    await preloadKatex();
    renderSpy.mockClear();
  });

  it("serves repeated sync renders from the bounded cache", () => {
    const first = getFormulaHtml("a_1 + b_2", true, "html");
    expect(first).not.toBeNull();
    expect(first).toContain("katex");
    expect(renderSpy).toHaveBeenCalledTimes(1);

    const second = getFormulaHtml("a_1 + b_2", true, "html");
    expect(second).toBe(first);
    expect(renderSpy).toHaveBeenCalledTimes(1);

    const asyncAgain = getFormulaHtml("a_1 + b_2", true, "html");
    expect(asyncAgain).toBe(first);
  });

  it("separates display and inline markup", async () => {
    const display = await latexToHtml("E = mc^2", true);
    const inline = await latexToHtml("E = mc^2", false);
    expect(display).toContain("katex-display");
    expect(inline).not.toContain("katex-display");
    expect(display).not.toBe(inline);
  });

  it("renders mathml without the KaTeX wrapper for isolated SVG documents", () => {
    const mathml = getFormulaHtml("\\frac{a}{b}", true, "mathml");
    expect(mathml).toContain("<math");
    expect(mathml).toContain("http://www.w3.org/1998/Math/MathML");
    expect(mathml?.trim().startsWith("<math")).toBe(true);
    expect(mathml).not.toContain("<span");
  });

  it("keeps KaTeX locked down with trust disabled and bounded expansion", () => {
    getFormulaHtml("\\href{javascript:alert(1)}{x}", true, "html");
    const options = renderSpy.mock.calls.at(-1)?.[1] as Record<string, unknown>;
    expect(options.trust).toBe(false);
    expect(options.maxExpand).toBe(1000);
    expect(options.maxSize).toBe(50);
    expect(options.throwOnError).toBe(false);
    expect(options.output).toBe("html");
  });

  it("detects syntax errors only for throwOnError validation", () => {
    expect(formulaError("\\frac{1}{", true)).not.toBeNull();
    expect(formulaError("x^2 + 1", true)).toBeNull();
    expect(formulaError("   ", true)).toBeNull();
    // The cached preview renderer never throws on invalid input.
    expect(getFormulaHtml("\\frac{1}{", true, "html")).not.toBeNull();
  });

  it("falls back to the minimum box when the DOM cannot measure", () => {
    expect(measureFormulaSize("x^2", 16, true)).toEqual({ widthMm: 12, heightMm: 8 });
    const fitted = fitFormulaBox("x^2", 16, true, [0, 0], 210, 297);
    expect(fitted.widthMm).toBeGreaterThanOrEqual(12);
    expect(fitted.heightMm).toBeGreaterThanOrEqual(8);
    expect(fitted.xMm).toBe(0);
    expect(fitted.yMm).toBe(0);
    const clamped = fitFormulaBox("x^2", 16, true, [1000, 1000], 210, 297);
    expect(clamped.xMm + clamped.widthMm).toBeLessThanOrEqual(210);
    expect(clamped.yMm + clamped.heightMm).toBeLessThanOrEqual(297);
  });
});
