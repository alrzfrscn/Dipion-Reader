// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SlideEditor } from '../../src/authoring-core/slides/SlideEditor';
import { addSlide, createDeck } from '../../src/authoring-core/slides/model';

// React 19 act() guard for tests.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function textOf(el: Element | null): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function slideIdsInList(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('[data-testid^="slide-list-item-"]')).map(
    (el) => (el as HTMLElement).dataset.slideId ?? '',
  );
}

describe('SlideEditor (A4 UI foundation)', () => {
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

  it('renders slide list, active slide frame preview, and title editor', () => {
    act(() => {
      root.render(<SlideEditor />);
    });

    expect(container.querySelector('[data-testid="slide-editor"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="slide-list"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="slide-frame-preview"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="slide-title-input"]')).not.toBeNull();

    // Default deck has one slide.
    const items = container.querySelectorAll('[data-testid^="slide-list-item-"]');
    expect(items.length).toBe(1);
    expect(textOf(container.querySelector('[data-testid="slide-count"]'))).toBe('1 slide');
    expect(textOf(container.querySelector('[data-testid="active-slide-label"]'))).toContain('Active slide: 1 / 1');

    // Preview shows title and frame size.
    expect(textOf(container.querySelector('[data-testid="slide-preview-title"]'))).toBe('Slide 1');
    const frameSize = textOf(container.querySelector('[data-testid="slide-frame-size"]'));
    expect(frameSize).toContain('Frame:');
    expect(frameSize).toContain('1123');
    expect(frameSize).toContain('794');
  });

  it('adds a slide and selects it', () => {
    act(() => {
      root.render(<SlideEditor />);
    });

    const addButton = container.querySelector('[data-testid="add-slide"]') as HTMLButtonElement;
    act(() => {
      addButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const items = container.querySelectorAll('[data-testid^="slide-list-item-"]');
    expect(items.length).toBe(2);
    expect(textOf(container.querySelector('[data-testid="slide-count"]'))).toBe('2 slides');
    expect(textOf(container.querySelector('[data-testid="active-slide-label"]'))).toContain('Active slide: 2 / 2');

    // Newly added slide is active and its title is shown.
    const activePreview = container.querySelector('[data-testid="slide-frame-preview"]') as HTMLElement;
    const activeId = activePreview.dataset.slideId;
    expect(activeId).toBeTruthy();
    const activeListItem = container.querySelector(`[data-testid="slide-list-item-${activeId}"]`);
    expect(activeListItem?.getAttribute('aria-pressed')).toBe('true');
    expect(textOf(container.querySelector('[data-testid="slide-preview-title"]'))).toBe('Slide 2');
  });

  it('moves the active slide up and down using the slides model ordering', () => {
    const base = createDeck({ id: 'deck-test' });
    const d1 = addSlide(base, { id: 's1', title: 'First' });
    const d2 = addSlide(d1, { id: 's2', title: 'Second' });
    const deck = addSlide(d2, { id: 's3', title: 'Third' });

    act(() => {
      root.render(<SlideEditor initialDeck={deck} />);
    });

    expect(slideIdsInList(container)).toEqual(['s1', 's2', 's3']);

    // Select the second slide.
    const second = container.querySelector('[data-testid="slide-list-item-s2"]') as HTMLButtonElement;
    act(() => {
      second.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(textOf(container.querySelector('[data-testid="active-slide-label"]'))).toContain('Active slide: 2 / 3');

    // Move it up.
    const moveUp = container.querySelector('[data-testid="move-slide-up"]') as HTMLButtonElement;
    act(() => {
      moveUp.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(slideIdsInList(container)).toEqual(['s2', 's1', 's3']);
    expect(textOf(container.querySelector('[data-testid="active-slide-label"]'))).toContain('Active slide: 1 / 3');
    expect((container.querySelector('[data-testid="slide-frame-preview"]') as HTMLElement).dataset.slideId).toBe('s2');

    // Move it down twice.
    const moveDown = container.querySelector('[data-testid="move-slide-down"]') as HTMLButtonElement;
    act(() => {
      moveDown.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    act(() => {
      moveDown.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(slideIdsInList(container)).toEqual(['s1', 's3', 's2']);
    expect(textOf(container.querySelector('[data-testid="active-slide-label"]'))).toContain('Active slide: 3 / 3');
  });

  it('edits the active slide title and reflects it in the list and preview', () => {
    const base = createDeck({ id: 'deck-edit' });
    const deck = addSlide(base, { id: 's-edit', title: 'Original title' });

    act(() => {
      root.render(<SlideEditor initialDeck={deck} />);
    });

    const input = container.querySelector('[data-testid="slide-title-input"]') as HTMLInputElement;
    expect(input.value).toBe('Original title');

    // Simulate a controlled input change.
    const setValue = (value: string) => {
      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      nativeInputValueSetter?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };

    act(() => {
      setValue('Updated title');
    });

    expect((container.querySelector('[data-testid="slide-title-input"]') as HTMLInputElement).value).toBe('Updated title');
    expect(textOf(container.querySelector('[data-testid="slide-preview-title"]'))).toBe('Updated title');
    expect(textOf(container.querySelector('[data-testid="slide-list-title-s-edit"]'))).toBe('Updated title');
  });

  it('selects a slide from the list and shows its preview', () => {
    const base = createDeck({ id: 'deck-select' });
    const d1 = addSlide(base, { id: 'a', title: 'Alpha' });
    const deck = addSlide(d1, { id: 'b', title: 'Beta' });

    act(() => {
      root.render(<SlideEditor initialDeck={deck} />);
    });

    // Initially first slide is active.
    expect((container.querySelector('[data-testid="slide-frame-preview"]') as HTMLElement).dataset.slideId).toBe('a');

    const b = container.querySelector('[data-testid="slide-list-item-b"]') as HTMLButtonElement;
    act(() => {
      b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect((container.querySelector('[data-testid="slide-frame-preview"]') as HTMLElement).dataset.slideId).toBe('b');
    expect(textOf(container.querySelector('[data-testid="slide-preview-title"]'))).toBe('Beta');
    expect((container.querySelector('[data-testid="slide-title-input"]') as HTMLInputElement).value).toBe('Beta');
    expect(textOf(container.querySelector('[data-testid="active-slide-label"]'))).toContain('Active slide: 2 / 2');
  });
});
