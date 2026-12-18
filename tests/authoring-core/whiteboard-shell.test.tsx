// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WhiteboardShell } from '../../src/authoring-core/whiteboard/WhiteboardShell';
import { clampZoom, MAX_ZOOM, MIN_ZOOM, useCamera } from '../../src/authoring-core/whiteboard/useCamera';

// React 19 act() guard for tests.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function CameraHarness() {
  const { camera, panBy, zoomBy, zoomTo, resetCamera } = useCamera({ x: 10, y: 20, zoom: 2 });
  return (
    <div>
      <div data-testid="camera-x">{camera.x}</div>
      <div data-testid="camera-y">{camera.y}</div>
      <div data-testid="camera-zoom">{camera.zoom}</div>
      <button data-testid="pan" onClick={() => panBy(5, -3)}>
        pan
      </button>
      <button data-testid="zoom-by" onClick={() => zoomBy(2)}>
        zoom-by
      </button>
      <button data-testid="zoom-to" onClick={() => zoomTo(0.05)}>
        zoom-to
      </button>
      <button data-testid="reset" onClick={resetCamera}>
        reset
      </button>
    </div>
  );
}

describe('whiteboard shell (A1.1 starter)', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('renders toolbar with zoom % and tool name/buttons', () => {
    act(() => {
      root.render(<WhiteboardShell initialTool="pan" />);
    });

    const shell = container.querySelector('[data-testid="whiteboard-shell"]');
    const toolbar = container.querySelector('[data-testid="whiteboard-toolbar"]');
    const toolLabel = container.querySelector('[data-testid="whiteboard-tool-label"]');
    const zoomLabel = container.querySelector('[data-testid="whiteboard-zoom-label"]');
    const canvas = container.querySelector('[data-testid="whiteboard-canvas"]');

    expect(shell).not.toBeNull();
    expect(toolbar).not.toBeNull();
    expect(toolLabel?.textContent).toContain('Tool: pan');
    expect(zoomLabel?.textContent).toContain('Zoom: 100%');
    expect(canvas).not.toBeNull();

    // Tool buttons exist
    for (const name of ['pan', 'select', 'pen', 'shape']) {
      const btn = container.querySelector(`[data-testid="tool-${name}"]`);
      expect(btn).not.toBeNull();
      expect(btn?.textContent).toBe(name);
    }

    // Zoom controls exist
    expect(container.querySelector('[data-testid="zoom-in"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="zoom-out"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="zoom-reset"]')).not.toBeNull();
  });

  it('switches tool name when a tool button is clicked', () => {
    act(() => {
      root.render(<WhiteboardShell initialTool="select" />);
    });

    const penButton = container.querySelector('[data-testid="tool-pen"]') as HTMLButtonElement;
    expect(container.querySelector('[data-testid="whiteboard-tool-label"]')?.textContent).toContain('Tool: select');

    act(() => {
      penButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="whiteboard-tool-label"]')?.textContent).toContain('Tool: pen');
  });

  it('updates zoom % when zoom controls are used', () => {
    act(() => {
      root.render(<WhiteboardShell initialTool="select" />);
    });

    const zoomIn = container.querySelector('[data-testid="zoom-in"]') as HTMLButtonElement;
    const zoomOut = container.querySelector('[data-testid="zoom-out"]') as HTMLButtonElement;
    const reset = container.querySelector('[data-testid="zoom-reset"]') as HTMLButtonElement;

    act(() => {
      zoomIn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="whiteboard-zoom-label"]')?.textContent).toContain('Zoom: 120%');

    act(() => {
      zoomOut.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="whiteboard-zoom-label"]')?.textContent).toContain('Zoom: 100%');

    act(() => {
      zoomIn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      zoomIn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="whiteboard-zoom-label"]')?.textContent).not.toContain('Zoom: 100%');

    act(() => {
      reset.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="whiteboard-zoom-label"]')?.textContent).toContain('Zoom: 100%');
  });
});

describe('useCamera', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('manages camera state and pan/zoom handlers', () => {
    act(() => {
      root.render(<CameraHarness />);
    });

    expect(container.querySelector('[data-testid="camera-x"]')?.textContent).toBe('10');
    expect(container.querySelector('[data-testid="camera-y"]')?.textContent).toBe('20');
    expect(container.querySelector('[data-testid="camera-zoom"]')?.textContent).toBe('2');

    act(() => {
      (container.querySelector('[data-testid="pan"]') as HTMLButtonElement).dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      );
    });
    expect(container.querySelector('[data-testid="camera-x"]')?.textContent).toBe('15');
    expect(container.querySelector('[data-testid="camera-y"]')?.textContent).toBe('17');

    act(() => {
      (container.querySelector('[data-testid="zoom-by"]') as HTMLButtonElement).dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      );
    });
    expect(container.querySelector('[data-testid="camera-zoom"]')?.textContent).toBe('4');

    // clamp on zoomTo
    act(() => {
      (container.querySelector('[data-testid="zoom-to"]') as HTMLButtonElement).dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      );
    });
    expect(container.querySelector('[data-testid="camera-zoom"]')?.textContent).toBe(String(MIN_ZOOM));

    act(() => {
      (container.querySelector('[data-testid="reset"]') as HTMLButtonElement).dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      );
    });
    expect(container.querySelector('[data-testid="camera-x"]')?.textContent).toBe('0');
    expect(container.querySelector('[data-testid="camera-y"]')?.textContent).toBe('0');
    expect(container.querySelector('[data-testid="camera-zoom"]')?.textContent).toBe('1');
  });

  it('clampZoom clamps to min/max bounds', () => {
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(100)).toBe(MAX_ZOOM);
    expect(clampZoom(1.5)).toBe(1.5);
  });
});
