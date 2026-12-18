import { describe, expect, it } from 'vitest';
import {
  type Camera,
  type Rect,
  cullRects,
  isRectVisible,
  screenToWorld,
  visibleWorldBounds,
  worldToScreen,
  zoomAt,
} from '../../src/authoring-core/scene-graph/camera';

describe('camera', () => {
  const base: Camera = { x: 100, y: 50, zoom: 2, width: 800, height: 600 };

  it('round-trips screen/world coordinates', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 400, y: 300 },
      { x: 799, y: 599 },
      { x: 123.4, y: 567.8 },
    ];

    for (const screenPoint of points) {
      const world = screenToWorld(base, screenPoint);
      const back = worldToScreen(base, world);
      expect(back.x).toBeCloseTo(screenPoint.x, 6);
      expect(back.y).toBeCloseTo(screenPoint.y, 6);
    }

    const worldPoint = { x: 250, y: 175 };
    const screen = worldToScreen(base, worldPoint);
    const backWorld = screenToWorld(base, screen);
    expect(backWorld.x).toBeCloseTo(worldPoint.x, 6);
    expect(backWorld.y).toBeCloseTo(worldPoint.y, 6);
  });

  it('keeps the world point under the cursor stable when zooming', () => {
    const screenPoint = { x: 320, y: 240 };
    const before = screenToWorld(base, screenPoint);

    const nextZooms = [0.25, 0.5, 1, 2, 4, 8];
    for (const nextZoom of nextZooms) {
      const zoomed = zoomAt(base, screenPoint, nextZoom);
      const after = screenToWorld(zoomed, screenPoint);
      const dx = Math.abs(after.x - before.x);
      const dy = Math.abs(after.y - before.y);
      const distance = Math.hypot(dx, dy);

      expect(distance).toBeLessThanOrEqual(0.01);
      expect(zoomed.zoom).toBe(nextZoom);
      expect(zoomed.width).toBe(base.width);
      expect(zoomed.height).toBe(base.height);
    }
  });

  it('computes visible world bounds and culls offscreen rects', () => {
    const bounds = visibleWorldBounds(base);
    expect(bounds).toEqual({ x: 100, y: 50, w: 400, h: 300 });

    const visible: Rect = { x: 150, y: 100, w: 50, h: 50 };
    const offscreen: Rect = { x: 1000, y: 1000, w: 20, h: 20 };
    const partiallyVisible: Rect = { x: 480, y: 340, w: 100, h: 100 };

    expect(isRectVisible(base, visible)).toBe(true);
    expect(isRectVisible(base, offscreen)).toBe(false);
    expect(isRectVisible(base, partiallyVisible)).toBe(true);

    const culled = cullRects(base, [visible, offscreen, partiallyVisible]);
    expect(culled).toEqual([visible, partiallyVisible]);
  });
});
