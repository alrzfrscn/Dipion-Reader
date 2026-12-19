import { memo, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FilePlus, FileText, FolderOpen, Image as ImageIcon, MoveHorizontal, Play, Scan, Search, Settings } from "lucide-react";
import { clamp, clampPan, getWorkspaceInsets, PX_PER_MM, workspaceSafeArea, type PanOffset } from "../../lib/paper";
import { measureRows, rowAt, visibleRows } from "../../lib/pageLayout";
import {
  CANVAS_TOUCH_ACTION,
  canStartPinch,
  isPinchPointer,
  penRejectsTouch,
  pinchDistance,
  type PenTrackingState,
  type PinchPair,
  pansFromBackground,
  wheelZoomFactor,
} from "../../lib/canvasInput";
import { pageSizeMm, pageTemplate } from "../../lib/pageUtils";
import { markPdfScrollActivity } from "../../lib/pdfEngine";
import { addImageStamp } from "../../lib/images";
import { openDocumentFile, pickAndOpenDocuments } from "../../lib/openFiles";
import { readImageFile } from "../../lib/raster";
import { useSearchStore } from "../../lib/pdfSearch";
import { usePrefsStore } from "../../lib/prefs";
import { useDocStore, type TabViewState } from "../../stores/useDocStore";
import { useContextMenuStore, keepsNativeMenu } from "../../stores/useContextMenuStore";
import { useToolStore } from "../../stores/useToolStore";
import { useUIStore, type GridStyle } from "../../stores/useUIStore";
import type { DocumentPage, DocumentTab, ToolId } from "../../lib/types";
import { isMarkdownTab } from "../../lib/types";
import { EmptyWorkspace } from "../EmptyWorkspace";
import { AnnotationLayer } from "./AnnotationLayer";
import { CropOverlay } from "./CropOverlay";
import { PaperSheet } from "./PaperSheet";
import { PdfBackground } from "./PdfBackground";

// KaTeX and the Markdown engine stay out of the PDF-only startup bundle.
const MarkdownViewport = lazy(() =>
  import("../MarkdownViewport").then((module) => ({ default: module.MarkdownViewport })),
);

const ROW_GAP_PX = 20;
const DOC_PAD_TOP = 24;
const DOC_PAD_BOTTOM = 48;

function buildRows(count: number, twoPage: boolean, cover: boolean): number[][] {
  if (!twoPage) return Array.from({ length: count }, (_, index) => [index]);
  const rows: number[][] = [];
  let start = 0;
  if (cover && count > 0) {
    rows.push([0]);
    start = 1;
  }
  for (let index = start; index < count; index += 2) {
    rows.push(index + 1 < count ? [index, index + 1] : [index]);
  }
  return rows;
}

/** Non-printing screen grid drawn over any page; never exported or printed. */
function GridOverlay({
  styleName,
  widthMm,
  heightMm,
  prefix,
}: {
  styleName: GridStyle;
  widthMm: number;
  heightMm: number;
  prefix: string;
}) {
  if (styleName === "none") return null;
  const id = `grid-${prefix.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const minorId = `${id}-minor`;
  const step = styleName === "squared-10" ? 10 : styleName === "ruled-8" ? 8 : styleName === "millimeter" ? 1 : 5;
  const dots = styleName === "dots-5";
  const ruled = styleName === "ruled-8";
  const path = ruled ? `M 0 ${step} H ${step}` : `M ${step} 0 V ${step} H 0`;
  return (
    <svg
      className="pointer-events-none absolute inset-0 z-[1] h-full w-full"
      viewBox={`0 0 ${widthMm} ${heightMm}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      data-grid={styleName}
    >
      <defs>
        <pattern id={dots ? id : minorId} width={step} height={step} patternUnits="userSpaceOnUse">
          {dots ? (
            <circle cx={0.5} cy={0.5} r={0.24} fill="var(--grid-ink)" opacity={0.34} />
          ) : (
            <path d={path} fill="none" stroke="var(--grid-ink)" strokeOpacity={0.22} strokeWidth={0.12} />
          )}
        </pattern>
        {styleName === "millimeter" && (
          <pattern id={id} width={10} height={10} patternUnits="userSpaceOnUse">
            <path d="M 10 0 V 10 H 0" fill="none" stroke="var(--grid-ink)" strokeOpacity={0.38} strokeWidth={0.2} />
          </pattern>
        )}
      </defs>
      <rect width={widthMm} height={heightMm} fill={`url(#${dots ? id : minorId})`} />
      {styleName === "millimeter" && <rect width={widthMm} height={heightMm} fill={`url(#${id})`} />}
    </svg>
  );
}

/** Amber hit boxes for the current search, in page millimetres. */
function SearchHighlights({ pageIndex, widthMm, heightMm }: { pageIndex: number; widthMm: number; heightMm: number }) {
  const matches = useSearchStore((state) => state.matches);
  const current = useSearchStore((state) => state.current);
  const hits = matches.map((match, index) => ({ match, index })).filter(({ match }) => match.pageIndex === pageIndex);
  if (hits.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-[2]" aria-hidden="true">
      {hits.map(({ match, index }) => (
        <span
          key={index}
          className="absolute rounded-[2px]"
          style={{
            left: `${(match.xMm / widthMm) * 100}%`,
            top: `${(match.yMm / heightMm) * 100}%`,
            width: `${(match.widthMm / widthMm) * 100}%`,
            height: `${(match.heightMm / heightMm) * 100}%`,
            background: index === current ? "rgba(255, 196, 0, 0.5)" : "rgba(255, 214, 10, 0.24)",
            boxShadow: index === current ? "0 0 0 2px #ffb300" : undefined,
            mixBlendMode: "multiply",
          }}
        />
      ))}
    </div>
  );
}

interface PageViewProps {
  tabId: string;
  page: DocumentPage;
  index: number;
  widthMm: number;
  heightMm: number;
  landscape: boolean;
  /** Ink tone override; falls back to the tab's tone when absent. */
  paperInk?: string;
  pageCount: number;
  scale: number;
  panMode: boolean;
  auxLines: boolean;
  gridStyle: GridStyle;
  activeTool: ToolId;
  active: boolean;
  touchScroll: boolean;
  deferRender: boolean;
  register: (index: number, node: HTMLDivElement | null) => void;
  onActivate: (index: number) => void;
  /** True while a stroke or pinch owns the input: page activation stays put. */
  inputLocked?: boolean;
}

// Memoised with primitives: editing one page must not re-render every sheet.
const PageView = memo(function PageView({
  tabId,
  page,
  index,
  widthMm,
  heightMm,
  landscape,
  paperInk,
  pageCount,
  scale,
  panMode,
  auxLines,
  gridStyle,
  activeTool,
  active,
  touchScroll,
  deferRender,
  register,
  onActivate,
  inputLocked = false,
}: PageViewProps) {
  const template = pageTemplate(page);
  const rotated = page.rotation === 90 || page.rotation === 270;
  const baseW = widthMm * PX_PER_MM;
  const baseH = heightMm * PX_PER_MM;
  const displayW = (rotated ? heightMm : widthMm) * PX_PER_MM * scale;
  const displayH = (rotated ? widthMm : heightMm) * PX_PER_MM * scale;
  // Skia rasterises the scaled sheet on a device-pixel grid; a fractional frame
  // leaves 1px damage seams on the backdrop along its edge.
  const boxW = Math.round(displayW);
  const boxH = Math.round(displayH);
  const nodeRef = useRef<HTMLDivElement | null>(null);

  const crop = page.cropBox;
  const clipPath = crop
    ? `inset(${crop.yMm * PX_PER_MM}px ${(widthMm - crop.xMm - crop.widthMm) * PX_PER_MM}px ${(heightMm - crop.yMm - crop.heightMm) * PX_PER_MM}px ${crop.xMm * PX_PER_MM}px)`
    : undefined;
  // The wrapper is already the scaled size; scale from its top-left corner so the
  // sheet can never bleed outside it, and keep rotated sheets in positive space.
  const pageTransform =
    page.rotation === 90
      ? `translate(${displayW}px, 0) scale(${scale}) rotate(90deg)`
      : page.rotation === 180
        ? `translate(${displayW}px, ${displayH}px) scale(${scale}) rotate(180deg)`
        : page.rotation === 270
          ? `translate(0, ${displayH}px) scale(${scale}) rotate(270deg)`
          : `scale(${scale})`;

  return (
    <div
      ref={(node) => {
        nodeRef.current = node;
        register(index, node);
      }}
      data-page-index={index}
      data-page-number={index + 1}
      className="paper-shadow relative shrink-0 overflow-hidden rounded-[2px]"
      style={{ width: boxW, height: boxH, background: page.pdf ? "#ffffff" : undefined }}
      onPointerDownCapture={(event) => {
        if (inputLocked) return;
        if (event.button === 0 || event.button === 2 || event.button === 5) onActivate(index);
      }}
    >
      {/* The scaled sheet is clipped to the integer frame so its raster damage
          rectangles can never paint past the page onto the backdrop. */}
      <div className="absolute inset-0 overflow-hidden" style={{ contain: "paint" }}>
        <div
          className="page-paper absolute"
          style={{
            width: baseW,
            height: baseH,
            left: 0,
            top: 0,
            transform: pageTransform,
            transformOrigin: "0 0",
            touchAction: CANVAS_TOUCH_ACTION,
          }}
        >
          <div className="relative h-full w-full" style={{ clipPath, overflow: "hidden" }}>
            {page.pdf ? (
              <div className="relative h-full w-full overflow-hidden" style={{ background: "#ffffff" }}>
                <PdfBackground
                  page={page.pdf}
                  widthMm={widthMm}
                  heightMm={heightMm}
                  zoom={scale}
                  deferRender={deferRender}
                />
              </div>
            ) : (
              <PaperSheet template={template} landscape={landscape} ink={paperInk} aux={auxLines} shadow={false} />
            )}
            <GridOverlay styleName={gridStyle} widthMm={widthMm} heightMm={heightMm} prefix={`${tabId}-${page.id}`} />
            <SearchHighlights pageIndex={index} widthMm={widthMm} heightMm={heightMm} />
            <AnnotationLayer
              tabId={tabId}
              page={page}
              pageIndex={index}
              pageCount={pageCount}
              hasPdf={Boolean(page.pdf)}
              widthMm={widthMm}
              heightMm={heightMm}
              zoom={scale}
              panMode={panMode}
              touchScroll={touchScroll}
            />
          </div>
          {activeTool === "crop" && active && (
            <CropOverlay
              key={`${tabId}:${page.id}:${page.cropBox ? `${page.cropBox.xMm},${page.cropBox.yMm},${page.cropBox.widthMm},${page.cropBox.heightMm}` : "full"}`}
              widthMm={widthMm}
              heightMm={heightMm}
              cropBox={page.cropBox}
              rotation={page.rotation}
              zoom={scale}
              onApply={(box) => {
                const doc = useDocStore.getState();
                doc.pushHistory(tabId);
                doc.updatePage(tabId, index, { cropBox: box ?? undefined });
                useToolStore.getState().setTool("select");
              }}
              onCancel={() => useToolStore.getState().setTool("select")}
            />
          )}
        </div>
      </div>
    </div>
  );
});

export function PaperViewport() {
  const tabs = useDocStore((state) => state.tabs);
  const activeId = useDocStore((state) => state.activeId);
  const tab = tabs.find((item) => item.id === activeId) ?? tabs[0];
  if (!tab) return <EmptyWorkspace />;
  if (isMarkdownTab(tab))
    return (
      <Suspense fallback={null}>
        <MarkdownViewport tab={tab} />
      </Suspense>
    );
  return <PaperViewportBody key={tab.id} tab={tab} />;
}

function PaperViewportBody({ tab }: { tab: DocumentTab }) {
  const zoom = useDocStore((state) => state.zoom);
  const fitMode = useDocStore((state) => state.fitMode);
  const fitEpoch = useDocStore((state) => state.fitEpoch);
  const pageIndex = useDocStore((state) => state.page);
  const activeTool = useToolStore((state) => state.activeTool);
  const measureMode = useUIStore((state) => state.measureMode);
  const measureReadout = useUIStore((state) => state.measureReadout);
  const auxLines = useUIStore((state) => state.auxLines);
  const viewMode = useUIStore((state) => state.viewMode);
  const separateCoverPage = useUIStore((state) => state.separateCoverPage);
  const gridStyle = useUIStore((state) => state.gridStyle);
  const lastError = useDocStore((state) => state.lastError);
  const touchDrawEnabled = usePrefsStore((state) => state.touchDrawEnabled);
  const sidebarOpen = useUIStore((state) => state.sidebarOpen);
  const sidebarTab = useUIStore((state) => state.sidebarTab);
  const pagesCompactMode = useUIStore((state) => state.pagesCompactMode);
  const favoritesOpen = useUIStore((state) => state.favoritesOpen);
  const toolPopoverOpen = useUIStore((state) => state.toolPopoverOpen);
  const toolPopoverPinned = useUIStore((state) => state.toolPopoverPinned);
  const presentation = useUIStore((state) => state.presentation);

  const pageNumber = clamp(pageIndex, 1, tab.pages.length);
  const continuous = viewMode === "one-continuous" || viewMode === "two-continuous";
  const twoPage = viewMode === "two-page" || viewMode === "two-continuous";
  const compactPages = sidebarOpen && sidebarTab === "pages" && pagesCompactMode;
  // Floating controls cover part of the canvas; fitting must centre in the rest.
  const { leftInset, rightInset } = presentation
    ? { leftInset: 0, rightInset: 0 }
    : getWorkspaceInsets({
        sidebarOpen,
        favoritesOpen,
        pagesCompactMode: compactPages,
        inspectorOpen: toolPopoverOpen,
        inspectorPinned: toolPopoverPinned,
      });

  const rows = useMemo(() => buildRows(tab.pages.length, twoPage, separateCoverPage), [tab.pages.length, twoPage, separateCoverPage]);
  const displayRows = useMemo(() => {
    if (continuous) return rows;
    const activeRow = rows.find((row) => row.includes(pageNumber - 1));
    return [activeRow ?? [pageNumber - 1]];
  }, [continuous, rows, pageNumber]);
  const layout = useMemo(() => {
    const sizeOf = (index: number) => {
      const item = tab.pages[index];
      if (!item) return { width: 0, height: 0 };
      const size = pageSizeMm(tab, item);
      const turned = item.rotation === 90 || item.rotation === 270;
      return {
        width: (turned ? size.heightMm : size.widthMm) * PX_PER_MM * zoom,
        height: (turned ? size.widthMm : size.heightMm) * PX_PER_MM * zoom,
      };
    };
    return measureRows(displayRows, sizeOf, ROW_GAP_PX);
  }, [displayRows, tab, zoom]);
  const pageRow = useMemo(() => {
    const map = new Array<number>(tab.pages.length);
    displayRows.forEach((row, rowIndex) => row.forEach((index) => (map[index] = rowIndex)));
    return map;
  }, [displayRows, tab.pages.length]);

  const viewportRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef(0);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const zoomAnchorRef = useRef<{
    pageIndex: number;
    u: number;
    v: number;
    clientX: number;
    clientY: number;
    targetX: number;
    targetY: number;
  } | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; panX: number; panY: number; scroll: boolean } | null>(null);
  const penState = useRef<PenTrackingState>({ activePenId: null, lastPenUpAt: -Infinity });
  const [inputLocked, setInputLocked] = useState(false);
  const programmaticScrollUntil = useRef(0);
  // A re-fit for the same request keeps the reader's place; a new one starts at the page top.
  const fitScrollKey = useRef("");
  // The view this tab was left in (keyed mount: captured once, before any fit runs).
  const savedViewRef = useRef<TabViewState | null>(useDocStore.getState().viewByTab[tab.id] ?? null);
  const mountFitEpochRef = useRef(fitEpoch);
  const savedView = savedViewRef.current;
  const restorePendingRef = useRef(
    Boolean(savedView && (savedView.scrollTop !== 0 || savedView.scrollLeft !== 0 || savedView.pan.x !== 0 || savedView.pan.y !== 0)),
  );
  const firstViewModeRunRef = useRef(true);
  const scrollPosRef = useRef<{ top: number | null; left: number | null }>({ top: null, left: null });
  const [pan, setPan] = useState(() => savedViewRef.current?.pan ?? { x: 0, y: 0 });
  const panRef = useRef(pan);
  panRef.current = pan;
  // A second finger takes over from the one-finger pan; its pointerdown must not start one.
  const pinching = useRef(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const dragDepth = useRef(0);
  const [scrollerWidth, setScrollerWidth] = useState(0);
  const [scrollerHeight, setScrollerHeight] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [deferPdfRender, setDeferPdfRender] = useState(false);
  const scrollSample = useRef({ at: 0, top: 0 });
  const deferTimer = useRef(0);

  // Track the pressed stylus anywhere in the window so a resting palm can be
  // rejected, and mirror stroke/pinch ownership into PageView activation.
  useEffect(() => {
    const down = (event: PointerEvent) => {
      if (event.pointerType === "pen") penState.current.activePenId = event.pointerId;
    };
    const up = (event: PointerEvent) => {
      if (event.pointerType === "pen" && penState.current.activePenId === event.pointerId) {
        penState.current.activePenId = null;
        penState.current.lastPenUpAt = performance.now();
      }
    };
    const lock = () => setInputLocked(true);
    const unlock = () => setInputLocked(false);
    window.addEventListener("pointerdown", down, { capture: true });
    window.addEventListener("pointerup", up, { capture: true });
    window.addEventListener("pointercancel", up, { capture: true });
    window.addEventListener("pm:stroke-begin", lock);
    window.addEventListener("pm:pinch-start", lock);
    window.addEventListener("pm:stroke-end", unlock);
    window.addEventListener("pm:pinch-end", unlock);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("pm:stroke-begin", lock);
      window.removeEventListener("pm:pinch-start", lock);
      window.removeEventListener("pm:stroke-end", unlock);
      window.removeEventListener("pm:pinch-end", unlock);
    };
  }, []);

  /** Rendered size of one row at `scale`; rows of mixed page sizes differ. */
  const rowMetrics = (row: number[], scale: number) => {
    let width = 0;
    let height = 0;
    row.forEach((index, position) => {
      const item = tab.pages[index];
      if (!item) return;
      const itemSize = pageSizeMm(tab, item);
      const turned = item.rotation === 90 || item.rotation === 270;
      width += (turned ? itemSize.heightMm : itemSize.widthMm) * PX_PER_MM * scale;
      height = Math.max(height, (turned ? itemSize.widthMm : itemSize.heightMm) * PX_PER_MM * scale);
      if (position > 0) width += ROW_GAP_PX;
    });
    return { width, height };
  };
  const activeRow = () => rows.find((row) => row.includes(pageNumber - 1)) ?? [pageNumber - 1];

  const maxRowWidth = layout.maxWidth;
  const innerWidth = Math.max(scrollerWidth, maxRowWidth + leftInset + rightInset + 48);
  // Page frames in canvas coordinates, for jumps and zoom anchors whose row is
  // not mounted yet. Only the tiny visible window has real DOM nodes.
  const pageRects = useMemo(() => {
    const rects = new Array<{ left: number; top: number; width: number; height: number } | null>(tab.pages.length).fill(null);
    displayRows.forEach((row, rowIndex) => {
      const rowWidth = layout.widths[rowIndex] ?? 0;
      let left = (innerWidth + leftInset - rightInset - rowWidth) / 2;
      for (const index of row) {
        const item = tab.pages[index];
        if (!item) continue;
        const size = pageSizeMm(tab, item);
        const turned = item.rotation === 90 || item.rotation === 270;
        const width = (turned ? size.heightMm : size.widthMm) * PX_PER_MM * zoom;
        const height = (turned ? size.widthMm : size.heightMm) * PX_PER_MM * zoom;
        rects[index] = { left, top: DOC_PAD_TOP + (layout.tops[rowIndex] ?? 0), width, height };
        left += width + ROW_GAP_PX;
      }
    });
    return rects;
  }, [displayRows, layout, tab, zoom, innerWidth, leftInset, rightInset]);

  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const pageRowRef = useRef(pageRow);
  pageRowRef.current = pageRow;
  const pageRectsRef = useRef(pageRects);
  pageRectsRef.current = pageRects;
  const displayRowsRef = useRef(displayRows);
  displayRowsRef.current = displayRows;

  const activeRowIndex = pageRow[pageNumber - 1] ?? 0;
  // Only rows near the viewport keep real DOM nodes; the active page's row is
  // always mounted so jumps, cropping and page export find their target.
  const windowRows = useMemo(() => {
    const anchor = zoomAnchorRef.current;
    let effectiveScrollTop = scrollTop;
    if (anchor) {
      const scroller = scrollRef.current;
      const rect = pageRects[anchor.pageIndex];
      if (scroller && rect) {
        // The zoom-anchor layout effect has not run yet; project where the
        // anchored row will land so this frame keeps the right virtual rows.
        const scrollerTop = scroller.getBoundingClientRect().top;
        effectiveScrollTop = Math.max(0, rect.top + anchor.v * rect.height - (anchor.targetY - scrollerTop));
      }
    }
    const range = visibleRows(
      layout.tops,
      layout.heights,
      Math.max(0, effectiveScrollTop - DOC_PAD_TOP),
      scrollerHeight,
      Math.max(900, scrollerHeight),
    );
    const rows: number[] = [];
    for (let index = range.start; index <= range.end; index += 1) rows.push(index);
    // Adjacent rows stay mounted across a zoom so neighbour PDF canvases never
    // unmount and repaint from scratch.
    for (const candidate of [activeRowIndex - 1, activeRowIndex, activeRowIndex + 1]) {
      if (candidate >= 0 && candidate < layout.tops.length && !rows.includes(candidate)) rows.push(candidate);
    }
    rows.sort((a, b) => a - b);
    return rows;
  }, [layout, pageRects, scrollTop, scrollerHeight, activeRowIndex]);

  // One-page and two-page panning must never lose the page in the empty workspace.
  const clampViewportPan = (next: PanOffset): PanOffset => {
    if (continuous) return next;
    const element = viewportRef.current;
    if (!element) return next;
    const rect = element.getBoundingClientRect();
    const metrics = rowMetrics(displayRows[0] ?? [pageNumber - 1], useDocStore.getState().zoom);
    return clampPan(next, metrics.width, metrics.height, rect.width, rect.height, leftInset, rightInset);
  };
  const clampPanRef = useRef(clampViewportPan);
  clampPanRef.current = clampViewportPan;

  /** The page frame under a point given in canvas coordinates. */
  const pageAtPoint = (x: number, y: number) => {
    const currentLayout = layoutRef.current;
    const row = rowAt(currentLayout.tops, currentLayout.heights, y - DOC_PAD_TOP);
    if (row < 0) return null;
    let best: { index: number; rect: { left: number; top: number; width: number; height: number } } | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const index of displayRowsRef.current[row] ?? []) {
      const rect = pageRectsRef.current[index];
      if (!rect) continue;
      const dx = Math.max(rect.left - x, 0, x - (rect.left + rect.width));
      const dy = Math.max(rect.top - y, 0, y - (rect.top + rect.height));
      const distance = Math.hypot(dx, dy);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { index, rect };
      }
      if (distance === 0) break;
    }
    return best;
  };

  /** Puts the rendered midpoint of `index` at the safe-strip centre. */
  const centerPage = (index: number, scroller: HTMLDivElement) => {
    const { safeCenterX } = workspaceSafeArea(scroller.clientWidth, leftInset, rightInset);
    const node = pageRefs.current.get(index);
    if (node) {
      const pageRect = node.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      const currentCenterX = pageRect.left + pageRect.width / 2 - scrollerRect.left;
      scroller.scrollLeft += currentCenterX - safeCenterX;
      return;
    }
    const rect = pageRectsRef.current[index];
    if (!rect) return;
    scroller.scrollLeft = Math.max(0, rect.left + rect.width / 2 - safeCenterX);
  };

  /** Page 1 keeps the canvas top padding; later pages land 20px below it. */
  const scrollPageToTop = (index: number, behavior: ScrollBehavior = "auto") => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    if (index === 0) {
      // Same rule as below: never animate through unmounted rows.
      const far = scroller.scrollTop > scroller.clientHeight * 3;
      scroller.scrollTo({ top: 0, behavior: far ? "auto" : behavior });
      setScrollTop(0);
      return;
    }
    const row = pageRowRef.current[index];
    if (row === undefined) return;
    const target = Math.max(0, DOC_PAD_TOP + (layoutRef.current.tops[row] ?? 0) - 20);
    const maxTop = Math.max(
      0,
      DOC_PAD_TOP + layoutRef.current.totalHeight + DOC_PAD_BOTTOM - scroller.clientHeight,
    );
    const top = Math.min(target, maxTop);
    // A long smooth scroll would animate through rows the virtualiser has not
    // mounted, so jump straight there instead of showing blank canvases.
    const far = Math.abs(top - scroller.scrollTop) > scroller.clientHeight * 3;
    scroller.scrollTo({ top, behavior: far ? "auto" : behavior });
    // Mount the target row immediately instead of one frame after the scroll.
    setScrollTop(top);
  };

  /**
   * Remembers the page point under the cursor/fingers before the zoom changes.
   * `targetX/Y` may differ from `clientX/Y` during a pinch: the same page point
   * then lands under the live midpoint, so zoom and two-finger pan move together.
   */
  const captureZoomAnchor = (clientX: number, clientY: number, targetX = clientX, targetY = clientY) => {
    const entries = [...pageRefs.current.entries()];
    let hit = entries.find(([, node]) => {
      const rect = node.getBoundingClientRect();
      return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
    });
    if (!hit && continuous) {
      const scroller = scrollRef.current;
      const scrollerRect = scroller?.getBoundingClientRect();
      if (scroller && scrollerRect) {
        const x = scroller.scrollLeft + clientX - scrollerRect.left;
        const y = scroller.scrollTop + clientY - scrollerRect.top;
        const found = pageAtPoint(x, y);
        if (found) {
          zoomAnchorRef.current = {
            pageIndex: found.index,
            u: clamp((x - found.rect.left) / Math.max(1, found.rect.width), 0, 1),
            v: clamp((y - found.rect.top) / Math.max(1, found.rect.height), 0, 1),
            clientX,
            clientY,
            targetX,
            targetY,
          };
          return;
        }
      }
    }
    if (!hit && entries.length > 0) {
      const scrollerRect = scrollRef.current?.getBoundingClientRect();
      let bestDistance = Number.POSITIVE_INFINITY;
      for (const entry of entries) {
        const rect = entry[1].getBoundingClientRect();
        if (scrollerRect && (rect.bottom < scrollerRect.top || rect.top > scrollerRect.bottom)) continue;
        const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
        const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
        const distance = Math.hypot(dx, dy);
        if (distance < bestDistance) {
          bestDistance = distance;
          hit = entry;
        }
      }
    }
    if (!hit) {
      const fallback = pageRefs.current.get(useDocStore.getState().page - 1);
      if (!fallback) return;
      hit = [useDocStore.getState().page - 1, fallback];
    }
    const [pageIndex, node] = hit;
    const rect = node.getBoundingClientRect();
    zoomAnchorRef.current = {
      pageIndex,
      u: (clientX - rect.left) / Math.max(1, rect.width),
      v: (clientY - rect.top) / Math.max(1, rect.height),
      clientX,
      clientY,
      targetX,
      targetY,
    };
  };

  // The scrollbar width changes the safe centre, and the height owns the
  // virtual window; track both instead of assuming 100%.
  useLayoutEffect(() => {
    if (!continuous) return;
    const element = scrollRef.current;
    if (!element) return;
    const update = () => {
      setScrollerWidth(element.clientWidth);
      setScrollerHeight(element.clientHeight);
      setScrollTop(element.scrollTop);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [continuous]);

  // Two-finger pinch zooms and pans around the live midpoint. Capture phase is
  // essential: finger #1 may start inside AnnotationLayer, which stops bubbling.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let pair: PinchPair | null = null;
    let pinch: { distance: number; zoom: number; center: { x: number; y: number } } | null = null;
    const pairPoints = (): [{ x: number; y: number }, { x: number; y: number }] | null => {
      if (!pair) return null;
      const a = pointers.get(pair[0]);
      const b = pointers.get(pair[1]);
      return a && b ? [a, b] : null;
    };
    const midpoint = (): { x: number; y: number } => {
      const [a, b] = pairPoints() ?? [{ x: 0, y: 0 }, { x: 0, y: 0 }];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    const endPinch = () => {
      pair = null;
      pointers.clear();
      if (pinch) window.dispatchEvent(new Event("pm:pinch-end"));
      pinch = null;
      pinching.current = false;
    };
    const startPinch = (event: PointerEvent) => {
      const ids = [...pointers.keys()];
      const points = pairPoints.call(null) ?? (() => {
        const values = [...pointers.values()];
        return [values[0], values[1]] as [{ x: number; y: number }, { x: number; y: number }];
      })();
      const distance = pinchDistance(points[0], points[1]);
      if (!canStartPinch(distance)) return false;
      pair = [ids[0], ids[1]];
      event.preventDefault();
      window.dispatchEvent(new Event("pm:cancel-draft"));
      window.dispatchEvent(new Event("pm:pinch-start"));
      drag.current = null;
      pinching.current = true;
      pinch = { distance: distance || 1, zoom: useDocStore.getState().zoom, center: midpoint() };
      return true;
    };
    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      // A pressed stylus (or a palm still settling after pen-up) rejects touches.
      const onPaper = Boolean((event.target as HTMLElement | null)?.closest?.(".page-paper"));
      if (penRejectsTouch(penState.current, performance.now(), onPaper)) return;
      if (pair || pointers.size >= 2) return; // locked pair (or full): extra touches never join
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) startPinch(event);
    };
    const onMove = (event: PointerEvent) => {
      if (pair && !isPinchPointer(pair, event.pointerId)) return;
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (!pair) {
        if (pointers.size === 2) startPinch(event);
        return;
      }
      if (!pinch) return;
      event.preventDefault();
      const points = pairPoints();
      if (!points) return;
      const distance = pinchDistance(points[0], points[1]) || 1;
      const center = midpoint();
      const zoom = clamp(pinch.zoom * (distance / pinch.distance), 0.1, 6);
      if (zoom === useDocStore.getState().zoom) {
        // Constant finger distance is a pure pan; zoom subscribers would not fire.
        const dx = center.x - pinch.center.x;
        const dy = center.y - pinch.center.y;
        pinch.center = center;
        if (continuous) {
          const scroller = scrollRef.current;
          if (scroller) {
            scroller.scrollLeft -= dx;
            scroller.scrollTop -= dy;
            setScrollTop(scroller.scrollTop);
          }
        } else {
          setPan((current) => clampPanRef.current({ x: current.x + dx, y: current.y + dy }));
        }
        return;
      }
      // Anchor the point under the old midpoint, then land it under the new one:
      // that single change makes pinch zoom and two-finger pan one smooth gesture.
      captureZoomAnchor(pinch.center.x, pinch.center.y, center.x, center.y);
      pinch.center = center;
      useDocStore.setState({ zoom, fitMode: null });
    };
    const onUp = (event: PointerEvent) => {
      if (pair && !isPinchPointer(pair, event.pointerId)) return;
      pointers.delete(event.pointerId);
      if (pair && pointers.size < 2) endPinch();
    };
    // A real stylus press always wins over a touch gesture in flight.
    const onPenDown = (event: PointerEvent) => {
      if (event.pointerType !== "pen") return;
      if (pair) endPinch();
      drag.current = null;
    };
    const resetAll = () => {
      endPinch();
      drag.current = null;
    };
    const onVisibility = () => {
      if (document.hidden) resetAll();
    };
    element.addEventListener("pointerdown", onDown, { capture: true });
    element.addEventListener("pointermove", onMove, { capture: true, passive: false });
    element.addEventListener("pointerup", onUp, { capture: true });
    element.addEventListener("pointercancel", onUp, { capture: true });
    window.addEventListener("pointerdown", onPenDown, { capture: true });
    window.addEventListener("blur", resetAll);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      element.removeEventListener("pointerdown", onDown, true);
      element.removeEventListener("pointermove", onMove, true);
      element.removeEventListener("pointerup", onUp, true);
      element.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("pointerdown", onPenDown, true);
      window.removeEventListener("blur", resetAll);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [continuous]);

  // WebView2 must never turn a two-finger canvas pinch into browser page scaling.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length >= 2) event.preventDefault();
    };
    element.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
    return () => element.removeEventListener("touchmove", onTouchMove, true);
  }, []);

  // Returning to a tab restores its exact scroll/pan; the fit effect below must
  // not centre or jump-to-top over it (guarded by restorePendingRef).
  useLayoutEffect(() => {
    const saved = savedViewRef.current;
    if (!saved || !restorePendingRef.current) return;
    const scroller = scrollRef.current;
    if (scroller) {
      programmaticScrollUntil.current = Date.now() + 400;
      scroller.scrollTop = saved.scrollTop;
      scroller.scrollLeft = saved.scrollLeft;
    }
    if (saved.pan.x !== 0 || saved.pan.y !== 0) setPan(saved.pan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fit to the safe workspace between the floating side rails whenever that fit
  // was requested, the view mode changed, or the rails resized. Scrolling through
  // the document updates `page` and must never re-run this and jump the scroller.
  useLayoutEffect(() => {
    if (!fitMode) return;
    const element = viewportRef.current;
    if (!element) return;
    const apply = () => {
      const rect = element.getBoundingClientRect();
      const width = continuous ? scrollRef.current?.clientWidth ?? rect.width : rect.width;
      if (width === 0 || rect.height === 0) return;
      // The active page's own row decides the fit: a wider page elsewhere in the
      // document must not shrink this one.
      const metrics = rowMetrics(activeRow(), 1);
      const { safeWidth } = workspaceSafeArea(width, leftInset, rightInset);
      // 12px beside each rail; continuous mode also owns 24px top and 48px bottom.
      const byWidth = (safeWidth - 24) / Math.max(1, metrics.width);
      const byHeight = (rect.height - (continuous ? 24 + 48 : 16)) / Math.max(1, metrics.height);
      const nextZoom = clamp(fitMode === "width" ? byWidth : Math.min(byWidth, byHeight), 0.1, 6);
      useDocStore.setState({ zoom: nextZoom });
      // An explicit fit (fitEpoch bumped) applies normally; only the mount-time
      // restore keeps the saved pan instead of recentring.
      const restoring = restorePendingRef.current && fitEpoch === mountFitEpochRef.current;
      setPan(restoring && savedViewRef.current ? savedViewRef.current.pan : { x: 0, y: 0 });
      if (continuous) {
        const key = `${fitEpoch}|${tab.id}|${viewMode}`;
        const jump = fitScrollKey.current !== key;
        fitScrollKey.current = key;
        programmaticScrollUntil.current = Date.now() + 400;
        requestAnimationFrame(() => {
          const active = useDocStore.getState().page - 1;
          const scroller = scrollRef.current;
          if (!scroller) return;
          if (restoring && savedViewRef.current) {
            scroller.scrollTop = savedViewRef.current.scrollTop;
            scroller.scrollLeft = savedViewRef.current.scrollLeft;
            restorePendingRef.current = false;
            return;
          }
          centerPage(active, scroller);
          // A rail or window resize re-fits; jumping to the top there would lose the reader.
          if (jump) scrollPageToTop(active);
        });
      }
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fitMode, fitEpoch, tab.id, twoPage, viewMode, leftInset, rightInset, continuous, rows]);

  // Zooming keeps the exact page point under the cursor/fingers in place.
  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    if (continuous) {
      const scroller = scrollRef.current;
      if (!scroller) return;
      // Zooming is not navigation: keep the page the user is looking at.
      programmaticScrollUntil.current = Date.now() + 250;
      if (anchor) {
        zoomAnchorRef.current = null;
        const node = pageRefs.current.get(anchor.pageIndex);
        const rect = node?.getBoundingClientRect();
        const geometry = rect ? null : pageRectsRef.current[anchor.pageIndex];
        if (rect || geometry) {
          const scrollerRect = scroller.getBoundingClientRect();
          const nextX = rect ? rect.left + anchor.u * rect.width : scrollerRect.left + geometry!.left - scroller.scrollLeft + anchor.u * geometry!.width;
          const nextY = rect ? rect.top + anchor.v * rect.height : scrollerRect.top + geometry!.top - scroller.scrollTop + anchor.v * geometry!.height;
          scroller.scrollLeft += nextX - anchor.targetX;
          scroller.scrollTop += nextY - anchor.targetY;
          setScrollTop(scroller.scrollTop);
        }
      }
      // A row that fits has no horizontal range; keep it dead-centre. With no
      // anchor (a plain zoom change), centre the active page as well. A moving
      // pinch target is a pan, so it must not be pulled back to the centre.
      const active = useDocStore.getState().page - 1;
      const row = rows.find((item) => item.includes(active)) ?? [active];
      const { safeWidth } = workspaceSafeArea(scroller.clientWidth, leftInset, rightInset);
      const pinchPan = Boolean(
        anchor && (Math.abs(anchor.targetX - anchor.clientX) > 0.5 || Math.abs(anchor.targetY - anchor.clientY) > 0.5),
      );
      if (!anchor || (!pinchPan && rowMetrics(row, useDocStore.getState().zoom).width <= safeWidth)) {
        centerPage(active, scroller);
      }
      return;
    }
    if (!anchor) return;
    zoomAnchorRef.current = null;
    const node = pageRefs.current.get(anchor.pageIndex);
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const nextX = rect.left + anchor.u * rect.width;
    const nextY = rect.top + anchor.v * rect.height;
    setPan((prev) => clampPanRef.current({
      x: prev.x - (nextX - anchor.targetX),
      y: prev.y - (nextY - anchor.targetY),
    }));
  }, [zoom, continuous, leftInset, rightInset, rows]);

  useEffect(() => {
    // The mount run must not wipe a restored pan; later view-mode changes reset it.
    if (firstViewModeRunRef.current && restorePendingRef.current) {
      firstViewModeRunRef.current = false;
      return;
    }
    firstViewModeRunRef.current = false;
    setPan({ x: 0, y: 0 });
  }, [viewMode]);

  // Zooming out shrinks the legal pan range; pull a stale offset back in.
  useLayoutEffect(() => {
    if (continuous) return;
    setPan((current) => {
      const next = clampPanRef.current(current);
      return next.x === current.x && next.y === current.y ? current : next;
    });
  }, [zoom, viewMode, leftInset, rightInset, continuous]);

  // Touchpad pinch (Ctrl+wheel) and Ctrl/⌘ + wheel zoom about the cursor; a bare
  // wheel scrolls in continuous mode and pans in single-page mode.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    // 120 Hz touchpad events are coalesced into one anchored zoom per frame.
    let raf = 0;
    let queuedFactor = 1;
    let anchor: { x: number; y: number } | null = null;
    const flushWheelZoom = () => {
      raf = 0;
      const factor = queuedFactor;
      queuedFactor = 1;
      const point = anchor;
      anchor = null;
      if (factor === 1 || !point) return;
      captureZoomAnchor(point.x, point.y);
      useDocStore.setState({ zoom: clamp(useDocStore.getState().zoom * factor, 0.1, 6), fitMode: null });
    };
    const applyWheelZoom = (deltaY: number, deltaMode: number, clientX: number, clientY: number) => {
      queuedFactor = Math.min(2.5, Math.max(0.4, queuedFactor * wheelZoomFactor(deltaY, deltaMode)));
      anchor = { x: clientX, y: clientY };
      if (!raf) raf = requestAnimationFrame(flushWheelZoom);
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        applyWheelZoom(event.deltaY, event.deltaMode, event.clientX, event.clientY);
        return;
      }
      if (continuous) return;
      event.preventDefault();
      setPan((current) => clampPanRef.current({ x: current.x - event.deltaX, y: current.y - event.deltaY }));
    };
    // Chromium/WebView2 otherwise consumes touchpad pinch for browser UI scaling
    // before the canvas can see it. The window-level guard wins the zoom race;
    // a pinch that starts over the chrome still zooms the document itself.
    const onWindowWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (element.contains(event.target as Node)) return;
      const rect = element.getBoundingClientRect();
      applyWheelZoom(event.deltaY, event.deltaMode, rect.left + rect.width / 2, rect.top + rect.height / 2);
    };
    // Safari/macOS pinch arrives as gesture events, never as ctrl+wheel.
    let lastGestureScale = 1;
    const gestureScale = (event: Event): number => {
      const scale = (event as unknown as { scale?: number }).scale;
      return typeof scale === "number" && scale > 0 ? scale : 1;
    };
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      lastGestureScale = gestureScale(event);
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const scale = gestureScale(event);
      if (scale === lastGestureScale) return;
      const factor = clamp(scale / lastGestureScale, 0.8, 1.25);
      lastGestureScale = scale;
      const rect = element.getBoundingClientRect();
      captureZoomAnchor(rect.left + rect.width / 2, rect.top + rect.height / 2);
      useDocStore.setState({ zoom: clamp(useDocStore.getState().zoom * factor, 0.1, 6), fitMode: null });
    };
    const onGestureEnd = (event: Event) => {
      event.preventDefault();
      lastGestureScale = 1;
    };
    element.addEventListener("wheel", onWheel, { capture: true, passive: false });
    window.addEventListener("wheel", onWindowWheel, { capture: true, passive: false });
    element.addEventListener("gesturestart", onGestureStart as EventListener, { passive: false });
    element.addEventListener("gesturechange", onGestureChange as EventListener, { passive: false });
    element.addEventListener("gestureend", onGestureEnd as EventListener, { passive: false });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      element.removeEventListener("wheel", onWheel, true);
      window.removeEventListener("wheel", onWindowWheel, true);
      element.removeEventListener("gesturestart", onGestureStart as EventListener);
      element.removeEventListener("gesturechange", onGestureChange as EventListener);
      element.removeEventListener("gestureend", onGestureEnd as EventListener);
    };
  }, [continuous]);

  // +/− buttons and keyboard steps anchor at the centre of the safe viewport.
  useEffect(() => {
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
    const anchorAtSafeCenter = () => {
      const element = viewportRef.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const width = continuous ? scrollRef.current?.clientWidth ?? rect.width : rect.width;
      const { safeCenterX } = workspaceSafeArea(width, leftInset, rightInset);
      captureZoomAnchor(rect.left + safeCenterX, rect.top + rect.height / 2);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || isTyping(event.target)) return;
      if (
        event.code === "Equal" || event.code === "NumpadAdd" || event.key === "+" ||
        event.code === "Minus" || event.code === "NumpadSubtract" || event.key === "-"
      ) {
        anchorAtSafeCenter();
      }
    };
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-zoom]")) anchorAtSafeCenter();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("click", onClick, true);
    };
  }, [continuous, leftInset, rightInset]);

  // Hold space to pan with any tool active.
  useEffect(() => {
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === "Space" && !isTyping(event.target)) {
        event.preventDefault();
        setSpaceDown(true);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpaceDown(false);
    };
    const onBlur = () => setSpaceDown(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // A search hit scrolls its page into the middle of a continuous view. The
  // target row is usually not mounted yet, so use the row layout, not the DOM.
  useEffect(() => {
    const onFocus = (event: Event) => {
      const detail = (event as CustomEvent<{ pageIndex?: number }>).detail;
      if (!detail || typeof detail.pageIndex !== "number") return;
      if (!continuous) return;
      const scroller = scrollRef.current;
      const row = pageRowRef.current[detail.pageIndex];
      if (!scroller || row === undefined) return;
      const layout = layoutRef.current;
      const maxTop = Math.max(0, DOC_PAD_TOP + layout.totalHeight + DOC_PAD_BOTTOM - scroller.clientHeight);
      const top = Math.min(
        Math.max(0, DOC_PAD_TOP + layout.tops[row] + layout.heights[row] / 2 - scroller.clientHeight / 2),
        maxTop,
      );
      const far = Math.abs(top - scroller.scrollTop) > scroller.clientHeight * 3;
      scroller.scrollTo({ top, behavior: far ? "auto" : "smooth" });
      // Mount the hit row now; a smooth scroll grows the window one frame later.
      setScrollTop(top);
    };
    window.addEventListener("pm:search-focus", onFocus);
    return () => window.removeEventListener("pm:search-focus", onFocus);
  }, [continuous]);

  // An explicit page jump (top bar, sidebar, PageUp/PageDown) scrolls the
  // continuous view to that page; the scroll listener must not undo it.
  useEffect(() => {
    const onGoto = (event: Event) => {
      const detail = (event as CustomEvent<{ page?: number }>).detail;
      if (!continuous || !detail || typeof detail.page !== "number") return;
      programmaticScrollUntil.current = Date.now() + 400;
      scrollPageToTop(detail.page - 1, "smooth");
    };
    window.addEventListener("pm:goto-page", onGoto);
    return () => window.removeEventListener("pm:goto-page", onGoto);
  }, [continuous]);

  const canPan = activeTool === "hand" || spaceDown;
  const cursor = drag.current ? "grabbing" : canPan ? "grab" : "default";

  const scrollToCenterPage = () => {
    const element = scrollRef.current;
    if (!element) return;
    if (Date.now() < programmaticScrollUntil.current) return;
    const currentLayout = layoutRef.current;
    const center = element.scrollTop + element.clientHeight / 2 - DOC_PAD_TOP;
    const row = rowAt(currentLayout.tops, currentLayout.heights, center);
    if (row < 0) return;
    const rowPages = displayRowsRef.current[row];
    if (!rowPages?.length) return;
    // A two-page row already contains the active page: keep it instead of
    // snapping every scroll frame back to the row's left page.
    if (rowPages.includes(useDocStore.getState().page - 1)) return;
    const best = rowPages[0] + 1;
    // Scrolling is not navigation: update the page without a goto event.
    if (best !== useDocStore.getState().page) useDocStore.setState({ page: best });
  };

  // Measuring every page per scroll event stalls a long document; once a frame is enough.
  const onScroll = () => {
    if (scrollFrame.current) return;
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = 0;
      const element = scrollRef.current;
      if (element) {
        const top = element.scrollTop;
        scrollPosRef.current = { top, left: element.scrollLeft };
        setScrollTop(top);
        if (continuous && tab.pdf?.url) markPdfScrollActivity(tab.pdf.url);
        if (continuous) {
          const now = performance.now();
          const sample = scrollSample.current;
          const dt = now - sample.at;
          if (Date.now() < programmaticScrollUntil.current) {
            scrollSample.current = { at: now, top };
          } else {
            // Above ~2.5 viewport heights per second the pages are a blur:
            // leave paper frames and start rasters once the fling slows.
            const fast =
              dt > 0 && dt < 250 && Math.abs(top - sample.top) / dt > (element.clientHeight * 2.5) / 1000;
            scrollSample.current = { at: now, top };
            if (fast) {
              setDeferPdfRender(true);
              if (deferTimer.current) window.clearTimeout(deferTimer.current);
              deferTimer.current = window.setTimeout(() => {
                deferTimer.current = 0;
                setDeferPdfRender(false);
              }, 120);
            }
          }
        }
      }
      scrollToCenterPage();
    });
  };

  useEffect(
    () => () => {
      cancelAnimationFrame(scrollFrame.current);
      if (deferTimer.current) window.clearTimeout(deferTimer.current);
      // Leaving the tab (switch/close): flush exact scroll/pan. Closed tabs are
      // dropped by saveTabView's unknown-tab guard, so nothing resurrects.
      const scroller = scrollRef.current;
      useDocStore.getState().saveTabView(tab.id, {
        scrollTop: scrollPosRef.current.top ?? scroller?.scrollTop ?? 0,
        scrollLeft: scrollPosRef.current.left ?? scroller?.scrollLeft ?? 0,
        pan: panRef.current,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pinching.current) return;
    // Empty space beside a page is never a drawing surface: it always pans.
    const onPaper = Boolean((event.target as HTMLElement).closest?.(".page-paper"));
    // A pressed/recently lifted stylus rejects palm touches on the sheet.
    if (event.pointerType === "touch" && penRejectsTouch(penState.current, performance.now(), onPaper)) return;
    if (event.pointerType === "pen") {
      penState.current.activePenId = event.pointerId;
      drag.current = null; // pen press ends any touch pan and takes priority
    }
    const touchPan = pansFromBackground(event.pointerType, onPaper, touchDrawEnabled, canPan);
    if (continuous) {
      if (!touchPan && event.button !== 1) return;
      drag.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        panX: scrollRef.current?.scrollLeft ?? 0,
        panY: scrollRef.current?.scrollTop ?? 0,
        scroll: true,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (!touchPan && event.button !== 1) return;
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y, scroll: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    if (current.scroll) {
      const element = scrollRef.current;
      if (!element) return;
      element.scrollLeft = current.panX - (event.clientX - current.x);
      element.scrollTop = current.panY - (event.clientY - current.y);
      return;
    }
    setPan(clampPanRef.current({
      x: current.panX + event.clientX - current.x,
      y: current.panY + event.clientY - current.y,
    }));
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current && event.pointerId !== drag.current.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const registerPage = useCallback((index: number, node: HTMLDivElement | null) => {
    if (node) pageRefs.current.set(index, node);
    else pageRefs.current.delete(index);
  }, []);

  const activate = useCallback((index: number) => {
    // Clicking a page on screen is not a jump request.
    if (useDocStore.getState().page !== index + 1) useDocStore.setState({ page: index + 1 });
  }, []);

  const pageNodes = (row: number[]) =>
    row.map((index) => {
      const item = tab.pages[index];
      const size = pageSizeMm(tab, item);
      return (
        <PageView
          key={item?.id ?? index}
          tabId={tab.id}
          page={item}
          index={index}
          widthMm={size.widthMm}
          heightMm={size.heightMm}
          landscape={tab.landscape}
          paperInk={item.paperInk ?? tab.paperInk}
          pageCount={tab.pages.length}
          scale={zoom}
          panMode={canPan}
          auxLines={auxLines}
          gridStyle={gridStyle}
          activeTool={activeTool}
          active={pageNumber - 1 === index}
          touchScroll={!touchDrawEnabled}
          deferRender={deferPdfRender}
          register={registerPage}
          onActivate={activate}
          inputLocked={inputLocked}
        />
      );
    });

  return (
    <div
      ref={viewportRef}
      className="viewport relative h-full w-full overflow-hidden"
      style={{ cursor, touchAction: CANVAS_TOUCH_ACTION }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(event) => {
        if (drag.current && event.pointerId !== drag.current.pointerId) return;
        drag.current = null;
      }}
      onContextMenu={(event) => {
        if (keepsNativeMenu(event.target)) return;
        event.preventDefault();
        // Inside a sheet the annotation layer owns the menu.
        if ((event.target as HTMLElement).closest?.(".page-paper")) return;
        const ui = useUIStore.getState();
        useContextMenuStore.getState().openAt(event.clientX, event.clientY, "Workspace", [
          {
            label: "Open Document...",
            icon: FolderOpen,
            shortcut: "Ctrl+O",
            onSelect: () => void pickAndOpenDocuments(),
          },
          { label: "New Paper Document...", icon: FilePlus, onSelect: () => ui.setNewDocOpen(true) },
          "divider",
          { label: "Fit to Page", icon: Scan, onSelect: () => useDocStore.getState().setFit("page") },
          { label: "Fit to Width", icon: MoveHorizontal, onSelect: () => useDocStore.getState().setFit("width") },
          { label: "Search in Document", icon: Search, shortcut: "Ctrl+F", onSelect: () => ui.setSearchOpen(true) },
          { label: "Full Screen Presentation", icon: Play, onSelect: () => ui.setPresentation(true) },
          "divider",
          { label: "Settings", icon: Settings, shortcut: "Ctrl+,", onSelect: () => ui.setSettingsOpen(true) },
        ]);
      }}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest?.(".page-paper")) return;
        useDocStore.getState().setFit("page");
      }}
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        dragDepth.current += 1;
        setDropActive(true);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDropActive(true);
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDropActive(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDropActive(false);
        for (const file of Array.from(event.dataTransfer.files)) {
          if (file.type.startsWith("image/")) {
            void readImageFile(file)
              .then((image) => addImageStamp(image))
              .catch(() => undefined);
          } else {
            void openDocumentFile(file);
          }
        }
      }}
    >
      {continuous ? (
        <div
          ref={scrollRef}
          className="doc-scroll absolute inset-0 overflow-y-scroll overflow-x-auto"
          // Chromium drops a scroll container's right padding when content
          // overflows, so the rails live on the inner canvas, not here.
          style={{ padding: 0 }}
          onScroll={onScroll}
        >
          <div
            className="doc-canvas"
            style={{
              width: innerWidth,
              height: DOC_PAD_TOP + layout.totalHeight + DOC_PAD_BOTTOM,
              boxSizing: "border-box",
            }}
          >
            {windowRows.map((rowIndex) => {
              const row = displayRows[rowIndex];
              if (!row) return null;
              const rowWidth = layout.widths[rowIndex] ?? 0;
              return (
                <div
                  key={row[0] ?? rowIndex}
                  className="absolute flex items-start justify-center gap-5"
                  style={{
                    top: DOC_PAD_TOP + (layout.tops[rowIndex] ?? 0),
                    left: (innerWidth + leftInset - rightInset - rowWidth) / 2,
                    width: rowWidth,
                    height: layout.heights[rowIndex],
                  }}
                >
                  {pageNodes(row)}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div
          className="page-stage absolute top-1/2 will-change-transform"
          style={{
            // Centre of the safe strip: leftInset + (100% - leftInset - rightInset) / 2.
            left: `calc(${leftInset}px + (100% - ${leftInset + rightInset}px) / 2)`,
            transform: `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px)`,
          }}
        >
          <div className="flex items-start justify-center gap-5">{pageNodes(displayRows[0])}</div>
        </div>
      )}

      {dropActive && (
        <div className="pointer-events-none absolute inset-4 z-30 grid place-items-center rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)]">
          <div className="glass-strong flex items-center gap-2 rounded-xl px-4 py-2.5 text-[12.5px] font-medium">
            <FileText size={16} /> Drop a PDF or Markdown file to open a tab, or an image to place it <ImageIcon size={16} />
          </div>
        </div>
      )}

      {lastError && (
        <div className="glass pointer-events-auto absolute left-1/2 top-14 z-30 flex max-w-[80%] -translate-x-1/2 items-center gap-2 rounded-xl px-3 py-2 text-[11.5px]">
          <span style={{ color: "var(--danger)" }}>{lastError}</span>
          <button type="button" className="chip h-6" onClick={() => useDocStore.setState({ lastError: null })}>
            Dismiss
          </button>
        </div>
      )}

      {(activeTool === "snapshot" || (activeTool === "measure" && !measureReadout)) && (
        <div className="pointer-events-none absolute left-1/2 top-4 z-20 max-w-[80%] -translate-x-1/2">
          <div className="glass rounded-full px-3 py-1.5 text-[11px] font-medium text-muted">
            {activeTool === "snapshot"
              ? "Drag a region to copy, download, or save it as a stamp."
              : measureMode === "angle"
                ? "Click the vertex, then one point on each arm."
                : measureMode === "distance"
                  ? "Drag a line, then Enter or Commit."
                  : "Click corners · Enter closes, Enter again commits"}
          </div>
        </div>
      )}

      {activeTool === "measure" && (
        <div className="measure-bar pointer-events-none absolute bottom-5 left-1/2 z-40 -translate-x-1/2">
          <div
            className="glass-strong pointer-events-auto flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] shadow-lg"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <span className="px-1 text-[10.5px] font-medium text-muted">
              {measureMode === "distance" ? "Distance" : measureMode === "perimeter" ? "Perimeter" : measureMode === "area" ? "Area" : "Angle"}
            </span>
            {measureReadout?.summary && (
              <span className="whitespace-nowrap font-medium tabular-nums">{measureReadout.summary}</span>
            )}
            <button
              type="button"
              className="chip chip-commit h-6 px-2"
              disabled={!measureReadout?.canCommit}
              onClick={() => measureReadout?.commit()}
            >
              Commit
            </button>
            <button
              type="button"
              className="chip h-6 px-2"
              disabled={!measureReadout}
              onClick={() => measureReadout?.clear()}
            >
              Clear
            </button>
          </div>
        </div>
      )}

      <div
        className="pointer-events-none absolute bottom-0 left-0 right-0 h-px"
        style={{ background: "linear-gradient(90deg, transparent, var(--border), transparent)" }}
      />
    </div>
  );
}
