import { describe, expect, it } from "vitest";
import { measureRows, rowAt, visibleRows } from "./pageLayout";

const sizeOf = (index: number) => ({ width: 100 + index * 10, height: 200 + index * 20 });

describe("row measurement", () => {
  it("stacks rows with a gap between them", () => {
    const layout = measureRows([[0], [1, 2]], sizeOf, 20);
    expect(layout.tops).toEqual([0, 220]);
    expect(layout.heights).toEqual([200, 240]);
    expect(layout.widths).toEqual([100, 250]);
    expect(layout.totalHeight).toBe(460);
    expect(layout.maxWidth).toBe(250);
  });

  it("handles an empty document", () => {
    expect(measureRows([], sizeOf, 20)).toEqual({
      tops: [],
      heights: [],
      widths: [],
      totalHeight: 0,
      maxWidth: 0,
    });
  });
});

describe("row lookup", () => {
  const tops = [0, 220, 480];
  const heights = [200, 240, 200];

  it("finds the row containing a point", () => {
    expect(rowAt(tops, heights, 50)).toBe(0);
    expect(rowAt(tops, heights, 300)).toBe(1);
    expect(rowAt(tops, heights, 700)).toBe(2);
  });

  it("resolves gaps to the nearer row centre", () => {
    expect(rowAt(tops, heights, 205)).toBe(0);
    expect(rowAt(tops, heights, 225)).toBe(1);
  });

  it("returns -1 for no rows", () => {
    expect(rowAt([], [], 10)).toBe(-1);
  });
});

describe("visible row window", () => {
  const tops = Array.from({ length: 10 }, (_, index) => index * 110);
  const heights = Array.from({ length: 10 }, () => 100);

  it("includes overscan above and below the viewport", () => {
    expect(visibleRows(tops, heights, 250, 300, 100)).toEqual({ start: 1, end: 5 });
  });

  it("keeps the first and last rows reachable", () => {
    expect(visibleRows(tops, heights, 0, 100, 0)).toEqual({ start: 0, end: 0 });
    expect(visibleRows(tops, heights, 1000, 100, 0)).toEqual({ start: 9, end: 9 });
  });

  it("returns an empty window when nothing intersects", () => {
    expect(visibleRows(tops, heights, -5000, 100, 0)).toEqual({ start: 0, end: -1 });
    expect(visibleRows([], [], 0, 100, 100)).toEqual({ start: 0, end: -1 });
  });
});
