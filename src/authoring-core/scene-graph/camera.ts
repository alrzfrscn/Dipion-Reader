export type Camera = {
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;
};

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

export function worldToScreen(camera: Camera, point: Point): Point {
  return {
    x: (point.x - camera.x) * camera.zoom,
    y: (point.y - camera.y) * camera.zoom,
  };
}

export function screenToWorld(camera: Camera, point: Point): Point {
  return {
    x: camera.x + point.x / camera.zoom,
    y: camera.y + point.y / camera.zoom,
  };
}

export function zoomAt(camera: Camera, screenPoint: Point, nextZoom: number): Camera {
  const worldPoint = screenToWorld(camera, screenPoint);
  return {
    ...camera,
    zoom: nextZoom,
    x: worldPoint.x - screenPoint.x / nextZoom,
    y: worldPoint.y - screenPoint.y / nextZoom,
  };
}

export function visibleWorldBounds(camera: Camera): Rect {
  return {
    x: camera.x,
    y: camera.y,
    w: camera.width / camera.zoom,
    h: camera.height / camera.zoom,
  };
}

export function isRectVisible(camera: Camera, rect: Rect): boolean {
  const view = visibleWorldBounds(camera);
  return !(
    rect.x + rect.w <= view.x ||
    rect.x >= view.x + view.w ||
    rect.y + rect.h <= view.y ||
    rect.y >= view.y + view.h
  );
}

export function cullRects(camera: Camera, rects: Rect[]): Rect[] {
  return rects.filter((rect) => isRectVisible(camera, rect));
}
