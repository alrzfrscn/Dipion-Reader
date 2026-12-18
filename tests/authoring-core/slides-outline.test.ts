import { describe, expect, it } from 'vitest';
import { deckToMarkdown, deckToOutline, outlineToDeck } from '../../src/authoring-core/slides/outline';
import { addSlide, createDeck } from '../../src/authoring-core/slides/model';

describe('slides outline/export', () => {
  it('round trip outline preserves titles and order', () => {
    let deck = createDeck({ id: 'deck-1' });
    deck = addSlide(deck, { id: 's1', title: 'Introduction' });
    deck = addSlide(deck, { id: 's2', title: 'Problem Statement' });
    deck = addSlide(deck, { id: 's3', title: 'Solution' });
    deck = addSlide(deck, { id: 's4', title: 'Next Steps' });

    const outline = deckToOutline(deck);
    const roundTripped = outlineToDeck(outline, 'deck-2');

    expect(roundTripped.id).toBe('deck-2');
    expect(roundTripped.slides.map((s) => s.title)).toEqual([
      'Introduction',
      'Problem Statement',
      'Solution',
      'Next Steps',
    ]);
    // Round-tripping the produced outline is stable.
    expect(deckToOutline(roundTripped)).toBe(outline);
  });

  it('markdown contains slide headings', () => {
    let deck = createDeck({ id: 'deck-md' });
    deck = addSlide(deck, { id: 's1', title: 'Overview', notes: 'Speaker note here.' });
    deck = addSlide(deck, { id: 's2', title: 'Deep Dive' });
    deck = addSlide(deck, { id: 's3', title: 'Conclusion' });

    const md = deckToMarkdown(deck);

    expect(md).toContain('## Overview');
    expect(md).toContain('## Deep Dive');
    expect(md).toContain('## Conclusion');

    // Headings appear in slide order.
    const i1 = md.indexOf('## Overview');
    const i2 = md.indexOf('## Deep Dive');
    const i3 = md.indexOf('## Conclusion');
    expect(i1).toBeGreaterThanOrEqual(0);
    expect(i1).toBeLessThan(i2);
    expect(i2).toBeLessThan(i3);

    // Notes are included as body content.
    expect(md).toContain('Speaker note here.');
  });
});
