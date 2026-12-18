import type { Rect, SlideDeck, SlideFrame } from './model';

function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function makeIdGen(seed: string): () => string {
  const prefix = fnv1a(seed);
  let seq = 0;
  return () => {
    seq += 1;
    return `slide_${prefix}_${String(seq).padStart(4, '0')}`;
  };
}

const DEFAULT_SLIDE_BOUNDS: Rect = { x: 0, y: 0, w: 1280, h: 720 };

function cloneRect(rect: Rect): Rect {
  return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
}

/**
 * Render a deck as a plain-text outline (one slide per line).
 * Format: `- <title>` per slide. Empty titles are preserved as `- `.
 */
export function deckToOutline(deck: SlideDeck): string {
  return deck.slides.map((slide) => `- ${slide.title ?? ''}`).join('\n');
}

/**
 * Parse a plain-text outline into a SlideDeck.
 * Accepts lines starting with `- `, `* `, or `+ ` (bullet) and numbered `1. `.
 * Non-matching non-empty lines are treated as slide titles too.
 * Pure/deterministic: slide IDs are derived from the deck id.
 */
export function outlineToDeck(outline: string, id: string): SlideDeck {
  const nextId = makeIdGen(id);
  const lines = outline.replace(/\r\n?/g, '\n').split('\n');
  const slides: SlideFrame[] = [];

  for (const rawLine of lines) {
    // Only strip the line terminator residue; preserve intentional content.
    const line = rawLine.replace(/\r$/, '');
    if (line.trim() === '') continue;

    let title: string;
    const bullet = line.match(/^\s*[-*+](?:\s+(.*))?$/);
    if (bullet) {
      title = (bullet[1] ?? '').trimEnd();
    } else {
      const numbered = line.match(/^\s*\d+[.)](?:\s+(.*))?$/);
      if (numbered) {
        title = (numbered[1] ?? '').trimEnd();
      } else {
        title = line.trim();
      }
    }

    slides.push({
      id: nextId(),
      bounds: cloneRect(DEFAULT_SLIDE_BOUNDS),
      title,
      nodes: [],
    });
  }

  return {
    id,
    slides,
  };
}

/**
 * Render a deck as Markdown.
 * Each slide becomes a `##` heading with its title (or "Untitled slide N").
 * Notes, when present, are included as body text under the heading.
 */
export function deckToMarkdown(deck: SlideDeck): string {
  const parts: string[] = [];

  deck.slides.forEach((slide, index) => {
    const title = slide.title && slide.title.trim().length > 0 ? slide.title : `Untitled slide ${index + 1}`;
    parts.push(`## ${title}`);

    if (slide.notes && slide.notes.trim().length > 0) {
      parts.push('');
      parts.push(slide.notes.trimEnd());
    }
  });

  return parts.join('\n\n').trimEnd() + (parts.length > 0 ? '\n' : '');
}
