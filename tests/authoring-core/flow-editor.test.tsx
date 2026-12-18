// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FlowEditor } from '../../src/authoring-core/flow/FlowEditor';
import { createParagraph, createRun, getPlainText } from '../../src/authoring-core/flow/model';

// React 19 act() guard for tests.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setContentEditableText(el: HTMLElement, text: string) {
  el.textContent = text;
  el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
}

describe('FlowEditor (A2 foundation)', () => {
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

  it('renders a basic editor with toolbar and an initial paragraph block', () => {
    act(() => {
      root.render(<FlowEditor />);
    });

    expect(container.querySelector('[data-testid="flow-editor"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="flow-toolbar"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="flow-add-paragraph"]')?.textContent).toContain('Add paragraph');

    const kindSelect = container.querySelector('[data-testid="flow-block-kind"]') as HTMLSelectElement | null;
    expect(kindSelect).not.toBeNull();
    expect(kindSelect?.value).toBe('paragraph');

    const blocks = container.querySelectorAll('[data-testid="flow-blocks"] [data-block-kind]');
    expect(blocks.length).toBe(1);
    expect(blocks[0].getAttribute('data-block-kind')).toBe('paragraph');
    expect(blocks[0].getAttribute('role')).toBe('textbox');
    expect(container.querySelector('[data-testid="flow-active-kind"]')?.textContent).toContain('Active: Paragraph');
  });

  it('supports typing into a paragraph and reports updated model via onChange', () => {
    const onChange = vi.fn();
    const initial = {
      id: 'sec_test',
      type: 'section' as const,
      blocks: [createParagraph([createRun('')], { id: 'p1', attrs: { blockKind: 'paragraph' } })],
    };

    act(() => {
      root.render(<FlowEditor initialSection={initial} onChange={onChange} />);
    });

    const block = container.querySelector('[data-testid="flow-block-p1"]') as HTMLElement | null;
    expect(block).not.toBeNull();

    act(() => {
      block!.focus();
      setContentEditableText(block!, 'Hello world');
    });

    expect(block?.textContent).toBe('Hello world');
    expect(onChange).toHaveBeenCalled();

    const last = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(last.type).toBe('section');
    expect(last.blocks).toHaveLength(1);
    expect(last.blocks[0].id).toBe('p1');
    expect(getPlainText(last.blocks[0] as any)).toBe('Hello world');
  });

  it('adds a paragraph after the active block', () => {
    const onChange = vi.fn();
    const initial = {
      id: 'sec_test',
      type: 'section' as const,
      blocks: [createParagraph([createRun('First')], { id: 'p1', attrs: { blockKind: 'paragraph' } })],
    };

    act(() => {
      root.render(<FlowEditor initialSection={initial} onChange={onChange} />);
    });

    const first = container.querySelector('[data-testid="flow-block-p1"]') as HTMLElement;
    act(() => {
      first.focus();
    });

    const addBtn = container.querySelector('[data-testid="flow-add-paragraph"]') as HTMLButtonElement;
    act(() => {
      addBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const blocks = Array.from(container.querySelectorAll('[data-testid="flow-blocks"] [data-block-kind]'));
    expect(blocks.length).toBe(2);
    expect(blocks[0].getAttribute('data-testid')).toBe('flow-block-p1');
    expect(blocks[0].textContent).toBe('First');
    expect(blocks[1].getAttribute('data-block-kind')).toBe('paragraph');
    expect(blocks[1].textContent).toBe('');

    const last = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(last.blocks).toHaveLength(2);
    expect(last.blocks[0].id).toBe('p1');
    expect(getPlainText(last.blocks[0] as any)).toBe('First');
    expect(getPlainText(last.blocks[1] as any)).toBe('');
  });

  it('changes block type for the active block (paragraph -> heading/list)', () => {
    const onChange = vi.fn();
    const initial = {
      id: 'sec_test',
      type: 'section' as const,
      blocks: [createParagraph([createRun('Title')], { id: 'p1', attrs: { blockKind: 'paragraph' } })],
    };

    act(() => {
      root.render(<FlowEditor initialSection={initial} onChange={onChange} />);
    });

    const block = container.querySelector('[data-testid="flow-block-p1"]') as HTMLElement;
    act(() => {
      block.focus();
    });

    const select = container.querySelector('[data-testid="flow-block-kind"]') as HTMLSelectElement;

    // Change to heading1
    act(() => {
      select.value = 'heading1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    let updatedBlock = container.querySelector('[data-testid="flow-block-p1"]') as HTMLElement;
    expect(updatedBlock.getAttribute('data-block-kind')).toBe('heading1');
    expect(updatedBlock.tagName.toLowerCase()).toBe('h1');
    expect(updatedBlock.textContent).toBe('Title');
    expect(container.querySelector('[data-testid="flow-active-kind"]')?.textContent).toContain('Active: Heading 1');

    // Change to bullet list
    act(() => {
      select.value = 'bullet-list';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    updatedBlock = container.querySelector('[data-testid="flow-block-p1"]') as HTMLElement;
    expect(updatedBlock.getAttribute('data-block-kind')).toBe('bullet-list');
    expect(updatedBlock.tagName.toLowerCase()).toBe('div');
    expect(container.querySelector('[data-testid="flow-block-row-p1"]')?.textContent).toContain('•');
    expect(container.querySelector('[data-testid="flow-block-row-p1"]')?.textContent).toContain('Title');

    const last = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(last.blocks[0].attrs.blockKind).toBe('bullet-list');
    expect(getPlainText(last.blocks[0] as any)).toBe('Title');
  });
});
