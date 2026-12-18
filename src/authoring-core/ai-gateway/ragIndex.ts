import type { UdmDocument, UdmNode } from '../core-model/types';

export type RagChunk = {
  chunkId: string;
  nodeId: string;
  field: string;
  text: string;
  tokens: string[];
};

export type RagIndex = {
  docId: string;
  chunks: RagChunk[];
  /** token -> sorted unique chunk indices */
  postings: Record<string, number[]>;
};

export type RagHit = {
  nodeId: string;
  chunkId: string;
  field: string;
  snippet: string;
  score: number;
};

export type QueryOptions = {
  /** Max results. Default: 10. */
  limit?: number;
  /** Minimum score to include. Default: 0 (any match). */
  minScore?: number;
};

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((t) => t.length > 0);
}

function chunkText(text: string, maxLen = 280): string[] {
  const trimmed = text.trim();
  if (trimmed.length === 0) return [];
  if (trimmed.length <= maxLen) return [trimmed];

  const words = trimmed.split(/\s+/);
  const chunks: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > maxLen && cur) {
      chunks.push(cur);
      cur = w;
    } else {
      cur = next;
    }
  }
  if (cur) chunks.push(cur);
  // If a single "word" was longer than maxLen, hard-split deterministically.
  const out: string[] = [];
  for (const c of chunks) {
    if (c.length <= maxLen) {
      out.push(c);
    } else {
      for (let i = 0; i < c.length; i += maxLen) {
        out.push(c.slice(i, i + maxLen));
      }
    }
  }
  return out;
}

function collectCellText(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if ('value' in obj) return collectCellText(obj.value);
    if (typeof obj.text === 'string') return obj.text;
  }
  return null;
}

type FieldEntry = { field: string; text: string };

function extractFields(node: UdmNode): FieldEntry[] {
  const out: FieldEntry[] = [];
  const seen = new Set<string>();

  const push = (field: string, value: unknown) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed) return;
    const key = `${field}\u0000${trimmed}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ field, text: trimmed });
  };

  push('text', node.text);

  const attrs = node.attrs && typeof node.attrs === 'object'
    ? (node.attrs as Record<string, unknown>)
    : undefined;
  if (!attrs) return out;

  push('attrs.title', attrs.title);
  push('attrs.latex', attrs.latex);
  push('attrs.name', attrs.name);
  push('attrs.caption', attrs.caption);

  const cells = attrs.cells;
  if (cells && typeof cells === 'object' && !Array.isArray(cells)) {
    for (const addr of Object.keys(cells as Record<string, unknown>).sort()) {
      const cellText = collectCellText((cells as Record<string, unknown>)[addr]);
      if (typeof cellText === 'string') push(`attrs.cells.${addr}`, cellText);
    }
  }

  return out;
}

function makeSnippet(text: string, queryTokens: string[], radius = 60): string {
  const lower = text.toLowerCase();
  let matchIndex = -1;
  let matchLen = 0;

  for (const qt of queryTokens) {
    if (!qt) continue;
    const idx = lower.indexOf(qt.toLowerCase());
    if (idx !== -1 && (matchIndex === -1 || idx < matchIndex)) {
      matchIndex = idx;
      matchLen = qt.length;
    }
  }

  if (matchIndex === -1) {
    const end = Math.min(text.length, radius * 2);
    const suffix = end < text.length ? '...' : '';
    return text.slice(0, end).trim() + suffix;
  }

  const start = Math.max(0, matchIndex - radius);
  const end = Math.min(text.length, matchIndex + matchLen + radius);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < text.length ? '...' : '';
  return prefix + text.slice(start, end).replace(/\s+/g, ' ').trim() + suffix;
}

/**
 * Build a deterministic in-memory keyword index over UDM nodes.
 *
 * Each extractable text field (text, attrs.title/latex/name/caption, table cells)
 * becomes one or more chunks. Chunks are tokenized into lowercase keywords and
 * stored in an inverted index for fast lookup. No embeddings, no external deps.
 */
export function indexDocument(doc: UdmDocument): RagIndex {
  const chunks: RagChunk[] = [];
  const nodeIds = Object.keys(doc.nodes ?? {}).sort();

  for (const nodeId of nodeIds) {
    const node = doc.nodes[nodeId];
    if (!node) continue;
    const fields = extractFields(node);
    for (const { field, text } of fields) {
      const parts = chunkText(text);
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const tokens = tokenize(part);
        if (tokens.length === 0) continue;
        const chunkId = `${nodeId}::${field}::${i}`;
        chunks.push({ chunkId, nodeId, field, text: part, tokens });
      }
    }
  }

  const postings: Record<string, number[]> = {};
  for (let idx = 0; idx < chunks.length; idx++) {
    const seen = new Set<string>();
    for (const tok of chunks[idx].tokens) {
      if (seen.has(tok)) continue;
      seen.add(tok);
      if (!postings[tok]) postings[tok] = [];
      postings[tok].push(idx);
    }
  }

  // Ensure posting lists are sorted (they are by construction, but be explicit).
  for (const tok of Object.keys(postings)) {
    postings[tok].sort((a, b) => a - b);
  }

  return { docId: doc.documentId, chunks, postings };
}

function scoreChunk(chunk: RagChunk, queryTokens: string[], querySet: Set<string>): number {
  if (queryTokens.length === 0) return 0;

  // Term-frequency score: count how many query token occurrences appear in chunk.
  let tf = 0;
  let distinctMatches = 0;
  const chunkTokenCounts = new Map<string, number>();
  for (const t of chunk.tokens) {
    chunkTokenCounts.set(t, (chunkTokenCounts.get(t) ?? 0) + 1);
  }
  for (const qt of querySet) {
    const count = chunkTokenCounts.get(qt) ?? 0;
    if (count > 0) {
      distinctMatches += 1;
      tf += count;
    }
  }
  if (distinctMatches === 0) return 0;

  // Reward coverage of query terms, then raw frequency, then shorter chunks slightly.
  const coverage = distinctMatches / querySet.size;
  const lengthNorm = 1 / Math.sqrt(chunk.tokens.length || 1);
  // Deterministic numeric score.
  return coverage * 10 + tf + lengthNorm * 0.1;
}

/**
 * Query a RAG index with a keyword query.
 *
 * Returns matching chunks with nodeId/snippet/score, sorted by score desc then
 * nodeId/chunkId for deterministic ordering.
 */
export function queryIndex(index: RagIndex, query: string, opts: QueryOptions = {}): RagHit[] {
  const raw = query ?? '';
  const queryTokens = tokenize(raw);
  if (queryTokens.length === 0) return [];

  const limit = typeof opts.limit === 'number' && opts.limit >= 0 ? opts.limit : 10;
  const minScore = typeof opts.minScore === 'number' ? opts.minScore : 0;
  const querySet = new Set(queryTokens);

  // Candidate set: union of postings for query tokens.
  const candidateSet = new Set<number>();
  for (const qt of querySet) {
    const posting = index.postings[qt];
    if (!posting) continue;
    for (const idx of posting) candidateSet.add(idx);
  }

  const candidates = Array.from(candidateSet).sort((a, b) => a - b);
  const hits: RagHit[] = [];

  for (const idx of candidates) {
    const chunk = index.chunks[idx];
    if (!chunk) continue;
    const score = scoreChunk(chunk, queryTokens, querySet);
    if (score <= 0 || score < minScore) continue;
    hits.push({
      nodeId: chunk.nodeId,
      chunkId: chunk.chunkId,
      field: chunk.field,
      snippet: makeSnippet(chunk.text, queryTokens),
      score,
    });
  }

  hits.sort((a, b) => b.score - a.score || a.nodeId.localeCompare(b.nodeId) || a.chunkId.localeCompare(b.chunkId));
  return hits.slice(0, limit);
}

/**
 * Convenience: index a document and query it in one call.
 */
export function indexAndQuery(doc: UdmDocument, query: string, opts: QueryOptions = {}): RagHit[] {
  return queryIndex(indexDocument(doc), query, opts);
}
