// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InteractiveCanvas } from '../../src/authoring-core/whiteboard/InteractiveCanvas';
import { createScene, insertNode } from '../../src/authoring-core/scene-graph';

// React 19 act() guard for tests.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeMock2dContext() {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const fn = (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
    };
  const ctx: any = {
    calls,
    save: fn('save'),
    restore: fn('restore'),
    setTransform: fn('setTransform'),
    translate: fn('translate'),
    scale: fn('scale'),
    rotate: fn('rotate'),
    beginPath: fn('beginPath'),
    rect: fn('rect'),
    ellipse: fn('ellipse'),
    moveTo: fn('moveTo'),
    lineTo: fn('lineTo'),
    closePath: fn('closePath'),
    stroke: fn('stroke'),
    fill: fn('fill'),
    fillText: fn('fillText'),
    strokeRect: fn('strokeRect'),
    fillRect: fn('fillRect'),
    clearRect: fn('clearRect'),
    strokeStyle: '#000',
    fillStyle: '#000',
    lineWidth: 1,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
  };
  return ctx;
}

function dispatchPointer(
  target: Element,
  type: string,
  opts: { clientX?: number; clientY?: number; button?: number; pointerId?: number; pressure?: number } = {},
) {
  const base = {
    bubbles: true,
    cancelable: true,
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    button: opts.button ?? 0,
    pointerId: opts.pointerId ?? 1,
    pressure: opts.pressure ?? 0.5,
    pointerType: 'mouse',
    isPrimary: true,
  };
  let event: Event;
  if (typeof PointerEvent !== 'undefined') {
    event = new PointerEvent(type, base as PointerEventInit);
  } else {
    event = new MouseEvent(type, base as MouseEventInit);
  }
  target.dispatchEvent(event);
}

function dispatchWheel(target: Element, opts: { clientX?: number; clientY?: number; deltaY: number }) {
  const event = new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    clientX: opts.clientX ?? 0,
    clientY: opts.clientY ?? 0,
    deltaY: opts.deltaY,
  });
  target.dispatchEvent(event);
}

describe('InteractiveCanvas', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let getContextSpy: ReturnType<typeof vi.spyOn> | null = null;
  let mockCtx: ReturnType<typeof makeMock2dContext>;

  beforeEach(() => {
    mockCtx = makeMock2dContext();
    getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype as any, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, kind: string) {
        if (kind === '2d') return mockCtx;
        return null;
      });

    // jsdom may not implement pointer capture APIs.
    if (!(HTMLCanvasElement.prototype as any).setPointerCapture) {
      (HTMLCanvasElement.prototype as any).setPointerCapture = () => {};
    }
    if (!(HTMLCanvasElement.prototype as any).releasePointerCapture) {
      (HTMLCanvasElement.prototype as any).releasePointerCapture = () => {};
    }
    if (!(HTMLCanvasElement.prototype as any).hasPointerCapture) {
      (HTMLCanvasElement.prototype as any).hasPointerCapture = () => false;
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    getContextSpy?.mockRestore();
  });

  it('renders canvas and toolbar (smoke)', () => {
    act(() => {
      root.render(<InteractiveCanvas width={400} height={300} />);
    });

    expect(container.querySelector('[data-testid="interactive-canvas-root"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="interactive-canvas-toolbar"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="interactive-canvas"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="interactive-canvas-tool"]')?.textContent).toContain('Tool:');
    expect(container.querySelector('[data-testid="interactive-canvas-zoom"]')?.textContent).toContain('Zoom: 100%');
  });

  it('renders with an initial scene and draws via canvas renderer', () => {
    let scene = createScene();
    scene = insertNode(scene, 'root', {
      id: 'rect-1',
      type: 'shape',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 10, y: 20, w: 100, h: 50 },
      attrs: { kind: 'rect', stroke: '#333' },
    });

    act(() => {
      root.render(<InteractiveCanvas width={400} height={300} initialState={{ scene }} />);
    });

    // The mocked 2D context should have been used to clear and draw.
    const methods = mockCtx.calls.map((c: any) => c.method);
    expect(methods).toContain('clearRect');
    expect(methods).toContain('setTransform');
    expect(methods).toContain('strokeRect');
  });

  it('switches tools via toolbar buttons', () => {
    act(() => {
      root.render(<InteractiveCanvas width={400} height={300} />);
    });

    const penBtn = container.querySelector('[data-testid="interactive-tool-pen"]') as HTMLButtonElement;
    const rectBtn = container.querySelector('[data-testid="interactive-tool-rect"]') as HTMLButtonElement;
    expect(penBtn).not.toBeNull();
    expect(rectBtn).not.toBeNull();

    act(() => {
      penBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="interactive-canvas-tool"]')?.textContent).toContain('Tool: pen');

    act(() => {
      rectBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="interactive-canvas-tool"]')?.textContent).toContain('Tool: rect');
  });

  it('zooms with mouse wheel and updates zoom label', () => {
    act(() => {
      root.render(<InteractiveCanvas width={400} height={300} />);
    });

    const canvas = container.querySelector('[data-testid="interactive-canvas"]') as HTMLCanvasElement;
    expect(canvas).not.toBeNull();

    act(() => {
      dispatchWheel(canvas, { clientX: 100, clientY: 100, deltaY: -100 });
    });

    const label = container.querySelector('[data-testid="interactive-canvas-zoom"]')?.textContent ?? '';
    // Zoomed in from 100%
    expect(label).not.toContain('Zoom: 100%');
    expect(label).toMatch(/Zoom: \d+%/);
  });

  it('supports pan drag with pointer events (smoke)', () => {
    act(() => {
      root.render(<InteractiveCanvas width={400} height={300} initialState={{ activeTool: 'pan' }} />);
    });

    const canvas = container.querySelector('[data-testid="interactive-canvas"]') as HTMLCanvasElement;

    act(() => {
      dispatchPointer(canvas, 'pointerdown', { clientX: 50, clientY: 50, pointerId: 1 });
      dispatchPointer(canvas, 'pointermove', { clientX: 80, clientY: 70, pointerId: 1 });
      dispatchPointer(canvas, 'pointerup', { clientX: 80, clientY: 70, pointerId: 1 });
    });

    // No crash; component still rendered.
    expect(container.querySelector('[data-testid="interactive-canvas"]')).not.toBeNull();
  });

  it('supports drawing a rect with pointer events (smoke)', () => {
    act(() => {
      root.render(<InteractiveCanvas width={400} height={300} initialState={{ activeTool: 'rect' }} />);
    });

    const canvas = container.querySelector('[data-testid="interactive-canvas"]') as HTMLCanvasElement;

    act(() => {
      dispatchPointer(canvas, 'pointerdown', { clientX: 10, clientY: 10, pointerId: 1 });
      dispatchPointer(canvas, 'pointermove', { clientX: 120, clientY: 90, pointerId: 1 });
      dispatchPointer(canvas, 'pointerup', { clientX: 120, clientY: 90, pointerId: 1 });
    });

    // After drawing, undo should be available (smoke: clicking doesn't throw).
    const undo = container.querySelector('[data-testid="interactive-undo"]') as HTMLButtonElement;
    expect(undo).not.toBeNull();
    act(() => {
      undo.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="interactive-canvas"]')).not.toBeNull();
  });

  it('supports drawing an ink stroke with pointer events (smoke)', () => {
    act(() => {
      root.render(<InteractiveCanvas width={400} height={300} initialState={{ activeTool: 'pen' }} />);
    });

    const canvas = container.querySelector('[data-testid="interactive-canvas"]') as HTMLCanvasElement;

    act(() => {
      dispatchPointer(canvas, 'pointerdown', { clientX: 20, clientY: 20, pointerId: 2 });
      dispatchPointer(canvas, 'pointermove', { clientX: 40, clientY: 30, pointerId: 2 });
      dispatchPointer(canvas, 'pointermove', { clientX: 60, clientY: 25, pointerId: 2 });
      dispatchPointer(canvas, 'pointerup', { clientX: 70, clientY: 20, pointerId: 2 });
    });

    // Undo/redo smoke
    const undo = container.querySelector('[data-testid="interactive-undo"]') as HTMLButtonElement;
    const redo = container.querySelector('[data-testid="interactive-redo"]') as HTMLButtonElement;
    act(() => {
      undo.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    act(() => {
      redo.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(container.querySelector('[data-testid="interactive-canvas"]')).not.toBeNull();
  });
});
