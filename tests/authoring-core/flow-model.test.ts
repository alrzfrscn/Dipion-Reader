import { describe, expect, it } from 'vitest';
import {
  applyTextRangeReplace,
  createParagraph,
  createRun,
  getPlainText,
  insertBlockAfter,
  splitParagraph,
  type Block,
  type Paragraph,
  type Section,
} from '../../src/authoring-core/flow/model';

function sectionWith(blocks: Block[], id = 'sec_1'): Section {
  return { id, type: 'section', blocks };
}

describe('flow model (A2 foundation)', () => {
  it('creates runs and paragraphs with stable ids and cloned inputs', () => {
    const marks = [{ type: 'bold' }];
    const attrs = { styleId: 'Normal' };
    const run = createRun('Hello', { id: 'r1', marks, attrs });
    const para = createParagraph([run], { id: 'p1', attrs: { dir: 'rtl' } });

    expect(run).toEqual({
      id: 'r1',
      type: 'run',
      text: 'Hello',
      marks: [{ type: 'bold' }],
      attrs: { styleId: 'Normal' },
    });
    expect(para.id).toBe('p1');
    expect(para.type).toBe('paragraph');
    expect(para.runs).toHaveLength(1);
    expect(para.runs[0].id).toBe('r1');
    expect(getPlainText(para)).toBe('Hello');

    // immutability of inputs
    marks.push({ type: 'italic' });
    (attrs as any).styleId = 'Changed';
    expect(run.marks).toEqual([{ type: 'bold' }]);
    expect(run.attrs).toEqual({ styleId: 'Normal' });

    para.runs[0].text = 'MUTATED';
    expect(run.text).toBe('Hello');
  });

  it('inserts a block after a target block immutably', () => {
    const p1 = createParagraph([createRun('A')], { id: 'p1' });
    const p2 = createParagraph([createRun('B')], { id: 'p2' });
    const p3 = createParagraph([createRun('C')], { id: 'p3' });
    const section = sectionWith([p1, p2], 's1');

    const next = insertBlockAfter(section, 'p1', p3);

    expect(next).not.toBe(section);
    expect(next.blocks.map((b) => b.id)).toEqual(['p1', 'p3', 'p2']);
    expect(section.blocks.map((b) => b.id)).toEqual(['p1', 'p2']); // original unchanged
    expect(next.blocks[0]).not.toBe(p1); // cloned
    expect(next.id).toBe('s1');

    // insert at beginning
    const p0 = createParagraph([createRun('Start')], { id: 'p0' });
    const next2 = insertBlockAfter(section, null, p0);
    expect(next2.blocks.map((b) => b.id)).toEqual(['p0', 'p1', 'p2']);
  });

  it('replaces text across run boundaries and preserves paragraph/run ids', () => {
    const p: Paragraph = createParagraph(
      [
        createRun('Hello ', { id: 'r1', marks: [{ type: 'bold' }] }),
        createRun('world', { id: 'r2', marks: [{ type: 'italic' }] }),
      ],
      { id: 'p1', attrs: { styleId: 'Body' } },
    );

    const next = applyTextRangeReplace(p, 3, 8, 'p EVERY');

    // "Hello " + "world" => replace [3,8) ("lo wo") with "p EVERY" => "Hel" + "p EVERY" + "rld"
    expect(getPlainText(next)).toBe('Help EVERYrld');
    expect(next.id).toBe('p1');
    expect(next.type).toBe('paragraph');
    expect(next.attrs).toEqual({ styleId: 'Body' });
    // start run keeps its id and marks; replacement was inserted into it
    expect(next.runs[0].id).toBe('r1');
    expect(next.runs[0].marks).toEqual([{ type: 'bold' }]);
    expect(next.runs[0].text).toBe('Help EVERY');
    // tail of end run preserved as its own run
    expect(next.runs[1].id).toBe('r2');
    expect(next.runs[1].marks).toEqual([{ type: 'italic' }]);
    expect(next.runs[1].text).toBe('rld');

    // immutability
    expect(getPlainText(p)).toBe('Hello world');
    expect(p.runs[0].text).toBe('Hello ');
    expect(p.runs[1].text).toBe('world');
  });

  it('supports insertion and deletion at range boundaries', () => {
    const p = createParagraph([createRun('abcd', { id: 'r1' })], { id: 'p1' });

    const inserted = applyTextRangeReplace(p, 2, 2, 'XX');
    expect(getPlainText(inserted)).toBe('abXXcd');
    expect(inserted.id).toBe('p1');
    expect(inserted.runs[0].id).toBe('r1');

    const deleted = applyTextRangeReplace(p, 1, 3, '');
    expect(getPlainText(deleted)).toBe('ad');
    expect(deleted.id).toBe('p1');
    expect(deleted.runs[0].id).toBe('r1');

    // original unchanged
    expect(getPlainText(p)).toBe('abcd');
  });

  it('splits a paragraph at an offset, preserving left id and immutability', () => {
    const p = createParagraph(
      [
        createRun('Hello ', { id: 'r1', marks: [{ type: 'bold' }] }),
        createRun('world', { id: 'r2' }),
      ],
      { id: 'p1', attrs: { dir: 'rtl' } },
    );

    const [left, right] = splitParagraph(p, 6, 'p2');

    expect(getPlainText(left)).toBe('Hello ');
    expect(getPlainText(right)).toBe('world');
    expect(left.id).toBe('p1');
    expect(right.id).toBe('p2');
    expect(left.attrs).toEqual({ dir: 'rtl' });
    expect(right.attrs).toEqual({ dir: 'rtl' });

    // left keeps original run id for the kept piece
    expect(left.runs[0].id).toBe('r1');
    expect(left.runs[0].marks).toEqual([{ type: 'bold' }]);
    // right gets the moved run with preserved id (boundary split)
    expect(right.runs[0].id).toBe('r2');

    // original untouched
    expect(getPlainText(p)).toBe('Hello world');
    expect(p.runs.map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('splits inside a run and keeps left run id while giving right a new run id', () => {
    const p = createParagraph([createRun('abcdef', { id: 'r1', marks: [{ type: 'bold' }] })], { id: 'p1' });

    const [left, right] = splitParagraph(p, 3, 'p2');

    expect(getPlainText(left)).toBe('abc');
    expect(getPlainText(right)).toBe('def');
    expect(left.runs[0].id).toBe('r1');
    expect(left.runs[0].marks).toEqual([{ type: 'bold' }]);
    expect(right.runs[0].id).not.toBe('r1'); // split-off gets fresh id
    expect(right.runs[0].marks).toEqual([{ type: 'bold' }]);
    expect(right.runs[0].type).toBe('run');
    // original unchanged
    expect(p.runs[0].text).toBe('abcdef');
  });

  it('throws on invalid ranges/offsets and missing insert target', () => {
    const p = createParagraph([createRun('abc', { id: 'r1' })], { id: 'p1' });
    expect(() => applyTextRangeReplace(p, -1, 1, 'x')).toThrow();
    expect(() => applyTextRangeReplace(p, 2, 1, 'x')).toThrow();
    expect(() => applyTextRangeReplace(p, 0, 9, 'x')).toThrow();
    expect(() => splitParagraph(p, -1)).toThrow();
    expect(() => splitParagraph(p, 4)).toThrow();

    const section = sectionWith([p], 's1');
    expect(() => insertBlockAfter(section, 'missing', createParagraph([], { id: 'p2' }))).toThrow(/Block not found/);
  });
});
