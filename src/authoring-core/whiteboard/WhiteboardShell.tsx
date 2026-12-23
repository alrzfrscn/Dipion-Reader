import { useEffect, useRef, useState } from 'react';
import { useCamera } from './useCamera';
import type { WhiteboardTool } from './types';
import { whiteboardActionForCommand } from './commandSurface';

const TOOLS: WhiteboardTool[] = ['pan', 'select', 'pen', 'shape'];

export interface WhiteboardShellProps {
  initialTool?: WhiteboardTool;
  width?: number;
  height?: number;
}

export function WhiteboardShell({
  initialTool = 'select',
  width = 800,
  height = 600,
}: WhiteboardShellProps) {
  const { camera, panBy, zoomBy, resetCamera } = useCamera({ x: 0, y: 0, zoom: 1 });
  const [tool, setTool] = useState<WhiteboardTool>(initialTool);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      const key = e.key.toLowerCase();
      const byKey: Record<string, string> = { v: 'tool.select', h: 'tool.pan', p: 'tool.pen', r: 'tool.rect' };
      const cmdId = byKey[key];
      if (!cmdId) return;
      const action = whiteboardActionForCommand(cmdId);
      if (!action || action.type !== 'setTool') return;
      // Shell supports a subset of tools; map unsupported ones to 'shape'.
      const next: WhiteboardTool =
        action.tool === 'select' || action.tool === 'pan' || action.tool === 'pen' ? action.tool : 'shape';
      setTool(next);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Plain 2D placeholder (no WebGPU). Guard for jsdom where getContext('2d') may be null.
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#f7f7f8';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Simple origin marker to reflect camera state visually.
    ctx.save();
    ctx.translate(canvas.width / 2 + camera.x, canvas.height / 2 + camera.y);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.strokeStyle = '#d0d4d9';
    ctx.lineWidth = 1 / Math.max(camera.zoom, 0.01);
    ctx.beginPath();
    ctx.moveTo(-40, 0);
    ctx.lineTo(40, 0);
    ctx.moveTo(0, -40);
    ctx.lineTo(0, 40);
    ctx.stroke();
    ctx.restore();
  }, [camera]);

  const zoomPercent = Math.round(camera.zoom * 100);

  return (
    <div
      className="whiteboard-shell"
      data-testid="whiteboard-shell"
      style={{ display: 'inline-block', border: '1px solid #ccc' }}
    >
      <div
        className="whiteboard-toolbar"
        data-testid="whiteboard-toolbar"
        style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 8, borderBottom: '1px solid #ccc' }}
      >
        <span data-testid="whiteboard-tool-label">Tool: {tool}</span>
        <span data-testid="whiteboard-zoom-label">Zoom: {zoomPercent}%</span>

        <div className="whiteboard-tool-buttons" style={{ display: 'flex', gap: 4 }}>
          {TOOLS.map((t) => (
            <button
              key={t}
              type="button"
              data-testid={`tool-${t}`}
              aria-pressed={tool === t}
              onClick={() => setTool(t)}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="whiteboard-zoom-buttons" style={{ display: 'flex', gap: 4 }}>
          <button type="button" data-testid="zoom-out" onClick={() => zoomBy(1 / 1.2)}>
            -
          </button>
          <button type="button" data-testid="zoom-in" onClick={() => zoomBy(1.2)}>
            +
          </button>
          <button type="button" data-testid="zoom-reset" onClick={resetCamera}>
            Reset
          </button>
        </div>

        <div className="whiteboard-pan-buttons" style={{ display: 'flex', gap: 4 }}>
          <button type="button" data-testid="pan-left" onClick={() => panBy(-20, 0)}>
            Left
          </button>
          <button type="button" data-testid="pan-right" onClick={() => panBy(20, 0)}>
            Right
          </button>
        </div>
      </div>

      <div className="whiteboard-canvas-container" data-testid="whiteboard-canvas-container">
        <canvas
          ref={canvasRef}
          width={width}
          height={height}
          data-testid="whiteboard-canvas"
          style={{ display: 'block' }}
        />
      </div>
    </div>
  );
}

export default WhiteboardShell;
