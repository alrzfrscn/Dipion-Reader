import { describe, expect, it } from "vitest";
import {
  computeTextLayout,
  editorHeightMm,
  fitTextBox,
  isWinAnsiText,
  measureTextWidthMm,
  MIN_FONT_PT,
  needsTextRaster,
  PT_TO_MM,
  TEXT_PADDING_MM,
  textFontFamily,
} from "./textLayout";

const base = {
  text: "Hello",
  fontFamily: "Helvetica",
  bold: false,
  fontSizePt: 12,
  autoFit: false,
  widthMm: 64,
  heightMm: 16,
};

describe("text layout", () => {
  it("wraps words to the padded box width", () => {
    const layout = computeTextLayout({ ...base, text: "one two three four five six seven", widthMm: 24 });
    expect(layout.lines.length).toBeGreaterThan(1);
    for (const line of layout.lines) expect(line.topMm).toBeGreaterThanOrEqual(0);
  });

  it("shrinks the font to fit when autoFit is on", () => {
    const text = "A very long paragraph that cannot fit on one line inside a narrow and short box at twelve points.";
    const fixed = computeTextLayout({ ...base, text, widthMm: 28, heightMm: 10, autoFit: false });
    const fitted = computeTextLayout({ ...base, text, widthMm: 28, heightMm: 10, autoFit: true });
    expect(fixed.fontSizePt).toBe(12);
    expect(fitted.fontSizePt).toBeLessThan(12);
    expect(fitted.fontSizePt).toBeGreaterThanOrEqual(MIN_FONT_PT);
    expect(fitted.lines.length * fitted.lineHeightMm).toBeLessThanOrEqual(10 - TEXT_PADDING_MM * 2 + 0.001);
  });

  it("measures Persian/Arabic glyphs and keeps marks zero-width", () => {
    const plain = measureTextWidthMm("سلام", "Helvetica", false, 12);
    const marked = measureTextWidthMm("سَلام", "Helvetica", false, 12);
    expect(plain).toBeGreaterThan(0);
    expect(marked).toBeCloseTo(plain);
  });

  it("adds Persian/Arabic fallbacks to every CSS stack", () => {
    expect(textFontFamily("Helvetica")).toMatch(/Arabic|Tahoma/);
    expect(textFontFamily("TimesRoman")).toMatch(/Naskh|Tahoma/);
    expect(textFontFamily("Courier")).toMatch(/Naskh|Tahoma/);
  });

  it("treats Persian as non-WinAnsi", () => {
    expect(isWinAnsiText("Hello")).toBe(true);
    expect(isWinAnsiText("سلام")).toBe(false);
  });

  it("restores the target point size when an auto-fit box is widened again", () => {
    const text = "A very long paragraph that cannot fit on one line inside a narrow and short box at twelve points.";
    const narrow = computeTextLayout({ ...base, text, widthMm: 28, heightMm: 10, autoFit: true });
    const wide = computeTextLayout({ ...base, text, widthMm: 180, heightMm: 60, autoFit: true });
    expect(narrow.fontSizePt).toBeLessThan(base.fontSizePt);
    expect(wide.fontSizePt).toBe(base.fontSizePt);
  });

  it("keeps a stable target size on the input object (auto-fit never mutates it)", () => {
    const input = {
      ...base,
      text: "A very long paragraph that cannot fit on one line inside a narrow and short box at twelve points.",
      widthMm: 28,
      heightMm: 10,
      autoFit: true,
    };
    computeTextLayout(input);
    expect(input.fontSizePt).toBe(12);
  });

  it("fits the box to its text using measured widths", () => {
    const fitted = fitTextBox({
      id: "t",
      type: "text",
      xMm: 0,
      yMm: 0,
      widthMm: 120,
      heightMm: 60,
      text: "Short",
      fontFamily: "Helvetica",
      fontSizePt: 12,
      textColor: "#000000",
      bold: false,
      italic: false,
      underline: false,
      strikeOut: false,
      align: "left",
      script: "normal",
      boxFillColor: "#ffffff",
      boxFillTransparent: true,
      frameType: 0,
      frameColor: "#000000",
      lineWidthMm: 0.4,
      autoFit: false,
      rotation: 0,
      opacity: 1,
    });
    expect(fitted.widthMm).toBeLessThan(120);
    expect(fitted.widthMm).toBeGreaterThanOrEqual(12);
    expect(fitted.heightMm).toBeLessThan(60);
  });

  it("rasterises non-standard fonts and non-WinAnsi text only", () => {
    expect(needsTextRaster(base)).toBe(false);
    expect(needsTextRaster({ ...base, fontFamily: "Arial" })).toBe(true);
    expect(needsTextRaster({ ...base, fontFamily: "Segoe UI" })).toBe(true);
    expect(needsTextRaster({ ...base, text: "سلام" })).toBe(true);
  });

  it("grows the editor height beyond the stored box when text overflows", () => {
    const overflow = editorHeightMm({
      type: "text",
      id: "t",
      xMm: 0,
      yMm: 0,
      widthMm: 64,
      heightMm: 8,
      text: "a\nb\nc",
      fontFamily: "Helvetica",
      fontSizePt: 12,
      textColor: "#000000",
      bold: false,
      italic: false,
      underline: false,
      strikeOut: false,
      align: "left",
      script: "normal",
      boxFillColor: "#ffffff",
      boxFillTransparent: true,
      frameType: 0,
      frameColor: "#000000",
      lineWidthMm: 0.4,
      autoFit: false,
      rotation: 0,
      opacity: 1,
    });
    expect(overflow).toBeGreaterThan(8);
    expect(overflow).toBeGreaterThanOrEqual(3 * 12 * 1.25 * PT_TO_MM);
  });

  it("breaks a very long single word cleanly across lines", () => {
    const longWord = "x".repeat(2000);
    const layout = computeTextLayout({ ...base, text: longWord, widthMm: 24 });
    expect(layout.lines.length).toBeGreaterThan(20);
    expect(layout.lines.map((line) => line.text).join("")).toBe(longWord);
  });
});
