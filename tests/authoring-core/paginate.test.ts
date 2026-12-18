import { describe, expect, it } from 'vitest';
import { paginate, type MeasuredBlock, type PageSetup } from '../../src/authoring-core/layout/paginate';

const pageSetup: PageSetup = {
  width: 600,
  height: 400,
  margins: { top: 40, right: 50, bottom: 40, left: 50 },
};

// Content area: width = 600-50-50 = 500, height = 400-40-40 = 320

describe('paginate', () => {
  it('places blocks on a single page with y positions respecting margins', () => {
    const blocks: MeasuredBlock[] = [
      { id: 'b1', height: 60 },
      { id: 'b2', height: 40 },
      { id: 'b3', height: 20 },
    ];

    const result = paginate(blocks, pageSetup);

    expect(result.pages).toHaveLength(1);
    const page = result.pages[0];
    expect(page.index).toBe(0);
    expect(page.width).toBe(600);
    expect(page.height).toBe(400);
    expect(page.boxes).toHaveLength(3);

    // x starts at left margin, width is content width
    expect(page.boxes[0]).toMatchObject({
      blockId: 'b1',
      x: 50,
      y: 40,
      width: 500,
      height: 60,
      fromLine: 0,
      toLine: 1,
      continued: false,
    });
    expect(page.boxes[1]).toMatchObject({
      blockId: 'b2',
      x: 50,
      y: 100, // 40 + 60
      width: 500,
      height: 40,
    });
    expect(page.boxes[2]).toMatchObject({
      blockId: 'b3',
      x: 50,
      y: 140, // 100 + 40
      width: 500,
      height: 20,
    });

    // All boxes stay within content area.
    for (const box of page.boxes) {
      expect(box.x).toBe(pageSetup.margins.left);
      expect(box.y).toBeGreaterThanOrEqual(pageSetup.margins.top);
      expect(box.y + box.height).toBeLessThanOrEqual(pageSetup.height - pageSetup.margins.bottom);
      expect(box.x + box.width).toBeLessThanOrEqual(pageSetup.width - pageSetup.margins.right);
    }
  });

  it('paginates across multiple pages when content exceeds page height', () => {
    // Content height is 320. Five blocks of 100 = 500 total => 2 pages.
    const blocks: MeasuredBlock[] = [
      { id: 'b1', height: 100 },
      { id: 'b2', height: 100 },
      { id: 'b3', height: 100 },
      { id: 'b4', height: 100 },
      { id: 'b5', height: 100 },
    ];

    const result = paginate(blocks, pageSetup);

    expect(result.pages).toHaveLength(2);

    // Page 0: b1,b2,b3 fit (300), b4 would push to 400 > 320.
    expect(result.pages[0].index).toBe(0);
    expect(result.pages[0].boxes.map((b) => b.blockId)).toEqual(['b1', 'b2', 'b3']);
    expect(result.pages[0].boxes[0].y).toBe(40);
    expect(result.pages[0].boxes[1].y).toBe(140);
    expect(result.pages[0].boxes[2].y).toBe(240);

    // Page 1: b4,b5 start at top margin again.
    expect(result.pages[1].index).toBe(1);
    expect(result.pages[1].boxes.map((b) => b.blockId)).toEqual(['b4', 'b5']);
    expect(result.pages[1].boxes[0].y).toBe(40);
    expect(result.pages[1].boxes[1].y).toBe(140);

    // Margins respected on every page.
    for (const page of result.pages) {
      for (const box of page.boxes) {
        expect(box.y).toBeGreaterThanOrEqual(pageSetup.margins.top);
        expect(box.y + box.height).toBeLessThanOrEqual(pageSetup.height - pageSetup.margins.bottom);
        expect(box.x).toBe(pageSetup.margins.left);
        expect(box.width).toBe(500);
      }
    }
  });

  it('honors an explicit page break', () => {
    const blocks: MeasuredBlock[] = [
      { id: 'b1', height: 50 },
      { id: 'b2', height: 50, breakBefore: 'page' },
      { id: 'b3', height: 50 },
    ];

    const result = paginate(blocks, pageSetup);

    expect(result.pages).toHaveLength(2);
    expect(result.pages[0].boxes.map((b) => b.blockId)).toEqual(['b1']);
    expect(result.pages[1].boxes.map((b) => b.blockId)).toEqual(['b2', 'b3']);
    // After break, b2 starts at top margin.
    expect(result.pages[1].boxes[0].y).toBe(40);
    expect(result.pages[1].boxes[1].y).toBe(90);
  });

  it('splits a multi-line block across pages and respects widow/orphan minimums', () => {
    // Content height 320, line height 40 => 8 lines fit per page.
    // 9 lines total: naive split would be 8/1, which violates widowMinLines=2.
    // Engine should move one line back to page 2 => 7/2.
    const lines = Array(9).fill(40);
    const blocks: MeasuredBlock[] = [
      { id: 'b1', height: 360, lineHeights: lines },
    ];

    const result = paginate(blocks, pageSetup, { orphanMinLines: 2, widowMinLines: 2 });

    expect(result.pages).toHaveLength(2);
    expect(result.pages[0].boxes).toHaveLength(1);
    expect(result.pages[1].boxes).toHaveLength(1);

    const first = result.pages[0].boxes[0];
    const second = result.pages[1].boxes[0];

    // First fragment: 7 lines = 280px.
    expect(first.blockId).toBe('b1');
    expect(first.y).toBe(40);
    expect(first.height).toBe(280);
    expect(first.fromLine).toBe(0);
    expect(first.toLine).toBe(7);
    expect(first.continued).toBe(false);

    // Second fragment: 2 lines = 80px (satisfies widow>=2).
    expect(second.blockId).toBe('b1');
    expect(second.y).toBe(40);
    expect(second.height).toBe(80);
    expect(second.fromLine).toBe(7);
    expect(second.toLine).toBe(9);
    expect(second.continued).toBe(true);

    // Orphan/widow minimums satisfied.
    const firstLineCount = first.toLine - first.fromLine;
    const secondLineCount = second.toLine - second.fromLine;
    expect(firstLineCount).toBeGreaterThanOrEqual(2);
    expect(secondLineCount).toBeGreaterThanOrEqual(2);
  });

  it('is deterministic for the same input', () => {
    const blocks: MeasuredBlock[] = [
      { id: 'a', height: 90 },
      { id: 'b', height: 120, lineHeights: [30, 30, 30, 30] },
      { id: 'c', height: 70, breakBefore: 'page' },
      { id: 'd', height: 200, lineHeights: [50, 50, 50, 50] },
    ];

    const a = paginate(blocks, pageSetup, { orphanMinLines: 2, widowMinLines: 2 });
    const b = paginate(blocks, pageSetup, { orphanMinLines: 2, widowMinLines: 2 });

    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
