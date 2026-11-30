/**
 * NFKC folds Arabic presentation forms to base letters; the replacements unify
 * Arabic/Persian yeh and kaf, drop harakat, tatweel and bidi marks, and remove
 * ZWNJ and whitespace so "باکتری شناسی" and "باکتری‌شناسی" compare equal.
 */
export function normalizeSearchText(input: string): string {
  return input
    .normalize("NFKC")
    .replace(/[\u064A\u0649]/g, "\u06CC")
    .replace(/\u0643/g, "\u06A9")
    .replace(/[\u064B-\u065F\u0640]/g, "")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

/** Also matches legacy RTL fonts that store the visual (reversed) run. */
export function searchTextContains(haystack: string, needle: string): boolean {
  if (!needle) return false;
  const text = normalizeSearchText(haystack);
  if (text.includes(needle)) return true;
  const reversedNeedle = [...needle].reverse().join("");
  return [...text].reverse().join("").includes(needle) || text.includes(reversedNeedle);
}
