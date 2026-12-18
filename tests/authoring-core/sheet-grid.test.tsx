// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SheetGrid } from '../../src/authoring-core/sheet/SheetGrid';

// React 19 act() guard for tests.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('SheetGrid (A3 UI foundation)', () => {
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

  it('renders a simple editable grid with headers', () => {
    act(() => {
      root.render(<SheetGrid rows={3} cols={3} sheetName="Budget" />);
    });

    expect(container.querySelector('[data-testid="sheet-grid"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="sheet-name"]')?.textContent).toBe('Budget');
    expect(container.querySelector('[data-testid="sheet-table"]')).not.toBeNull();

    // Column/row headers
    expect(container.querySelector('[data-testid="col-A"]')?.textContent).toBe('A');
    expect(container.querySelector('[data-testid="col-C"]')?.textContent).toBe('C');
    expect(container.querySelector('[data-testid="row-1"]')?.textContent).toBe('1');
    expect(container.querySelector('[data-testid="row-3"]')?.textContent).toBe('3');

    // Some cells exist
    expect(container.querySelector('[data-testid="cell-A1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="cell-C3"]')).not.toBeNull();
  });

  it('edits a cell value and shows the displayed value', async () => {
    act(() => {
      root.render(<SheetGrid rows={4} cols={4} />);
    });

    const a1Cell = container.querySelector('[data-testid="cell-A1"]') as HTMLTableCellElement;
    expect(a1Cell).not.toBeNull();

    // Begin edit by double-clicking the cell.
    act(() => {
      a1Cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });

    const input = container.querySelector('[data-testid="cell-input-A1"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    act(() => {
      setInputValue(input, '42');
    });

    // Commit with Enter.
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    const display = container.querySelector('[data-testid="cell-display-A1"]') as HTMLDivElement;
    expect(display).not.toBeNull();
    expect(display.textContent).toBe('42');
  });

  it('edits a formula cell and shows computed value via evaluateSheet', async () => {
    act(() => {
      root.render(<SheetGrid rows={4} cols={4} />);
    });

    // Set A1 = 10
    const a1Cell = container.querySelector('[data-testid="cell-A1"]') as HTMLTableCellElement;
    act(() => {
      a1Cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    let input = container.querySelector('[data-testid="cell-input-A1"]') as HTMLInputElement;
    act(() => {
      setInputValue(input, '10');
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="cell-display-A1"]')?.textContent).toBe('10');

    // Set A2 = 5
    const a2Cell = container.querySelector('[data-testid="cell-A2"]') as HTMLTableCellElement;
    act(() => {
      a2Cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    input = container.querySelector('[data-testid="cell-input-A2"]') as HTMLInputElement;
    act(() => {
      setInputValue(input, '5');
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="cell-display-A2"]')?.textContent).toBe('5');

    // Set B1 = =A1+A2 (formula)
    const b1Cell = container.querySelector('[data-testid="cell-B1"]') as HTMLTableCellElement;
    act(() => {
      b1Cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    input = container.querySelector('[data-testid="cell-input-B1"]') as HTMLInputElement;
    act(() => {
      setInputValue(input, '=A1+A2');
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    // Should display computed value, not the formula text.
    expect(container.querySelector('[data-testid="cell-display-B1"]')?.textContent).toBe('15');

    // Re-open editor to confirm raw formula is shown for editing.
    const b1CellAfter = container.querySelector('[data-testid="cell-B1"]') as HTMLTableCellElement;
    act(() => {
      b1CellAfter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    const b1Input = container.querySelector('[data-testid="cell-input-B1"]') as HTMLInputElement;
    expect(b1Input.value).toBe('=A1+A2');
  });
});
