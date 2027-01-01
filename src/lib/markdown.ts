import "katex/dist/katex.min.css";
import DOMPurify from "dompurify";
import katex from "katex";
import { marked } from "marked";
import { PDFDocument } from "pdf-lib";
import { rasterizeHtml } from "./raster";
import { isPredominantlyRtl } from "./bidi";
import { base64ToBytes } from "./base64";

export { isPredominantlyRtl };

/** Inline/block math is parked behind per-call private-use markers while marked parses. */

interface MathFormula {
  tex: string;
  display: boolean;
}

export interface MarkdownHeading {
  id: string;
  title: string;
  level: number;
  /** 1-based line in the source. */
  line: number;
}

export interface MarkdownStats {
  words: number;
  minutes: number;
}

/** Strips inline Markdown markers so an id and a sidebar title read the same. */
function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/[`*_~]/g, "")
    .trim();
}

/**
 * GitHub/Persian-compatible heading slug: inline markers, zero-width and bidi
 * marks drop out, Arabic ي/ك fold to Persian ی/ک, and whitespace becomes a
 * single hyphen. Persian letters survive, so TOC links resolve in both scripts.
 */
export function slugifyHeading(text: string): string {
  return (
    stripInlineMarkdown(text)
      .normalize("NFKC")
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "")
      .replace(/[يى]/g, "ی")
      .replace(/ك/g, "ک")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "") || "section"
  );
}

function uniqueSlug(text: string, used: Map<string, number>): string {
  const base = slugifyHeading(text);
  const count = used.get(base) ?? 0;
  used.set(base, count + 1);
  return count === 0 ? base : `${base}-${count + 1}`;
}

/** The outline is derived from a note's whole text, so the last result is reused while typing. */
let headingCache: { content: string; headings: MarkdownHeading[] } | null = null;

export function extractMarkdownHeadings(content: string): MarkdownHeading[] {
  if (headingCache?.content === content) return headingCache.headings;
  const lines = content.split(/\r?\n/);
  const used = new Map<string, number>();
  const headings: MarkdownHeading[] = [];
  let fence: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1][0];
      else if (fenceMatch[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) continue;
    const title = stripInlineMarkdown(match[2]);
    if (!title) continue;
    headings.push({ id: uniqueSlug(title, used), title, level: match[1].length, line: index + 1 });
  }
  headingCache = { content, headings };
  return headings;
}

/** Toggles the checkbox at `index` in the Markdown source, ignoring fenced code. */
export function toggleMarkdownTask(content: string, index: number): string {
  const lines = content.split("\n");
  let fence: string | null = null;
  let seen = 0;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1][0];
      else if (fenceMatch[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const match = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\])/.exec(line);
    if (!match) continue;
    if (seen === index) {
      const checked = match[2].toLowerCase() === "x";
      lines[lineIndex] = line.replace(match[0], `${match[1]}${checked ? " " : "x"}${match[3]}`);
      return lines.join("\n");
    }
    seen += 1;
  }
  return content;
}

/**
 * Proportional scroll position for a synced pane: the source pane's scroll
 * ratio (clamped to [0, 1]) applied to the target pane's scrollable range.
 * Returns 0 cleanly when either pane cannot scroll.
 */
export function syncedScrollTop(
  sourceTop: number,
  sourceScrollHeight: number,
  sourceClientHeight: number,
  targetScrollHeight: number,
  targetClientHeight: number,
): number {
  const sourceRange = sourceScrollHeight - sourceClientHeight;
  const targetRange = targetScrollHeight - targetClientHeight;
  if (sourceRange <= 0 || targetRange <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, sourceTop / sourceRange));
  return ratio * targetRange;
}

export function markdownStats(content: string): MarkdownStats {
  const plain = content
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/[#*_>`~|[\]()!-]/g, " ");
  const words = plain.trim() ? plain.trim().split(/\s+/).filter(Boolean).length : 0;
  return { words, minutes: Math.max(1, Math.round(words / 220)) };
}

function findInlineMathEnd(text: string, from: number): number {
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\n") return -1;
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "$" && text[index + 1] !== "$") return index;
  }
  return -1;
}

/**
 * Parks `$…$` and `$$…$$` behind private-use markers before marked runs, so
 * underscores and asterisks inside a formula are never read as emphasis.
 * Fenced blocks, inline code and `\$` stay literal.
 */
interface MathTokens {
  start: string;
  end: string;
}

/** Per-call private-use markers that cannot collide with anything in the input. */
function makeMathTokens(markdown: string): MathTokens {
  let suffix = "";
  while (markdown.includes(`\uE000${suffix}`) || markdown.includes(`${suffix}\uE001`)) {
    suffix += "_";
  }
  return { start: `\uE000${suffix}`, end: `${suffix}\uE001` };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractMathFromMarkdown(
  markdown: string,
  tokens: MathTokens,
): { content: string; formulas: MathFormula[] } {
  const formulas: MathFormula[] = [];
  let content = "";
  let fence: { char: string; length: number } | null = null;
  let inlineTicks = 0;
  let lineStart = true;
  let index = 0;

  const push = (tex: string, display: boolean) => {
    formulas.push({ tex: tex.trim(), display });
    content += `${tokens.start}${formulas.length - 1}${tokens.end}`;
  };

  while (index < markdown.length) {
    if (lineStart && inlineTicks === 0) {
      const newline = markdown.indexOf("\n", index);
      const end = newline === -1 ? markdown.length : newline;
      const line = markdown.slice(index, end);
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (marker && (!fence || (marker[1][0] === fence.char && marker[1].length >= fence.length))) {
        fence = fence ? null : { char: marker[1][0], length: marker[1].length };
        content += line + (newline === -1 ? "" : "\n");
        index = newline === -1 ? end : end + 1;
        continue;
      }
    }
    if (fence) {
      const newline = markdown.indexOf("\n", index);
      const end = newline === -1 ? markdown.length : newline;
      content += markdown.slice(index, end) + (newline === -1 ? "" : "\n");
      index = newline === -1 ? end : end + 1;
      continue;
    }

    const char = markdown[index];
    if (char === "`") {
      let run = 1;
      while (markdown[index + run] === "`") run += 1;
      if (inlineTicks === 0) inlineTicks = run;
      else if (run === inlineTicks) inlineTicks = 0;
      content += markdown.slice(index, index + run);
      index += run;
      lineStart = false;
      continue;
    }
    if (inlineTicks > 0) {
      content += char;
      lineStart = char === "\n";
      index += 1;
      continue;
    }
    if (char === "\\" && index + 1 < markdown.length) {
      content += markdown.slice(index, index + 2);
      lineStart = markdown[index + 1] === "\n";
      index += 2;
      continue;
    }
    if (char === "$" && markdown[index - 1] !== "$") {
      if (markdown[index + 1] === "$") {
        const close = markdown.indexOf("$$", index + 2);
        if (close !== -1) {
          const tex = markdown.slice(index + 2, close);
          if (tex.trim()) {
            push(tex, true);
            index = close + 2;
            lineStart = false;
            continue;
          }
        }
      } else {
        const close = findInlineMathEnd(markdown, index + 1);
        if (close !== -1) {
          const tex = markdown.slice(index + 1, close);
          // `$5 and $2` is prose, not math: an inline formula never starts or
          // ends with whitespace.
          if (tex.trim().length > 0 && !/^\s/.test(tex) && !/\s$/.test(tex)) {
            push(tex, false);
            index = close + 1;
            lineStart = false;
            continue;
          }
        }
      }
    }

    content += char;
    lineStart = char === "\n";
    index += 1;
  }

  return { content, formulas };
}

const PURIFY_CONFIG = {
  ADD_ATTR: ["dir", "data-task-index"],
  ADD_TAGS: [
    "annotation",
    "semantics",
    "math",
    "mrow",
    "mi",
    "mo",
    "mn",
    "ms",
    "mtext",
    "mspace",
    "mfrac",
    "msup",
    "msub",
    "msubsup",
    "munder",
    "mover",
    "munderover",
    "mtable",
    "mtr",
    "mtd",
    "msqrt",
    "mroot",
    "mstyle",
    "mpadded",
    "mphantom",
    "menclose",
  ],
  FORBID_TAGS: ["style", "script", "iframe", "object", "embed", "form"],
};

function renderFormulaMarkup(formula: MathFormula): string {
  return katex.renderToString(formula.tex, {
    displayMode: formula.display,
    throwOnError: false,
    strict: false,
    trust: false,
    maxExpand: 1000,
    maxSize: 50,
  });
}

function restoreRawMath(text: string, pattern: RegExp, formulas: MathFormula[]): string {
  return text.replace(pattern, (_match, index: string) => {
    const formula = formulas[Number(index)];
    if (!formula) return "";
    return formula.display ? `$$${formula.tex}$$` : `$${formula.tex}$`;
  });
}

/**
 * Renders Markdown to safe, BiDi-aware HTML: math through KaTeX, Persian and
 * English paragraphs aligned by `dir="auto"`, code always LTR, GFM task
 * checkboxes addressable by index, and every heading id matching the outline.
 */
export function renderMarkdown(content: string): string {
  const tokens = makeMathTokens(content);
  const { content: source, formulas } = extractMathFromMarkdown(content, tokens);
  const markedTokens = marked.lexer(source, { gfm: true });
  const parsed = marked.parser(markedTokens, { gfm: true });
  const html = DOMPurify.sanitize(parsed, PURIFY_CONFIG);
  const tokenPattern = new RegExp(`${escapeRegExp(tokens.start)}(\\d+)${escapeRegExp(tokens.end)}`, "g");

  if (typeof DOMParser === "undefined") {
    return formulas.length === 0
      ? html
      : html.replace(tokenPattern, (_match, index: string) => {
          const formula = formulas[Number(index)];
          return formula ? renderFormulaMarkup(formula) : "";
        });
  }

  const doc = new DOMParser().parseFromString(html, "text/html");
  if (formulas.length > 0) {
    // Attributes never receive KaTeX markup: restore the original math text there.
    for (const element of doc.body.querySelectorAll("*")) {
      for (const attr of [...element.attributes]) {
        if (!attr.value.includes(tokens.start)) continue;
        tokenPattern.lastIndex = 0;
        element.setAttribute(attr.name, restoreRawMath(attr.value, tokenPattern, formulas));
      }
    }
    // Replace markers only inside non-code text nodes so sanitization stays intact.
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (!node.nodeValue?.includes(tokens.start)) continue;
      if (node.parentElement?.closest("pre, code, textarea, script, style")) continue;
      textNodes.push(node);
    }
    for (const node of textNodes) {
      const value = node.nodeValue ?? "";
      const fragment = doc.createDocumentFragment();
      let cursor = 0;
      tokenPattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = tokenPattern.exec(value)) !== null) {
        if (match.index > cursor) fragment.appendChild(doc.createTextNode(value.slice(cursor, match.index)));
        const formula = formulas[Number(match[1])];
        if (formula) {
          const template = doc.createElement("template");
          template.innerHTML = renderFormulaMarkup(formula);
          fragment.appendChild(template.content);
        }
        cursor = match.index + match[0].length;
      }
      if (cursor < value.length) fragment.appendChild(doc.createTextNode(value.slice(cursor)));
      node.parentNode?.replaceChild(fragment, node);
    }
  }
  const headings = extractMarkdownHeadings(content);
  const usedExtra = new Map<string, number>();
  const taken = new Set(headings.map((heading) => heading.id));
  let sourceIndex = 0;
  [...doc.body.querySelectorAll("h1,h2,h3,h4,h5,h6")].forEach((heading) => {
    heading.setAttribute("dir", "auto");
    // H1–H6 share one outline, so an ATX heading's id matches the sidebar.
    // A blockquote heading is not in the line scan and must not consume an id.
    const quoted = Boolean(heading.closest("blockquote"));
    const source = quoted ? undefined : headings[sourceIndex];
    if (!quoted) sourceIndex += 1;
    if (source) {
      heading.id = source.id;
      return;
    }
    const text = heading.textContent ?? "";
    let id = uniqueSlug(text, usedExtra);
    while (taken.has(id)) id = uniqueSlug(text, usedExtra);
    heading.id = id;
    taken.add(id);
  });

  for (const element of doc.body.querySelectorAll("p,li,blockquote,th,td")) element.setAttribute("dir", "auto");
  for (const element of doc.body.querySelectorAll("pre,code,.katex,.katex-display")) element.setAttribute("dir", "ltr");
  // Tables and lists inherit their own direction, so a Persian document flows
  // right-to-left (first column on the right, markers on the right) even when
  // it sits inside a mostly English page.
  for (const element of doc.body.querySelectorAll("table,ol,ul")) {
    element.setAttribute("dir", isPredominantlyRtl(element.textContent ?? "") ? "rtl" : "ltr");
  }

  let taskIndex = 0;
  for (const input of doc.body.querySelectorAll<HTMLInputElement>('li > input[type="checkbox"]')) {
    input.removeAttribute("disabled");
    input.setAttribute("data-task-index", String(taskIndex));
    taskIndex += 1;
  }

  for (const pre of [...doc.body.querySelectorAll("pre")]) {
    const code = pre.querySelector("code");
    const language = /language-([\w+#-]+)/.exec(code?.className ?? "")?.[1] ?? "";
    const wrapper = doc.createElement("div");
    wrapper.className = "md-code-block";
    const head = doc.createElement("div");
    head.className = "md-code-head";
    const badge = doc.createElement("span");
    badge.className = "md-code-lang";
    badge.textContent = (language || "code").toUpperCase();
    head.appendChild(badge);
    const copy = doc.createElement("button");
    copy.type = "button";
    copy.className = "md-copy";
    copy.setAttribute("aria-label", "Copy code");
    copy.innerHTML =
      '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 5.5v-1a2 2 0 0 0-2-2h-5a2 2 0 0 0-2 2v5a2 2 0 0 0 2 2h1" fill="none" stroke="currentColor" stroke-width="1.4"/></svg><span>Copy</span>';
    head.appendChild(copy);
    wrapper.appendChild(head);
    pre.replaceWith(wrapper);
    wrapper.appendChild(pre);
  }

  return doc.body.innerHTML;
}

// Exports and annotatable PDFs always use paper white so a yellow/cyan
// highlighter and a dark pen read cleanly, even while the app UI is dark.
const PDF_COLORS = {
  paper: "#ffffff",
  ink: "#14161b",
  muted: "#5b6472",
  border: "rgba(20,22,27,0.16)",
  code: "#f4f5f7",
};

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const PX_PER_MM = 96 / 25.4;
const PAGE_WIDTH_PX = Math.round(210 * PX_PER_MM);
const PAGE_HEIGHT_PX = Math.round(297 * PX_PER_MM);
const PAGE_MARGIN_PX = Math.round(16 * PX_PER_MM);

function pdfCss(): string {
  const colors = PDF_COLORS;
  return `
*{box-sizing:border-box}
.md-pdf{font-family:-apple-system,"Segoe UI",Tahoma,"Noto Naskh Arabic",sans-serif;font-size:15px;line-height:1.7;color:${colors.ink};text-align:start;}
.md-pdf[dir="rtl"]{direction:rtl}
.md-pdf h1{font-size:26px;line-height:1.3;margin:0 0 14px}
.md-pdf h2{font-size:21px;line-height:1.35;margin:20px 0 10px}
.md-pdf h3{font-size:17px;margin:16px 0 8px}
.md-pdf h4{font-size:15px;margin:14px 0 6px}
.md-pdf p{margin:0 0 12px}
.md-pdf ul,.md-pdf ol{margin:0 0 12px;padding-inline-start:26px;list-style-position:outside}
.md-pdf ul{list-style-type:disc}
.md-pdf ol{list-style-type:decimal}
.md-pdf li:has(> input[type="checkbox"]){list-style-type:none}
.md-pdf ul[dir="rtl"],.md-pdf ol[dir="rtl"]{direction:rtl}
.md-pdf ul[dir="ltr"],.md-pdf ol[dir="ltr"]{direction:ltr}
.md-pdf li{margin:4px 0}
.md-pdf blockquote{margin:0 0 12px;border-inline-start:3px solid ${colors.border};padding-inline-start:14px;color:${colors.muted}}
.md-pdf table{width:100%;border-collapse:collapse;margin:0 0 14px;font-size:14px}
.md-pdf th,.md-pdf td{border:1px solid ${colors.border};padding:7px 9px;text-align:start;vertical-align:top}
.md-pdf th{background:${colors.code};font-weight:600}
.md-pdf pre{background:${colors.code};padding:12px 14px;border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;overflow-x:hidden;margin:0 0 12px}
.md-pdf code{font-family:"JetBrains Mono","Cascadia Code","Fira Code","Segoe UI",Tahoma,ui-monospace,monospace;font-size:13px}
.md-pdf pre code{font-size:12.5px;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}
.md-pdf :not(pre) > code{direction:ltr;unicode-bidi:isolate}
.md-pdf .md-code-block pre{border-radius:8px}
.md-pdf img{max-width:100%}
.md-pdf hr{border:0;border-top:1px solid ${colors.border};margin:18px 0}
.md-pdf a{color:${colors.ink};text-decoration:underline}
.md-pdf .md-code-head,.md-pdf .md-code-lang,.md-pdf .md-copy{display:none}
.md-pdf .katex{font-size:1.05em;direction:ltr;unicode-bidi:isolate}
.md-pdf .katex-display{direction:ltr;unicode-bidi:isolate;text-align:center}
`;
}

/** Drops KaTeX's CSS-dependent HTML twin so native MathML carries the formula. */
function mathmlOnly(html: string): string {
  if (typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const element of doc.querySelectorAll(".katex-html")) element.remove();
  for (const math of doc.querySelectorAll("math")) {
    for (const node of [...math.childNodes]) if (node.nodeType === 3) node.remove();
  }
  return doc.body.innerHTML;
}

/** Rows of a table body in document order; the header row is never included. */
function bodyRows(table: HTMLTableElement): HTMLTableRowElement[] {
  return [...table.tBodies].flatMap((body) => [...body.rows]);
}

export interface PdfTablePage {
  html: string;
  height: number;
}

/**
 * Splits a table between body rows so no row is ever cut by a page break.
 * Every chunk keeps the table's `<thead>`, so a continued table stays readable.
 */
export function splitTablePages(
  table: HTMLTableElement,
  rowHeights: number[],
  headHeight: number,
  pageHeight: number,
  firstAvailable = pageHeight,
): PdfTablePage[] {
  const rows = bodyRows(table);
  if (rows.length === 0) return [{ html: table.outerHTML, height: headHeight }];

  const chunks: { from: number; to: number; height: number }[] = [];
  let index = 0;
  let available = Math.max(headHeight, firstAvailable);
  while (index < rows.length) {
    const from = index;
    let height = headHeight;
    // One row always lands on a chunk, even when it is taller than a page.
    while (index < rows.length && (index === from || height + rowHeights[index] <= available)) {
      height += rowHeights[index] ?? 0;
      index += 1;
    }
    chunks.push({ from, to: index, height });
    available = pageHeight;
  }

  return chunks.map(({ from, to, height }) => {
    const clone = table.cloneNode(true) as HTMLTableElement;
    let rowIndex = 0;
    for (const body of [...clone.tBodies]) {
      for (const row of [...body.rows]) {
        if (rowIndex < from || rowIndex >= to) row.remove();
        rowIndex += 1;
      }
      if (body.rows.length === 0) body.remove();
    }
    return { html: clone.outerHTML, height };
  });
}

/**
 * Converts rendered Markdown to a paginated A4 PDF. Pages are rasterised at 2×
 * so Persian shaping, tables and formulas keep the reader's exact look.
 */
export async function exportMarkdownToPdf(title: string, renderedHtml: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);

  if (typeof document === "undefined") {
    pdf.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
    return pdf.save();
  }

  const content = mathmlOnly(renderedHtml);
  const probe = document.createElement("div");
  probe.innerHTML = content;
  const direction = isPredominantlyRtl(probe.textContent ?? "") ? "rtl" : "ltr";

  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${PAGE_WIDTH_PX}px;padding:${PAGE_MARGIN_PX}px;box-sizing:border-box;`;
  host.innerHTML = `<style>${pdfCss()}</style><div class="md-pdf" dir="${direction}">${content}</div>`;
  document.body.appendChild(host);

  try {
    if (document.fonts?.ready) await document.fonts.ready;
    const body = host.querySelector<HTMLElement>(".md-pdf");
    const pageHeight = PAGE_HEIGHT_PX - PAGE_MARGIN_PX * 2;
    const pages: string[][] = [];
    let current: string[] = [];
    let used = 0;

    // Margins sit outside getBoundingClientRect but still consume page height.
    const blockHeight = (element: HTMLElement): number => {
      const style = window.getComputedStyle(element);
      return element.getBoundingClientRect().height + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
    };

    const flush = () => {
      if (current.length === 0) return;
      pages.push(current);
      current = [];
      used = 0;
    };
    const place = (html: string, height: number, force = false) => {
      // shortcut: a single block taller than one page overflows its page rather
      // than splitting; tables are the exception and are split by row below.
      if (!force && used > 0 && used + height > pageHeight) flush();
      current.push(html);
      used += height;
    };

    const blocks = [...(body?.children ?? [])] as HTMLElement[];
    for (let index = 0; index < blocks.length; index += 1) {
      const element = blocks[index];
      const height = blockHeight(element);

      if (element.tagName === "TABLE" && bodyRows(element as HTMLTableElement).length > 0) {
        const table = element as HTMLTableElement;
        const tableMargin = parseFloat(window.getComputedStyle(table).marginBottom) || 0;
        const rows = bodyRows(table);
        const headHeight = (table.tHead?.getBoundingClientRect().height ?? 0) + tableMargin;
        const rowHeights = rows.map((row) => row.getBoundingClientRect().height);
        // A table header alone at the foot of a page is worse than starting it
        // fresh: move it down when the header plus its first row cannot fit.
        if (used > 0 && used + headHeight + (rowHeights[0] ?? 0) > pageHeight) flush();
        const chunks = splitTablePages(table, rowHeights, headHeight, pageHeight, pageHeight - used);
        chunks.forEach((chunk, chunkIndex) => {
          if (chunkIndex > 0) flush();
          place(chunk.html, chunk.height, chunkIndex > 0);
        });
        continue;
      }

      // A heading must not be left alone at the foot of a page: break before it
      // when the block that follows cannot fit next to it.
      if (/^H[1-4]$/.test(element.tagName)) {
        const next = blocks[index + 1];
        const nextHeight = next ? blockHeight(next) : 0;
        if (used > 0 && next && used + height + nextHeight > pageHeight) flush();
      }
      place(element.outerHTML, height);
    }
    flush();
    if (pages.length === 0) pages.push([]);

    for (const children of pages) {
      const page = pdf.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
      const pageHtml = `<style>${pdfCss()}</style><div style="width:${PAGE_WIDTH_PX}px;height:${PAGE_HEIGHT_PX}px;padding:${PAGE_MARGIN_PX}px;background:${PDF_COLORS.paper};box-sizing:border-box;"><div class="md-pdf" dir="${direction}">${children.join("")}</div></div>`;
      const raster = await rasterizeHtml(pageHtml, PAGE_WIDTH_PX, PAGE_HEIGHT_PX, 2);
      if (!raster) continue;
      const base64 = raster.dataUrl.split(",")[1] ?? "";
      const bytes = base64ToBytes(base64);
      const image = await pdf.embedPng(bytes);
      page.drawImage(image, { x: 0, y: 0, width: A4_WIDTH_PT, height: A4_HEIGHT_PT });
    }
  } finally {
    host.remove();
  }

  return pdf.save();
}
