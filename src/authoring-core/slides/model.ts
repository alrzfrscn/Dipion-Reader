export type Rect = { x: number; y: number; w: number; h: number };

export type SceneNodeLike = {
  id: string;
  type: 'frame' | 'shape' | 'ink' | 'text' | 'equation' | 'image' | 'chart' | 'group';
  parent: string | null;
  children: string[];
  transform: { x: number; y: number; rotation: number; scaleX: number; scaleY: number };
  bounds: Rect;
  attrs: Record<string, unknown>;
  data?: Record<string, unknown>;
};

export type SlideFrame = {
  id: string;
  bounds: Rect;
  title?: string;
  nodes: SceneNodeLike[];
  notes?: string;
};

export type SlideDeck = {
  id: string;
  slides: SlideFrame[];
  attrs?: Record<string, unknown>;
};

function defaultId(prefix: string): string {
  const g = globalThis as unknown as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return `${prefix}_${g.crypto.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function cloneRect(rect: Rect): Rect {
  return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
}

function cloneNode(node: SceneNodeLike): SceneNodeLike {
  return {
    id: node.id,
    type: node.type,
    parent: node.parent,
    children: [...node.children],
    transform: { ...node.transform },
    bounds: cloneRect(node.bounds),
    attrs: { ...node.attrs },
    ...(node.data ? { data: { ...node.data } } : {}),
  };
}

function cloneSlide(slide: SlideFrame): SlideFrame {
  return {
    id: slide.id,
    bounds: cloneRect(slide.bounds),
    ...(slide.title !== undefined ? { title: slide.title } : {}),
    nodes: slide.nodes.map(cloneNode),
    ...(slide.notes !== undefined ? { notes: slide.notes } : {}),
  };
}

function cloneDeck(deck: SlideDeck): SlideDeck {
  return {
    id: deck.id,
    slides: deck.slides.map(cloneSlide),
    ...(deck.attrs ? { attrs: { ...deck.attrs } } : {}),
  };
}

const DEFAULT_SLIDE_BOUNDS: Rect = { x: 0, y: 0, w: 1280, h: 720 };

export function createDeck(opts?: { id?: string; slides?: SlideFrame[]; attrs?: Record<string, unknown> }): SlideDeck {
  return {
    id: opts?.id ?? defaultId('deck'),
    slides: (opts?.slides ?? []).map(cloneSlide),
    ...(opts?.attrs ? { attrs: { ...opts.attrs } } : {}),
  };
}

export function addSlide(
  deck: SlideDeck,
  opts?: { id?: string; bounds?: Rect; title?: string; nodes?: SceneNodeLike[]; notes?: string; index?: number },
): SlideDeck {
  const next = cloneDeck(deck);
  const slide: SlideFrame = {
    id: opts?.id ?? defaultId('slide'),
    bounds: cloneRect(opts?.bounds ?? DEFAULT_SLIDE_BOUNDS),
    ...(opts?.title !== undefined ? { title: opts.title } : {}),
    nodes: (opts?.nodes ?? []).map(cloneNode),
    ...(opts?.notes !== undefined ? { notes: opts.notes } : {}),
  };
  const index = opts?.index ?? next.slides.length;
  if (index < 0 || index > next.slides.length) {
    throw new Error(`Slide index out of range: ${index}`);
  }
  next.slides.splice(index, 0, slide);
  return next;
}

export function moveSlide(deck: SlideDeck, slideId: string, toIndex: number): SlideDeck {
  const next = cloneDeck(deck);
  const fromIndex = next.slides.findIndex((s) => s.id === slideId);
  if (fromIndex === -1) throw new Error(`Slide not found: ${slideId}`);
  if (toIndex < 0 || toIndex >= next.slides.length) {
    throw new Error(`Slide index out of range: ${toIndex}`);
  }
  const [slide] = next.slides.splice(fromIndex, 1);
  next.slides.splice(toIndex, 0, slide);
  return next;
}

export function setSlideFrameBounds(deck: SlideDeck, slideId: string, bounds: Rect): SlideDeck {
  const next = cloneDeck(deck);
  const slide = next.slides.find((s) => s.id === slideId);
  if (!slide) throw new Error(`Slide not found: ${slideId}`);
  slide.bounds = cloneRect(bounds);
  return next;
}

export function addNodeToSlide(deck: SlideDeck, slideId: string, node: SceneNodeLike): SlideDeck {
  const next = cloneDeck(deck);
  const slide = next.slides.find((s) => s.id === slideId);
  if (!slide) throw new Error(`Slide not found: ${slideId}`);
  slide.nodes.push(cloneNode(node));
  return next;
}

/**
 * Projects a slide frame into scene-graph nodes.
 * Returns the frame node followed by its content nodes, with each content node's
 * parent set to the frame (slide) id and the frame's children listing them.
 * This makes a slide a constrained frame on the infinite canvas.
 */
export function slideToSceneNodes(slide: SlideFrame): SceneNodeLike[] {
  const contentNodes = slide.nodes.map((node) => ({
    ...cloneNode(node),
    parent: slide.id,
  }));

  const frameNode: SceneNodeLike = {
    id: slide.id,
    type: 'frame',
    parent: null,
    children: contentNodes.map((n) => n.id),
    transform: { x: slide.bounds.x, y: slide.bounds.y, rotation: 0, scaleX: 1, scaleY: 1 },
    bounds: cloneRect(slide.bounds),
    attrs: {
      kind: 'slide-frame',
      ...(slide.title !== undefined ? { title: slide.title } : {}),
      ...(slide.notes !== undefined ? { notes: slide.notes } : {}),
    },
  };

  return [frameNode, ...contentNodes];
}
