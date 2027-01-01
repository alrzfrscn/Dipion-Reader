import type { TextAnnotation, TextLayout, TextLine } from "./annotationTypes";
import { isMonospaceFont, isSerifFont, isStandardPdfFont, normalizeTextFont, textFontFamily } from "./textFonts";

export { textFontFamily } from "./textFonts";

export const PT_TO_MM = 25.4 / 72;
export const TEXT_PADDING_MM = 1.4;
export const MIN_FONT_PT = 4;
export const MIN_TEXT_WIDTH_MM = 12;

const NARROW = new Set("ijl.,:;'`|!()[]{}ftrI ");
const WIDE = new Set("mwMW@%");
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const COMBINING = /[\u0300-\u036F\u064B-\u065F\u0670\u06D6-\u06ED\u200C\u200D]/;
const WINANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

/** pdf-lib's standard fonts only encode WinAnsi; anything else needs a raster. */
export function isWinAnsiText(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WINANSI_EXTRA.has(char)) continue;
    return false;
  }
  return true;
}

let measureContext: CanvasRenderingContext2D | null | undefined;

function canvasContext(): CanvasRenderingContext2D | null {
  if (measureContext !== undefined) return measureContext;
  measureContext = null;
  if (typeof document === "undefined" || typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) {
    return measureContext;
  }
  try {
    const canvas = document.createElement("canvas");
    measureContext = canvas.getContext("2d");
  } catch {
    measureContext = null;
  }
  return measureContext;
}

/**
 * Approximate glyph width in em units. Used only where no Canvas 2D exists
 * (SSR/tests); the browser measures real glyphs through Canvas.
 */
function glyphEm(char: string, family: string, bold: boolean): number {
  if (isMonospaceFont(family)) return 0.6;
  if (char === " ") return 0.28;
  // Harakat, tashdid and zero-width joiners take no advance of their own.
  if (COMBINING.test(char)) return 0;
  if (ARABIC.test(char)) return isSerifFont(family) ? 0.48 : 0.54;
  if (NARROW.has(char)) return 0.3;
  if (WIDE.has(char)) return isSerifFont(family) ? 0.86 : 0.9;
  if (/[A-Z]/.test(char)) return isSerifFont(family) ? 0.66 : 0.7;
  if (/[0-9]/.test(char)) return 0.56;
  const base = isSerifFont(family) ? 0.46 : 0.53;
  return bold ? base * 1.04 : base;
}

function fallbackWidthMm(text: string, family: string, bold: boolean, fontSizePt: number): number {
  let em = 0;
  for (const char of text) em += glyphEm(char, family, bold);
  return em * fontSizePt * PT_TO_MM;
}

export function measureTextWidthMm(
  text: string,
  family: string,
  bold: boolean,
  fontSizePt: number,
  italic = false,
): number {
  const ctx = canvasContext();
  if (!ctx) return fallbackWidthMm(text, family, bold, fontSizePt);
  const pxSize = fontSizePt * (96 / 72);
  ctx.font = `${italic ? "italic " : ""}${bold ? 700 : 400} ${pxSize}px ${textFontFamily(family)}`;
  try {
    const widthPx = ctx.measureText(text).width;
    if (Number.isFinite(widthPx) && widthPx >= 0) return widthPx * (25.4 / 96);
  } catch {
    // Fall through to metric estimate.
  }
  return fallbackWidthMm(text, family, bold, fontSizePt);
}

function wrapParagraph(
  text: string,
  maxWidthMm: number,
  family: string,
  bold: boolean,
  italic: boolean,
  fontSizePt: number,
): string[] {
  if (!text) return [""];
  const measure = (value: string) => measureTextWidthMm(value, family, bold, fontSizePt, italic);
  const words = text.split(/(\s+)/);
  const lines: string[] = [];
  let current = "";
  const pushWord = (word: string) => {
    const candidate = current + word;
    if (measure(candidate) > maxWidthMm) {
      if (current) {
        lines.push(current.trimEnd());
        current = word.trimStart();
      } else {
        current = candidate;
      }
      // A single word longer than the box is broken by character via binary search.
      while (measure(current) > maxWidthMm && current.length > 1) {
        let low = 1;
        let high = current.length - 1;
        while (low < high) {
          const mid = (low + high + 1) >> 1;
          if (measure(current.slice(0, mid)) <= maxWidthMm) low = mid;
          else high = mid - 1;
        }
        lines.push(current.slice(0, low));
        current = current.slice(low);
      }
    } else {
      current = candidate;
    }
  };
  for (const word of words) pushWord(word);
  if (current.trim() || lines.length === 0) lines.push(current.trimEnd());
  return lines;
}

export interface TextLayoutInput {
  text: string;
  fontFamily: string;
  bold: boolean;
  italic?: boolean;
  fontSizePt: number;
  autoFit: boolean;
  widthMm: number;
  heightMm: number;
}

function layoutAtSize(input: TextLayoutInput, fontSizePt: number): { rawLines: string[]; lineHeight: number } {
  const maxWidth = Math.max(1, input.widthMm - TEXT_PADDING_MM * 2);
  const rawLines = input.text
    .split(/\r?\n/)
    .flatMap((paragraph) =>
      wrapParagraph(paragraph, maxWidth, input.fontFamily, input.bold, Boolean(input.italic), fontSizePt),
    );
  return { rawLines, lineHeight: fontSizePt * 1.25 * PT_TO_MM };
}

export function computeTextLayout(input: TextLayoutInput): TextLayout {
  const maxHeight = Math.max(1, input.heightMm - TEXT_PADDING_MM * 2);
  const target = Math.max(MIN_FONT_PT, input.fontSizePt);
  const fits = (size: number): boolean => {
    const { rawLines, lineHeight } = layoutAtSize(input, size);
    return rawLines.length * lineHeight <= maxHeight;
  };

  let fontSizePt = target;
  if (input.autoFit && !fits(target)) {
    // Shrink toward MIN_FONT_PT without ever mutating the annotation's target size.
    let low = MIN_FONT_PT;
    let high = target;
    if (fits(low)) {
      for (let i = 0; i < 12; i += 1) {
        const mid = (low + high) / 2;
        if (fits(mid)) low = mid;
        else high = mid;
      }
      fontSizePt = Math.max(MIN_FONT_PT, Math.floor(low * 2) / 2);
    } else {
      fontSizePt = MIN_FONT_PT;
    }
  }

  const { rawLines, lineHeight: lineHeightMm } = layoutAtSize(input, fontSizePt);
  const lines: TextLine[] = rawLines.map((text, index) => ({ text, topMm: index * lineHeightMm }));
  const widthMm = rawLines.reduce(
    (widest, line) => Math.max(widest, measureTextWidthMm(line, input.fontFamily, input.bold, fontSizePt, input.italic)),
    0,
  );
  return { lines, fontSizePt, lineHeightMm, widthMm };
}

export function layoutText(annotation: TextAnnotation): TextLayout {
  return computeTextLayout(annotation);
}

/** True when the PDF export must embed a raster instead of standard-font text. */
export function needsTextRaster(
  annotation: Pick<TextAnnotation, "text" | "fontFamily">,
): boolean {
  if (!isStandardPdfFont(annotation.fontFamily)) return true;
  return !isWinAnsiText(annotation.text);
}

/** Ctrl+M: shrink the box to the text it actually holds at its target size. */
export function fitTextBox(annotation: TextAnnotation): { widthMm: number; heightMm: number } {
  const layout = computeTextLayout({ ...annotation, autoFit: false });
  return {
    widthMm: Math.max(MIN_TEXT_WIDTH_MM, layout.widthMm + TEXT_PADDING_MM * 2),
    heightMm: Math.max(4, layout.lines.length * layout.lineHeightMm + TEXT_PADDING_MM * 2),
  };
}

/**
 * A screen-space editor height that keeps the whole text visible while typing,
 * even when the stored box would clip it.
 */
export function editorHeightMm(annotation: TextAnnotation): number {
  const layout = computeTextLayout({ ...annotation, autoFit: false });
  return Math.max(annotation.heightMm, layout.lines.length * layout.lineHeightMm + TEXT_PADDING_MM * 2);
}

export { normalizeTextFont };
