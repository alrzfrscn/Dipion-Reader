import { describe, expect, it } from "vitest";
import type { FormulaAnnotation, InkPoint, MarkerAnnotation, TextAnnotation } from "./annotationTypes";
import {
  annotationBounds,
  hitTest,
  regularPolygonPoints,
  rotateAnnotation,
  scaleAnnotation,
  scaleBoxAlong,
  subtractEraser,
} from "./annotationGeometry";

const text: TextAnnotation = {
  id: "text-1",
  type: "text",
  xMm: 20,
  yMm: 30,
  widthMm: 60,
  heightMm: 16,
  text: "Hello",
  fontFamily: "Helvetica",
  fontSizePt: 12,
  textColor: "#101114",
  bold: false,
  italic: false,
  underline: false,
  strikeOut: false,
  align: "left",
  script: "normal",
  boxFillColor: "#ffffff",
  boxFillTransparent: true,
  frameType: 0,
  frameColor: "#101114",
  lineWidthMm: 0.4,
  autoFit: false,
  rotation: 0,
  opacity: 1,
};

const formula: FormulaAnnotation = {
  id: "formula-1",
  type: "formula",
  latex: "E = mc^2",
  xMm: 100,
  yMm: 40,
  widthMm: 40,
  heightMm: 20,
  color: "#0a84ff",
  fontSizePt: 14,
  fillColor: "#ffffff",
  fillTransparent: true,
  rotation: 0,
  opacity: 1,
};

describe("box annotation geometry", () => {
  it("bounds an unrotated text box by its frame", () => {
    expect(annotationBounds(text)).toEqual({ x: 20, y: 30, width: 60, height: 16 });
  });

  it("swaps width and height when the box is rotated 90°", () => {
    const bounds = annotationBounds({ ...text, rotation: 90 });
    expect(bounds.width).toBeCloseTo(16);
    expect(bounds.height).toBeCloseTo(60);
    expect(bounds.x + bounds.width / 2).toBeCloseTo(50);
    expect(bounds.y + bounds.height / 2).toBeCloseTo(38);
  });

  it("hit-tests inside a rotated formula and misses outside it", () => {
    const rotated = { ...formula, rotation: 90 };
    expect(hitTest(rotated, [120, 60])).toBe(true);
    expect(hitTest(rotated, [140, 40])).toBe(false);
  });

  it("keeps the text point size while the box grows and stays centred", () => {
    const scaled = scaleAnnotation(text, [50, 38], 2, 2);
    expect(scaled.type).toBe("text");
    if (scaled.type !== "text") return;
    expect(scaled.widthMm).toBeCloseTo(120);
    expect(scaled.heightMm).toBeCloseTo(32);
    expect(scaled.fontSizePt).toBeCloseTo(12);
    expect(scaled.xMm + scaled.widthMm / 2).toBeCloseTo(50);
    expect(scaled.yMm + scaled.heightMm / 2).toBeCloseTo(38);
  });

  it("keeps formula type size while the box grows and stays centred", () => {
    const scaled = scaleAnnotation(formula, [120, 50], 2, 2);
    expect(scaled.type).toBe("formula");
    if (scaled.type !== "formula") return;
    expect(scaled.fontSizePt).toBeCloseTo(14);
    expect(scaled.widthMm).toBeCloseTo(80);
    expect(scaled.heightMm).toBeCloseTo(40);
    expect(scaled.xMm + scaled.widthMm / 2).toBeCloseTo(120);
    expect(scaled.yMm + scaled.heightMm / 2).toBeCloseTo(50);
  });

  it("keeps a rotated formula's point size while resizing along its own axes", () => {
    const rotated = { ...formula, rotation: 45 };
    const scaled = scaleAnnotation(rotated, [0, 0], 2, 1);
    expect(scaled.type).toBe("formula");
    if (scaled.type !== "formula") return;
    expect(scaled.fontSizePt).toBeCloseTo(14);
    expect(scaled.widthMm).toBeCloseTo(40 * Math.sqrt(2.5));
    expect(scaled.heightMm).toBeCloseTo(20 * Math.sqrt(2.5));
    expect(scaled.xMm + scaled.widthMm / 2).toBeCloseTo(240);
    expect(scaled.yMm + scaled.heightMm / 2).toBeCloseTo(50);
  });

  it("pins the opposite corner when resizing a rotated formula and respects the 12 × 8 mm floor", () => {
    const rotated = { ...formula, rotation: 45 };
    const bounds = annotationBounds(rotated);
    const grown = scaleBoxAlong(rotated, "se", [bounds.x + bounds.width * 1.5, bounds.y + bounds.height * 1.5], false);
    expect(grown.annotation.fontSizePt).toBeCloseTo(14);
    const grownBounds = annotationBounds(grown.annotation);
    expect(grownBounds.x).toBeCloseTo(bounds.x);
    expect(grownBounds.y).toBeCloseTo(bounds.y);
    expect(grownBounds.width).toBeGreaterThan(bounds.width);
    expect(grownBounds.height).toBeGreaterThan(bounds.height);

    const shrunk = scaleBoxAlong(formula, "se", [formula.xMm, formula.yMm], false);
    expect(shrunk.annotation.widthMm).toBeCloseTo(12);
    expect(shrunk.annotation.heightMm).toBeCloseTo(8);
    expect(shrunk.annotation.fontSizePt).toBeCloseTo(14);
  });

  it("keeps a 12 mm text floor and grows the height to hold wrapped lines", () => {
    const narrow = scaleAnnotation(text, [50, 38], 0.1, 1);
    if (narrow.type !== "text") return;
    expect(narrow.widthMm).toBeCloseTo(12);
    expect(narrow.fontSizePt).toBeCloseTo(12);

    const long = scaleAnnotation(
      { ...text, text: "Hello world this is a long sentence that must wrap across lines" },
      [50, 38],
      0.2,
      1,
    );
    if (long.type !== "text") return;
    expect(long.widthMm).toBeCloseTo(12);
    expect(long.fontSizePt).toBeCloseTo(12);
    expect(long.heightMm).toBeGreaterThan(16);
  });

  it("rotates text about its centre and normalises the angle", () => {
    const rotated = rotateAnnotation(text, [50, 38], 400);
    expect(rotated.type).toBe("text");
    if (rotated.type !== "text") return;
    expect(rotated.rotation).toBeCloseTo(40);
    expect(rotated.xMm + rotated.widthMm / 2).toBeCloseTo(50);
    expect(rotated.yMm + rotated.heightMm / 2).toBeCloseTo(38);
  });

  it("scales a rotated box along its own axes, not the page axes", () => {
    const rotated = { ...text, rotation: 90 };
    const scaled = scaleAnnotation(rotated, [0, 0], 2, 1);
    expect(scaled.type).toBe("text");
    if (scaled.type !== "text") return;
    // A 90° box's local width runs down the page, so page-X growth must not widen it.
    expect(scaled.widthMm).toBeCloseTo(60);
    expect(scaled.heightMm).toBeCloseTo(32);
    expect(scaled.fontSizePt).toBeCloseTo(12);
    expect(scaled.xMm + scaled.widthMm / 2).toBeCloseTo(100);
    expect(scaled.yMm + scaled.heightMm / 2).toBeCloseTo(38);
  });

  it("keeps the opposite corner pinned while resizing a rotated box", () => {
    const rotated = { ...text, rotation: 90 };
    const result = scaleBoxAlong(rotated, "se", [74, 68], false);
    const bounds = annotationBounds(result.annotation);
    expect(bounds.x).toBeCloseTo(42);
    expect(bounds.y).toBeCloseTo(8);
    expect(bounds.width).toBeCloseTo(32);
    expect(bounds.height).toBeCloseTo(60);
    expect(result.annotation.type).toBe("text");
    if (result.annotation.type !== "text") return;
    expect(result.annotation.widthMm).toBeCloseTo(60);
    expect(result.annotation.heightMm).toBeCloseTo(32);
    expect(result.annotation.fontSizePt).toBeCloseTo(12);
    // A second identical drag commits exactly the box the preview showed.
    expect(scaleBoxAlong(rotated, "se", [74, 68], false)).toEqual(result);
  });

  it("keeps the opposite corner pinned when a 180° box grows", () => {
    const rotated = { ...text, rotation: 180 };
    const result = scaleBoxAlong(rotated, "se", [140, 62], false);
    const bounds = annotationBounds(result.annotation);
    expect(bounds.x).toBeCloseTo(20);
    expect(bounds.y).toBeCloseTo(30);
    expect(bounds.width).toBeCloseTo(120);
    expect(bounds.height).toBeCloseTo(32);
  });

  it("preserves the chosen text direction through scaling", () => {
    const scaled = scaleAnnotation({ ...text, dir: "rtl" }, [50, 38], 1.5, 1);
    if (scaled.type !== "text") return;
    expect(scaled.dir).toBe("rtl");
  });

  it("keeps an auto-fit text box fixed and its target point size intact", () => {
    const scaled = scaleAnnotation(
      {
        ...text,
        autoFit: true,
        fontSizePt: 12,
        text: "Hello world this is a long sentence that must wrap across several lines inside this box",
      },
      [50, 38],
      0.5,
      0.5,
    );
    if (scaled.type !== "text") return;
    expect(scaled.widthMm).toBeCloseTo(30);
    expect(scaled.heightMm).toBeCloseTo(8);
    expect(scaled.fontSizePt).toBe(12);
  });

  it("grows an unrotated text box from its top edge and keeps font size", () => {
    const grown = scaleAnnotation(
      { ...text, text: "Hello world this is a long sentence that must wrap across several lines inside this box" },
      [50, 38],
      1,
      1,
    );
    if (grown.type !== "text") return;
    expect(grown.heightMm).toBeGreaterThan(16);
    expect(grown.xMm).toBeCloseTo(20);
    expect(grown.yMm).toBeCloseTo(30);
    expect(grown.fontSizePt).toBe(12);
  });

  it("pins the rotated top-left corner in page space while the box grows", () => {
    const corner = (box: TextAnnotation): [number, number] => {
      const angle = (box.rotation * Math.PI) / 180;
      const cx = box.xMm + box.widthMm / 2;
      const cy = box.yMm + box.heightMm / 2;
      const lx = -box.widthMm / 2;
      const ly = -box.heightMm / 2;
      return [cx + lx * Math.cos(angle) - ly * Math.sin(angle), cy + lx * Math.sin(angle) + ly * Math.cos(angle)];
    };
    const base: TextAnnotation = {
      ...text,
      xMm: 40,
      yMm: 30,
      widthMm: 24,
      heightMm: 9,
      rotation: 45,
      text: "Hello world this is a long sentence that must wrap across several lines inside this box",
    };
    const center: [number, number] = [base.xMm + base.widthMm / 2, base.yMm + base.heightMm / 2];
    const grown = scaleAnnotation(base, center, 1, 1);
    if (grown.type !== "text") return;
    expect(grown.heightMm).toBeGreaterThan(9);
    expect(grown.fontSizePt).toBe(12);
    const [beforeX, beforeY] = corner(base);
    const [afterX, afterY] = corner(grown);
    expect(afterX).toBeCloseTo(beforeX, 6);
    expect(afterY).toBeCloseTo(beforeY, 6);
  });
});

describe("regular polygon drag", () => {
  it("fits a hexagon inside the drag box", () => {
    const points = regularPolygonPoints([10, 20], [60, 70], 6);
    expect(points).toHaveLength(6);
    for (const [x, y] of points) {
      expect(x).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(x).toBeLessThanOrEqual(60 + 1e-9);
      expect(y).toBeGreaterThanOrEqual(20 - 1e-9);
      expect(y).toBeLessThanOrEqual(70 + 1e-9);
    }
    expect(new Set(points.map(([x]) => Number(x.toFixed(4)))).size).toBeGreaterThan(2);
  });
});

describe("split eraser", () => {
  const stroke: InkPoint[] = [
    [-10, 0, 0.4],
    [-5, 0, 0.5],
    [0, 0, 0.7],
    [5, 0, 0.6],
    [10, 0, 0.8],
  ];

  it("cuts exactly on the eraser perimeter and keeps surviving vertices still", () => {
    const runs = subtractEraser(stroke, [0, 0], 2);
    expect(runs).toHaveLength(2);

    // The left half keeps its untouched vertices and ends on the circle edge.
    expect(runs[0].map(([x]) => Number(x.toFixed(6)))).toEqual([-10, -5, -2]);
    expect(runs[0][1]).toEqual([-5, 0, 0.5]);
    expect(runs[0][2][0]).toBeCloseTo(-2);
    expect(runs[0][2][1]).toBeCloseTo(0);
    // Pressure is interpolated along the cut segment: 0.5 + 0.6 × (0.7 − 0.5).
    expect(runs[0][2][2]).toBeCloseTo(0.62);

    // The right half starts on the other side of the circle, also at the edge.
    expect(runs[1][0][0]).toBeCloseTo(2);
    expect(runs[1][1]).toEqual([5, 0, 0.6]);
    expect(runs[1][2]).toEqual([10, 0, 0.8]);
  });

  it("leaves a stroke that never touches the eraser unchanged", () => {
    const far: InkPoint[] = [
      [20, 0, 0.5],
      [25, 0, 0.6],
      [30, 0, 0.7],
    ];
    const runs = subtractEraser(far, [0, 0], 2);
    expect(runs).toEqual([far]);
  });

  it("removes a stroke swallowed by the eraser", () => {
    expect(subtractEraser([[-1, 0, 0.5], [1, 0, 0.5]], [0, 0], 5)).toEqual([]);
  });
});

describe("chisel marker geometry", () => {
  const marker: MarkerAnnotation = {
    id: "marker-1",
    type: "marker",
    points: [
      [10, 20, 0.5],
      [40, 20, 0.5],
    ],
    color: "#ffe14d",
    thicknessMm: 10,
    opacity: 0.6,
    tipStyle: "vertical",
  };

  it("bounds the exact upright nib, not a round pen band", () => {
    const bounds = annotationBounds(marker);
    expect(bounds.x).toBeCloseTo(10 - 1.4);
    expect(bounds.y).toBeCloseTo(20 - 5);
    expect(bounds.width).toBeCloseTo(30 + 2.8);
    expect(bounds.height).toBeCloseTo(10);

    const flat = annotationBounds({ ...marker, tipStyle: "horizontal" });
    expect(flat.y).toBeCloseTo(20 - 1.4);
    expect(flat.height).toBeCloseTo(2.8);
    expect(flat.x).toBeCloseTo(10 - 5);
  });

  it("hit-tests the tall vertical band and misses above it", () => {
    expect(hitTest(marker, [25, 24.9], 0)).toBe(true);
    expect(hitTest(marker, [25, 25.1], 0)).toBe(false);
    expect(hitTest(marker, [8.5, 20], 0)).toBe(false);
    expect(hitTest(marker, [8.7, 20], 0)).toBe(true);
  });

  it("hit-tests a single marker tap as its upright nib", () => {
    const tap = { ...marker, points: [[10, 20, 0.5]] as InkPoint[] };
    expect(hitTest(tap, [11, 24], 0)).toBe(true);
    expect(hitTest(tap, [12, 20], 0)).toBe(false);
  });
});
