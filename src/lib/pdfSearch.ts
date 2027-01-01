import { create } from "zustand";
import { getPdfPagePlainText, getPdfPageText } from "./pdfEngine";
import { normalizeSearchText, searchTextContains } from "./searchText";
import type { DocumentPage, DocumentTab } from "./types";

export { normalizeSearchText, searchTextContains } from "./searchText";

const PDF_PT_TO_MM = 25.4 / 72;

export interface SearchMatch {
  /** 0-based page index inside the tab. */
  pageIndex: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  source: "pdf" | "text";
}

export interface TextRunMatch {
  /** Original string index range, end exclusive. */
  start: number;
  end: number;
}

interface NormalizedRun {
  text: string;
  /** normalized UTF-16 index → source cluster start. */
  starts: number[];
  /** normalized UTF-16 index → source cluster end, exclusive. */
  ends: number[];
}

/**
 * Normalises whole code-point clusters so NFKC can compose `e` + `◌́` and fold
 * non-BMP letters, while every normalized unit still maps to its source range.
 */
function normalizeWithMap(value: string): NormalizedRun {
  const chars: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let clusterStart = 0;
  let clusterEnd = 0;
  let cluster = "";
  const flush = () => {
    if (!cluster) return;
    const normalized = normalizeSearchText(cluster);
    for (let index = 0; index < normalized.length; index += 1) {
      chars.push(normalized[index]);
      starts.push(clusterStart);
      ends.push(clusterEnd);
    }
  };
  for (let index = 0; index < value.length; ) {
    const char = String.fromCodePoint(value.codePointAt(index)!);
    if (cluster && /\p{M}/u.test(char)) {
      cluster += char;
    } else {
      flush();
      cluster = char;
      clusterStart = index;
    }
    clusterEnd = index + char.length;
    index += char.length;
  }
  flush();
  return { text: chars.join(""), starts, ends };
}

function codePointBefore(value: string, index: number): string | undefined {
  if (index <= 0) return undefined;
  const low = value.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = value.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) return value.slice(index - 2, index);
  }
  return value[index - 1];
}

function codePointAfter(value: string, index: number): string | undefined {
  return index < value.length ? String.fromCodePoint(value.codePointAt(index)!) : undefined;
}

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}]/u.test(char);
}

/** Matches of `query` inside `value`, in original string indices. */
export function findTextMatches(value: string, query: string, wholeWord = false): TextRunMatch[] {
  const needle = normalizeSearchText(query);
  if (!needle) return [];
  const run = normalizeWithMap(value);
  const matches: TextRunMatch[] = [];
  let from = 0;
  while (from <= run.text.length - needle.length) {
    const index = run.text.indexOf(needle, from);
    if (index < 0) break;
    const start = run.starts[index] ?? 0;
    const end = run.ends[index + needle.length - 1] ?? value.length;
    if (!wholeWord || (!isWordChar(codePointBefore(value, start)) && !isWordChar(codePointAfter(value, end)))) {
      matches.push({ start, end });
    }
    from = index + Math.max(1, needle.length);
  }
  // Legacy fonts drawing visual-order runs cannot be sliced word by word.
  if (!wholeWord && matches.length === 0 && searchTextContains(value, needle)) {
    matches.push({ start: 0, end: value.length });
  }
  return matches;
}

interface PdfTextItem {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}

/** Horizontal slice of one text item that covers `[startIndex, endIndex)`. */
export function pdfTextRect(
  item: PdfTextItem,
  startIndex: number,
  endIndex: number,
  viewportHeight: number,
): Pick<SearchMatch, "xMm" | "yMm" | "widthMm" | "heightMm"> {
  const transform = item.transform ?? [1, 0, 0, 1, 0, 0];
  const fontSize = Math.hypot(transform[2] ?? 0, transform[3] ?? 0) || 10;
  const heightPt = item.height && item.height > 0 ? item.height : fontSize;
  const text = item.str ?? "";
  const total = Math.max(1, text.length);
  const start = Math.min(total, Math.max(0, startIndex));
  const end = Math.min(total, Math.max(start, endIndex));
  const widthMm = Math.max(2, (item.width ?? 0) * PDF_PT_TO_MM);
  // RTL text starts at the right edge and flows left.
  const rtl = /[\u0600-\u06FF]/.test(text);
  const offsetRatio = rtl ? (total - end) / total : start / total;
  return {
    xMm: Math.max(0, transform[4] * PDF_PT_TO_MM + offsetRatio * widthMm),
    yMm: Math.max(0, (viewportHeight - transform[5] - heightPt) * PDF_PT_TO_MM),
    widthMm: Math.max(1.5, ((end - start) / total) * widthMm),
    heightMm: Math.max(2, heightPt * PDF_PT_TO_MM),
  };
}

function pdfPageMatches(
  page: DocumentPage,
  pageIndex: number,
  needle: string,
  viewportHeight: number,
  items: PdfTextItem[],
  wholeWord: boolean,
): SearchMatch[] {
  const matches: SearchMatch[] = [];
  for (const item of items) {
    if (typeof item.str !== "string" || !item.str.trim() || !Array.isArray(item.transform)) continue;
    for (const run of findTextMatches(item.str, needle, wholeWord)) {
      matches.push({ pageIndex, ...pdfTextRect(item, run.start, run.end, viewportHeight), source: "pdf" });
    }
  }
  for (const annotation of page.annotations) {
    if (annotation.type !== "text" || findTextMatches(annotation.text, needle, wholeWord).length === 0) continue;
    matches.push({
      pageIndex,
      xMm: annotation.xMm,
      yMm: annotation.yMm,
      widthMm: Math.max(2, annotation.widthMm),
      heightMm: Math.max(2, annotation.heightMm),
      source: "text",
    });
  }
  return matches;
}

async function pageMatches(page: DocumentPage, pageIndex: number, needle: string, wholeWord: boolean): Promise<SearchMatch[]> {
  if (!page.pdf) return pdfPageMatches(page, pageIndex, needle, 0, [], wholeWord);
  // The normalized page text is cached for the session: a rescan only reads the
  // detailed items of pages that can actually contain the query.
  const plain = await getPdfPagePlainText(page.pdf.url, page.pdf.pageNumber);
  if (!searchTextContains(plain, needle)) return pdfPageMatches(page, pageIndex, needle, 0, [], wholeWord);
  const content = await getPdfPageText(page.pdf.url, page.pdf.pageNumber);
  return pdfPageMatches(page, pageIndex, needle, content.viewportHeight, content.items as PdfTextItem[], wholeWord);
}

/** Every text hit in the tab, in page order. PDF text and text-box annotations both count. */
export async function searchTab(
  tab: DocumentTab,
  query: string,
  options: { wholeWord?: boolean; signal?: AbortSignal } = {},
): Promise<SearchMatch[]> {
  const needle = normalizeSearchText(query);
  if (!needle) return [];
  const wholeWord = Boolean(options.wholeWord);
  const matches: SearchMatch[] = [];
  for (let index = 0; index < tab.pages.length; index += 1) {
    // A newer keystroke cancels this run; the caller discards partial results.
    if (options.signal?.aborted) break;
    try {
      matches.push(...(await pageMatches(tab.pages[index], index, needle, wholeWord)));
    } catch {
      // A broken page must not stop the search.
    }
  }
  return matches;
}

interface SearchState {
  query: string;
  matches: SearchMatch[];
  current: number;
  searching: boolean;
  setQuery: (query: string) => void;
  setMatches: (matches: SearchMatch[]) => void;
  setCurrent: (index: number) => void;
  setSearching: (searching: boolean) => void;
}

export const useSearchStore = create<SearchState>((set) => ({
  query: "",
  matches: [],
  current: 0,
  searching: false,
  setQuery: (query) => set({ query }),
  setMatches: (matches) => set({ matches, current: 0 }),
  setCurrent: (current) => set({ current }),
  setSearching: (searching) => set({ searching }),
}));
