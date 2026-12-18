import { useMemo, useState } from 'react';
import {
  addSlide,
  createDeck,
  moveSlide,
  type SlideDeck,
  type SlideFrame,
} from './model';

export interface SlideEditorProps {
  initialDeck?: SlideDeck;
  width?: number;
  height?: number;
}

function cloneDeck(deck: SlideDeck): SlideDeck {
  return {
    id: deck.id,
    slides: deck.slides.map((s) => ({
      id: s.id,
      bounds: { ...s.bounds },
      ...(s.title !== undefined ? { title: s.title } : {}),
      nodes: s.nodes.map((n) => ({
        ...n,
        children: [...n.children],
        transform: { ...n.transform },
        bounds: { ...n.bounds },
        attrs: { ...n.attrs },
        ...(n.data ? { data: { ...n.data } } : {}),
      })),
      ...(s.notes !== undefined ? { notes: s.notes } : {}),
    })),
    ...(deck.attrs ? { attrs: { ...deck.attrs } } : {}),
  };
}

function updateSlideTitle(deck: SlideDeck, slideId: string, title: string): SlideDeck {
  const next = cloneDeck(deck);
  const slide = next.slides.find((s) => s.id === slideId);
  if (!slide) throw new Error(`Slide not found: ${slideId}`);
  slide.title = title;
  return next;
}

const A4_LANDSCAPE_BOUNDS = { x: 0, y: 0, w: 1123, h: 794 };

function ensureDeck(initialDeck?: SlideDeck): SlideDeck {
  if (initialDeck && initialDeck.slides.length > 0) return initialDeck;
  if (initialDeck && initialDeck.slides.length === 0) return initialDeck;
  const base = createDeck({ id: 'deck-1' });
  return addSlide(base, { id: 'slide-1', title: 'Slide 1', bounds: A4_LANDSCAPE_BOUNDS });
}

function getActiveSlide(deck: SlideDeck, activeSlideId: string | null): SlideFrame | null {
  if (deck.slides.length === 0) return null;
  if (activeSlideId) {
    const found = deck.slides.find((s) => s.id === activeSlideId);
    if (found) return found;
  }
  return deck.slides[0];
}

export function SlideEditor({ initialDeck, width = 960, height = 560 }: SlideEditorProps) {
  const [deck, setDeck] = useState<SlideDeck>(() => ensureDeck(initialDeck));
  const [activeSlideId, setActiveSlideId] = useState<string | null>(() => {
    const d = ensureDeck(initialDeck);
    return d.slides[0]?.id ?? null;
  });

  const activeSlide = getActiveSlide(deck, activeSlideId);
  const activeIndex = activeSlide ? deck.slides.findIndex((s) => s.id === activeSlide.id) : -1;

  const preview = useMemo(() => {
    if (!activeSlide) return null;
    const maxW = Math.max(200, width - 340);
    const maxH = Math.max(160, height - 160);
    const { w, h } = activeSlide.bounds;
    const scale = Math.min(maxW / w, maxH / h, 1);
    return {
      scale,
      width: Math.round(w * scale),
      height: Math.round(h * scale),
      frameW: w,
      frameH: h,
    };
  }, [activeSlide, width, height]);

  function handleAddSlide() {
    const index = activeIndex >= 0 ? activeIndex + 1 : deck.slides.length;
    const title = `Slide ${deck.slides.length + 1}`;
    const next = addSlide(deck, { title, index, bounds: { ...A4_LANDSCAPE_BOUNDS } });
    const newSlide = next.slides[index];
    setDeck(next);
    setActiveSlideId(newSlide.id);
  }

  function handleMoveSlide(direction: -1 | 1) {
    if (!activeSlide) return;
    const fromIndex = deck.slides.findIndex((s) => s.id === activeSlide.id);
    const toIndex = fromIndex + direction;
    if (fromIndex < 0 || toIndex < 0 || toIndex >= deck.slides.length) return;
    const next = moveSlide(deck, activeSlide.id, toIndex);
    setDeck(next);
    setActiveSlideId(activeSlide.id);
  }

  function handleSelectSlide(slideId: string) {
    setActiveSlideId(slideId);
  }

  function handleTitleChange(value: string) {
    if (!activeSlide) return;
    setDeck((prev) => updateSlideTitle(prev, activeSlide.id, value));
  }

  return (
    <div
      className="slide-editor"
      data-testid="slide-editor"
      style={{
        width,
        height,
        display: 'flex',
        flexDirection: 'column',
        border: '1px solid #cfd4dc',
        fontFamily: 'sans-serif',
        background: '#fff',
        color: '#1f2933',
      }}
    >
      <div
        className="slide-editor-toolbar"
        data-testid="slide-editor-toolbar"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 12px',
          borderBottom: '1px solid #cfd4dc',
          background: '#f7f8fa',
        }}
      >
        <strong style={{ marginRight: 8 }}>Slides</strong>
        <button type="button" data-testid="add-slide" onClick={handleAddSlide}>
          Add slide
        </button>
        <button
          type="button"
          data-testid="move-slide-up"
          onClick={() => handleMoveSlide(-1)}
          disabled={activeIndex <= 0}
        >
          Move up
        </button>
        <button
          type="button"
          data-testid="move-slide-down"
          onClick={() => handleMoveSlide(1)}
          disabled={activeIndex < 0 || activeIndex >= deck.slides.length - 1}
        >
          Move down
        </button>
        <span data-testid="slide-count" style={{ marginLeft: 'auto', fontSize: 12, color: '#555' }}>
          {deck.slides.length} slide{deck.slides.length === 1 ? '' : 's'}
        </span>
      </div>

      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <div
          className="slide-list"
          data-testid="slide-list"
          style={{
            width: 220,
            borderRight: '1px solid #cfd4dc',
            overflowY: 'auto',
            padding: 8,
            background: '#fbfcfd',
          }}
        >
          {deck.slides.length === 0 ? (
            <div data-testid="slide-list-empty" style={{ padding: 8, color: '#666', fontSize: 13 }}>
              No slides. Add one to begin.
            </div>
          ) : (
            deck.slides.map((slide, index) => {
              const isActive = activeSlide?.id === slide.id;
              return (
                <button
                  key={slide.id}
                  type="button"
                  data-testid={`slide-list-item-${slide.id}`}
                  data-slide-id={slide.id}
                  aria-pressed={isActive}
                  onClick={() => handleSelectSlide(slide.id)}
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 10px',
                    marginBottom: 6,
                    border: isActive ? '2px solid #3b82f6' : '1px solid #d7dbe2',
                    borderRadius: 4,
                    background: isActive ? '#eef5ff' : '#fff',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontSize: 11, color: '#666', marginBottom: 2 }}>Slide {index + 1}</div>
                  <div
                    data-testid={`slide-list-title-${slide.id}`}
                    style={{ fontSize: 13, fontWeight: isActive ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {slide.title?.trim() ? slide.title : '(Untitled)'}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div
          className="slide-editor-main"
          data-testid="slide-editor-main"
          style={{ flex: 1, padding: 16, minWidth: 0, overflow: 'auto' }}
        >
          {activeSlide && preview ? (
            <>
              <div style={{ marginBottom: 12 }}>
                <label
                  htmlFor="slide-title-input"
                  style={{ display: 'block', fontSize: 12, color: '#555', marginBottom: 4 }}
                >
                  Slide title
                </label>
                <input
                  id="slide-title-input"
                  data-testid="slide-title-input"
                  type="text"
                  value={activeSlide.title ?? ''}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  placeholder="Untitled slide"
                  style={{ width: '100%', maxWidth: 420, padding: '6px 8px', fontSize: 14, boxSizing: 'border-box' }}
                />
              </div>

              <div style={{ marginBottom: 8, fontSize: 12, color: '#555' }}>
                <span data-testid="active-slide-label">
                  Active slide: {activeIndex + 1} / {deck.slides.length}
                </span>
                <span data-testid="slide-frame-size" style={{ marginLeft: 12 }}>
                  Frame: {preview.frameW} × {preview.frameH}
                </span>
              </div>

              <div
                className="slide-preview-wrap"
                data-testid="slide-preview-wrap"
                style={{
                  padding: 16,
                  background: '#e9edf2',
                  border: '1px solid #d7dbe2',
                  borderRadius: 4,
                  display: 'inline-block',
                }}
              >
                <div
                  className="slide-frame-preview"
                  data-testid="slide-frame-preview"
                  data-slide-id={activeSlide.id}
                  style={{
                    width: preview.width,
                    height: preview.height,
                    background: '#ffffff',
                    border: '1px solid #9aa3af',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                    position: 'relative',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    data-testid="slide-preview-title"
                    style={{
                      padding: '10% 8% 4% 8%',
                      fontSize: Math.max(14, Math.round(28 * preview.scale)),
                      fontWeight: 700,
                      lineHeight: 1.2,
                      color: '#1f2933',
                      wordBreak: 'break-word',
                    }}
                  >
                    {activeSlide.title?.trim() ? activeSlide.title : '(Untitled)'}
                  </div>
                  <div
                    style={{
                      position: 'absolute',
                      left: '8%',
                      right: '8%',
                      top: '35%',
                      bottom: '12%',
                      borderTop: '2px solid #dbe2ea',
                    }}
                    aria-hidden="true"
                  />
                  <div
                    data-testid="slide-preview-id"
                    style={{
                      position: 'absolute',
                      right: 8,
                      bottom: 6,
                      fontSize: 10,
                      color: '#8a94a1',
                    }}
                  >
                    {activeSlide.id}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div data-testid="slide-editor-empty" style={{ color: '#666', padding: 24 }}>
              No active slide. Add a slide to start editing.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default SlideEditor;
