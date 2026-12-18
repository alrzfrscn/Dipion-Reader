import { describe, expect, it } from "vitest";
import { TEXT_FONT_IDS, isStandardPdfFont, normalizeTextFont, textFontFamily } from "./textFonts";

describe("text font registry", () => {
  it("keeps every supported identity and only the base-14 families are vector-exportable", () => {
    for (const id of [
      "Helvetica",
      "Arial",
      "Segoe UI",
      "Tahoma",
      "Verdana",
      "TimesRoman",
      "Times New Roman",
      "Georgia",
      "Courier",
      "Courier New",
    ]) {
      expect(TEXT_FONT_IDS).toContain(id);
      expect(normalizeTextFont(id)).toBe(id);
    }
    expect(isStandardPdfFont("Helvetica")).toBe(true);
    expect(isStandardPdfFont("TimesRoman")).toBe(true);
    expect(isStandardPdfFont("Courier")).toBe(true);
    expect(isStandardPdfFont("Arial")).toBe(false);
    expect(isStandardPdfFont("Times New Roman")).toBe(false);
    expect(isStandardPdfFont("Courier New")).toBe(false);
    expect(isStandardPdfFont("Segoe UI")).toBe(false);
  });

  it("normalizes case-insensitively and falls back to Helvetica for unknown names", () => {
    expect(normalizeTextFont("segoe ui")).toBe("Segoe UI");
    expect(normalizeTextFont("GEORGIA")).toBe("Georgia");
    expect(normalizeTextFont("Comic Sans MS")).toBe("Helvetica");
    expect(normalizeTextFont("")).toBe("Helvetica");
    expect(normalizeTextFont(undefined)).toBe("Helvetica");
  });

  it("keeps Persian/Arabic fallbacks in every CSS stack", () => {
    const arial = textFontFamily("Arial");
    expect(arial.startsWith("Arial")).toBe(true);
    expect(arial).toMatch(/Tahoma/);
    expect(arial).toMatch(/Arabic/);
    expect(textFontFamily("Tahoma").startsWith("Tahoma")).toBe(true);
  });
});
