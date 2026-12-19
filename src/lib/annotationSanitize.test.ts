import { describe, expect, it } from "vitest";
import { sanitizeAnnotation } from "./annotationSanitize";

function pen(points: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "pen-1",
    type: "pen",
    points,
    color: "#101114",
    thicknessMm: 1,
    opacity: 1,
    sensitivity: true,
    smoothed: false,
    ...extra,
  };
}

function boxed(type: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: `${type}-1`,
    type,
    xMm: 10,
    yMm: 10,
    widthMm: 50,
    heightMm: 20,
    rotation: 0,
    opacity: 1,
    ...extra,
  };
}

describe("sanitizeAnnotation caps", () => {
  it("rejects oversized ink point lists and huge thickness", () => {
    const huge = Array.from({ length: 20_001 }, () => [0, 0, 0.5]);
    expect(sanitizeAnnotation(pen(huge))).toBeNull();
    expect(sanitizeAnnotation(pen([], extra0()))).toBeNull();
    expect(sanitizeAnnotation(pen([[0, 0, 0.5]], { thicknessMm: 500 }))).toBeNull();
    expect(sanitizeAnnotation(pen([[0, 0, 0.5]], { thicknessMm: 0 }))).toBeNull();
  });

  it("clamps pressure and opacity instead of rejecting them", () => {
    const kept = sanitizeAnnotation(pen([[0, 0, 2], [1, 1, -1]], { opacity: 4 }));
    expect(kept?.opacity).toBe(0 + 1);
    if (kept?.type === "pen") expect(kept.points).toEqual([[0, 0, 1], [1, 1, 0]]);
  });

  it("rejects out-of-range coordinates, boxes and fonts", () => {
    expect(sanitizeAnnotation(pen([[20_000, 0, 0.5]]))).toBeNull();
    expect(sanitizeAnnotation(boxed("text", { text: "hi", fontSizePt: 12, widthMm: -5 }))).toBeNull();
    expect(sanitizeAnnotation(boxed("text", { text: "hi", fontSizePt: 12, heightMm: 5000 }))).toBeNull();
    expect(sanitizeAnnotation(boxed("text", { text: "hi", fontSizePt: 5000 }))).toBeNull();
    expect(sanitizeAnnotation(boxed("formula", { latex: "x", fontSizePt: 12, widthMm: 0 }))).toBeNull();
    expect(sanitizeAnnotation(boxed("stamp", { stampId: "s", widthMm: 3000 }))).toBeNull();
    expect(sanitizeAnnotation(boxed("stamp", { stampId: "s", xMm: 99_999 }))).toBeNull();
  });

  it("rejects oversized text and latex, keeps in-cap values", () => {
    expect(sanitizeAnnotation(boxed("text", { text: "x".repeat(50_001), fontSizePt: 12 }))).toBeNull();
    expect(sanitizeAnnotation(boxed("formula", { latex: "x".repeat(10_001), fontSizePt: 12 }))).toBeNull();
    expect(sanitizeAnnotation(boxed("text", { text: "ok", fontSizePt: 12 }))).not.toBeNull();
    expect(sanitizeAnnotation(boxed("formula", { latex: "x^2", fontSizePt: 12 }))).not.toBeNull();
  });

  it("keeps only valid text direction and boolean auto-fit values", () => {
    const rtl = sanitizeAnnotation(boxed("text", { text: "سلام", fontSizePt: 12, dir: "rtl", autoFit: true }));
    expect(rtl?.type === "text" && rtl.dir).toBe("rtl");
    expect(rtl?.type === "text" && rtl.autoFit).toBe(true);
    const bogus = sanitizeAnnotation(boxed("text", { text: "hi", fontSizePt: 12, dir: "rtl;evil", autoFit: "yes" }));
    expect(bogus?.type === "text" && bogus.dir).toBeUndefined();
    expect(bogus?.type === "text" && bogus.autoFit).toBe(false);
  });

  it("preserves valid font identities and sanitizes text style fields", () => {
    const segoe = sanitizeAnnotation(
      boxed("text", { text: "hi", fontSizePt: 12, fontFamily: "Segoe UI", script: "super", align: "center", frameType: 3 }),
    );
    expect(segoe?.type === "text" && segoe.fontFamily).toBe("Segoe UI");
    expect(segoe?.type === "text" && segoe.script).toBe("super");
    expect(segoe?.type === "text" && segoe.align).toBe("center");
    expect(segoe?.type === "text" && segoe.frameType).toBe(3);

    const bogus = sanitizeAnnotation(
      boxed("text", {
        text: "hi",
        fontSizePt: 12,
        fontFamily: "Evil; font",
        script: "bogus",
        align: "justify",
        frameType: 9,
        bold: "yes",
        lineWidthMm: -3,
      }),
    );
    expect(bogus?.type === "text" && bogus.fontFamily).toBe("Helvetica");
    expect(bogus?.type === "text" && bogus.script).toBe("normal");
    expect(bogus?.type === "text" && bogus.align).toBe("left");
    expect(bogus?.type === "text" && bogus.frameType).toBe(0);
    expect(bogus?.type === "text" && bogus.bold).toBe(false);
    expect(bogus?.type === "text" && bogus.lineWidthMm).toBe(0.4);
  });

  it("validates formula displayMode and defaults legacy formulas to display", () => {
    const legacy = sanitizeAnnotation(boxed("formula", { latex: "x^2", fontSizePt: 12 }));
    expect(legacy?.type === "formula" && legacy.displayMode).toBe(true);

    const inline = sanitizeAnnotation(boxed("formula", { latex: "x^2", fontSizePt: 12, displayMode: false }));
    expect(inline?.type === "formula" && inline.displayMode).toBe(false);

    const display = sanitizeAnnotation(boxed("formula", { latex: "x^2", fontSizePt: 12, displayMode: true }));
    expect(display?.type === "formula" && display.displayMode).toBe(true);

    const truthy = sanitizeAnnotation(boxed("formula", { latex: "x^2", fontSizePt: 12, displayMode: "yes" }));
    expect(truthy?.type === "formula" && truthy.displayMode).toBe(true);
  });

  it("rejects shapes with too many points or an out-of-range line width", () => {
    const shape = {
      id: "shape-1",
      type: "shape",
      shapeType: "polygon",
      start: [0, 0],
      end: [10, 10],
      points: Array.from({ length: 5_001 }, () => [0, 0]),
      strokeColor: "#101114",
      fillColor: null,
      lineWidthMm: 1,
      lineStyle: "solid",
      opacity: 1,
    };
    expect(sanitizeAnnotation(shape)).toBeNull();
    expect(sanitizeAnnotation({ ...shape, points: [[0, 0]], lineWidthMm: 999 })).toBeNull();
    expect(sanitizeAnnotation({ ...shape, points: [[0, 0]] })).not.toBeNull();
  });
});

function extra0(): Record<string, unknown> {
  return {};
}
