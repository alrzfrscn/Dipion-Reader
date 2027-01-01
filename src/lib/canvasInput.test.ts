import { describe, expect, it } from "vitest";
import {
  MIN_PINCH_DISTANCE_PX,
  PALM_REJECTION_GRACE_MS,
  canStartPinch,
  clientToPageMm,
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
    expect(isDiscreteWheel(-100, 0)).toBe(true);
    expect(isDiscreteWheel(80, 0)).toBe(true);
    expect(isDiscreteWheel(120, 0)).toBe(true);
    expect(isDiscreteWheel(3, 1)).toBe(true);
    expect(isDiscreteWheel(1, 2)).toBe(true);
  });

  it("classifies fractional trackpad streams as continuous", () => {
    expect(isDiscreteWheel(4.2, 0)).toBe(false);
    expect(isDiscreteWheel(-12, 0)).toBe(false);
    expect(isDiscreteWheel(49, 0)).toBe(false);
    expect(isDiscreteWheel(60, 0)).toBe(false);
    expect(isDiscreteWheel(79, 0)).toBe(false);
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

  it("applies the discrete mouse-notch gain (~25% per 100px notch)", () => {
    expect(wheelZoomFactor(-100, 0)).toBeCloseTo(Math.exp(100 * 0.0022), 6);
  });

  it("scales smoothly for small trackpad pinch deltas", () => {
    expect(wheelZoomFactor(-10, 0)).toBeCloseTo(Math.exp(10 * 0.0115), 6);
    expect(wheelZoomFactor(-4, 0)).toBeGreaterThan(1);
    expect(wheelZoomFactor(-4, 0)).toBeLessThan(wheelZoomFactor(-20, 0));
  });

  it("is monotonic across a typical trackpad pinch stream", () => {
    let previous = 0;
    for (let delta = -1; delta >= -30; delta -= 1) {
      const factor = wheelZoomFactor(delta, 0);
      expect(factor).toBeGreaterThanOrEqual(previous);
      previous = factor;
    }
    expect(wheelZoomFactor(-20, 0)).toBeGreaterThan(wheelZoomFactor(-1, 0));
  });

  it("clamps a single huge event", () => {
    expect(wheelZoomFactor(-10000, 0)).toBeLessThanOrEqual(1.38);
    expect(wheelZoomFactor(10000, 0)).toBeGreaterThanOrEqual(0.72);
  });
});

describe("clientToPageMm (zoom/offset/rotation invariant)", () => {
  const PX_PER_MM = 96 / 25.4;
  const A4_W = 210;
  const A4_H = 297;
  const zooms = [0.33, 0.5, 0.67, 0.8, 1.0, 1.5, 2.0];

  it("maps pointer coordinates accurately across all zoom levels", () => {
    for (const zoom of zooms) {
      const rect = {
        left: 240,
        top: 90,
        width: A4_W * PX_PER_MM * zoom,
        height: A4_H * PX_PER_MM * zoom,
      };
      // Known point at (105 mm, 148.5 mm) — exact page centre.
      const targetX = 105;
      const targetY = 148.5;
      const clientX = rect.left + targetX * PX_PER_MM * zoom;
      const clientY = rect.top + targetY * PX_PER_MM * zoom;
      const [x, y] = clientToPageMm(clientX, clientY, rect, A4_W, A4_H, 0);
      expect(x).toBeCloseTo(targetX, 6);
      expect(y).toBeCloseTo(targetY, 6);
    }
  });

  it("preserves a 100 mm measurement span at every zoom level", () => {
    for (const zoom of zooms) {
      const rect = {
        left: 180,
        top: 64,
        width: A4_W * PX_PER_MM * zoom,
        height: A4_H * PX_PER_MM * zoom,
      };
      const p1 = clientToPageMm(rect.left + 20 * PX_PER_MM * zoom, rect.top + 500 - rect.top, rect, A4_W, A4_H, 0);
      const p2 = clientToPageMm(rect.left + 120 * PX_PER_MM * zoom, rect.top + 500 - rect.top, rect, A4_W, A4_H, 0);
      expect(Math.hypot(p2[0] - p1[0], p2[1] - p1[1])).toBeCloseTo(100, 6);
    }
  });

  it("handles non-zero continuous scroll offsets and two-page side-by-side offsets", () => {
    const zoom = 0.67;
    const width = A4_W * PX_PER_MM * zoom;
    const height = A4_H * PX_PER_MM * zoom;
    // Continuous scrolled page positioned partially above the viewport (negative top).
    const continuousRect = { left: 312, top: -640, width, height };
    const [cx, cy] = clientToPageMm(
      continuousRect.left + 75 * PX_PER_MM * zoom,
      continuousRect.top + 220 * PX_PER_MM * zoom,
      continuousRect,
      A4_W,
      A4_H,
      0,
    );
    expect(cx).toBeCloseTo(75, 6);
    expect(cy).toBeCloseTo(220, 6);

    // Two-page mode: right page offset by left page width + 20px gap.
    const rightPageRect = { left: 100 + width + 20, top: 48, width, height };
    const [rx, ry] = clientToPageMm(
      rightPageRect.left + 180 * PX_PER_MM * zoom,
      rightPageRect.top + 40 * PX_PER_MM * zoom,
      rightPageRect,
      A4_W,
      A4_H,
      0,
    );
    expect(rx).toBeCloseTo(180, 6);
    expect(ry).toBeCloseTo(40, 6);
  });

  it("maps rotated pages (0, 90, 180, 270 and unnormalised angles) back to unrotated mm", () => {
    const zoom = 0.67;
    const s = PX_PER_MM * zoom;
    const left = 120;
    const top = 80;
    const testPoints: [number, number][] = [
      [0, 0],
      [A4_W, 0],
      [0, A4_H],
      [A4_W, A4_H],
      [35, 190],
    ];

    for (const [px, py] of testPoints) {
      // 0° (and 360°)
      const rect0 = { left, top, width: A4_W * s, height: A4_H * s };
      expect(clientToPageMm(left + px * s, top + py * s, rect0, A4_W, A4_H, 0)).toEqual([
        expect.closeTo(px, 6),
        expect.closeTo(py, 6),
      ]);
      expect(clientToPageMm(left + px * s, top + py * s, rect0, A4_W, A4_H, 360)).toEqual([
        expect.closeTo(px, 6),
        expect.closeTo(py, 6),
      ]);

      // 90° CW: translate(H*s, 0) scale(s) rotate(90deg) => (H*s - py*s, px*s)
      const rect90 = { left, top, width: A4_H * s, height: A4_W * s };
      const [x90, y90] = clientToPageMm(left + (A4_H - py) * s, top + px * s, rect90, A4_W, A4_H, 90);
      expect(x90).toBeCloseTo(px, 6);
      expect(y90).toBeCloseTo(py, 6);

      // 180°: translate(W*s, H*s) scale(s) rotate(180deg) => (W*s - px*s, H*s - py*s)
      const [x180, y180] = clientToPageMm(left + (A4_W - px) * s, top + (A4_H - py) * s, rect0, A4_W, A4_H, 180);
      expect(x180).toBeCloseTo(px, 6);
      expect(y180).toBeCloseTo(py, 6);

      // 270° CW (and -90°): translate(0, W*s) scale(s) rotate(270deg) => (py*s, W*s - px*s)
      const [x270, y270] = clientToPageMm(left + py * s, top + (A4_W - px) * s, rect90, A4_W, A4_H, 270);
      expect(x270).toBeCloseTo(px, 6);
      expect(y270).toBeCloseTo(py, 6);
      const [xNeg90, yNeg90] = clientToPageMm(left + py * s, top + (A4_W - px) * s, rect90, A4_W, A4_H, -90);
      expect(xNeg90).toBeCloseTo(px, 6);
      expect(yNeg90).toBeCloseTo(py, 6);
    }
  });

  it("ignores empty bounding rects safely", () => {
    expect(clientToPageMm(100, 100, { left: 0, top: 0, width: 0, height: 0 }, A4_W, A4_H, 0)).toEqual([0, 0]);
  });

  it("matches the reported WebKitGTK 67% screen coordinate (y=500 with top=100)", () => {
    const zoom = 0.67;
    const rect = { left: 250, top: 100, width: A4_W * PX_PER_MM * zoom, height: A4_H * PX_PER_MM * zoom };
    const [x, y] = clientToPageMm(720, 500, rect, A4_W, A4_H, 0);
    // Re-projecting through scale(0.67) lands right back at (720, 500), not (565, 368).
    expect(rect.left + x * PX_PER_MM * zoom).toBeCloseTo(720, 6);
    expect(rect.top + y * PX_PER_MM * zoom).toBeCloseTo(500, 6);
  });
});
