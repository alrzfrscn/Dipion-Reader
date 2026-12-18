import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { renderScene, type CanvasLike } from '../renderer/canvasRenderer';
import { screenToWorld } from '../scene-graph/camera';
import type { SceneNode } from '../scene-graph';
import {
  createInitialWhiteboardState,
  whiteboardReducer,
  type WhiteboardAction,
  type WhiteboardStoreState,
  type WhiteboardToolId,
} from './store';
import type { InkPoint, InkStroke } from '../ink/inkEngine';

export interface InteractiveCanvasProps {
  width?: number;
  height?: number;
  className?: string;
  initialState?: Partial<Pick<WhiteboardStoreState, 'scene' | 'camera' | 'selectedIds' | 'activeTool'>>;
  /** Show a minimal built-in toolbar (default: true). */
  showToolbar?: boolean;
}

type DragMode =
  | { kind: 'none' }
  | { kind: 'pan'; pointerId: number; lastX: number; lastY: number }
  | { kind: 'rect'; pointerId: number; startWorld: { x: number; y: number }; currentWorld: { x: number; y: number } }
  | { kind: 'ink'; pointerId: number; points: InkPoint[] };

const TOOL_BUTTONS: Array<{ id: WhiteboardToolId; label: string }> = [
  { id: 'select', label: 'Select' },
  { id: 'pan', label: 'Pan' },
  { id: 'pen', label: 'Pen' },
  { id: 'rect', label: 'Rect' },
];

function clampZoom(z: number): number {
  if (!Number.isFinite(z) || z <= 0) return 0.1;
  return Math.min(32, Math.max(0.1, z));
}

function makeRectNode(id: string, start: { x: number; y: number }, end: { x: number; y: number }): SceneNode {
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  const w = Math.max(1, Math.abs(end.x - start.x));
  const h = Math.max(1, Math.abs(end.y - start.y));
  return {
    id,
    type: 'shape',
    parent: null,
    children: [],
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    bounds: { x, y, w, h },
    attrs: { kind: 'rect', stroke: '#2563eb', fill: 'rgba(37,99,235,0.08)', lineWidth: 2 },
  };
}

function makeInkStroke(id: string, points: InkPoint[]): InkStroke {
  return {
    id,
    tool: 'pen',
    color: '#111827',
    width: 2,
    points,
  };
}

function pointFromEvent(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
  const rect = e.currentTarget.getBoundingClientRect();
  return {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
  };
}

export function InteractiveCanvas({
  width = 960,
  height = 640,
  className,
  initialState,
  showToolbar = true,
}: InteractiveCanvasProps) {
  const [state, dispatch] = useReducer(
    whiteboardReducer,
    initialState,
    (init) => {
      const base = createInitialWhiteboardState(init);
      // Ensure camera viewport matches the canvas size so culling/rendering align.
      if (base.camera.width !== width || base.camera.height !== height) {
        return { ...base, camera: { ...base.camera, width, height } };
      }
      return base;
    },
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragMode>({ kind: 'none' });
  const idCounterRef = useRef(1);
  const [previewRect, setPreviewRect] = useState<SceneNode | null>(null);
  const [previewInk, setPreviewInk] = useState<InkStroke | null>(null);

  const nextId = useCallback((prefix: string) => {
    const id = `${prefix}-${idCounterRef.current++}`;
    return id;
  }, []);



  const camera = useMemo(() => ({ ...state.camera, width, height }), [state.camera, width, height]);

  // Render scene + previews.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderScene(ctx as unknown as CanvasLike, state.scene, camera);

    // Draw previews in world space on top.
    if (previewRect || (previewInk && previewInk.points.length > 0)) {
      ctx.save();
      ctx.setTransform(camera.zoom, 0, 0, camera.zoom, -camera.x * camera.zoom, -camera.y * camera.zoom);

      if (previewRect) {
        const b = previewRect.bounds;
        ctx.strokeStyle = '#2563eb';
        ctx.fillStyle = 'rgba(37,99,235,0.08)';
        ctx.lineWidth = 1.5 / Math.max(camera.zoom, 0.01);
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      }

      if (previewInk && previewInk.points.length > 1) {
        ctx.strokeStyle = previewInk.color ?? '#111827';
        ctx.lineWidth = (previewInk.width ?? 2) / Math.max(camera.zoom, 0.01);
        ctx.beginPath();
        ctx.moveTo(previewInk.points[0].x, previewInk.points[0].y);
        for (let i = 1; i < previewInk.points.length; i++) {
          ctx.lineTo(previewInk.points[i].x, previewInk.points[i].y);
        }
        ctx.stroke();
      }

      ctx.restore();
    }
  }, [state.scene, camera, previewRect, previewInk]);

  const setTool = useCallback((tool: WhiteboardToolId) => {
    dispatch({ type: 'setTool', tool } satisfies WhiteboardAction);
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const screenPoint = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const nextZoom = clampZoom(camera.zoom * factor);
    dispatch({ type: 'zoomAt', screenPoint, nextZoom });
  }, [camera.zoom]);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const screen = pointFromEvent(e);
    const world = screenToWorld(camera, screen);
    const tool = state.activeTool;

    const capture = () => {
      if (typeof e.currentTarget.setPointerCapture === 'function') {
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    };

    if (tool === 'pan' || (tool === 'select' && e.button === 1)) {
      dragRef.current = { kind: 'pan', pointerId: e.pointerId, lastX: screen.x, lastY: screen.y };
      capture();
      return;
    }

    if (tool === 'rect') {
      dragRef.current = { kind: 'rect', pointerId: e.pointerId, startWorld: world, currentWorld: world };
      capture();
      setPreviewRect(makeRectNode('preview', world, world));
      return;
    }

    if (tool === 'pen' || tool === 'highlighter') {
      const p: InkPoint = { x: world.x, y: world.y, t: Date.now(), pressure: e.pressure || 0.5 };
      dragRef.current = { kind: 'ink', pointerId: e.pointerId, points: [p] };
      capture();
      setPreviewInk(makeInkStroke('preview-ink', [p]));
      return;
    }
  }, [camera, state.activeTool]);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag.kind === 'none' || drag.pointerId !== e.pointerId) return;
    const screen = pointFromEvent(e);
    const world = screenToWorld(camera, screen);

    if (drag.kind === 'pan') {
      const dxScreen = screen.x - drag.lastX;
      const dyScreen = screen.y - drag.lastY;
      dragRef.current = { ...drag, lastX: screen.x, lastY: screen.y };
      // store.pan adds to camera.x/y (world coords). Dragging pointer right should move content right => camera.x decreases.
      dispatch({ type: 'pan', dx: -dxScreen / camera.zoom, dy: -dyScreen / camera.zoom });
      return;
    }

    if (drag.kind === 'rect') {
      const next = { ...drag, currentWorld: world };
      dragRef.current = next;
      setPreviewRect(makeRectNode('preview', next.startWorld, next.currentWorld));
      return;
    }

    if (drag.kind === 'ink') {
      const p: InkPoint = { x: world.x, y: world.y, t: Date.now(), pressure: e.pressure || 0.5 };
      const points = [...drag.points, p];
      dragRef.current = { ...drag, points };
      setPreviewInk(makeInkStroke('preview-ink', points));
    }
  }, [camera]);

  const finishDrag = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag.kind === 'none' || drag.pointerId !== e.pointerId) return;

    if (drag.kind === 'rect') {
      const screen = pointFromEvent(e);
      const world = screenToWorld(camera, screen);
      const node = makeRectNode(nextId('rect'), drag.startWorld, world);
      // Only add if it has some size.
      if (node.bounds.w > 1 || node.bounds.h > 1) {
        dispatch({ type: 'addShape', node });
      }
      setPreviewRect(null);
    } else if (drag.kind === 'ink') {
      const screen = pointFromEvent(e);
      const world = screenToWorld(camera, screen);
      const points = [...drag.points, { x: world.x, y: world.y, t: Date.now(), pressure: e.pressure || 0.5 } as InkPoint];
      if (points.length > 1) {
        const stroke = makeInkStroke(nextId('ink'), points);
        dispatch({ type: 'addInkStroke', stroke, nodeId: stroke.id });
      }
      setPreviewInk(null);
    }

    dragRef.current = { kind: 'none' };
    const target = e.currentTarget as HTMLCanvasElement & {
      hasPointerCapture?: (id: number) => boolean;
      releasePointerCapture?: (id: number) => void;
    };
    if (typeof target.hasPointerCapture === 'function' && target.hasPointerCapture(e.pointerId)) {
      target.releasePointerCapture?.(e.pointerId);
    }
  }, [camera, nextId]);

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    finishDrag(e);
  }, [finishDrag]);

  const handlePointerCancel = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag.kind !== 'none' && drag.pointerId === e.pointerId) {
      dragRef.current = { kind: 'none' };
      setPreviewRect(null);
      setPreviewInk(null);
    }
  }, []);

  return (
    <div
      className={className}
      data-testid="interactive-canvas-root"
      style={{ display: 'inline-block', border: '1px solid #d1d5db', background: '#fff' }}
    >
      {showToolbar && (
        <div
          data-testid="interactive-canvas-toolbar"
          style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 8, borderBottom: '1px solid #e5e7eb' }}
        >
          <span data-testid="interactive-canvas-tool">Tool: {state.activeTool}</span>
          <span data-testid="interactive-canvas-zoom">Zoom: {Math.round(camera.zoom * 100)}%</span>
          <div style={{ display: 'flex', gap: 4 }}>
            {TOOL_BUTTONS.map((t) => (
              <button
                key={t.id}
                type="button"
                data-testid={`interactive-tool-${t.id}`}
                aria-pressed={state.activeTool === t.id}
                onClick={() => setTool(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            data-testid="interactive-undo"
            onClick={() => dispatch({ type: 'undo' })}
          >
            Undo
          </button>
          <button
            type="button"
            data-testid="interactive-redo"
            onClick={() => dispatch({ type: 'redo' })}
          >
            Redo
          </button>
        </div>
      )}
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        data-testid="interactive-canvas"
        style={{ display: 'block', touchAction: 'none', cursor: state.activeTool === 'pan' ? 'grab' : 'crosshair' }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
      />
    </div>
  );
}

export default InteractiveCanvas;



