import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  BookmarkPlus,
  BringToFront,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Crop,
  Eraser,
  FilePlus,
  FlipHorizontal2,
  FlipVertical2,
  Group,
  Image as ImageIcon,
  Layers,
  Lock,
  MoveHorizontal,
  RotateCw,
  Save,
  Scan,
  Scissors,
  SendToBack,
  Sigma,
  SlidersHorizontal,
  Trash2,
  Type,
  Ungroup,
  Unlock,
} from "lucide-react";
import { createPortal } from "react-dom";
import type {
  Annotation,
  BBox,
  FormulaAnnotation,
  InkPoint,
  MarkerAnnotation,
  PenAnnotation,
  Pt,
  ShapeAnnotation,
  ShapeType,
  StampAnnotation,
  TextAnnotation,
} from "../../lib/annotationTypes";
import type { AnnotationPatch } from "../../lib/annotationTypes";
import {
  annotationBounds,
  detectScratchOut,
  formatDimension,
  hitTest,
  pinTextBoxGrowth,
  pointInPolygon,
  regularPolygonPoints,
  rotateAnnotation,
  scaleAnnotation,
  scaleBoxAlong,
  scaleFromPointer,
  selectionBounds,
  translateAnnotation,
  type HandleId,
  type ResizeHandle,
} from "../../lib/annotationGeometry";
import { angleAt, PRESET_SCALES, useScaleStore } from "../../lib/measure";
import { arrowGeometry, type ArrowGlyphGeometry } from "../../lib/arrowGeometry";
import {
  createInkPointFilter,
  initialInkPressure,
  inkPath,
  isRealPen,
  markerOpacity,
  markerPath,
  penStyleOptions,
  polylinePath,
  sampleInkPressure,
  smoothInkPoints,
  smoothPressure,
  type InkPointFilter,
} from "../../lib/ink";
import { CANVAS_TOUCH_ACTION, drawsWithPointer } from "../../lib/canvasInput";
import { PX_PER_MM } from "../../lib/paper";
import { resolveStamp, useCustomStampStore } from "../../lib/customStamps";
import { useStampCatalog } from "../../lib/stampCatalog";
import { captureRegion, readImageFile, type RasterImage } from "../../lib/raster";
import { renderPdfPage } from "../../lib/pdfEngine";
import { downloadUrl } from "../../lib/download";
import { addImageStamp } from "../../lib/images";
import { usePrefsStore } from "../../lib/prefs";
import { editorHeightMm, fitTextBox, MIN_TEXT_WIDTH_MM } from "../../lib/textLayout";
import { normalizeTextFont } from "../../lib/textFonts";
import { makeId, useDocStore } from "../../stores/useDocStore";
import { applySelectionTransform, selectionForAnnotation, useAnnotationStore } from "../../stores/useAnnotationStore";
import { useContextMenuStore, keepsNativeMenu, type MenuEntry } from "../../stores/useContextMenuStore";
import { useToolStore } from "../../stores/useToolStore";
import { useUIStore } from "../../stores/useUIStore";
import { fitFormulaBox } from "../../lib/formula";
import { DEFAULT_FILL_COLOR, DEFAULT_INK_COLOR, safeHexColor } from "../../lib/annotationSanitize";
import { pageSizeMm } from "../../lib/pageUtils";
import type { DocumentPage, ToolProps } from "../../lib/types";
import { SelectionOverlay, type SelectionAction } from "./SelectionOverlay";
import { TextView } from "./TextView";
import { FormulaView } from "./FormulaView";
import { TextEditor } from "./TextEditor";
import { FORMULA_PANEL, FormulaEditor, type FormulaDraft } from "./FormulaEditor";
import { MeasureOverlay, measureSummary, type MeasureState } from "./MeasureOverlay";
import { SnapshotBar } from "./SnapshotBar";

interface Props {
  tabId: string;
  page: DocumentPage;
  pageIndex: number;
  pageCount: number;
  hasPdf: boolean;
  widthMm: number;
  heightMm: number;
  zoom: number;
  panMode: boolean;
  /** One finger scrolls the document instead of drawing; pen and mouse always draw. */
  touchScroll?: boolean;
}

type Draft =
  | { kind: "ink"; points: InkPoint[]; tool: "pen" | "marker" }
  | { kind: "shape"; shape: ShapeAnnotation }
  | { kind: "marquee"; start: Pt; end: Pt }
  | { kind: "lasso"; points: Pt[] }
  | { kind: "stamp"; start: Pt; end: Pt; widthMm: number; heightMm: number }
  | { kind: "text"; start: Pt; end: Pt }
  | { kind: "snapshot"; start: Pt; end: Pt }
  | null;

type Interaction =
  | {
      kind: "ink";
      points: InkPoint[];
      tool: "pen" | "marker";
      start: Pt;
      last: Pt;
      lastTime: number;
      /** Latched once the stylus reports true pressure, so a lift never simulates one. */
      hasRealPressure: boolean;
      /** One-Euro stabilizer; start pinned exact, lifted point flushed exact. */
      filter: InkPointFilter;
    }
  | { kind: "shape"; start: Pt; tool: ShapeType }
  | { kind: "move"; start: Pt; initial: Annotation[]; box: BBox }
  | { kind: "marquee"; start: Pt; additive: boolean }
  | { kind: "lasso"; points: Pt[] }
  | { kind: "scale"; handle: ResizeHandle; box: BBox; initial: Annotation[] }
  | { kind: "rotate"; center: Pt; startAngle: number; initial: Annotation[]; box: BBox }
  | { kind: "stamp"; start: Pt }
  | { kind: "erase"; last: Pt; split: boolean; pushed: boolean }
  | { kind: "text"; start: Pt }
  | { kind: "snapshot"; start: Pt }
  | { kind: "measure"; start: Pt }
  | null;

/** Live drag geometry: the selection is drawn transformed, the store is untouched. */
interface Preview {
  ids: Set<string>;
  transform: string;
  bounds: BBox;
  /** Scaled copies rendered as-is when a transform would not match the commit. */
  annotations?: Annotation[];
}

interface TextEditState {
  draft: TextAnnotation;
  isNew: boolean;
  /** The tab and page the editor was opened for, so a later tab switch cannot misdirect it. */
  tabId: string;
  pageIndex: number;
}

interface FormulaEditState {
  annotation: FormulaAnnotation;
  anchor: { x: number; y: number };
  tabId: string;
  pageIndex: number;
}

interface SnapshotState {
  region: BBox;
  image: RasterImage | null;
  status: string | null;
}

const EPSILON = 0.001;
const LONG_PRESS_MS = 320;
const LONG_PRESS_TOLERANCE_PX = 4;
// Tools whose press can also mean "hold to select what is underneath".
// Pen and highlighter are excluded: a held nib or a dot is still ink.
const LONG_PRESS_TOOLS = ["line", "arrow", "rectangle", "ellipse", "polygon", "dimension", "stamp"];

/** One source of truth for a freshly inserted formula, centred and clamped on the page. */
function createDefaultFormula(
  id: string,
  center: Pt,
  props: ToolProps | undefined,
  pageWidthMm: number,
  pageHeightMm: number,
): FormulaAnnotation {
  const widthMm = Math.min(60, Math.max(1, pageWidthMm));
  const heightMm = Math.min(24, Math.max(1, pageHeightMm));
  const clamp = (value: number, min: number, max: number) => Math.min(Math.max(min, value), Math.max(min, max));
  return {
    id,
    type: "formula",
    latex: "E = mc^2",
    xMm: clamp(center[0] - widthMm / 2, 0, pageWidthMm - widthMm),
    yMm: clamp(center[1] - heightMm / 2, 0, pageHeightMm - heightMm),
    widthMm,
    heightMm,
    color: safeHexColor(props?.color, "#14161b"),
    fontSizePt: Math.min(96, Math.max(6, props?.fontSize ?? 16)),
    displayMode: true,
    fillColor: props?.fill == null ? DEFAULT_FILL_COLOR : safeHexColor(props.fill, DEFAULT_INK_COLOR),
    fillTransparent: props ? props.fill === null : true,
    rotation: 0,
    opacity: props?.opacity ?? 1,
  };
}

function distance(a: Pt, b: Pt): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

type BoxAnnotation = Extract<Annotation, { type: "stamp" | "text" | "formula" }>;

/** The lone box a handle drag can resize along its own axes. */
function singleRotatedBox(annotations: Annotation[]): BoxAnnotation | undefined {
  const only = annotations.length === 1 ? annotations[0] : undefined;
  if (!only || (only.type !== "text" && only.type !== "stamp" && only.type !== "formula")) return undefined;
  return only.rotation !== 0 ? only : undefined;
}

/** Axis-aligned box around a box rotated about `center`, in degrees. */
function rotatedBounds(box: BBox, center: Pt, degrees: number): BBox {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const corners: Pt[] = [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x + box.width, box.y + box.height],
    [box.x, box.y + box.height],
  ].map(([x, y]) => [
    center[0] + (x - center[0]) * cos - (y - center[1]) * sin,
    center[1] + (x - center[0]) * sin + (y - center[1]) * cos,
  ]);
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}

function snapAngle(start: Pt, end: Pt): Pt {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length = Math.hypot(dx, dy);
  if (length < EPSILON) return end;
  const step = Math.PI / 12;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return [start[0] + Math.cos(angle) * length, start[1] + Math.sin(angle) * length];
}

function constrainEnd(start: Pt, end: Pt, shift: boolean, center: boolean, boxy: boolean): Pt {
  let target = end;
  if (shift) {
    if (boxy) {
      const size = Math.max(Math.abs(end[0] - start[0]), Math.abs(end[1] - start[1]));
      target = [start[0] + Math.sign(end[0] - start[0] || 1) * size, start[1] + Math.sign(end[1] - start[1] || 1) * size];
    } else {
      target = snapAngle(start, end);
    }
  }
  if (center) return [start[0] * 2 - target[0], start[1] * 2 - target[1]];
  return target;
}

const DASH: Record<string, number[]> = {
  solid: [],
  dash: [2.4, 1.4],
  dot: [0.35, 1.3],
  "dash-dot": [3.2, 1.2, 0.35, 1.2],
};

function ArrowGlyph({ glyph, color, width }: { glyph: ArrowGlyphGeometry; color: string; width: number }) {
  return (
    <path
      d={glyph.path}
      fill={glyph.filled ? color : "none"}
      stroke={glyph.filled ? "none" : color}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

function samplePoints(annotation: Annotation): Pt[] {
  if (annotation.type === "pen" || annotation.type === "marker") {
    const stride = Math.max(1, Math.floor(annotation.points.length / 40));
    return annotation.points.filter((_, index) => index % stride === 0).map(([x, y]) => [x, y] as Pt);
  }
  if (annotation.type === "shape") return [annotation.start, annotation.end, ...annotation.points];
  const box = annotationBounds(annotation);
  return [
    [box.x + box.width / 2, box.y + box.height / 2],
    [box.x, box.y],
    [box.x + box.width, box.y + box.height],
  ];
}

function stampArt(stampId: string) {
  const stamp = resolveStamp(stampId);
  return stamp ? { imageUrl: stamp.imageUrl, width: stamp.width, height: stamp.height, name: stamp.name } : null;
}

function DimensionView({ shape }: { shape: ShapeAnnotation }) {
  const [start, end] = [shape.start, shape.end];
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length = Math.hypot(dx, dy) || EPSILON;
  const nx = -dy / length;
  const ny = dx / length;
  const offset = Math.max(1.6, shape.lineWidthMm * 4.5);
  const a: Pt = [start[0] + nx * offset, start[1] + ny * offset];
  const b: Pt = [end[0] + nx * offset, end[1] + ny * offset];
  const label = formatDimension(length * shape.dimensionScale, shape.dimensionUnit);
  const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const stroke = shape.strokeColor;
  const dash = DASH[shape.lineStyle];
  const geometry = arrowGeometry(a, b, 5, 5, Math.max(2, shape.lineWidthMm * 5));
  return (
    <g stroke={stroke} fill="none" strokeWidth={shape.lineWidthMm} opacity={shape.opacity}>
      <path d={`M ${start[0]} ${start[1]} L ${a[0]} ${a[1]}`} strokeWidth={shape.lineWidthMm * 0.6} />
      <path d={`M ${end[0]} ${end[1]} L ${b[0]} ${b[1]}`} strokeWidth={shape.lineWidthMm * 0.6} />
      <path
        d={`M ${geometry.start[0]} ${geometry.start[1]} L ${geometry.end[0]} ${geometry.end[1]}`}
        strokeDasharray={dash.length ? dash.join(" ") : undefined}
      />
      {geometry.tail && <ArrowGlyph glyph={geometry.tail} color={stroke} width={shape.lineWidthMm} />}
      {geometry.head && <ArrowGlyph glyph={geometry.head} color={stroke} width={shape.lineWidthMm} />}
      <text
        x={mid[0]}
        y={mid[1] - 0.9}
        textAnchor="middle"
        fontSize={2.7}
        stroke="var(--paper)"
        strokeWidth={0.5}
        paintOrder="stroke"
        fill={stroke}
        style={{ fontFamily: "var(--font-sans, sans-serif)", fontWeight: 600 }}
      >
        {label}
      </text>
    </g>
  );
}

const AnnotationView = memo(function AnnotationView({ annotation }: { annotation: Annotation }) {
  if (annotation.hidden) return null;
  if (annotation.type === "pen") {
    const style = annotation.penStyle ?? (annotation.sensitivity ? "pro" : "basic");
    const options = penStyleOptions(style, annotation.pressureLevel ?? (annotation.sensitivity ? 55 : 0));
    return (
      <path
        d={inkPath(annotation.points, annotation.thicknessMm, {
          ...options,
          simulatePressure: false,
        })}
        fill={annotation.color}
        fillRule="nonzero"
        opacity={annotation.opacity}
      />
    );
  }
  if (annotation.type === "marker") {
    return (
      <path
        d={markerPath(annotation.points, annotation.thicknessMm, annotation.tipStyle)}
        fill={annotation.color}
        fillRule="nonzero"
        opacity={markerOpacity(annotation.opacity)}
        style={{ mixBlendMode: "multiply" }}
      />
    );
  }
  if (annotation.type === "stamp") return <StampView stamp={annotation} />;
  if (annotation.type === "text") return <TextView annotation={annotation} />;
  if (annotation.type === "formula") return <FormulaView annotation={annotation} />;
  const shape = annotation;
  const fill = shape.fillColor && !shape.fillTransparent ? shape.fillColor : "none";
  const dash = DASH[shape.lineStyle];
  const common = {
    fill,
    stroke: shape.strokeColor,
    strokeWidth: shape.lineWidthMm,
    strokeDasharray: dash.length ? dash.join(" ") : undefined,
    opacity: shape.opacity,
    strokeLinejoin: "round" as const,
  };
  if (shape.shapeType === "dimension") return <DimensionView shape={shape} />;
  if (shape.shapeType === "rectangle" || shape.shapeType === "ellipse") {
    const x = Math.min(shape.start[0], shape.end[0]);
    const y = Math.min(shape.start[1], shape.end[1]);
    const width = Math.abs(shape.end[0] - shape.start[0]);
    const height = Math.abs(shape.end[1] - shape.start[1]);
    if (shape.shapeType === "rectangle") return <rect x={x} y={y} width={width} height={height} {...common} />;
    return <ellipse cx={x + width / 2} cy={y + height / 2} rx={width / 2} ry={height / 2} {...common} />;
  }
  if (shape.shapeType === "polygon") {
    if (shape.points.length === 0) return null;
    return <path d={polylinePath(shape.points, shape.points.length >= 3)} {...common} />;
  }
  const arrow = shape.shapeType === "arrow";
  if (arrow) {
    const geometry = arrowGeometry(shape.start, shape.end, shape.arrowHead ?? 5, shape.arrowTail, Math.max(2, shape.lineWidthMm * 5));
    return (
      <g opacity={shape.opacity}>
        <path
          d={`M ${geometry.start[0]} ${geometry.start[1]} L ${geometry.end[0]} ${geometry.end[1]}`}
          fill="none"
          stroke={shape.strokeColor}
          strokeWidth={shape.lineWidthMm}
          strokeDasharray={dash.length ? dash.join(" ") : undefined}
          strokeLinecap="round"
        />
        {geometry.tail && <ArrowGlyph glyph={geometry.tail} color={shape.strokeColor} width={shape.lineWidthMm} />}
        {geometry.head && <ArrowGlyph glyph={geometry.head} color={shape.strokeColor} width={shape.lineWidthMm} />}
      </g>
    );
  }
  return (
    <path
      d={`M ${shape.start[0]} ${shape.start[1]} L ${shape.end[0]} ${shape.end[1]}`}
      fill="none"
      stroke={shape.strokeColor}
      strokeWidth={shape.lineWidthMm}
      strokeDasharray={dash.length ? dash.join(" ") : undefined}
      opacity={shape.opacity}
    />
  );
});

function StampView({ stamp }: { stamp: StampAnnotation }) {
  // The library copy wins; the annotation only carries bytes for a stamp that
  // no longer resolves. Subscribing re-renders this once the lazy catalog lands.
  useStampCatalog((state) => state.loaded);
  const href = stamp.imageUrl || resolveStamp(stamp.stampId)?.imageUrl;
  if (!href) return null;
  const cx = stamp.xMm + stamp.widthMm / 2;
  const cy = stamp.yMm + stamp.heightMm / 2;
  return (
    <image
      href={href}
      x={stamp.xMm}
      y={stamp.yMm}
      width={stamp.widthMm}
      height={stamp.heightMm}
      opacity={stamp.opacity}
      preserveAspectRatio="none"
      transform={`translate(${cx} ${cy}) rotate(${stamp.rotation}) scale(${stamp.flipH ? -1 : 1} ${stamp.flipV ? -1 : 1}) translate(${-cx} ${-cy})`}
    />
  );
}

export function AnnotationLayer({ tabId, page, pageIndex, pageCount, hasPdf, widthMm, heightMm, zoom, panMode, touchScroll = false }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const interaction = useRef<Interaction>(null);
  const interactionPointerId = useRef<number | null>(null);
  const [draft, setDraft] = useState<Draft>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const draftInkRef = useRef<SVGPathElement>(null);
  const draftInk = useRef<{ points: InkPoint[]; tool: "pen" | "marker" } | null>(null);
  const inkFrame = useRef(0);
  const [measure, setMeasure] = useState<MeasureState>({ points: [], cursor: null, finished: false });
  const [textEdit, setTextEdit] = useState<TextEditState | null>(null);
  const [formulaEdit, setFormulaEdit] = useState<FormulaEditState | null>(null);
  const formulaEditRef = useRef<FormulaEditState | null>(null);
  formulaEditRef.current = formulaEdit;
  const [snap, setSnap] = useState<SnapshotState | null>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const imagePoint = useRef<Pt | null>(null);
  const pinching = useRef(false);
  const longPress = useRef<{ timer: number; x: number; y: number; point: Pt } | null>(null);

  // Opening an editor pins the tab/page it belongs to; committing never guesses
  // from whichever tab happens to be active when the edit finishes.
  const openTextEditor = (draft: TextAnnotation, isNew: boolean) =>
    setTextEdit({ draft, isNew, tabId, pageIndex });
  const openFormulaEditor = (annotation: FormulaAnnotation, anchor: { x: number; y: number }) =>
    setFormulaEdit({ annotation, anchor, tabId, pageIndex });

  const activeTool = useToolStore((state) => state.activeTool);
  const props = useToolStore((state) => state.props);
  const selectedStampId = useToolStore((state) => state.selectedStampId);
  const selection = useAnnotationStore((state) => state.selection);
  const eraserSplit = useUIStore((state) => state.eraserSplit);
  const eraserSizeMm = useUIStore((state) => state.eraserSizeMm);
  const measureMode = useUIStore((state) => state.measureMode);
  const scaleId = useScaleStore((state) => state.activeId);
  const customScales = useScaleStore((state) => state.custom);
  const measureUnit = usePrefsStore((state) => state.measureUnit);
  const snapshotDpi = usePrefsStore((state) => state.snapshotDpi);

  const scale = useMemo(() => {
    const all = [...PRESET_SCALES, ...customScales];
    return all.find((item) => item.id === scaleId) ?? PRESET_SCALES[0];
  }, [customScales, scaleId]);

  const selectionSet = useMemo(() => new Set(selection), [selection]);
  const chosen = useMemo(
    () => page.annotations.filter((annotation) => selectionSet.has(annotation.id)),
    [page.annotations, selectionSet],
  );
  const bounds = useMemo(() => selectionBounds(chosen), [chosen]);
  const locked = chosen.length > 0 && chosen.every((annotation) => annotation.locked);
  const grouped = chosen.some((annotation) => annotation.groupId);

  const toolProps = props[activeTool] ?? props.pen;

  const toMm = (clientX: number, clientY: number): Pt => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return [0, 0];
    const point = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return [point.x, point.y];
  };

  /** Centre of the part of this page actually visible inside the viewport. */
  const visibleCenter = (): { centerMm: Pt; client: { x: number; y: number } } => {
    const svg = svgRef.current;
    const fallback = {
      centerMm: [widthMm / 2, heightMm / 2] as Pt,
      client: { x: window.innerWidth / 2, y: window.innerHeight / 2 },
    };
    if (!svg) return fallback;
    const svgRect = svg.getBoundingClientRect();
    const clip = svg.closest<HTMLElement>(".viewport")?.getBoundingClientRect();
    const left = Math.max(svgRect.left, clip?.left ?? 0, 0);
    const right = Math.min(svgRect.right, clip?.right ?? window.innerWidth, window.innerWidth);
    const top = Math.max(svgRect.top, clip?.top ?? 0, 0);
    const bottom = Math.min(svgRect.bottom, clip?.bottom ?? window.innerHeight, window.innerHeight);
    const client =
      right > left && bottom > top
        ? { x: (left + right) / 2, y: (top + bottom) / 2 }
        : { x: svgRect.left + svgRect.width / 2, y: svgRect.top + svgRect.height / 2 };
    const ctm = svg.getScreenCTM();
    if (!ctm) return { ...fallback, client };
    const point = new DOMPoint(client.x, client.y).matrixTransform(ctm.inverse());
    return {
      centerMm: [
        Math.max(0, Math.min(widthMm, point.x)),
        Math.max(0, Math.min(heightMm, point.y)),
      ],
      client,
    };
  };

  /** Repaint the live stroke at most once per frame; pointermove never re-renders. */
  const paintDraftInk = () => {
    inkFrame.current = 0;
    const live = draftInk.current;
    const element = draftInkRef.current;
    if (!live || !element) return;
    element.setAttribute(
      "d",
      live.tool === "pen"
        ? inkPath(live.points, toolProps.thicknessMm, {
            ...penStyleOptions(toolProps.penStyle, toolProps.pressureLevel),
            simulatePressure: false,
          })
        : markerPath(live.points, toolProps.thicknessMm, toolProps.tipStyle),
    );
  };

  const scheduleDraftInk = () => {
    if (inkFrame.current) return;
    inkFrame.current = requestAnimationFrame(paintDraftInk);
  };

  const cancelLongPress = () => {
    if (longPress.current) window.clearTimeout(longPress.current.timer);
    longPress.current = null;
  };

  /** A finished drawing gesture never leaves its own mark selected. */
  const addSilently = (annotation: Annotation) => {
    useAnnotationStore.getState().add(annotation);
    useAnnotationStore.getState().clearSelection();
  };

  const shapeProps = (shapeType: ShapeType, start: Pt, end: Pt): ShapeAnnotation => ({
    id: makeId("a"),
    type: "shape",
    shapeType,
    start,
    end,
    points: [],
    strokeColor: toolProps.color,
    fillColor: toolProps.fill,
    fillTransparent: toolProps.fill === null,
    lineWidthMm: toolProps.thicknessMm,
    lineStyle: toolProps.lineStyle,
    opacity: toolProps.opacity,
    arrowHead: toolProps.arrowHead ?? 5,
    arrowTail: toolProps.arrowTail,
    dimensionUnit: toolProps.dimensionUnit,
    dimensionScale: 1,
  });

  const defaultText = (start: Pt, end: Pt): TextAnnotation => {
    const dragged = Math.abs(end[0] - start[0]) > 4 || Math.abs(end[1] - start[1]) > 3;
    const boxW = Math.max(Math.min(MIN_TEXT_WIDTH_MM, widthMm), Math.min(widthMm, dragged ? Math.abs(end[0] - start[0]) : 64));
    const boxH = Math.max(1, Math.min(heightMm, dragged ? Math.abs(end[1] - start[1]) : 16));
    const xMm = Math.max(0, Math.min(widthMm - boxW, dragged ? Math.min(start[0], end[0]) : start[0]));
    const yMm = Math.max(0, Math.min(heightMm - boxH, dragged ? Math.min(start[1], end[1]) : start[1]));
    return {
      id: makeId("a"),
      type: "text",
      xMm,
      yMm,
      widthMm: boxW,
      heightMm: boxH,
      text: "",
      fontFamily: normalizeTextFont(toolProps.fontName),
      fontSizePt: Math.max(6, toolProps.fontSize || 12),
      textColor: toolProps.color,
      bold: toolProps.bold,
      italic: toolProps.italic,
      underline: toolProps.underline,
      strikeOut: toolProps.strikeOut,
      align: toolProps.textAlign,
      script: toolProps.script ?? "normal",
      dir: toolProps.dir ?? "auto",
      boxFillColor: toolProps.fill ?? "#ffffff",
      boxFillTransparent: toolProps.fill === null,
      frameType: toolProps.frameType ?? 0,
      frameColor: toolProps.frameColor ?? toolProps.color,
      lineWidthMm: Math.max(0.2, toolProps.thicknessMm),
      autoFit: toolProps.autoFit ?? false,
      rotation: 0,
      opacity: toolProps.opacity,
    };
  };

  useEffect(() => {
    if (interactionPointerId.current !== null) {
      interactionPointerId.current = null;
      window.dispatchEvent(new Event("pm:stroke-end"));
    }
    interaction.current = null;
    cancelLongPress();
    setDraft(null);
    setMeasure({ points: [], cursor: null, finished: false });
    setSnap(null);
    // Switching to another tool programmatically dismisses the formula studio.
    if (activeTool !== "formula") setFormulaEdit(null);
  }, [activeTool]);

  // The studio is pinned to the tab/page it was opened for; if that context
  // disappears, close it rather than saving into a stale page.
  useEffect(() => {
    if (!formulaEdit) return;
    const tab = useDocStore.getState().tabs.find((item) => item.id === formulaEdit.tabId);
    if (!tab || !tab.pages[formulaEdit.pageIndex] || formulaEdit.tabId !== tabId || formulaEdit.pageIndex !== pageIndex) {
      setFormulaEdit(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formulaEdit, tabId, pageIndex, page.annotations]);

  useEffect(() => cancelLongPress, []);

  useEffect(() => {
    setMeasure({ points: [], cursor: null, finished: false });
  }, [measureMode]);

  // Inspector edits land in the store; mirror them into the open editor draft
  // so a text being edited updates live without closing the textarea.
  useEffect(() => {
    if (!textEdit || textEdit.isNew) return;
    const live = page.annotations.find((annotation) => annotation.id === textEdit.draft.id);
    if (!live || live.type !== "text") return;
    const next: TextAnnotation = { ...live, text: textEdit.draft.text };
    const keys: (keyof TextAnnotation)[] = [
      "xMm",
      "yMm",
      "widthMm",
      "heightMm",
      "fontFamily",
      "fontSizePt",
      "textColor",
      "bold",
      "italic",
      "underline",
      "strikeOut",
      "align",
      "script",
      "boxFillColor",
      "boxFillTransparent",
      "frameType",
      "frameColor",
      "lineWidthMm",
      "dir",
      "autoFit",
      "rotation",
      "opacity",
    ];
    if (keys.some((key) => JSON.stringify(next[key]) !== JSON.stringify(textEdit.draft[key]))) {
      setTextEdit((state) => (state ? { ...state, draft: next } : state));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.annotations, textEdit?.isNew, textEdit?.draft.id]);

  // The toolbar's Image and Formula buttons act immediately, without a canvas click.
  useEffect(() => {
    const pickImage = () => {
      if (pageIndex !== useDocStore.getState().page - 1) return;
      imagePoint.current = null;
      imageInput.current?.click();
    };
    const cancelDraft = () => {
      if (interactionPointerId.current !== null) {
        interactionPointerId.current = null;
        window.dispatchEvent(new Event("pm:stroke-end"));
      }
      interaction.current = null;
      if (inkFrame.current) {
        cancelAnimationFrame(inkFrame.current);
        inkFrame.current = 0;
      }
      draftInk.current = null;
      setDraft(null);
      setPreview(null);
    };
    const pinchStart = () => {
      pinching.current = true;
      cancelDraft();
    };
    const pinchEnd = () => {
      pinching.current = false;
    };
    const editText = (event: Event) => {
      if (pageIndex !== useDocStore.getState().page - 1) return;
      const id = (event as CustomEvent<string>).detail;
      const found = page.annotations.find(
        (annotation) => annotation.id === id && annotation.type === "text" && !annotation.locked,
      );
      if (found && found.type === "text") openTextEditor(found, false);
    };
    const openFormula = () => {
      if (pageIndex !== useDocStore.getState().page - 1) return;
      const toolPropsNow = useToolStore.getState().props.formula;
      const visible = visibleCenter();
      const annotation = createDefaultFormula(makeId("a"), visible.centerMm, toolPropsNow, widthMm, heightMm);
      // Centre the panel on the visible viewport, not the page corner.
      openFormulaEditor(annotation, {
        x: visible.client.x - FORMULA_PANEL.width / 2,
        y: visible.client.y - FORMULA_PANEL.height / 2,
      });
    };
    const editFormula = (event: Event) => {
      if (pageIndex !== useDocStore.getState().page - 1) return;
      const id = (event as CustomEvent<string>).detail;
      const found = page.annotations.find(
        (annotation) => annotation.id === id && annotation.type === "formula" && !annotation.locked,
      );
      if (found && found.type === "formula") {
        const visible = visibleCenter();
        openFormulaEditor(found, {
          x: visible.client.x - FORMULA_PANEL.width / 2,
          y: visible.client.y - FORMULA_PANEL.height / 2,
        });
      }
    };
    const toggleFormula = () => {
      if (formulaEditRef.current) setFormulaEdit(null);
      else openFormula();
    };
    window.addEventListener("pm:pick-image", pickImage);
    window.addEventListener("pm:cancel-draft", cancelDraft);
    window.addEventListener("pm:pinch-start", pinchStart);
    window.addEventListener("pm:pinch-end", pinchEnd);
    window.addEventListener("pm:open-formula", openFormula);
    window.addEventListener("pm:toggle-formula", toggleFormula);
    window.addEventListener("pm:edit-text", editText);
    window.addEventListener("pm:edit-formula", editFormula);
    return () => {
      window.removeEventListener("pm:pick-image", pickImage);
      window.removeEventListener("pm:cancel-draft", cancelDraft);
      window.removeEventListener("pm:pinch-start", pinchStart);
      window.removeEventListener("pm:pinch-end", pinchEnd);
      window.removeEventListener("pm:open-formula", openFormula);
      window.removeEventListener("pm:toggle-formula", toggleFormula);
      window.removeEventListener("pm:edit-text", editText);
      window.removeEventListener("pm:edit-formula", editFormula);
    };
  }, [widthMm, heightMm, pageIndex, page.annotations]);

  const commitInk = (points: InkPoint[], tool: "pen" | "marker", shift: boolean) => {
    if (points.length < 1) return;
    // Auto-smooth: capture already filtered live; this pass only steadies the
    // stored spine (endpoints and sharp corners stay exact).
    let final: InkPoint[] = tool === "pen" && toolProps.smoothing ? smoothInkPoints(points) : points;
    if (tool === "marker" && (toolProps.straightHighlight || shift)) {
      const first = final[0];
      const last = final[final.length - 1];
      const angle = Math.abs((Math.atan2(last[1] - first[1], last[0] - first[0]) * 180) / Math.PI);
      const endY = angle <= 4 || angle >= 176 ? first[1] : last[1];
      final = [first, [last[0], endY, last[2]]];
    } else if (shift) {
      const first = final[0];
      const last = final[final.length - 1];
      const snapped = snapAngle([first[0], first[1]], [last[0], last[1]]);
      final = [first, [snapped[0], snapped[1], last[2]]];
    }
    // Only a deliberate, wide, rapidly zig-zagging scribble erases; handwriting never does.
    if (tool === "pen" && usePrefsStore.getState().scratchOut && detectScratchOut(final, { minReversals: 8, minAspect: 3.5 })) {
      const xs = points.map(([x]) => x);
      const ys = points.map(([, y]) => y);
      useAnnotationStore.getState().scratchOut({
        x: Math.min(...xs) - 1,
        y: Math.min(...ys) - 1,
        width: Math.max(...xs) - Math.min(...xs) + 2,
        height: Math.max(...ys) - Math.min(...ys) + 2,
      });
      return;
    }
    const annotation: PenAnnotation | MarkerAnnotation =
      tool === "pen"
        ? {
            id: makeId("a"),
            type: "pen",
            points: final,
            color: toolProps.color,
            thicknessMm: toolProps.thicknessMm,
            opacity: toolProps.opacity,
            sensitivity: toolProps.pressureSensitive,
            smoothed: toolProps.smoothing,
            penStyle: toolProps.penStyle,
            pressureLevel: toolProps.pressureLevel,
          }
        : {
            id: makeId("a"),
            type: "marker",
            points: final,
            color: toolProps.color,
            thicknessMm: toolProps.thicknessMm,
            opacity: toolProps.opacity,
            tipStyle: toolProps.tipStyle ?? "vertical",
          };
    addSilently(annotation);
  };

  const commitShape = (shapeType: ShapeType, start: Pt, end: Pt, points: Pt[] = []) => {
    const polygon = shapeType === "polygon";
    if (polygon ? points.length < 3 : distance(start, end) < 0.4) return;
    const shape = shapeProps(shapeType, start, end);
    shape.points = polygon ? points : [];
    addSilently(shape);
  };

  const polygonSides = () => toolProps.polygonSides ?? 6;

  const commitStamp = (start: Pt, end: Pt) => {
    const art = selectedStampId ? stampArt(selectedStampId) : null;
    if (!art) return;
    const nativeW = art.width / PX_PER_MM;
    const nativeH = art.height / PX_PER_MM;
    const draggedW = Math.abs(end[0] - start[0]);
    const draggedH = Math.abs(end[1] - start[1]);
    const useDrag = draggedW > 1.5 && draggedH > 1.5;
    const widthMm = useDrag ? draggedW : nativeW;
    const heightMm = useDrag ? draggedH : nativeH;
    const xMm = useDrag ? Math.min(start[0], end[0]) : start[0] - widthMm / 2;
    const yMm = useDrag ? Math.min(start[1], end[1]) : start[1] - heightMm / 2;
    const stamp: StampAnnotation = {
      id: makeId("a"),
      type: "stamp",
      stampId: selectedStampId ?? art.name,
      // Resolvable stamps keep one copy in the library, not one per annotation.
      ...(resolveStamp(selectedStampId) ? {} : { imageUrl: art.imageUrl }),
      xMm,
      yMm,
      widthMm,
      heightMm,
      rotation: 0,
      flipH: false,
      flipV: false,
      opacity: 1,
    };
    addSilently(stamp);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (activeTool === "measure") {
        if (event.key === "Escape") {
          setMeasure({ points: [], cursor: null, finished: false });
          return;
        }
        if (event.key === "Enter" && (measureMode === "perimeter" || measureMode === "area") && measure.points.length >= 2) {
          event.preventDefault();
          setMeasure((current) => ({ ...current, cursor: null, finished: true }));
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTool, measure, measureMode]);

  const selectAt = (point: Pt, additive: boolean): Annotation | null => {
    const list = page.annotations;
    let hit: Annotation | null = null;
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const annotation = list[index];
      if (annotation.hidden || annotation.locked) continue;
      if (hitTest(annotation, point)) {
        hit = annotation;
        break;
      }
    }
    const store = useAnnotationStore.getState();
    if (!hit) {
      if (!additive) store.clearSelection();
      return null;
    }
    let ids = [hit.id];
    const groupId = typeof hit.groupId === "string" && hit.groupId.length > 0 ? hit.groupId : null;
    if (groupId) ids = list.filter((annotation) => annotation.groupId === groupId).map((annotation) => annotation.id);
    if (additive) {
      const all = ids.every((id) => store.selection.includes(id));
      store.select(all ? store.selection.filter((id) => !ids.includes(id)) : [...new Set([...store.selection, ...ids])]);
    } else if (!ids.every((id) => store.selection.includes(id))) {
      store.select(ids);
    }
    return hit;
  };

  const selectInBox = (box: BBox, additive: boolean) => {
    const ids = page.annotations
      .filter((annotation) => !annotation.hidden && !annotation.locked)
      .filter((annotation) => {
        const other = annotationBounds(annotation);
        return other.x < box.x + box.width && other.x + other.width > box.x && other.y < box.y + box.height && other.y + other.height > box.y;
      })
      .map((annotation) => annotation.id);
    const store = useAnnotationStore.getState();
    store.select(additive ? [...new Set([...store.selection, ...ids])] : ids);
  };

  const selectInLasso = (polygon: Pt[]) => {
    if (polygon.length < 3) return;
    const ids = page.annotations
      .filter((annotation) => !annotation.hidden && !annotation.locked)
      .filter((annotation) => {
        const center = annotationBounds(annotation);
        const probe: Pt = [center.x + center.width / 2, center.y + center.height / 2];
        return pointInPolygon(probe, polygon) || samplePoints(annotation).some((sample) => pointInPolygon(sample, polygon));
      })
      .map((annotation) => annotation.id);
    useAnnotationStore.getState().select(ids);
  };

  const startSelect = (point: Pt, additive: boolean) => {
    const hit = selectAt(point, additive);
    if (hit) {
      const ids = new Set(useAnnotationStore.getState().selection);
      if (!ids.has(hit.id)) return;
      const initial = structuredClone(page.annotations.filter((annotation) => ids.has(annotation.id) && !annotation.locked));
      const box = selectionBounds(initial);
      if (box) interaction.current = { kind: "move", start: point, initial, box };
      return;
    }
    interaction.current = { kind: "marquee", start: point, additive };
    setDraft({ kind: "marquee", start: point, end: point });
  };

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (pinching.current) return;
    // One gesture owns the layer: a second pointer (palm, other hand) is ignored.
    if (interactionPointerId.current !== null) return;
    // Stylus erasers report button 5 / bit 32 and must erase whatever tool is active.
    const hardwareErase =
      (event.pointerType as string) === "eraser" || (event.pointerType === "pen" && (event.button === 5 || (event.buttons & 32) !== 0));
    // Hand tool and space-pan still give way to a hardware eraser.
    if (panMode) {
      if (!hardwareErase) return;
      event.stopPropagation();
    }
    // A finger bubbles to the viewport's own pan gesture; pen and mouse always draw.
    if (!drawsWithPointer(event.pointerType, !touchScroll)) return;
    if (!hardwareErase && event.button !== 0) return;
    // Unpinned tool popovers make way for the stroke they would cover.
    if (activeTool !== "hand" && activeTool !== "select") window.dispatchEvent(new Event("pm:stroke-begin"));
    const point = toMm(event.clientX, event.clientY);
    const target = event.currentTarget;
    const begin = (next: Interaction | null) => {
      interactionPointerId.current = event.pointerId;
      if (next) interaction.current = next;
      target.setPointerCapture(event.pointerId);
    };

    // Hold still on an annotation to select it, whatever drawing tool is active.
    if (!hardwareErase && LONG_PRESS_TOOLS.includes(activeTool)) {
      cancelLongPress();
      const press = {
        x: event.clientX,
        y: event.clientY,
        point,
        timer: window.setTimeout(() => {
          longPress.current = null;
          if (!selectAt(press.point, false)) return;
          interaction.current = null;
          setDraft(null);
        }, LONG_PRESS_MS),
      };
      longPress.current = press;
    }

    if (hardwareErase) {
      const split = eraserSplit || event.altKey;
      const pushed = useAnnotationStore.getState().eraseAt(point, split, eraserSizeMm);
      begin({ kind: "erase", last: point, split, pushed });
      return;
    }

    switch (activeTool) {
      case "pen":
      case "marker": {
        const ink: InkPoint = [
          point[0],
          point[1],
          toolProps.pressureSensitive ? initialInkPressure(event.pointerType, event.pressure) : 0.5,
        ];
        const points = [ink];
        const filter = createInkPointFilter({ zoom, smoothing: toolProps.smoothing });
        filter.reset(point, event.timeStamp);
        begin({
          kind: "ink",
          points,
          tool: activeTool,
          start: point,
          last: point,
          lastTime: event.timeStamp,
          hasRealPressure: toolProps.pressureSensitive && isRealPen(event.pointerType, event.pressure),
          filter,
        });
        draftInk.current = { points, tool: activeTool };
        setDraft({ kind: "ink", points, tool: activeTool });
        // The live path has no `d` prop; paint it once the ref exists.
        scheduleDraftInk();
        return;
      }
      case "line":
      case "arrow":
      case "rectangle":
      case "ellipse":
      case "polygon":
      case "dimension": {
        begin({ kind: "shape", start: point, tool: activeTool });
        setDraft({ kind: "shape", shape: shapeProps(activeTool, point, point) });
        return;
      }
      case "stamp": {
        begin({ kind: "stamp", start: point });
        const art = selectedStampId ? stampArt(selectedStampId) : null;
        const nativeW = art ? art.width / PX_PER_MM : 10;
        const nativeH = art ? art.height / PX_PER_MM : 10;
        setDraft({ kind: "stamp", start: point, end: point, widthMm: nativeW, heightMm: nativeH });
        return;
      }
      case "eraser": {
        const split = eraserSplit || event.altKey;
        const pushed = useAnnotationStore.getState().eraseAt(point, split, eraserSizeMm);
        begin({ kind: "erase", last: point, split, pushed });
        return;
      }
      case "select": {
        startSelect(point, event.shiftKey);
        begin(interaction.current);
        return;
      }
      case "lasso": {
        begin({ kind: "lasso", points: [point] });
        setDraft({ kind: "lasso", points: [point] });
        return;
      }
      case "text": {
        const existing = [...page.annotations]
          .reverse()
          .find(
            (annotation) =>
              annotation.type === "text" &&
              !annotation.hidden &&
              !annotation.locked &&
              hitTest(annotation, point),
          );
        if (existing && existing.type === "text") {
          openTextEditor(existing, false);
          return;
        }
        begin({ kind: "text", start: point });
        setDraft({ kind: "text", start: point, end: point });
        return;
      }
      case "formula": {
        const existing = [...page.annotations]
          .reverse()
          .find(
            (annotation) =>
              annotation.type === "formula" &&
              !annotation.hidden &&
              !annotation.locked &&
              hitTest(annotation, point),
          );
        if (existing && existing.type === "formula") {
          openFormulaEditor(existing, { x: event.clientX, y: event.clientY });
          return;
        }
        const annotation = createDefaultFormula(makeId("a"), point, toolProps, widthMm, heightMm);
        openFormulaEditor(annotation, { x: event.clientX, y: event.clientY });
        return;
      }
      case "measure": {
        if (measure.finished) {
          setMeasure({ points: [point], cursor: measureMode === "distance" ? point : null, finished: false });
          if (measureMode === "distance") begin({ kind: "measure", start: point });
          return;
        }
        if (measureMode === "distance") {
          begin({ kind: "measure", start: point });
          setMeasure({ points: [point], cursor: point, finished: false });
          return;
        }
        if (measureMode === "angle") {
          const points = [...measure.points, point].slice(0, 3);
          setMeasure({ points, cursor: null, finished: points.length === 3 });
          return;
        }
        setMeasure({ points: [...measure.points, point], cursor: null, finished: false });
        return;
      }
      case "snapshot": {
        begin({ kind: "snapshot", start: point });
        setSnap(null);
        setDraft({ kind: "snapshot", start: point, end: point });
        return;
      }
      case "image": {
        imagePoint.current = point;
        imageInput.current?.click();
        return;
      }
      default:
        return;
    }
  };

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (pinching.current) return;
    if (interactionPointerId.current !== null && event.pointerId !== interactionPointerId.current) return;
    if (longPress.current && Math.hypot(event.clientX - longPress.current.x, event.clientY - longPress.current.y) > LONG_PRESS_TOLERANCE_PX) {
      cancelLongPress();
    }
    const current = interaction.current;
    if (activeTool === "measure" && !measure.finished) {
      const point = toMm(event.clientX, event.clientY);
      if (current?.kind === "measure" || measure.points.length > 0) {
        setMeasure((state) => (state.finished ? state : { ...state, cursor: point }));
      }
    }
    if (!current) return;
    const point = toMm(event.clientX, event.clientY);

    if (current.kind === "ink") {
      // Browsers batch high-frequency stylus/mouse samples; replay every one of
      // them so a fast curve stays round instead of turning into jagged segments.
      const native = event.nativeEvent;
      const coalesced = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
      const samples = coalesced.length > 0 ? coalesced : [native];
      const first = current.points[0];
      // Adaptive step: ~½ screen px for pen (0.85 for marker), so zoomed-out
      // 1 px staircases are filtered below instead of entering points[] raw.
      const pxMm = 1 / (PX_PER_MM * zoom);
      const minStepMm = Math.min(0.55, Math.max(0.04, pxMm * (current.tool === "pen" ? 0.55 : 0.85)));
      let points = current.points;
      let changed = false;
      for (const sample of samples) {
        const sampleTime = sample.timeStamp || event.timeStamp;
        const samplePoint = current.filter.push(toMm(sample.clientX, sample.clientY), sampleTime);
        if (distance(samplePoint, current.last) < minStepMm) continue;
        const previousPressure = points[points.length - 1][2];
        const sampled = toolProps.pressureSensitive
          ? sampleInkPressure({
              pointerType: sample.pointerType || event.pointerType,
              pressure: sample.pressure,
              previous: current.last,
              next: samplePoint,
              elapsedMs: sampleTime - current.lastTime,
              previousPressure,
              hasRealPressure: current.hasRealPressure,
            })
          : { pressure: 0.5, hasRealPressure: current.hasRealPressure };
        current.hasRealPressure = sampled.hasRealPressure;
        const pressure = smoothPressure(previousPressure, sampled.pressure, current.hasRealPressure);
        if (current.tool === "marker" && (toolProps.straightHighlight || event.shiftKey)) {
          points = [first, [samplePoint[0], samplePoint[1], pressure]];
        } else if (event.shiftKey) {
          const snapped = snapAngle([first[0], first[1]], samplePoint);
          points = [first, [snapped[0], snapped[1], pressure]];
        } else {
          points = [...points, [samplePoint[0], samplePoint[1], pressure] as InkPoint];
        }
        current.last = samplePoint;
        current.lastTime = sampleTime;
        changed = true;
      }
      if (!changed) return;
      current.points = points;
      draftInk.current = { points, tool: current.tool };
      scheduleDraftInk();
      return;
    }
    if (current.kind === "shape") {
      const boxy = current.tool === "rectangle" || current.tool === "ellipse" || current.tool === "polygon";
      const end = constrainEnd(current.start, point, event.shiftKey, event.ctrlKey || event.metaKey, boxy);
      const shape = shapeProps(current.tool, current.start, end);
      if (current.tool === "polygon") shape.points = regularPolygonPoints(current.start, end, polygonSides());
      setDraft({ kind: "shape", shape });
      return;
    }
    if (current.kind === "stamp") {
      setDraft((previous) => (previous?.kind === "stamp" ? { ...previous, end: point } : previous));
      return;
    }
    if (current.kind === "text") {
      setDraft({ kind: "text", start: current.start, end: point });
      return;
    }
    if (current.kind === "snapshot") {
      setDraft({ kind: "snapshot", start: current.start, end: point });
      return;
    }
    if (current.kind === "erase") {
      if (distance(point, current.last) < 0.8) return;
      current.last = point;
      // One history entry per gesture: eraseAt only snapshots once something actually changes.
      const changed = useAnnotationStore.getState().eraseAt(point, current.split, eraserSizeMm, !current.pushed);
      if (changed) current.pushed = true;
      return;
    }
    if (current.kind === "marquee") {
      setDraft((previous) =>
        previous?.kind === "marquee" ? { ...previous, end: point } : { kind: "marquee", start: current.start, end: point },
      );
      return;
    }
    if (current.kind === "lasso") {
      if (distance(point, current.points[current.points.length - 1]) < 0.4) return;
      current.points = [...current.points, point];
      setDraft({ kind: "lasso", points: current.points });
      return;
    }
    if (current.kind === "move") {
      const dx = point[0] - current.start[0];
      const dy = point[1] - current.start[1];
      if (Math.hypot(dx, dy) <= 0.01 || locked) return;
      setPreview({
        ids: new Set(current.initial.map((annotation) => annotation.id)),
        transform: `translate(${dx} ${dy})`,
        bounds: { ...current.box, x: current.box.x + dx, y: current.box.y + dy },
      });
      return;
    }
    if (current.kind === "scale") {
      const uniform = event.shiftKey || event.ctrlKey;
      const singleText =
        current.initial.length === 1 && (current.initial[0].type === "text" || current.initial[0].type === "formula")
          ? current.initial[0]
          : null;
      if (singleText) {
        const scaled = scaleBoxAlong(singleText, current.handle, point, uniform);
        if (Math.abs(scaled.sx - 1) <= 0.001 && Math.abs(scaled.sy - 1) <= 0.001) return;
        setPreview({
          ids: new Set([singleText.id]),
          transform: "",
          bounds: annotationBounds(scaled.annotation),
          annotations: [scaled.annotation],
        });
        return;
      }
      const rotated = singleRotatedBox(current.initial);
      if (rotated) {
        const scaled = scaleBoxAlong(rotated, current.handle, point, uniform);
        if (Math.abs(scaled.sx - 1) <= 0.001 && Math.abs(scaled.sy - 1) <= 0.001) return;
        setPreview({
          ids: new Set([rotated.id]),
          transform: "",
          bounds: annotationBounds(scaled.annotation),
          annotations: [scaled.annotation],
        });
        return;
      }
      const { anchor, sx, sy } = scaleFromPointer(current.box, current.handle, point, uniform);
      if (Math.abs(sx - 1) <= 0.001 && Math.abs(sy - 1) <= 0.001) return;
      const { box } = current;
      setPreview({
        ids: new Set(current.initial.map((annotation) => annotation.id)),
        transform: `translate(${anchor[0]} ${anchor[1]}) scale(${sx} ${sy}) translate(${-anchor[0]} ${-anchor[1]})`,
        bounds: {
          x: anchor[0] + (box.x - anchor[0]) * sx,
          y: anchor[1] + (box.y - anchor[1]) * sy,
          width: box.width * sx,
          height: box.height * sy,
        },
      });
      return;
    }
    if (current.kind === "rotate") {
      const angle = (Math.atan2(point[1] - current.center[1], point[0] - current.center[0]) * 180) / Math.PI;
      let delta = angle - current.startAngle;
      if (event.shiftKey) delta = Math.round(delta / 15) * 15;
      if (Math.abs(delta) <= 0.01) return;
      setPreview({
        ids: new Set(current.initial.map((annotation) => annotation.id)),
        transform: `rotate(${delta} ${current.center[0]} ${current.center[1]})`,
        bounds: rotatedBounds(current.box, current.center, delta),
      });
    }
  };

  const capture = async (region: BBox, status: string | null = null) => {
    const pageElement = svgRef.current?.closest<HTMLElement>(".page-paper") ?? null;
    const image = await captureRegion(pageElement, region, snapshotDpi, {
      pageWidthMm: widthMm,
      pageHeightMm: heightMm,
      pdfPage: page.pdf,
      renderPage: renderPdfPage,
    });
    setSnap({ region, image, status });
    return image;
  };

  // A DPI change re-renders the open preview at the new resolution.
  useEffect(() => {
    if (snap) void capture(snap.region, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshotDpi]);

  const onPointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    if (interactionPointerId.current !== null && event.pointerId !== interactionPointerId.current) return;
    const wasOwner = interactionPointerId.current !== null;
    interactionPointerId.current = null;
    if (wasOwner) window.dispatchEvent(new Event("pm:stroke-end"));
    cancelLongPress();
    if (inkFrame.current) {
      cancelAnimationFrame(inkFrame.current);
      inkFrame.current = 0;
    }
    draftInk.current = null;
    const current = interaction.current;
    interaction.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!current) {
      setDraft(null);
      setPreview(null);
      return;
    }
    const point = toMm(event.clientX, event.clientY);
    if (current.kind === "ink") {
      // Flush the exact lifted point so filtering never leaves the stroke short.
      const lifted = current.filter.flush(point);
      const lastPoint = current.points[current.points.length - 1];
      const flushed =
        current.points.length > 0 && distance(lifted, [lastPoint[0], lastPoint[1]]) < 1e-4
          ? [...current.points.slice(0, -1), [lifted[0], lifted[1], lastPoint[2]] as InkPoint]
          : [...current.points, [lifted[0], lifted[1], lastPoint?.[2] ?? 0.5] as InkPoint];
      commitInk(flushed, current.tool, event.shiftKey);
    }
    if (current.kind === "shape") {
      const boxy = current.tool === "rectangle" || current.tool === "ellipse" || current.tool === "polygon";
      const end = constrainEnd(current.start, point, event.shiftKey, event.ctrlKey || event.metaKey, boxy);
      if (current.tool === "polygon") {
        const points = distance(current.start, end) < 0.4 ? [] : regularPolygonPoints(current.start, end, polygonSides());
        commitShape("polygon", current.start, end, points);
      } else {
        commitShape(current.tool, current.start, end);
      }
    }
    if (current.kind === "stamp") commitStamp(current.start, point);
    if (current.kind === "text") {
      openTextEditor(defaultText(current.start, point), true);
    }
    if (current.kind === "measure") {
      setMeasure({ points: [current.start, point], cursor: null, finished: true });
    }
    if (current.kind === "snapshot") {
      const x0 = Math.max(0, Math.min(widthMm, Math.min(current.start[0], point[0])));
      const y0 = Math.max(0, Math.min(heightMm, Math.min(current.start[1], point[1])));
      const x1 = Math.max(0, Math.min(widthMm, Math.max(current.start[0], point[0])));
      const y1 = Math.max(0, Math.min(heightMm, Math.max(current.start[1], point[1])));
      const region: BBox = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
      if (region.width > 2 && region.height > 2) void capture(region);
    }
    if (current.kind === "marquee") {
      const box: BBox = {
        x: Math.min(current.start[0], point[0]),
        y: Math.min(current.start[1], point[1]),
        width: Math.abs(point[0] - current.start[0]),
        height: Math.abs(point[1] - current.start[1]),
      };
      if (box.width > 0.6 || box.height > 0.6) selectInBox(box, current.additive);
    }
    if (current.kind === "lasso") selectInLasso(current.points);
    // A drag commits once, as a single undo step; the store was untouched until now.
    if (current.kind === "move") {
      const dx = point[0] - current.start[0];
      const dy = point[1] - current.start[1];
      if (!locked && Math.hypot(dx, dy) > 0.01) {
        useDocStore.getState().pushPageHistory(tabId, pageIndex);
        useAnnotationStore.getState().transform((annotation) => translateAnnotation(annotation, dx, dy));
      }
    }
    if (current.kind === "scale") {
      const uniform = event.shiftKey || event.ctrlKey;
      const singleText =
        current.initial.length === 1 && (current.initial[0].type === "text" || current.initial[0].type === "formula")
          ? current.initial[0]
          : null;
      if (singleText) {
        const scaled = scaleBoxAlong(singleText, current.handle, point, uniform);
        if (Math.abs(scaled.sx - 1) > 0.001 || Math.abs(scaled.sy - 1) > 0.001) {
          useDocStore.getState().pushPageHistory(tabId, pageIndex);
          useAnnotationStore
            .getState()
            .mutate(
              (annotations) =>
                annotations.map((annotation) => (annotation.id === singleText.id ? scaled.annotation : annotation)),
              false,
            );
        }
      } else {
        const rotated = singleRotatedBox(current.initial);
        if (rotated) {
          const scaled = scaleBoxAlong(rotated, current.handle, point, uniform);
          if (Math.abs(scaled.sx - 1) > 0.001 || Math.abs(scaled.sy - 1) > 0.001) {
            useDocStore.getState().pushPageHistory(tabId, pageIndex);
            useAnnotationStore
              .getState()
              .mutate(
                (annotations) => annotations.map((annotation) => (annotation.id === rotated.id ? scaled.annotation : annotation)),
                false,
              );
          }
        } else {
          const { anchor, sx, sy } = scaleFromPointer(current.box, current.handle, point, uniform);
          if (current.initial.length > 0 && (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001)) {
            useDocStore.getState().pushPageHistory(tabId, pageIndex);
            const initial = new Map(current.initial.map((annotation) => [annotation.id, annotation]));
            useAnnotationStore.getState().mutate(
              (annotations) =>
                annotations.map((annotation) => {
                  const base = initial.get(annotation.id);
                  return base ? scaleAnnotation(base, anchor, sx, sy) : annotation;
                }),
              false,
            );
          }
        }
      }
    }
    if (current.kind === "rotate") {
      const angle = (Math.atan2(point[1] - current.center[1], point[0] - current.center[0]) * 180) / Math.PI;
      let delta = angle - current.startAngle;
      if (event.shiftKey) delta = Math.round(delta / 15) * 15;
      if (current.initial.length > 0 && Math.abs(delta) > 0.01) {
        useDocStore.getState().pushPageHistory(tabId, pageIndex);
        const initial = new Map(current.initial.map((annotation) => [annotation.id, annotation]));
        useAnnotationStore.getState().mutate(
          (annotations) =>
            annotations.map((annotation) => {
              const base = initial.get(annotation.id);
              return base ? rotateAnnotation(base, current.center, delta) : annotation;
            }),
          false,
        );
      }
    }
    setDraft(null);
    setPreview(null);
  };

  const onHandleDown = (handle: HandleId, event: React.PointerEvent) => {
    if (!bounds || chosen.length === 0 || locked) return;
    if (interactionPointerId.current !== null) return;
    interactionPointerId.current = event.pointerId;
    const point = toMm(event.clientX, event.clientY);
    const svg = svgRef.current;
    svg?.setPointerCapture(event.pointerId);
    const initial = structuredClone(chosen.filter((annotation) => !annotation.locked));
    const box = selectionBounds(initial) ?? bounds;
    if (handle === "rotate") {
      const center: Pt = [box.x + box.width / 2, box.y + box.height / 2];
      const angle = (Math.atan2(point[1] - center[1], point[0] - center[0]) * 180) / Math.PI;
      interaction.current = { kind: "rotate", center, startAngle: angle, initial, box };
    } else {
      interaction.current = { kind: "scale", handle, box, initial };
    }
  };

  const saveStampFrom = async (region: BBox, label: string) => {
    const image = await capture(region);
    if (!image) return false;
    const result = await useCustomStampStore.getState().add({
      name: label,
      imageUrl: image.dataUrl,
      width: image.width,
      height: image.height,
    });
    if (!result.ok) {
      useUIStore.getState().setToast(`Stamp added for this session only: ${result.error ?? "storage failed"}`);
    }
    // Place the stamp that was just captured, never a factory fallback.
    if (result.stamp) useToolStore.getState().setStamp(result.stamp.id);
    useToolStore.getState().setTool("stamp");
    setSnap({ region, image, status: result.ok ? "Saved to stamps" : "Saved for this session" });
    return result.ok;
  };

  const onAction = (action: SelectionAction) => {
    const lockedActions: SelectionAction[] = ["delete", "front", "back", "rotate", "flip-h", "flip-v"];
    if (locked && lockedActions.includes(action)) return;
    const store = useAnnotationStore.getState();
    const center: Pt = bounds ? [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2] : [0, 0];
    if (action === "style") useUIStore.getState().openToolPopover();
    if (action === "duplicate") store.duplicateSelection();
    if (action === "delete") store.deleteSelection();
    if (action === "group") store.groupSelection();
    if (action === "ungroup") store.ungroupSelection();
    if (action === "lock") store.setLocked(!locked);
    if (action === "front") store.bringToFront();
    if (action === "back") store.sendToBack();
    if (action === "rotate") {
      useDocStore.getState().pushPageHistory(tabId, pageIndex);
      applySelectionTransform("rotate", { origin: center, degrees: 90 });
    }
    if (action === "flip-h" || action === "flip-v") {
      useDocStore.getState().pushPageHistory(tabId, pageIndex);
      applySelectionTransform("flip", { origin: center, axis: action === "flip-h" ? "h" : "v" });
    }
    if (action === "save-stamp" && bounds) {
      void saveStampFrom(bounds, `Selection ${new Date().toLocaleTimeString()}`).then((saved) => {
        if (!saved) return;
        useToolStore.getState().setTool("stamp");
        useUIStore.getState().setToast("Selection saved to the custom stamp gallery");
      });
    }
  };

  const commitMeasure = () => {
    const points = measure.points;
    const store = useAnnotationStore.getState();
    if (measureMode === "distance" && points.length >= 2) {
      const shape = shapeProps("dimension", points[0], points[1]);
      shape.strokeColor = "#0a84ff";
      shape.fillColor = null;
      shape.fillTransparent = true;
      shape.lineWidthMm = 0.35;
      shape.dimensionUnit = measureUnit;
      shape.dimensionScale = scale.denominator;
      store.add(shape);
    } else if ((measureMode === "area" || measureMode === "perimeter") && points.length >= 3) {
      const shape = shapeProps("polygon", points[0], points[points.length - 1]);
      shape.points = points;
      shape.strokeColor = "#0a84ff";
      shape.lineWidthMm = 0.35;
      shape.fillColor = measureMode === "area" ? "#9fd0ff" : null;
      shape.fillTransparent = measureMode !== "area";
      shape.opacity = measureMode === "area" ? 0.75 : 1;
      store.add(shape);
    } else if (measureMode === "angle" && points.length >= 3) {
      const degrees = angleAt(points[1], points[0], points[2]);
      const text: TextAnnotation = {
        id: makeId("a"),
        type: "text",
        xMm: points[0][0] + 3,
        yMm: points[0][1] + 3,
        widthMm: 20,
        heightMm: 7,
        text: `${degrees.toFixed(1)}°`,
        fontFamily: "Helvetica",
        fontSizePt: 9,
        textColor: "#0a84ff",
        bold: true,
        italic: false,
        underline: false,
        strikeOut: false,
        align: "left",
        script: "normal",
        boxFillColor: "#ffffff",
        boxFillTransparent: true,
        frameType: 0,
        frameColor: "#0a84ff",
        lineWidthMm: 0.3,
        autoFit: false,
        rotation: 0,
        opacity: 1,
      };
      store.add(text);
    }
    setMeasure({ points: [], cursor: null, finished: false });
  };

  const commitText = (text: string, nextHeightMm?: number) => {
    const edit = textEdit;
    if (!edit) return;
    setTextEdit(null);
    // The editor can outlive a scroll or a tab switch; the commit always lands
    // on the page the editor was opened for, and no-ops if it was closed.
    const heightMm =
      nextHeightMm ?? (edit.draft.autoFit ? edit.draft.heightMm : editorHeightMm({ ...edit.draft, text }));
    const grownMm = Math.max(edit.draft.heightMm, heightMm);
    const pinned =
      !edit.draft.autoFit && grownMm !== edit.draft.heightMm
        ? pinTextBoxGrowth(edit.draft, grownMm)
        : { xMm: edit.draft.xMm, yMm: edit.draft.yMm };
    const draftValue = {
      ...edit.draft,
      ...pinned,
      text,
      heightMm: edit.draft.autoFit ? edit.draft.heightMm : grownMm,
    };
    const store = useAnnotationStore.getState();
    if (!text.trim()) {
      if (!edit.isNew) store.removeAt(edit.tabId, edit.pageIndex, [draftValue.id]);
      return;
    }
    if (edit.isNew) {
      store.addAt(edit.tabId, edit.pageIndex, draftValue);
      store.clearSelection();
      return;
    }
    store.updateAt(edit.tabId, edit.pageIndex, [draftValue.id], {
      xMm: draftValue.xMm,
      yMm: draftValue.yMm,
      text,
      widthMm: draftValue.widthMm,
      heightMm: draftValue.heightMm,
      fontFamily: draftValue.fontFamily,
      fontSizePt: draftValue.fontSizePt,
      textColor: draftValue.textColor,
      bold: draftValue.bold,
      italic: draftValue.italic,
      underline: draftValue.underline,
      strikeOut: draftValue.strikeOut,
      align: draftValue.align,
      script: draftValue.script,
      boxFillColor: draftValue.boxFillColor,
      boxFillTransparent: draftValue.boxFillTransparent,
      frameType: draftValue.frameType,
      frameColor: draftValue.frameColor,
      lineWidthMm: draftValue.lineWidthMm,
      autoFit: draftValue.autoFit,
      dir: draftValue.dir,
      rotation: draftValue.rotation,
      opacity: draftValue.opacity,
    });
  };

  const saveFormula = (draftValue: FormulaDraft) => {
    const current = formulaEdit;
    if (!current) return;
    setFormulaEdit(null);
    const previous = current.annotation;
    const displayMode = draftValue.displayMode !== false;
    const center: Pt = [previous.xMm + previous.widthMm / 2, previous.yMm + previous.heightMm / 2];
    const tab = useDocStore.getState().tabs.find((item) => item.id === current.tabId);
    const page = tab?.pages[current.pageIndex];
    const size = tab && page ? pageSizeMm(tab, page) : { widthMm, heightMm };
    const exists = page?.annotations.some((annotation) => annotation.id === previous.id) ?? false;
    const contentChanged =
      draftValue.latex !== previous.latex ||
      draftValue.fontSizePt !== previous.fontSizePt ||
      displayMode !== (previous.displayMode !== false);
    // Keep a box the user resized when only paint properties changed; refit
    // when the content or type size can no longer fit the current box.
    const box = exists && !contentChanged
      ? { xMm: previous.xMm, yMm: previous.yMm, widthMm: previous.widthMm, heightMm: previous.heightMm }
      : fitFormulaBox(draftValue.latex, draftValue.fontSizePt, displayMode, center, size.widthMm, size.heightMm);
    const base: FormulaAnnotation = {
      ...previous,
      latex: draftValue.latex,
      color: draftValue.color,
      fontSizePt: draftValue.fontSizePt,
      displayMode,
      fillColor: draftValue.fillColor,
      fillTransparent: draftValue.fillTransparent,
      opacity: draftValue.opacity,
      ...box,
    };
    const store = useAnnotationStore.getState();
    if (exists) {
      store.updateAt(current.tabId, current.pageIndex, [base.id], {
        latex: base.latex,
        color: base.color,
        fontSizePt: base.fontSizePt,
        displayMode: base.displayMode,
        fillColor: base.fillColor,
        fillTransparent: base.fillTransparent,
        opacity: base.opacity,
        xMm: base.xMm,
        yMm: base.yMm,
        widthMm: base.widthMm,
        heightMm: base.heightMm,
      });
    } else {
      store.addAt(current.tabId, current.pageIndex, base);
    }
    store.select([base.id]);
  };

  const cursor = panMode
    ? "grab"
    : activeTool === "select"
      ? "default"
      : activeTool === "eraser"
        ? "cell"
        : [
            "pen",
            "marker",
            "line",
            "arrow",
            "rectangle",
            "ellipse",
            "polygon",
            "dimension",
            "stamp",
            "lasso",
            "text",
            "formula",
            "measure",
            "snapshot",
            "image",
            "crop",
          ].includes(activeTool)
          ? "crosshair-precision"
          : "default";

  const measureText = activeTool === "measure" ? measureSummary(measureMode, measure, scale.denominator, measureUnit) : null;
  const canCommitMeasure =
    (measureMode === "distance" && measure.points.length >= 2) ||
    ((measureMode === "area" || measureMode === "perimeter") && measure.points.length >= 3) ||
    (measureMode === "angle" && measure.points.length >= 3);
  const editingId = textEdit && !textEdit.isNew ? textEdit.draft.id : null;

  const formulaAt = (xMm: number, yMm: number): FormulaAnnotation =>
    createDefaultFormula(
      makeId("a"),
      [xMm, yMm],
      useToolStore.getState().props.formula,
      widthMm,
      heightMm,
    );

  const openAnnotationMenu = (event: React.MouseEvent, point: Pt, hit: Annotation) => {
    const { clientX, clientY } = event;
    const state = useAnnotationStore.getState();
    // A right-click on something already selected keeps the whole selection.
    const ids = state.selection.includes(hit.id) ? state.selection : selectionForAnnotation(page.annotations, hit);
    if (!state.selection.includes(hit.id)) state.select(ids);
    const selected = page.annotations.filter((annotation) => ids.includes(annotation.id));
    const box = selectionBounds(selected);
    const center: Pt = box ? [box.x + box.width / 2, box.y + box.height / 2] : point;
    const allLocked = selected.length > 0 && selected.every((annotation) => annotation.locked);
    const anyGrouped = selected.some((annotation) => annotation.groupId);
    const single = selected.length === 1 ? selected[0] : null;
    const entries: MenuEntry[] = [];

    if (single?.type === "text" && !single.locked) {
      entries.push({ label: "Edit Text", icon: Type, onSelect: () => openTextEditor(single, false) });
    }
    if (single?.type === "formula" && !single.locked) {
      entries.push({
        label: "Edit Formula (LaTeX)",
        icon: Sigma,
        onSelect: () => openFormulaEditor(single, { x: clientX, y: clientY }),
      });
    }
    entries.push({ label: "Style & Properties...", icon: SlidersHorizontal, onSelect: () => useUIStore.getState().openToolPopover() });
    entries.push("divider");
    entries.push({ label: "Cut", icon: Scissors, shortcut: "Ctrl+X", disabled: allLocked, onSelect: () => state.cutSelection() });
    entries.push({ label: "Copy", icon: Copy, shortcut: "Ctrl+C", onSelect: () => state.copySelection() });
    entries.push({ label: "Duplicate", icon: CopyPlus, shortcut: "Ctrl+D", disabled: allLocked, onSelect: () => state.duplicateSelection() });
    entries.push({
      label: "Save as Custom Stamp",
      icon: Save,
      disabled: !box,
      onSelect: () => {
        if (box) void saveStampFrom(box, `Selection ${new Date().toLocaleTimeString()}`);
      },
    });
    entries.push({
      label: "Duplicate to All Pages",
      icon: Layers,
      disabled: allLocked || pageCount < 2,
      onSelect: () => state.duplicateSelectionToAllPages(),
    });
    entries.push("divider");
    entries.push({ label: "Bring to Front", icon: BringToFront, disabled: allLocked, onSelect: () => state.bringToFront() });
    entries.push({ label: "Send to Back", icon: SendToBack, disabled: allLocked, onSelect: () => state.sendToBack() });
    entries.push({
      label: "Rotate 90°",
      icon: RotateCw,
      disabled: allLocked,
      onSelect: () => {
        useDocStore.getState().pushPageHistory(tabId, pageIndex);
        applySelectionTransform("rotate", { origin: center, degrees: 90 });
      },
    });
    entries.push({
      label: "Flip Horizontal",
      icon: FlipHorizontal2,
      disabled: allLocked,
      onSelect: () => {
        useDocStore.getState().pushPageHistory(tabId, pageIndex);
        applySelectionTransform("flip", { origin: center, axis: "h" });
      },
    });
    entries.push({
      label: "Flip Vertical",
      icon: FlipVertical2,
      disabled: allLocked,
      onSelect: () => {
        useDocStore.getState().pushPageHistory(tabId, pageIndex);
        applySelectionTransform("flip", { origin: center, axis: "v" });
      },
    });
    if (selected.length >= 2) entries.push({ label: "Group", icon: Group, onSelect: () => state.groupSelection() });
    if (anyGrouped) entries.push({ label: "Ungroup", icon: Ungroup, onSelect: () => state.ungroupSelection() });
    entries.push({
      label: allLocked ? "Unlock" : "Lock",
      icon: allLocked ? Unlock : Lock,
      onSelect: () => state.setLocked(!allLocked),
    });
    entries.push("divider");
    entries.push({ label: "Delete", icon: Trash2, shortcut: "Del", danger: true, disabled: allLocked, onSelect: () => state.deleteSelection() });

    useContextMenuStore.getState().openAt(clientX, clientY, "Annotation actions", entries);
  };

  const openPageMenu = (event: React.MouseEvent, point: Pt) => {
    const { clientX, clientY } = event;
    const doc = useDocStore.getState();
    const state = useAnnotationStore.getState();
    useContextMenuStore.getState().openAt(
      clientX,
      clientY,
      "Page actions",
      [
        {
          label: "Paste",
          icon: ClipboardPaste,
          shortcut: "Ctrl+V",
          disabled: state.clipboard.length === 0,
          onSelect: () => state.paste(point),
        },
        { label: "Insert Text Here", icon: Type, onSelect: () => openTextEditor(defaultText(point, point), true) },
        {
          label: "Insert Formula Here",
          icon: Sigma,
          onSelect: () => openFormulaEditor(formulaAt(point[0], point[1]), { x: clientX, y: clientY }),
        },
        {
          label: "Insert Image...",
          icon: ImageIcon,
          onSelect: () => {
            imagePoint.current = point;
            imageInput.current?.click();
          },
        },
        "divider",
        {
          label: "Bookmark This Page",
          icon: BookmarkPlus,
          disabled: !hasPdf,
          onSelect: () => {
            doc.setPage(pageIndex + 1);
            doc.addBookmark(`Page ${pageIndex + 1}`);
          },
        },
        { label: "Add Blank Page After", icon: FilePlus, onSelect: () => doc.addPage(undefined, pageIndex + 1) },
        { label: "Duplicate Page", icon: CopyPlus, onSelect: () => doc.duplicatePage(pageIndex) },
        { label: "Rotate Page 90°", icon: RotateCw, onSelect: () => doc.rotatePage(pageIndex) },
        {
          label: "Crop Page",
          icon: Crop,
          onSelect: () => {
            doc.setPage(pageIndex + 1);
            useToolStore.getState().setTool("crop");
          },
        },
        {
          label: "Clear Page Annotations",
          icon: Eraser,
          disabled: page.annotations.every((annotation) => annotation.locked),
          onSelect: () => state.mutate((list) => list.filter((annotation) => annotation.locked)),
        },
        "divider",
        { label: "Fit to Page", icon: Scan, onSelect: () => doc.setFit("page") },
        { label: "Fit to Width", icon: MoveHorizontal, onSelect: () => doc.setFit("width") },
      ],
      ["pen", "marker", "text", "eraser", "select", "hand"],
    );
  };

  const onContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    if (keepsNativeMenu(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    const point = toMm(event.clientX, event.clientY);
    const hit = [...page.annotations].reverse().find((annotation) => !annotation.hidden && hitTest(annotation, point));
    if (hit) openAnnotationMenu(event, point, hit);
    else openPageMenu(event, point);
  };

  return (
    <div
      className={`absolute inset-0${cursor === "crosshair-precision" ? " cursor-crosshair-precision" : ""}`}
      style={cursor === "crosshair-precision" ? undefined : { cursor }}
      onContextMenu={onContextMenu}
    >
      <input
        ref={imageInput}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        aria-label="Insert image"
        onChange={(event) => {
          const file = event.target.files?.[0];
          const targetPoint = imagePoint.current ?? undefined;
          imagePoint.current = null;
          event.target.value = "";
          if (!file) return;
          void readImageFile(file)
            .then((image) => addImageStamp(image, targetPoint))
            .catch(() => useUIStore.getState().setToast("That image could not be read"));
        }}
      />
      <svg
        ref={svgRef}
        data-annotation-layer
        viewBox={`0 0 ${widthMm} ${heightMm}`}
        className="absolute inset-0 h-full w-full"
        style={{ touchAction: CANVAS_TOUCH_ACTION, display: "block", overflow: "visible" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(event) => {
          if (interactionPointerId.current !== null && event.pointerId !== interactionPointerId.current) return;
          if (interactionPointerId.current !== null) {
            interactionPointerId.current = null;
            window.dispatchEvent(new Event("pm:stroke-end"));
          }
          cancelLongPress();
          interaction.current = null;
          if (inkFrame.current) {
            cancelAnimationFrame(inkFrame.current);
            inkFrame.current = 0;
          }
          draftInk.current = null;
          setDraft(null);
          setPreview(null);
        }}
        onDoubleClick={(event) => {
          const point = toMm(event.clientX, event.clientY);
          const hit = [...page.annotations]
            .reverse()
            .find(
              (annotation) =>
                !annotation.hidden &&
                !annotation.locked &&
                (annotation.type === "text" || annotation.type === "formula") &&
                hitTest(annotation, point),
            );
          if (!hit) return;
          event.stopPropagation();
          if (hit.type === "text") openTextEditor(hit, false);
          else if (hit.type === "formula") openFormulaEditor(hit, { x: event.clientX, y: event.clientY });
        }}
      >
        {page.annotations
          .filter((annotation) => annotation.id !== editingId && !preview?.ids.has(annotation.id))
          .map((annotation) => (
            <AnnotationView key={annotation.id} annotation={annotation} />
          ))}

        {preview &&
          (preview.annotations ? (
            preview.annotations.map((annotation) => (
              <AnnotationView key={annotation.id} annotation={annotation} />
            ))
          ) : (
            <g transform={preview.transform}>
              {page.annotations
                .filter((annotation) => preview.ids.has(annotation.id))
                .map((annotation) => (
                  <AnnotationView key={annotation.id} annotation={annotation} />
                ))}
            </g>
          ))}

        {draft?.kind === "ink" &&
          (draft.tool === "pen" ? (
            <path
              ref={draftInkRef}
              fill={toolProps.color}
              fillRule="nonzero"
              opacity={toolProps.opacity}
            />
          ) : (
            <path
              ref={draftInkRef}
              fill={toolProps.color}
              fillRule="nonzero"
              opacity={markerOpacity(toolProps.opacity)}
              style={{ mixBlendMode: "multiply" }}
            />
          ))}
        {draft?.kind === "shape" && <AnnotationView annotation={draft.shape} />}
        {draft?.kind === "marquee" && (
          <rect
            x={Math.min(draft.start[0], draft.end[0])}
            y={Math.min(draft.start[1], draft.end[1])}
            width={Math.abs(draft.end[0] - draft.start[0])}
            height={Math.abs(draft.end[1] - draft.start[1])}
            fill="var(--accent-soft)"
            stroke="var(--accent)"
            strokeWidth={0.3}
            strokeDasharray="1.6 1"
          />
        )}
        {draft?.kind === "lasso" && (
          <path
            d={polylinePath(draft.points, true)}
            fill="var(--accent-soft)"
            stroke="var(--accent)"
            strokeWidth={0.3}
            strokeDasharray="1.6 1"
          />
        )}
        {draft?.kind === "text" && (
          <rect
            x={Math.min(draft.start[0], draft.end[0])}
            y={Math.min(draft.start[1], draft.end[1])}
            width={Math.max(2, Math.abs(draft.end[0] - draft.start[0]))}
            height={Math.max(2, Math.abs(draft.end[1] - draft.start[1]))}
            fill="var(--accent-soft)"
            stroke="var(--accent)"
            strokeWidth={0.3}
            strokeDasharray="1.6 1"
          />
        )}
        {draft?.kind === "snapshot" && (
          <rect
            x={Math.min(draft.start[0], draft.end[0])}
            y={Math.min(draft.start[1], draft.end[1])}
            width={Math.abs(draft.end[0] - draft.start[0])}
            height={Math.abs(draft.end[1] - draft.start[1])}
            fill="var(--accent-soft)"
            stroke="var(--accent)"
            strokeWidth={0.3}
            strokeDasharray="1.6 1"
          />
        )}
        {draft?.kind === "stamp" &&
          (() => {
            const art = selectedStampId ? stampArt(selectedStampId) : null;
            const draggedW = Math.abs(draft.end[0] - draft.start[0]);
            const draggedH = Math.abs(draft.end[1] - draft.start[1]);
            const useDrag = draggedW > 1.5 && draggedH > 1.5;
            const width = useDrag ? draggedW : draft.widthMm;
            const height = useDrag ? draggedH : draft.heightMm;
            const x = useDrag ? Math.min(draft.start[0], draft.end[0]) : draft.start[0] - width / 2;
            const y = useDrag ? Math.min(draft.start[1], draft.end[1]) : draft.start[1] - height / 2;
            return (
              <g opacity={0.65}>
                {art?.imageUrl && (
                  <image href={art.imageUrl} x={x} y={y} width={width} height={height} preserveAspectRatio="none" />
                )}
                <rect x={x} y={y} width={width} height={height} fill="none" stroke="var(--accent)" strokeWidth={0.3} />
              </g>
            );
          })()}
        {activeTool === "measure" && <MeasureOverlay mode={measureMode} state={measure} />}
      </svg>

      {activeTool === "measure" && measureText && (
        <div
          className="pointer-events-none absolute bottom-3 left-1/2 z-20"
          style={{ transform: `translateX(-50%) scale(${1 / zoom})`, transformOrigin: "bottom center" }}
        >
          <div className="glass-strong pointer-events-auto flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-[11px] shadow-lg" onPointerDown={(event) => event.stopPropagation()}>
            <span className="whitespace-nowrap font-medium tabular-nums">{measureText}</span>
            <button type="button" className="chip h-6 px-2" disabled={!canCommitMeasure} onClick={commitMeasure}>
              Commit
            </button>
            <button
              type="button"
              className="chip h-6 px-2"
              onClick={() => setMeasure({ points: [], cursor: null, finished: false })}
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {snap && (
        <SnapshotBar
          region={snap.region}
          imageUrl={snap.image?.dataUrl ?? null}
          zoom={zoom}
          widthMm={widthMm}
          heightMm={heightMm}
          status={snap.status}
          onCopy={() => {
            if (!snap.image) return;
            void (async () => {
              try {
                const blob = await (await fetch(snap.image!.dataUrl)).blob();
                await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
                setSnap((state) => (state ? { ...state, status: "Copied" } : state));
              } catch {
                setSnap((state) => (state ? { ...state, status: "Copy blocked" } : state));
              }
            })();
          }}
          onDownload={() => {
            if (!snap.image) return;
            downloadUrl(snap.image.dataUrl, `snapshot-${Date.now()}.png`);
            setSnap((state) => (state ? { ...state, status: "Downloaded" } : state));
          }}
          onSaveStamp={() => void saveStampFrom(snap.region, `Snapshot ${new Date().toLocaleTimeString()}`)}
          onClose={() => setSnap(null)}
        />
      )}

      {textEdit && (
        <TextEditor
          draft={textEdit.draft}
          onPatch={(patch: AnnotationPatch) =>
            setTextEdit((state) => (state ? { ...state, draft: { ...state.draft, ...patch } } : state))
          }
          onFit={(text) =>
            setTextEdit((state) =>
              state ? { ...state, draft: { ...state.draft, ...fitTextBox({ ...state.draft, text }) } } : state,
            )
          }
          onCommit={commitText}
          onCancel={() => setTextEdit(null)}
          onDelete={() => {
            const edit = textEdit;
            setTextEdit(null);
            if (edit && !edit.isNew) useAnnotationStore.getState().removeAt(edit.tabId, edit.pageIndex, [edit.draft.id]);
          }}
        />
      )}

      {formulaEdit &&
        typeof document !== "undefined" &&
        createPortal(
          <FormulaEditor
            key={formulaEdit.annotation.id}
            initial={{
              latex: formulaEdit.annotation.latex,
              color: formulaEdit.annotation.color,
              fontSizePt: formulaEdit.annotation.fontSizePt,
              displayMode: formulaEdit.annotation.displayMode !== false,
              fillColor: formulaEdit.annotation.fillColor,
              fillTransparent: formulaEdit.annotation.fillTransparent,
              opacity: formulaEdit.annotation.opacity,
            }}
            anchor={formulaEdit.anchor}
            onSave={saveFormula}
            onClose={() => setFormulaEdit(null)}
          />,
          document.body,
        )}

      <SelectionOverlay
        bounds={preview?.bounds ?? bounds}
        count={chosen.length}
        zoom={zoom}
        pageWidthMm={widthMm}
        locked={locked}
        grouped={grouped}
        onHandleDown={onHandleDown}
        onAction={onAction}
      />
    </div>
  );
}
