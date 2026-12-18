import { describe, expect, it } from 'vitest';
import {
  addNodeToSlide,
  addSlide,
  createDeck,
  moveSlide,
  setSlideFrameBounds,
  slideToSceneNodes,
  type SceneNodeLike,
} from '../../src/authoring-core/slides/model';

function shapeNode(id: string): SceneNodeLike {
  return {
    id,
    type: 'shape',
    parent: null,
    children: [],
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    bounds: { x: 10, y: 20, w: 100, h: 50 },
    attrs: { kind: 'rect' },
  };
}

describe('slides model (A4 foundation)', () => {
  it('creates a deck and adds slides immutably', () => {
    const deck0 = createDeck({ id: 'deck_1' });
    expect(deck0).toEqual({ id: 'deck_1', slides: [] });

    const deck1 = addSlide(deck0, {
      id: 'slide_1',
      bounds: { x: 0, y: 0, w: 1280, h: 720 },
      title: 'Intro',
    });
    const deck2 = addSlide(deck1, {
      id: 'slide_2',
      bounds: { x: 1400, y: 0, w: 1280, h: 720 },
      title: 'Details',
    });

    expect(deck1.slides.map((s) => s.id)).toEqual(['slide_1']);
    expect(deck2.slides.map((s) => s.id)).toEqual(['slide_1', 'slide_2']);
    expect(deck2.slides[0].title).toBe('Intro');
    expect(deck2.slides[1].bounds).toEqual({ x: 1400, y: 0, w: 1280, h: 720 });

    // immutability
    expect(deck0.slides).toEqual([]);
    expect(deck1.slides.map((s) => s.id)).toEqual(['slide_1']);
    expect(deck2.slides[0]).not.toBe(deck1.slides[0]);
  });

  it('moves slides without mutating the original deck', () => {
    let deck = createDeck({ id: 'deck_1' });
    deck = addSlide(deck, { id: 's1' });
    deck = addSlide(deck, { id: 's2' });
    deck = addSlide(deck, { id: 's3' });

    const moved = moveSlide(deck, 's3', 0);

    expect(moved.slides.map((s) => s.id)).toEqual(['s3', 's1', 's2']);
    expect(deck.slides.map((s) => s.id)).toEqual(['s1', 's2', 's3']); // original unchanged

    const movedBack = moveSlide(moved, 's3', 2);
    expect(movedBack.slides.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
  });

  it('sets slide frame bounds immutably', () => {
    let deck = createDeck({ id: 'deck_1' });
    deck = addSlide(deck, { id: 's1', bounds: { x: 0, y: 0, w: 1280, h: 720 } });

    const resized = setSlideFrameBounds(deck, 's1', { x: 100, y: 200, w: 1920, h: 1080 });

    expect(resized.slides[0].bounds).toEqual({ x: 100, y: 200, w: 1920, h: 1080 });
    expect(deck.slides[0].bounds).toEqual({ x: 0, y: 0, w: 1280, h: 720 });
    expect(resized.slides[0]).not.toBe(deck.slides[0]);
  });

  it('adds nodes to a slide and projects slide to scene nodes with frame parent', () => {
    let deck = createDeck({ id: 'deck_1' });
    deck = addSlide(deck, {
      id: 'slide_1',
      bounds: { x: 0, y: 0, w: 1280, h: 720 },
      title: 'Intro',
      notes: 'Speaker notes',
    });

    const n1 = shapeNode('node_1');
    const n2: SceneNodeLike = {
      id: 'node_2',
      type: 'text',
      parent: null,
      children: [],
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      bounds: { x: 40, y: 40, w: 300, h: 80 },
      attrs: { text: 'Hello' },
    };

    const deck2 = addNodeToSlide(deck, 'slide_1', n1);
    const deck3 = addNodeToSlide(deck2, 'slide_1', n2);

    expect(deck.slides[0].nodes).toHaveLength(0); // immutable
    expect(deck3.slides[0].nodes.map((n) => n.id)).toEqual(['node_1', 'node_2']);

    const projected = slideToSceneNodes(deck3.slides[0]);

    expect(projected.map((n) => n.id)).toEqual(['slide_1', 'node_1', 'node_2']);

    const [frame, ...content] = projected;
    expect(frame.type).toBe('frame');
    expect(frame.parent).toBeNull();
    expect(frame.bounds).toEqual({ x: 0, y: 0, w: 1280, h: 720 });
    expect(frame.transform).toMatchObject({ x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 });
    expect(frame.children).toEqual(['node_1', 'node_2']);
    expect(frame.attrs).toMatchObject({ kind: 'slide-frame', title: 'Intro', notes: 'Speaker notes' });

    expect(content).toHaveLength(2);
    expect(content.every((n) => n.parent === 'slide_1')).toBe(true);
    expect(content[0].type).toBe('shape');
    expect(content[1].type).toBe('text');

    // projection does not mutate source slide nodes
    expect(deck3.slides[0].nodes[0].parent).toBeNull();
  });
});
