/** Geometry for the continuous page list, independent of the DOM. */

export interface RowSize {
  width: number;
  height: number;
}

export interface RowLayout {
  /** Top of each row relative to the first row. */
  tops: number[];
  heights: number[];
  widths: number[];
  /** First row top to last row bottom; excludes outer padding. */
  totalHeight: number;
  maxWidth: number;
}

export function measureRows(rows: number[][], sizeOf: (index: number) => RowSize, gap: number): RowLayout {
  const tops: number[] = [];
  const heights: number[] = [];
  const widths: number[] = [];
  let top = 0;
  let maxWidth = 0;
  rows.forEach((row, rowIndex) => {
    let width = 0;
    let height = 0;
    row.forEach((index, position) => {
      const size = sizeOf(index);
      width += size.width;
      height = Math.max(height, size.height);
      if (position > 0) width += gap;
    });
    if (rowIndex > 0) top += gap;
    tops.push(top);
    heights.push(height);
    widths.push(width);
    top += height;
    maxWidth = Math.max(maxWidth, width);
  });
  return { tops, heights, widths, totalHeight: top, maxWidth };
}

/** Row nearest to `y` by centre; gaps resolve to one of their neighbours. */
export function rowAt(tops: number[], heights: number[], y: number): number {
  const count = tops.length;
  if (count === 0) return -1;
  let low = 0;
  let high = count - 1;
  let found = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (tops[mid] <= y) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (found === count - 1) return found;
  const before = Math.abs(y - (tops[found] + heights[found] / 2));
  const after = Math.abs(y - (tops[found + 1] + heights[found + 1] / 2));
  return after < before ? found + 1 : found;
}

/** Inclusive range of rows intersecting the viewport plus `overscan`. */
export function visibleRows(
  tops: number[],
  heights: number[],
  scrollTop: number,
  viewportHeight: number,
  overscan: number,
): { start: number; end: number } {
  const count = tops.length;
  if (count === 0) return { start: 0, end: -1 };
  const top = scrollTop - overscan;
  const bottom = scrollTop + viewportHeight + overscan;

  let low = 0;
  let high = count - 1;
  let start = count;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (tops[mid] + heights[mid] >= top) {
      start = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  low = 0;
  high = count - 1;
  let end = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (tops[mid] <= bottom) {
      end = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return start > end ? { start: 0, end: -1 } : { start, end };
}
