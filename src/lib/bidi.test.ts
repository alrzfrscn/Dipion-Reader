import { describe, expect, it } from "vitest";
import { isPredominantlyRtl, resolveLineAlign, resolveParagraphDir, resolveTextDir, splitParagraphs } from "./bidi";

describe("bidi direction", () => {
  it("detects Persian and Arabic prose", () => {
    expect(isPredominantlyRtl("سلام دنیا")).toBe(true);
    expect(isPredominantlyRtl("Hello world")).toBe(false);
  });

  it("ignores inline code when weighing scripts", () => {
    expect(isPredominantlyRtl("سلام `someLongIdentifier` دنیا")).toBe(true);
  });

  it("falls back to the first strong character on a tie", () => {
    expect(isPredominantlyRtl("سا hi")).toBe(true);
    expect(isPredominantlyRtl("hi سا")).toBe(false);
  });

  it("honours an explicit direction override", () => {
    expect(resolveTextDir("ltr", "سلام")).toBe("ltr");
    expect(resolveTextDir("rtl", "Hello")).toBe("rtl");
    expect(resolveTextDir("auto", "سلام")).toBe("rtl");
    expect(resolveTextDir(undefined, "Hello")).toBe("ltr");
  });

  it("resolves auto direction independently for each paragraph", () => {
    expect(resolveParagraphDir("auto", "سلام دنیا")).toBe("rtl");
    expect(resolveParagraphDir("auto", "Hello world")).toBe("ltr");
    expect(resolveParagraphDir(undefined, "سلام")).toBe("rtl");
    expect(resolveParagraphDir("ltr", "سلام")).toBe("ltr");
    expect(resolveParagraphDir("rtl", "Hello")).toBe("rtl");
    expect(splitParagraphs("Hello\r\nسلام\nmix")).toEqual(["Hello", "سلام", "mix"]);
  });

  it("uses natural alignment for RTL prose in auto mode", () => {
    expect(resolveLineAlign("left", "auto", "rtl")).toBe("right");
    expect(resolveLineAlign("left", undefined, "rtl")).toBe("right");
    expect(resolveLineAlign("left", "auto", "ltr")).toBe("left");
    expect(resolveLineAlign("center", "auto", "rtl")).toBe("center");
    expect(resolveLineAlign("left", "rtl", "rtl")).toBe("left");
  });
});
