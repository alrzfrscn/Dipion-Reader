import type { TextDir } from "./annotationTypes";

/** True when the prose is mostly Persian/Arabic rather than Latin. */
export function isPredominantlyRtl(text: string): boolean {
  const prose = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");
  const rtl = (prose.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (prose.match(/[A-Za-z]/g) ?? []).length;
  if (rtl !== latin) return rtl > latin;
  const first = /[A-Za-z\u0600-\u06FF]/.exec(prose)?.[0] ?? "";
  return /[\u0600-\u06FF]/.test(first);
}

/** Resolves an explicit override, or follows the predominant script. */
export function resolveTextDir(dir: TextDir | undefined, text: string): "ltr" | "rtl" {
  if (dir === "ltr" || dir === "rtl") return dir;
  return isPredominantlyRtl(text) ? "rtl" : "ltr";
}

/**
 * Per-paragraph direction for `auto`: Persian/Arabic prose is RTL while a
 * Latin paragraph in the same box stays LTR. Explicit dir wins for all.
 */
export function resolveParagraphDir(dir: TextDir | undefined, paragraph: string): "ltr" | "rtl" {
  if (dir === "ltr" || dir === "rtl") return dir;
  return isPredominantlyRtl(paragraph) ? "rtl" : "ltr";
}

export function splitParagraphs(text: string): string[] {
  return text.split(/\r?\n/);
}

/** Natural alignment when `auto` meets RTL prose and no explicit alignment is forced. */
export function resolveLineAlign(
  align: "left" | "center" | "right",
  dir: TextDir | undefined,
  paragraphDir: "ltr" | "rtl",
): "left" | "center" | "right" {
  if (align === "center") return "center";
  if (align === "right") return "right";
  // The default "left" is treated as natural/start; explicit dir overrides keep it literal.
  if (paragraphDir === "rtl" && (!dir || dir === "auto")) return "right";
  return align;
}
