/**
 * Minimal PPTX shadow patcher (foundation).
 *
 * Works on a ShadowPackage (path -> Uint8Array|string). Only the target slide
 * XML part is touched; every other part is preserved byte-for-byte by reference.
 * This is an adapter-layer surgical patch - it never regenerates the package.
 */

import type { ShadowPackage, ShadowPart } from './shadowPackage';

function decodePart(part: ShadowPart): string {
  return typeof part === 'string' ? part : new TextDecoder('utf-8').decode(part);
}

function encodeAsOriginalType(original: ShadowPart, nextXml: string): ShadowPart {
  return typeof original === 'string' ? nextXml : new TextEncoder().encode(nextXml);
}

function getSlideXmlPart(pkg: ShadowPackage, slidePath: string): { part: ShadowPart; xml: string } {
  const part = pkg[slidePath];
  if (part === undefined) {
    throw new Error(`pptxPatch: missing required part '${slidePath}'`);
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
 * Locate <a:p ...>...</a:p> block ranges in slide XML.
 * Minimal string-based scanner (no DOM dependency) suitable for well-formed OOXML.
 */
function findParagraphRanges(xml: string): ParagraphRange[] {
  const ranges: ParagraphRange[] = [];
  const openTagRe = /<a:p[\s/>]/g;
  let m: RegExpExecArray | null;
  while ((m = openTagRe.exec(xml)) !== null) {
    const start = m.index;
    const selfClose = /^<a:p\b[^>]*\/>/.exec(xml.slice(start));
    if (selfClose) {
      const end = start + selfClose[0].length;
      ranges.push({ start, end, xml: xml.slice(start, end) });
      openTagRe.lastIndex = end;
      continue;
    }
    const closeIdx = xml.indexOf('</a:p>', start);
    if (closeIdx < 0) {
      throw new Error('pptxPatch: malformed slide xml (unclosed <a:p>)');
    }
    const end = closeIdx + '</a:p>'.length;
    ranges.push({ start, end, xml: xml.slice(start, end) });
    openTagRe.lastIndex = end;
  }
  return ranges;
}

function extractTextsFromParagraphXml(paragraphXml: string): string[] {
  const out: string[] = [];
  const re = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(paragraphXml)) !== null) {
    out.push(m[1]);
  }
  return out;
}

/**
 * Simple extraction of slide texts from a PPTX slide XML part.
 * Returns one string per <a:p> block, concatenating its <a:t>...</a:t> contents.
 */
export function extractSlideTexts(pkg: ShadowPackage, slidePath: string): string[] {
  const { xml } = getSlideXmlPart(pkg, slidePath);
  return findParagraphRanges(xml).map((r) => extractTextsFromParagraphXml(r.xml).join(''));
}

/**
 * Surgically patch text in a PPTX slide XML part.
 *
 * Replaces the first <a:t>...</a:t> whose text content is exactly `oldText`.
 * Only the targeted text node is replaced; all other slide content and all other
 * package parts remain unchanged (byte-for-byte by reference).
 * Does NOT regenerate the whole package.
 */
export function patchSlideText(
  pkg: ShadowPackage,
  slidePath: string,
  oldText: string,
  newText: string,
): ShadowPackage {
  const { part, xml } = getSlideXmlPart(pkg, slidePath);
  const needle = escapeXmlText(oldText);
  const replacement = escapeXmlText(newText);

  const re = /(<a:t\b[^>]*>)([\s\S]*?)(<\/a:t>)/g;
  let found = false;
  const nextXml = xml.replace(re, (full, open: string, content: string, close: string) => {
    if (!found && content === needle) {
      found = true;
      let outOpen = open as string;
      // Preserve/add xml:space="preserve" when new text has leading/trailing/multiple spaces.
      if (/\s/.test(newText) && !/xml:space=/.test(outOpen)) {
        outOpen = outOpen.slice(0, -1) + ' xml:space="preserve">';
      }
      return `${outOpen}${replacement}${close}`;
    }
    return full;
  });

  if (!found) {
    throw new Error(`pptxPatch: text not found in '${slidePath}': '${oldText}'`);
  }

  if (nextXml === xml) {
    // No-op: keep all parts by reference.
    return pkg;
  }

  // Preserve-unknown-parts principle: return a new package object where only the
  // understood target part changes; all other parts keep the exact same references/bytes.
  return { ...pkg, [slidePath]: encodeAsOriginalType(part, nextXml) };
}
