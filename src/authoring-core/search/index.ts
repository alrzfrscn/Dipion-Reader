import type { UdmDocument, UdmNode } from '../core-model/types';

export type SearchHit = {
  nodeId: string;
  field: string;
  /** Alias for field (some consumers use "path"). */
  path: string;
  snippet: string;
  score: number;
};

export type SearchOptions = {
  /** Max number of hits to return. Default: unlimited. */
  limit?: number;
  /** Case-sensitive match. Default: false. */
  caseSensitive?: boolean;
};

function normalize(s: string, caseSensitive: boolean): string {
  return caseSensitive ? s : s.toLowerCase();
}

function makeSnippet(text: string, matchIndex: number, matchLen: number, radius = 40): string {
  const start = Math.max(0, matchIndex - radius);
  const end = Math.min(text.length, matchIndex + matchLen + radius);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return prefix + text.slice(start, end).replace(/\s+/g, ' ').trim() + suffix;
}

function scoreMatch(haystack: string, needle: string, matchIndex: number): number {
  if (haystack === needle) return 1;
  if (matchIndex === 0) return 0.8; // prefix
  // Slightly reward earlier matches.
  const posFactor = 1 - Math.min(matchIndex / Math.max(haystack.length, 1), 0.3);
  return 0.5 * posFactor;
}

function tryMatch(
  node: UdmNode,
  field: string,
  value: unknown,
  needle: string,
  caseSensitive: boolean,
): SearchHit | null {
  if (typeof value !== 'string') return null;
  if (value.length === 0) return null;
  const hay = normalize(value, caseSensitive);
  const idx = hay.indexOf(needle);
  if (idx === -1) return null;
  return {
    nodeId: node.id,
    field,
    path: field,
    snippet: makeSnippet(value, idx, needle.length),
    score: scoreMatch(hay, needle, idx),
  };
}

function collectCellText(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    // Common sheet cell shape: { value: ..., type: ... }
    if ('value' in obj) return collectCellText(obj.value);
    // Fallback: try "text"
    if (typeof obj.text === 'string') return obj.text;
  }
  return null;
}

/**
 * Search a UDM document for nodes matching `query`.
 *
 * Searches across:
 * - node.text
 * - attrs.title
 * - equation LaTeX (attrs.latex on equation nodes, or any node with latex attr)
 * - table cell text (attrs.cells map values)
 *
 * Matching is case-insensitive by default and uses substring contains.
 */
export function searchUdm(
  doc: UdmDocument,
  query: string,
  opts: SearchOptions = {},
): SearchHit[] {
  const raw = query ?? '';
  if (raw.trim().length === 0) return [];

  const caseSensitive = opts.caseSensitive === true;
  const needle = normalize(raw, caseSensitive);
  const limit = typeof opts.limit === 'number' && opts.limit >= 0 ? opts.limit : Infinity;

  const hits: SearchHit[] = [];
  const nodes = Object.values(doc.nodes ?? {});

  for (const node of nodes) {
    if (hits.length >= limit) break;

    const attrs = (node.attrs && typeof node.attrs === 'object')
      ? (node.attrs as Record<string, unknown>)
      : undefined;

    // equation latex: prefer attrs.latex for equation nodes so the field is explicit.
    const latex = attrs?.latex;
    const isEquation = node.type === 'equation';
    const latexIsText = typeof latex === 'string' && typeof node.text === 'string' && node.text === latex;

    if (isEquation && typeof latex === 'string') {
      const latexHit = tryMatch(node, 'attrs.latex', latex, needle, caseSensitive);
      if (latexHit) {
        hits.push(latexHit);
        if (hits.length >= limit) break;
      } else {
        // Fall back to text if latex didn't match but text might.
        const textHit = tryMatch(node, 'text', node.text, needle, caseSensitive);
        if (textHit) {
          hits.push(textHit);
          if (hits.length >= limit) break;
        }
      }
    } else {
      // node.text
      const textHit = tryMatch(node, 'text', node.text, needle, caseSensitive);
      if (textHit) {
        hits.push(textHit);
        if (hits.length >= limit) break;
      }

      // attrs.latex (non-equation nodes that still carry latex)
      if (typeof latex === 'string' && !latexIsText) {
        const latexHit = tryMatch(node, 'attrs.latex', latex, needle, caseSensitive);
        if (latexHit) {
          hits.push(latexHit);
          if (hits.length >= limit) break;
        }
      }
    }

    if (!attrs) continue;

    // attrs.title
    const titleHit = tryMatch(node, 'attrs.title', attrs.title, needle, caseSensitive);
    if (titleHit) {
      hits.push(titleHit);
      if (hits.length >= limit) break;
    }

    // table cell text: attrs.cells is a map like { A1: {value, type}, ... }
    const cells = (attrs as Record<string, unknown>).cells;
    if (cells && typeof cells === 'object' && !Array.isArray(cells)) {
      for (const [addr, cellVal] of Object.entries(cells as Record<string, unknown>)) {
        if (hits.length >= limit) break;
        const cellText = collectCellText(cellVal);
        if (typeof cellText !== 'string') continue;
        const cellHit = tryMatch(node, `attrs.cells.${addr}`, cellText, needle, caseSensitive);
        if (cellHit) hits.push(cellHit);
      }
    }
  }

  // Stable sort: higher score first, then nodeId/field for determinism.
  hits.sort((a, b) => b.score - a.score || a.nodeId.localeCompare(b.nodeId) || a.field.localeCompare(b.field));
  return hits;
}
