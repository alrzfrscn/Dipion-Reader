export type Insets = { top: number; right: number; bottom: number; left: number };

export type PageSetup = {
  width: number;
  height: number;
  margins: Insets;
};

export type MeasuredBlock = {
  /** Stable block identifier. */
  id: string;
  /** Total block height in layout units. When lineHeights is provided, this is ignored in favor of sum(lineHeights). */
  height: number;
  /**
   * Heights of individual lines. When provided, the block may be split across pages
   * and widow/orphan rules apply. When omitted, the block is treated as an atomic unit.
   */
  lineHeights?: number[];
  /** Force a page break before this block (unless it is already at the top of a fresh page). */
  breakBefore?: 'page' | 'auto';
  /** Optional kind label carried through to placed boxes. */
  kind?: string;
};

export type PaginationOptions = {
  /**
   * Minimum number of lines that must remain at the bottom of the current page
   * when a block is split (orphan protection). Default: 1.
   */
  orphanMinLines?: number;
  /**
   * Minimum number of lines that must be carried to the next page when a block
   * is split (widow protection). Default: 1.
   */
  widowMinLines?: number;
};

export type PlacedBlock = {
  blockId: string;
  kind?: string;
  /** X position of the block box (left content edge). */
  x: number;
  /** Y position of the block box (top of this fragment, page-local). */
  y: number;
  /** Width of the content area. */
  width: number;
  /** Height of this placed fragment. */
  height: number;
  /** 0-based line index within the original block where this fragment starts. */
  fromLine: number;
  /** Exclusive 0-based line index within the original block where this fragment ends. */
  toLine: number;
  /** True when this fragment is a continuation from a previous page. */
  continued: boolean;
};

export type PaginatedPage = {
  index: number;
  width: number;
  height: number;
  boxes: PlacedBlock[];
};

export type PaginatedDocument = {
  pages: PaginatedPage[];
};

function normalizeInsets(margins: Insets): Insets {
  return {
    top: Number.isFinite(margins.top) ? margins.top : 0,
    right: Number.isFinite(margins.right) ? margins.right : 0,
    bottom: Number.isFinite(margins.bottom) ? margins.bottom : 0,
    left: Number.isFinite(margins.left) ? margins.left : 0,
  };
}

function contentMetrics(pageSetup: PageSetup): { contentWidth: number; contentHeight: number; contentTop: number; contentLeft: number } {
  const m = normalizeInsets(pageSetup.margins);
  const contentWidth = Math.max(0, pageSetup.width - m.left - m.right);
  const contentHeight = Math.max(0, pageSetup.height - m.top - m.bottom);
  return { contentWidth, contentHeight, contentTop: m.top, contentLeft: m.left };
}

function sum(nums: number[]): number {
  let total = 0;
  for (const n of nums) total += n;
  return total;
}

function blockLineHeights(block: MeasuredBlock): number[] {
  if (block.lineHeights && block.lineHeights.length > 0) {
    // Defensive copy not needed (read-only), but we do normalize negatives to 0.
    return block.lineHeights.map((h) => (Number.isFinite(h) && h > 0 ? h : 0));
  }
  const h = Number.isFinite(block.height) && block.height > 0 ? block.height : 0;
  return [h];
}

function isAtomicBlock(block: MeasuredBlock): boolean {
  return !block.lineHeights || block.lineHeights.length === 0;
}

type LayoutCursor = {
  pages: PaginatedPage[];
  pageIndex: number;
  y: number; // current y within page (page-local). starts at contentTop
};

function makePage(pageSetup: PageSetup, index: number): PaginatedPage {
  return {
    index,
    width: pageSetup.width,
    height: pageSetup.height,
    boxes: [],
  };
}

function ensurePage(cursor: LayoutCursor, pageSetup: PageSetup): PaginatedPage {
  if (cursor.pages.length === 0) {
    const p = makePage(pageSetup, 0);
    cursor.pages.push(p);
    cursor.pageIndex = 0;
  }
  return cursor.pages[cursor.pageIndex];
}

function startNewPage(cursor: LayoutCursor, pageSetup: PageSetup, contentTop: number): PaginatedPage {
  const nextIndex = cursor.pages.length === 0 ? 0 : cursor.pageIndex + 1;
  const page = makePage(pageSetup, nextIndex);
  cursor.pages.push(page);
  cursor.pageIndex = nextIndex;
  cursor.y = contentTop;
  return page;
}

function pageHasContent(page: PaginatedPage): boolean {
  return page.boxes.length > 0;
}

/**
 * Paginate measured blocks into pages with placed boxes and y positions.
 *
 * - Deterministic: same input => same output.
 * - Respects page margins (content area).
 * - Supports explicit page breaks (`breakBefore: 'page'`).
 * - Supports simple widow/orphan control when lineHeights are provided.
 *
 * Widow/orphan behavior (when splitting a multi-line block):
 * - `orphanMinLines`: minimum lines kept on the current page.
 * - `widowMinLines`: minimum lines carried to the next page.
 * If the constraints cannot be satisfied (e.g. block is too small / page too small),
 * the engine degrades gracefully by placing as many lines as fit, and always makes progress.
 */
export function paginate(
  blocks: MeasuredBlock[],
  pageSetup: PageSetup,
  options: PaginationOptions = {},
): PaginatedDocument {
  const orphanMinLines = Math.max(1, Math.floor(options.orphanMinLines ?? 1));
  const widowMinLines = Math.max(1, Math.floor(options.widowMinLines ?? 1));

  const { contentWidth, contentHeight, contentTop, contentLeft } = contentMetrics(pageSetup);
  const contentBottom = contentTop + contentHeight;

  const cursor: LayoutCursor = { pages: [], pageIndex: 0, y: contentTop };
  ensurePage(cursor, pageSetup);

  for (const block of blocks) {
    const lines = blockLineHeights(block);
    const totalLines = lines.length;
    const atomic = isAtomicBlock(block);

    // Forced page break: if current page already has content, move to a fresh page.
    if (block.breakBefore === 'page') {
      const current = ensurePage(cursor, pageSetup);
      if (pageHasContent(current)) {
        startNewPage(cursor, pageSetup, contentTop);
      } else {
        cursor.y = contentTop;
      }
    }

    let lineOffset = 0; // index into lines already placed
    let continued = false;

    while (lineOffset < totalLines) {
      const page = ensurePage(cursor, pageSetup);
      const remaining = contentBottom - cursor.y;

      // How many lines fit from lineOffset starting at cursor.y?
      let fitCount = 0;
      let fitHeight = 0;
      for (let i = lineOffset; i < totalLines; i++) {
        const h = lines[i];
        // Allow a line that exactly fits.
        if (fitHeight + h <= remaining || fitCount === 0 && remaining <= 0) {
          // If remaining <= 0 and nothing placed on this page, we must still make progress
          // (place one line) to avoid an infinite loop on degenerate page sizes.
          if (fitHeight + h > remaining && !(fitCount === 0 && remaining <= 0)) break;
          fitHeight += h;
          fitCount++;
          // If we overfilled on a degenerate page, place only this one line and move on.
          if (fitHeight > remaining && fitCount === 1) break;
        } else {
          break;
        }
      }

      const linesLeft = totalLines - lineOffset;

      // Everything fits on current page.
      if (fitCount >= linesLeft) {
        const height = sum(lines.slice(lineOffset, totalLines));
        page.boxes.push({
          blockId: block.id,
          ...(block.kind ? { kind: block.kind } : {}),
          x: contentLeft,
          y: cursor.y,
          width: contentWidth,
          height,
          fromLine: lineOffset,
          toLine: totalLines,
          continued,
        });
        cursor.y += height;
        lineOffset = totalLines;
        break;
      }

      // Not everything fits.
      // If the block is atomic (no lineHeights), we can't split it: move to next page
      // unless we're already at the top of a fresh page, in which case we must place it.
      if (atomic) {
        const height = lines[0] ?? 0;
        const atPageTop = !pageHasContent(page) && cursor.y === contentTop;
        if (atPageTop) {
          // Place oversized atomic block on this page (overflows) to make progress.
          page.boxes.push({
            blockId: block.id,
            ...(block.kind ? { kind: block.kind } : {}),
            x: contentLeft,
            y: cursor.y,
            width: contentWidth,
            height,
            fromLine: 0,
            toLine: 1,
            continued: false,
          });
          cursor.y += height;
          lineOffset = totalLines;
          break;
        }
        // Move to next page and retry.
        startNewPage(cursor, pageSetup, contentTop);
        continued = false;
        continue;
      }

      // Splittable block: decide how many lines to keep on this page.
      let keep = fitCount;

      // Apply orphan/widow constraints.
      // orphanMinLines: minimum lines left on current page fragment.
      // widowMinLines: minimum lines carried to next page fragment.
      if (keep > 0 && keep < linesLeft) {
        const carry = linesLeft - keep;
        if (carry < widowMinLines) {
          // Carry too few to next page -> try to keep fewer on this page.
          keep = linesLeft - widowMinLines;
        }
        if (keep < orphanMinLines) {
          // Would leave too few on current page -> push whole remainder to next page.
          keep = 0;
        }
      }

      // If we decided to keep 0 (or couldn't fit any), move to next page.
      if (keep <= 0) {
        const atPageTop = !pageHasContent(page) && cursor.y === contentTop;
        if (atPageTop) {
          // Degenerate case (e.g. contentHeight smaller than one line): force place at least one line.
          keep = Math.max(1, Math.min(fitCount, linesLeft));
          // If fitCount was 0 due to zero remaining, still force 1 line.
          if (fitCount === 0) keep = 1;
        } else {
          startNewPage(cursor, pageSetup, contentTop);
          // continued stays as-is (false if we haven't placed any fragment of this block yet)
          continue;
        }
      }

      // If keeping everything that fits but widow/orphan would be violated and we are at page top,
      // we already handled; if not at top and keep got reduced to 0, we handled.
      // Final safety: ensure we make progress.
      if (keep <= 0) keep = 1;

      // Also ensure we don't keep more than available.
      if (keep > linesLeft) keep = linesLeft;

      // If this would leave a widow on the next page AND we can avoid it by moving the whole block,
      // but only when we haven't placed anything on this page. (Handled above.)
      // One more case: keep == linesLeft should have been handled; guard.
      if (keep >= linesLeft) {
        const height = sum(lines.slice(lineOffset, totalLines));
        page.boxes.push({
          blockId: block.id,
          ...(block.kind ? { kind: block.kind } : {}),
          x: contentLeft,
          y: cursor.y,
          width: contentWidth,
          height,
          fromLine: lineOffset,
          toLine: totalLines,
          continued,
        });
        cursor.y += height;
        lineOffset = totalLines;
        break;
      }

      const fragmentHeight = sum(lines.slice(lineOffset, lineOffset + keep));
      page.boxes.push({
        blockId: block.id,
        ...(block.kind ? { kind: block.kind } : {}),
        x: contentLeft,
        y: cursor.y,
        width: contentWidth,
        height: fragmentHeight,
        fromLine: lineOffset,
        toLine: lineOffset + keep,
        continued,
      });
      lineOffset += keep;
      continued = true;
      cursor.y += fragmentHeight;

      // Move to next page for the remainder.
      if (lineOffset < totalLines) {
        startNewPage(cursor, pageSetup, contentTop);
      }
    }
  }

  return { pages: cursor.pages };
}
