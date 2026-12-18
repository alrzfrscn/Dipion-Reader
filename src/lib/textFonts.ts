/**
 * One registry for every text surface (editor, canvas, inspector, raster and
 * PDF export). Identities are preserved verbatim; only the CSS stack and the
 * PDF capability are derived from them.
 */
export interface TextFontDef {
  id: string;
  css: string;
  standardPdf: boolean;
}

const SERIF = "'Noto Naskh Arabic', 'Segoe UI', Tahoma, serif";
const SANS = "'Noto Sans Arabic', 'Segoe UI', Tahoma, sans-serif";
const MONO = "'Noto Naskh Arabic', 'Segoe UI', Tahoma, monospace";

export const TEXT_FONT_DEFS: readonly TextFontDef[] = [
  { id: "Helvetica", css: `Helvetica, Arial, 'Helvetica Neue', ${SANS}`, standardPdf: true },
  { id: "Arial", css: `Arial, Helvetica, ${SANS}`, standardPdf: false },
  { id: "Segoe UI", css: `'Segoe UI', Tahoma, Arial, ${SANS}`, standardPdf: false },
  { id: "Tahoma", css: `Tahoma, 'Segoe UI', Arial, ${SANS}`, standardPdf: false },
  { id: "Verdana", css: `Verdana, Tahoma, 'Segoe UI', Arial, ${SANS}`, standardPdf: false },
  { id: "TimesRoman", css: `'Times New Roman', Times, ${SERIF}`, standardPdf: true },
  { id: "Times New Roman", css: `'Times New Roman', Times, ${SERIF}`, standardPdf: false },
  { id: "Georgia", css: `Georgia, 'Times New Roman', ${SERIF}`, standardPdf: false },
  { id: "Courier", css: `'Courier New', Courier, ${MONO}`, standardPdf: true },
  { id: "Courier New", css: `'Courier New', Courier, ${MONO}`, standardPdf: false },
];

export const TEXT_FONT_IDS: readonly string[] = TEXT_FONT_DEFS.map((font) => font.id);
export const DEFAULT_TEXT_FONT = "Helvetica";

/** Accepts a known font name (case-insensitive) or falls back to Helvetica. */
export function normalizeTextFont(name: string | null | undefined): string {
  const raw = (name ?? "").trim();
  if (!raw) return DEFAULT_TEXT_FONT;
  const lower = raw.toLowerCase();
  const match = TEXT_FONT_DEFS.find((font) => font.id.toLowerCase() === lower);
  if (match) return match.id;
  if (lower === "times" || lower === "times new roman" || lower === "timesnewroman") return "TimesRoman";
  if (lower === "courier new" || lower === "couriernew") return "Courier";
  return DEFAULT_TEXT_FONT;
}

export function textFontDef(family: string): TextFontDef | undefined {
  const id = normalizeTextFont(family);
  return TEXT_FONT_DEFS.find((font) => font.id === id);
}

export function textFontFamily(family: string): string {
  return textFontDef(family)?.css ?? TEXT_FONT_DEFS[0].css;
}

/** True only for the three PDF base-14 families pdf-lib can draw without a raster. */
export function isStandardPdfFont(family: string): boolean {
  const def = textFontDef(family);
  return Boolean(def?.standardPdf);
}

export function isMonospaceFont(family: string): boolean {
  const id = normalizeTextFont(family);
  return id === "Courier" || id === "Courier New";
}

export function isSerifFont(family: string): boolean {
  const id = normalizeTextFont(family);
  return id === "TimesRoman" || id === "Times New Roman" || id === "Georgia";
}
