// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rasterizePage = vi.fn(async () => ({ kind: 'bitmap' } as unknown as HTMLCanvasElement));
vi.mock('../../src/authoring-core/whiteboard/pdfRaster', () => ({
  rasterizePage: (...args: unknown[]) => (rasterizePage as any)(...args),
}));

import { WhiteboardEditor } from '../../src/authoring-core/whiteboard/WhiteboardEditor';
import { useDocStore } from '../../src/stores/useDocStore';
import { clearBitmapRegistry } from '../../src/authoring-core/renderer/canvasRenderer';
import type { DocumentTab } from '../../src/lib/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function pdfTab(): DocumentTab {
  return {
    id: 'doc-pdf',
    title: 'PDF Source',
    templateId: 'paper-000',
    landscape: false,
    pageCount: 1,
    pages: [{ id: 'p1', templateId: 'paper-000', rotation: 0, annotations: [], pdf: { url: 'blob:pdf', pageNumber: 1, widthMm: 210, heightMm: 297 } }],
    pdf: { url: 'blob:pdf', bytes: new Uint8Array([1]), pageCount: 1 },
  };
}

describe('WhiteboardEditor pdf-page rasterization', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    rasterizePage.mockClear();
    clearBitmapRegistry();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    useDocStore.setState({ tabs: [pdfTab()], activeId: 'doc-pdf', history: {}, lastClosedTab: null, viewByTab: {}, page: 1, fitMode: 'page', zoom: 1 } as any);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('rasterizes pdf-page nodes from the active board tab', async () => {
    const boardId = useDocStore.getState().sendPageToWhiteboard('doc-pdf', 0)!;
    expect(boardId).toBeTruthy();

    await act(async () => {
      root.render(<WhiteboardEditor />);
    });

    await vi.waitFor(() => expect(rasterizePage).toHaveBeenCalled());
    const req = (rasterizePage.mock.calls[0] as any[])[0];
    expect(req).toMatchObject({
      pdfUrl: 'blob:pdf',
      pageNumber: 1,
      pageWidthMm: 210,
      pageHeightMm: 297,
    });
    expect(container.querySelector('[data-testid="whiteboard-board-view"]')).not.toBeNull();
  });
});
