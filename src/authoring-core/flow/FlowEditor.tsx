import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createParagraph,
  createRun,
  getPlainText,
  insertBlockAfter,
  type Block,
  type Paragraph,
  type Section,
} from './model';

export type FlowBlockKind = 'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'bullet-list' | 'numbered-list';

export interface FlowEditorProps {
  /** Optional initial document section. When omitted, starts with one empty paragraph. */
  initialSection?: Section;
  /** Called whenever the section model changes. */
  onChange?: (section: Section) => void;
  className?: string;
}

function blockKindOf(block: Block): FlowBlockKind {
  if (block.type !== 'paragraph') return 'paragraph';
  const kind = block.attrs?.blockKind;
  if (
    kind === 'paragraph' ||
    kind === 'heading1' ||
    kind === 'heading2' ||
    kind === 'heading3' ||
    kind === 'bullet-list' ||
    kind === 'numbered-list'
  ) {
    return kind;
  }
  return 'paragraph';
}

function paragraphWithTextAndKind(base: Paragraph, text: string, kind: FlowBlockKind): Paragraph {
  return {
    ...base,
    runs: [createRun(text, { id: base.runs[0]?.id, marks: base.runs[0]?.marks })],
    attrs: { ...(base.attrs ?? {}), blockKind: kind },
  };
}

function createEmptyParagraph(kind: FlowBlockKind = 'paragraph'): Paragraph {
  return createParagraph([createRun('')], { attrs: { blockKind: kind } });
}

function createInitialSection(): Section {
  const p = createEmptyParagraph('paragraph');
  return { id: 'sec_flow_editor', type: 'section', blocks: [p] };
}

function isParagraph(block: Block): block is Paragraph {
  return block.type === 'paragraph';
}

function labelForKind(kind: FlowBlockKind): string {
  switch (kind) {
    case 'heading1':
      return 'Heading 1';
    case 'heading2':
      return 'Heading 2';
    case 'heading3':
      return 'Heading 3';
    case 'bullet-list':
      return 'Bullet list';
    case 'numbered-list':
      return 'Numbered list';
    case 'paragraph':
    default:
      return 'Paragraph';
  }
}

type EditableBlockProps = {
  block: Paragraph;
  index: number;
  isActive: boolean;
  onFocus: () => void;
  onInputText: (text: string) => void;
};

function EditableBlock({ block, index, isActive, onFocus, onInputText }: EditableBlockProps) {
  const ref = useRef<HTMLElement | null>(null);
  const kind = blockKindOf(block);
  const text = getPlainText(block);

  // Sync DOM text when the model changes externally (e.g. block type switch / load)
  // but avoid clobbering the caret while the user is actively typing in this block.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const current = el.textContent ?? '';
    if (current !== text && document.activeElement !== el) {
      el.textContent = text;
    }
  });

  const common = {
    ref: (node: HTMLElement | null) => {
      ref.current = node;
      // When the underlying DOM node changes (e.g. tag switch), sync immediately.
      if (node && node.textContent !== text && document.activeElement !== node) {
        node.textContent = text;
      }
    },
    'data-testid': `flow-block-${block.id}`,
    'data-block-kind': kind,
    className: `flow-block flow-block-${kind}${isActive ? ' is-active' : ''}`,
    contentEditable: true,
    suppressContentEditableWarning: true,
    role: 'textbox' as const,
    'aria-label': labelForKind(kind),
    onFocus,
    onInput: (e: React.FormEvent<HTMLElement>) => onInputText(e.currentTarget.textContent ?? ''),
    style: {
      outline: 'none',
      whiteSpace: 'pre-wrap' as const,
      minHeight: '1.4em',
      padding: '4px 2px',
      flex: 1,
    },
  };

  const marker =
    kind === 'bullet-list' ? (
      <span aria-hidden="true" data-testid={`flow-marker-${block.id}`} style={{ width: 20, userSelect: 'none' }}>
        •
      </span>
    ) : kind === 'numbered-list' ? (
      <span aria-hidden="true" data-testid={`flow-marker-${block.id}`} style={{ width: 20, userSelect: 'none' }}>
        {index + 1}.
      </span>
    ) : null;

  const Tag = kind === 'heading1' ? 'h1' : kind === 'heading2' ? 'h2' : kind === 'heading3' ? 'h3' : 'div';

  return (
    <div data-testid={`flow-block-row-${block.id}`} style={{ display: 'flex', alignItems: 'flex-start', gap: 4 }}>
      {marker}
      {React.createElement(Tag as any, common)}
    </div>
  );
}

export function FlowEditor({ initialSection, onChange, className }: FlowEditorProps) {
  const [section, setSection] = useState<Section>(() => initialSection ?? createInitialSection());
  const [activeBlockId, setActiveBlockId] = useState<string | null>(() => {
    const first = (initialSection ?? createInitialSection()).blocks[0];
    return first?.id ?? null;
  });

  const blocks = section.blocks;

  const activeBlock = useMemo(
    () => blocks.find((b) => b.id === activeBlockId) ?? blocks[0] ?? null,
    [blocks, activeBlockId],
  );

  function commit(next: Section) {
    setSection(next);
    onChange?.(next);
  }

  function updateBlock(blockId: string, updater: (p: Paragraph) => Paragraph) {
    const next: Section = {
      ...section,
      blocks: section.blocks.map((b) => {
        if (b.id !== blockId || !isParagraph(b)) return b;
        return updater(b);
      }),
    };
    commit(next);
  }

  function handleInput(blockId: string, text: string) {
    updateBlock(blockId, (p) => paragraphWithTextAndKind(p, text, blockKindOf(p)));
  }

  function handleAddParagraph() {
    const kind: FlowBlockKind = 'paragraph';
    const newBlock = createEmptyParagraph(kind);
    const afterId = activeBlock?.id ?? section.blocks[section.blocks.length - 1]?.id ?? null;
    const next = insertBlockAfter(section, afterId, newBlock);
    commit(next);
    setActiveBlockId(newBlock.id);
  }

  function handleChangeKind(kind: FlowBlockKind) {
    if (!activeBlock || !isParagraph(activeBlock)) return;
    updateBlock(activeBlock.id, (p) => paragraphWithTextAndKind(p, getPlainText(p), kind));
  }

  const activeKind = activeBlock && isParagraph(activeBlock) ? blockKindOf(activeBlock) : 'paragraph';

  return (
    <div data-testid="flow-editor" className={className} style={{ fontFamily: 'sans-serif' }}>
      <div
        data-testid="flow-toolbar"
        style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}
      >
        <button type="button" data-testid="flow-add-paragraph" onClick={handleAddParagraph}>
          Add paragraph
        </button>
        <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          <span>Block type</span>
          <select
            data-testid="flow-block-kind"
            value={activeKind}
            onChange={(e) => handleChangeKind(e.target.value as FlowBlockKind)}
          >
            <option value="paragraph">Paragraph</option>
            <option value="heading1">Heading 1</option>
            <option value="heading2">Heading 2</option>
            <option value="heading3">Heading 3</option>
            <option value="bullet-list">Bullet list</option>
            <option value="numbered-list">Numbered list</option>
          </select>
        </label>
        <span data-testid="flow-active-kind">Active: {labelForKind(activeKind)}</span>
      </div>

      <div data-testid="flow-blocks" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {blocks.map((block, i) => {
          if (!isParagraph(block)) {
            return (
              <div key={block.id} data-testid={`flow-block-${block.id}`} className="flow-block flow-block-table">
                [table]
              </div>
            );
          }
          return (
            <EditableBlock
              key={block.id}
              block={block}
              index={i}
              isActive={block.id === (activeBlock?.id ?? null)}
              onFocus={() => setActiveBlockId(block.id)}
              onInputText={(text) => handleInput(block.id, text)}
            />
          );
        })}
      </div>
    </div>
  );
}

export default FlowEditor;
