import { describe, expect, it } from "vitest";
import {
  MIN_PINCH_DISTANCE_PX,
  PALM_REJECTION_GRACE_MS,
  canStartPinch,
  isDiscreteWheel,
  isPinchPointer,
  normalizeWheelDelta,
  ownsPointer,
  penRejectsTouch,
  pinchDistance,
  wheelZoomFactor,
} from "./canvasInput";

describe("pointer ownership (hover pen + touch pan isolation)", () => {
  it("lets an unowned gesture accept the first pointer", () => {
    expect(ownsPointer(null, 7)).toBe(true);
  });

  it("ignores a hovering stylus while a touch owns the pan", () => {
    // Touch pan owns pointer 3; every hover pen move (pointer 9) is ignored,
    // so scrollTop can never snap between finger Y and pen Y.
    expect(ownsPointer(3, 3)).toBe(true);
    expect(ownsPointer(3, 9)).toBe(false);
  });

  it("ignores a stray palm touch during an active stylus stroke", () => {
    expect(ownsPointer(9, 3)).toBe(false);
    expect(ownsPointer(9, 9)).toBe(true);
  });
});

describe("palm rejection", () => {
  it("rejects every touch while the pen is pressed", () => {
    const state = { activePenId: 9, lastPenUpAt: -Infinity };
    expect(penRejectsTouch(state, 1000, true)).toBe(true);
    expect(penRejectsTouch(state, 1000, false)).toBe(true);
  });

  it("rejects paper touches inside the grace window after pen-up", () => {
    const state = { activePenId: null, lastPenUpAt: 1000 };
    expect(penRejectsTouch(state, 1000 + PALM_REJECTION_GRACE_MS - 1, true)).toBe(true);
    // Beside the page the user may pan immediately.
    expect(penRejectsTouch(state, 1000, false)).toBe(false);
  });

  it("accepts touches once the grace window expires", () => {
    const state = { activePenId: null, lastPenUpAt: 1000 };
    expect(penRejectsTouch(state, 1000 + PALM_REJECTION_GRACE_MS, true)).toBe(false);
  });

  it("accepts touches when no pen was ever down", () => {
    expect(penRejectsTouch({ activePenId: null, lastPenUpAt: -Infinity }, 0, true)).toBe(false);
  });
});

describe("locked pinch pair", () => {
  const pair = [11, 22] as const;

  it("locks onto the two starting pointers and ignores a third touch", () => {
    expect(isPinchPointer(pair, 11)).toBe(true);
    expect(isPinchPointer(pair, 22)).toBe(true);
    expect(isPinchPointer(pair, 33)).toBe(false);
  });

  it("owns no pointers before a pinch starts", () => {
    expect(isPinchPointer(null, 11)).toBe(false);
  });

  it("requires a minimum separation so palm edges cannot pinch", () => {
    expect(canStartPinch(MIN_PINCH_DISTANCE_PX - 1)).toBe(false);
    expect(canStartPinch(MIN_PINCH_DISTANCE_PX)).toBe(true);
    expect(canStartPinch(120)).toBe(true);
  });

  it("measures separation between the locked pair", () => {
    expect(pinchDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBeCloseTo(5);
  });
});

describe("wheel vs trackpad zoom", () => {
  it("classifies mouse notches as discrete", () => {
    expect(isDiscreteWheel(100, 0)).toBe(true);
    expect(isDiscreteWheel(-50, 0)).toBe(true);
    expect(isDiscreteWheel(3, 1)).toBe(true);
    expect(isDiscreteWheel(1, 2)).toBe(true);
  });

  it("classifies fractional trackpad streams as continuous", () => {
    expect(isDiscreteWheel(4.2, 0)).toBe(false);
    expect(isDiscreteWheel(-12, 0)).toBe(false);
    expect(isDiscreteWheel(49, 0)).toBe(false);
  });

  it("normalises line and page deltas to pixels", () => {
    expect(normalizeWheelDelta(2, 1)).toBe(32);
    expect(normalizeWheelDelta(1, 2)).toBe(400);
    expect(normalizeWheelDelta(33, 0)).toBe(33);
  });

  it("zooms out for positive delta and in for negative, monotonically", () => {
    expect(wheelZoomFactor(100, 0)).toBeLessThan(1);
    expect(wheelZoomFactor(-100, 0)).toBeGreaterThan(1);
    expect(wheelZoomFactor(-200, 0)).toBeGreaterThan(wheelZoomFactor(-100, 0));
    expect(wheelZoomFactor(200, 0)).toBeLessThan(wheelZoomFactor(100, 0));
    expect(wheelZoomFactor(0, 0)).toBe(1);
  });

  it("has no gain discontinuity at the discrete/trackpad boundary", () => {
    const continuous = wheelZoomFactor(49, 0);
    const discrete = wheelZoomFactor(50, 0);
    expect(Math.abs(continuous - discrete)).toBeLessThan(0.1);
    // The lower discrete gain slightly outweighs the extra unit, so the factor
    // steps up a hair at the boundary — bounded smooth, never a 4x jump.
  });

  it("scales smoothly for small trackpad pinch deltas", () => {
    expect(wheelZoomFactor(-10, 0)).toBeCloseTo(Math.exp(10 * 0.0038), 6);
    expect(wheelZoomFactor(-4, 0)).toBeGreaterThan(1);
    expect(wheelZoomFactor(-4, 0)).toBeLessThan(wheelZoomFactor(-20, 0));
  });

  it("clamps a single huge event", () => {
    expect(wheelZoomFactor(-10000, 0)).toBeLessThanOrEqual(1.38);
    expect(wheelZoomFactor(10000, 0)).toBeGreaterThanOrEqual(0.72);
  });
});
