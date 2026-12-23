// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WhiteboardShell } from '../../src/authoring-core/whiteboard/WhiteboardShell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('whiteboard shell keyboard shortcuts', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
  });

  it('switches tool via command-surface shortcut keys', () => {
    act(() => { root.render(<WhiteboardShell initialTool="select" />); });
    expect(container.querySelector('[data-testid="whiteboard-tool-label"]')?.textContent).toContain('Tool: select');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="whiteboard-tool-label"]')?.textContent).toContain('Tool: pen');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="whiteboard-tool-label"]')?.textContent).toContain('Tool: pan');
  });
});
