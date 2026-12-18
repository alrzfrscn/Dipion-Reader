/**
 * Minimal DOCX shadow patcher (A2).
 *
 * Works on a ShadowPackage (path -> Uint8Array|string). Only `word/document.xml`
 * is touched; every other part is preserved byte-for-byte by reference.
 * This is an adapter-layer surgical patch — it never regenerates the package.
 */

import type { ShadowPackage, ShadowPart } from './shadowPackage';

export const DOC_XML_PATH = 'word/document.xml';

function decodePart(part: ShadowPart): string {
  return typeof part === 'string' ? part : new TextDecoder('utf-8').decode(part);
}

function encodeAsOriginalType(original: ShadowPart, nextXml: string): ShadowPart {
  return typeof original === 'string' ? nextXml : new TextEncoder().encode(nextXml);
}

function getDocumentXmlPart(pkg: ShadowPackage): { part: ShadowPart; xml: string } {
  const part = pkg[DOC_XML_PATH];
  if (part === undefined) {
    throw new Error(`docxPatch: missing required part '${DOC_XML_PATH}'`);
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

type ParagraphRange = { start: number; end: number; xml: string };

/**
 * Locate <w:p ...>...</w:p> block ranges in document.xml.
 * Minimal scanner (string-based, no DOM dependency) suitable for well-formed OOXML.
 */
function findParagraphRanges(xml: string): ParagraphRange[] {
  const ranges: ParagraphRange[] = [];
  const openTagRe = /<w:p[\s/>]/g;
  let m: RegExpExecArray | null;
  while ((m = openTagRe.exec(xml)) !== null) {
    const start = m.index;
    // Self-closing <w:p .../>
    const selfClose = /^<w:p\b[^>]*\/>/.exec(xml.slice(start));
    if (selfClose) {
      const end = start + selfClose[0].length;
      ranges.push({ start, end, xml: xml.slice(start, end) });
      openTagRe.lastIndex = end;
      continue;
    }
    const closeIdx = xml.indexOf('</w:p>', start);
    if (closeIdx < 0) {
      throw new Error('docxPatch: malformed document.xml (unclosed <w:p>)');
    }
    const end = closeIdx + '</w:p>'.length;
    ranges.push({ start, end, xml: xml.slice(start, end) });
    openTagRe.lastIndex = end;
  }
  return ranges;
}

function extractTextsFromParagraphXml(paragraphXml: string): string[] {
  const out: string[] = [];
  const re = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(paragraphXml)) !== null) {
    out.push(m[1]);
  }
  return out;
}

/**
 * Simple extraction of paragraph texts from word/document.xml.
 * Returns one string per <w:p> block, concatenating its <w:t>...</w:t> contents.
 */
export function extractParagraphTexts(pkg: ShadowPackage): string[] {
  const { xml } = getDocumentXmlPart(pkg);
  return findParagraphRanges(xml).map((r) => extractTextsFromParagraphXml(r.xml).join(''));
}

function resolveParagraphIndex(
  ranges: ParagraphRange[],
  paragraphIndexOrIdMarker: number | string,
): number {
  if (typeof paragraphIndexOrIdMarker === 'number') {
    if (!Number.isInteger(paragraphIndexOrIdMarker)) {
      throw new Error('docxPatch: paragraph index must be an integer');
    }
    if (paragraphIndexOrIdMarker < 0 || paragraphIndexOrIdMarker >= ranges.length) {
      throw new Error(
        `docxPatch: paragraph index ${paragraphIndexOrIdMarker} out of range (0..${ranges.length - 1})`,
      );
    }
    return paragraphIndexOrIdMarker;
  }

  // String marker: match a paragraph by exact extracted text, then by paraId attribute, then by substring.
  const marker = paragraphIndexOrIdMarker;
  const exact = ranges.findIndex((r) => extractTextsFromParagraphXml(r.xml).join('') === marker);
  if (exact >= 0) return exact;

  const byAttr = ranges.findIndex((r) =>
    r.xml.includes(`w14:paraId="${marker}"`) ||
    r.xml.includes(`w:paraId="${marker}"`) ||
    r.xml.includes(`paraId="${marker}"`),
  );
  if (byAttr >= 0) return byAttr;

  const byContains = ranges.findIndex((r) => extractTextsFromParagraphXml(r.xml).join('').includes(marker));
  if (byContains >= 0) return byContains;

  throw new Error(`docxPatch: paragraph marker not found: '${marker}'`);
}

function replaceParagraphText(paragraphXml: string, newText: string): string {
  const safe = escapeXmlText(newText);
  const re = /<w:t\b([^>]*)>([\s\S]*?)<\/w:t>/g;
  let seen = 0;
  const replaced = paragraphXml.replace(re, (_full, attrs: string) => {
    seen += 1;
    if (seen === 1) {
      // Preserve original attributes (e.g. xml:space="preserve"); ensure preserve when needed.
      let outAttrs = attrs as string;
      if (/\s/.test(newText) && !/xml:space=/.test(outAttrs)) {
        outAttrs = `${outAttrs} xml:space="preserve"`;
      }
      return `<w:t${outAttrs}>${safe}</w:t>`;
    }
    // Clear extra text nodes inside the same paragraph so the result is exactly newText.
    return `<w:t${attrs}></w:t>`;
  });

  if (seen === 0) {
    throw new Error('docxPatch: target paragraph contains no <w:t> element to patch');
  }
  return replaced;
}

/**
 * Surgically patch the text of one paragraph in word/document.xml.
 *
 * - `paragraphIndexOrIdMarker`: 0-based paragraph index, or a string marker
 *   (exact paragraph text, then paraId attribute, then substring match).
 * - Only the targeted paragraph's text nodes are replaced; all other document.xml
 *   content and all other package parts remain unchanged (byte-for-byte by reference).
 * - Does NOT regenerate the whole package.
 */
export function patchParagraphText(
  pkg: ShadowPackage,
  paragraphIndexOrIdMarker: number | string,
  newText: string,
): ShadowPackage {
  const { part, xml } = getDocumentXmlPart(pkg);
  const ranges = findParagraphRanges(xml);
  const index = resolveParagraphIndex(ranges, paragraphIndexOrIdMarker);
  const target = ranges[index];

  const patchedParagraph = replaceParagraphText(target.xml, newText);
  if (patchedParagraph === target.xml) {
    // No-op: keep all parts (including document.xml) by reference.
    return pkg;
  }

  const nextXml = xml.slice(0, target.start) + patchedParagraph + xml.slice(target.end);

  // Preserve-unknown-parts principle: return a new package object where only the
  // understood target part (word/document.xml) changes; all other parts keep the
  // exact same references/bytes.
  const next: Record<string, ShadowPart> = { ...pkg, [DOC_XML_PATH]: encodeAsOriginalType(part, nextXml) };
  return next;
}
