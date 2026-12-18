import { useCallback, useState } from 'react';
import type { CameraState } from './types';

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export interface UseCameraResult {
  camera: CameraState;
  panBy: (dx: number, dy: number) => void;
  zoomTo: (nextZoom: number) => void;
  zoomBy: (factor: number) => void;
  resetCamera: () => void;
  setCamera: React.Dispatch<React.SetStateAction<CameraState>>;
}

export function useCamera(initial?: Partial<CameraState>): UseCameraResult {
  const [camera, setCamera] = useState<CameraState>({
    x: initial?.x ?? 0,
    y: initial?.y ?? 0,
    zoom: initial?.zoom ?? 1,
  });

  const panBy = useCallback((dx: number, dy: number) => {
    setCamera((c) => ({ ...c, x: c.x + dx, y: c.y + dy }));
  }, []);

  const zoomTo = useCallback((nextZoom: number) => {
    setCamera((c) => ({ ...c, zoom: clampZoom(nextZoom) }));
  }, []);

  const zoomBy = useCallback((factor: number) => {
    setCamera((c) => ({ ...c, zoom: clampZoom(c.zoom * factor) }));
  }, []);

  const resetCamera = useCallback(() => {
    setCamera({ x: 0, y: 0, zoom: 1 });
  }, []);

  return { camera, panBy, zoomTo, zoomBy, resetCamera, setCamera };
}
