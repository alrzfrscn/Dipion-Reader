import { describe, expect, it } from "vitest";
import { arrowGeometry, arrowGlyph } from "./arrowGeometry";

describe("arrowGeometry", () => {
  it("returns no glyphs and the untouched shaft when both ends are None", () => {
    const geometry = arrowGeometry([0, 0], [100, 0], 0, 0, 10);
    expect(geometry.head).toBeNull();
    expect(geometry.tail).toBeNull();
    expect(geometry.start).toEqual([0, 0]);
    expect(geometry.end).toEqual([100, 0]);
  });

  it("builds open, filled, hollow and solid glyphs with distinct fill rules", () => {
    const open = arrowGlyph([100, 0], [0, 0], 3, 10);
    const filled = arrowGlyph([100, 0], [0, 0], 5, 10);
    const hollow = arrowGlyph([100, 0], [0, 0], 7, 10);
    const dot = arrowGlyph([100, 0], [0, 0], 10, 10);

    expect(open?.filled).toBe(false);
    expect(open?.path).toContain("L 100 0");
    expect(filled?.filled).toBe(true);
    expect(filled?.path).toContain("100 0");
    expect(hollow?.filled).toBe(false);
    expect(hollow?.path.split("L")).toHaveLength(4);
    expect(dot?.filled).toBe(true);
    expect(dot?.path).toContain("A 3.5 3.5");
  });

  it("trims the shaft under closed heads and keeps open chevrons touching the tip", () => {
    const filled = arrowGeometry([0, 0], [100, 0], 5, 0, 10);
    expect(filled.end[0]).toBeCloseTo(90);
    const open = arrowGeometry([0, 0], [100, 0], 3, 0, 10);
    expect(open.end[0]).toBeCloseTo(100);
    const hollow = arrowGeometry([0, 0], [100, 0], 7, 0, 10);
    expect(hollow.end[0]).toBeCloseTo(90);
    const dot = arrowGeometry([0, 0], [100, 0], 10, 0, 10);
    expect(dot.end[0]).toBeCloseTo(93);
  });

  it("trims both ends of a double-ended arrow", () => {
    const geometry = arrowGeometry([0, 0], [100, 0], 5, 7, 10);
    expect(geometry.start[0]).toBeCloseTo(10);
    expect(geometry.end[0]).toBeCloseTo(90);
    expect(geometry.head).not.toBeNull();
    expect(geometry.tail).not.toBeNull();
  });

  it("clamps glyph sizes proportionally on short arrows so the shaft never inverts", () => {
    const geometry = arrowGeometry([0, 0], [12, 0], 5, 7, 10);
    expect(geometry.head?.size).toBeCloseTo(6);
    expect(geometry.tail?.size).toBeCloseTo(6);
    expect(geometry.start[0]).toBeLessThanOrEqual(geometry.end[0]);
    expect(geometry.start[0]).toBeCloseTo(6);
    expect(geometry.end[0]).toBeCloseTo(6);
  });

  it("follows a diagonal direction", () => {
    const geometry = arrowGeometry([0, 0], [30, 40], 5, 0, 10);
    expect(geometry.head?.path).toBeTruthy();
    // Trimmed 10mm back from (30, 40) along the 3-4-5 direction.
    expect(geometry.end[0]).toBeCloseTo(24);
    expect(geometry.end[1]).toBeCloseTo(32);
  });

  it("treats undefined/unknown head codes as None", () => {
    const geometry = arrowGeometry([0, 0], [50, 0], undefined, 0, 10);
    expect(geometry.head).toBeNull();
    expect(geometry.tail).toBeNull();
  });
});
