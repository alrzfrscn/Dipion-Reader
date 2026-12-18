/**
 * Minimal XLSX shadow patcher (foundation).
 *
 * Works on a ShadowPackage (path -> Uint8Array|string). Only `xl/sharedStrings.xml`
 * is touched; every other part is preserved byte-for-byte by reference.
 * This is an adapter-layer surgical patch — it never regenerates the package.
 */

import type { ShadowPackage, ShadowPart } from './shadowPackage';

export const SHARED_STRINGS_PATH = 'xl/sharedStrings.xml';

function decodePart(part: ShadowPart): string {
  return typeof part === 'string' ? part : new TextDecoder('utf-8').decode(part);
}

function encodeAsOriginalType(original: ShadowPart, nextXml: string): ShadowPart {
  return typeof original === 'string' ? nextXml : new TextEncoder().encode(nextXml);
}

function getSharedStringsPart(pkg: ShadowPackage): { part: ShadowPart; xml: string } {
  const part = pkg[SHARED_STRINGS_PATH];
  if (part === undefined) {
    throw new Error(`xlsxPatch: missing required part '${SHARED_STRINGS_PATH}'`);
  }
  return { part, xml: decodePart(part) };
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

type SiRange = { start: number; end: number; xml: string };

/**
 * Locate <si>...</si> block ranges in sharedStrings.xml.
 * Minimal string-based scanner (no DOM dependency) suitable for well-formed OOXML.
 */
function findSiRanges(xml: string): SiRange[] {
  const ranges: SiRange[] = [];
  const openTagRe = /<si[\s/>]/g;
  let m: RegExpExecArray | null;
  while ((m = openTagRe.exec(xml)) !== null) {
    const start = m.index;
    // Self-closing <si .../>
    const selfClose = /^<si\b[^>]*\/>/.exec(xml.slice(start));
    if (selfClose) {
      const end = start + selfClose[0].length;
      ranges.push({ start, end, xml: xml.slice(start, end) });
      openTagRe.lastIndex = end;
      continue;
    }
    const closeIdx = xml.indexOf('</si>', start);
    if (closeIdx < 0) {
      throw new Error('xlsxPatch: malformed sharedStrings.xml (unclosed <si>)');
    }
    const end = closeIdx + '</si>'.length;
    ranges.push({ start, end, xml: xml.slice(start, end) });
    openTagRe.lastIndex = end;
  }
  return ranges;
}

function extractTextsFromSi(siXml: string): string[] {
  const out: string[] = [];
  const re = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(siXml)) !== null) {
    out.push(m[1]);
  }
  return out;
}

/**
 * Minimal extraction of shared string cell values from xl/sharedStrings.xml.
 * Returns one string per <si> entry, concatenating its <t>...</t> contents.
 */
export function extractSheetCellStrings(pkg: ShadowPackage): string[] {
  const { xml } = getSharedStringsPart(pkg);
  return findSiRanges(xml).map((r) => extractTextsFromSi(r.xml).join(''));
}

function replaceSiText(siXml: string, newText: string): string {
  const safe = escapeXmlText(newText);
  const re = /<t\b([^>]*)>([\s\S]*?)<\/t>/g;
  let seen = 0;
  const replaced = siXml.replace(re, (_full, attrs: string) => {
    seen += 1;
    if (seen === 1) {
      // Preserve original attributes (e.g. xml:space="preserve"); ensure preserve when needed.
      let outAttrs = attrs as string;
      if (/\s/.test(newText) && !/xml:space=/.test(outAttrs)) {
        outAttrs = `${outAttrs} xml:space="preserve"`;
      }
      return `<t${outAttrs}>${safe}</t>`;
    }
    // Clear extra text nodes inside the same <si> so the result is exactly newText.
    return `<t${attrs}></t>`;
  });

  if (seen === 0) {
    throw new Error('xlsxPatch: target <si> contains no <t> element to patch');
  }
  return replaced;
}

/**
 * Surgically patch one shared string in xl/sharedStrings.xml.
 *
 * - `index`: 0-based index into the <si> entries.
 * - Only the targeted <si>'s text nodes are replaced; all other sharedStrings.xml
 *   content and all other package parts remain unchanged (byte-for-byte by reference).
 * - Does NOT regenerate the whole package.
 */
export function patchSharedString(
  pkg: ShadowPackage,
  index: number,
  newValue: string,
): ShadowPackage {
  if (!Number.isInteger(index)) {
    throw new Error('xlsxPatch: shared string index must be an integer');
  }

  const { part, xml } = getSharedStringsPart(pkg);
  const ranges = findSiRanges(xml);
  if (index < 0 || index >= ranges.length) {
    throw new Error(
      `xlsxPatch: shared string index ${index} out of range (0..${ranges.length - 1})`,
    );
  }

  const target = ranges[index];
  const patchedSi = replaceSiText(target.xml, newValue);
  if (patchedSi === target.xml) {
    // No-op: keep all parts (including sharedStrings.xml) by reference.
    return pkg;
  }

  const nextXml = xml.slice(0, target.start) + patchedSi + xml.slice(target.end);

  // Preserve-unknown-parts principle: return a new package object where only the
  // understood target part (xl/sharedStrings.xml) changes; all other parts keep the
  // exact same references/bytes.
  const next: Record<string, ShadowPart> = {
    ...pkg,
    [SHARED_STRINGS_PATH]: encodeAsOriginalType(part, nextXml),
  };
  return next;
}
