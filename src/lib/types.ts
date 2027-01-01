import type { Annotation, DimensionUnit, MarkerTip, PenStyle, TextAlign, TextDir, TextScript } from "./annotationTypes";

export type ThemeName = "light" | "dark" | "sepia";

export interface ColorValue {
  hex: string | null;
  transparent: boolean;
  system?: boolean;
}

export type PresetFamily = "pen" | "marker" | "text" | "stamp" | "graphical";

export interface PresetProps {
  color?: ColorValue;
  backColor?: ColorValue;
  fontColor?: ColorValue;
  textboxColor?: ColorValue;
  textboxFrameColor?: ColorValue;
  thicknessMm?: number;
  lineWidthMm?: number;
  pressureSensitive?: boolean;
  snapping?: boolean;
  inkOnText?: boolean;
  dpi?: number;
  fontName?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikeOut?: boolean;
  textboxFrameType?: number;
  inkTransparency?: number;
  lineStyle?: number;
  arrowHead?: number;
  arrowTail?: number;
  grouped?: boolean;
  calibratedUnit?: string;
  measuredUnit?: string;
  calibratedDistance?: number;
  measuredDistance?: number;
  inkOnTextLineMode?: number;
}

export interface Preset {
  id: string;
  index: number;
  family: PresetFamily;
  groupId: string;
  groupSlug: string;
  category: number;
  position: number;
  schemaVersion: number;
  typeCode: number | null;
  typeName: string | null;
  title: string;
  subtitle: string;
  label: { en: string; de: string };
  props: PresetProps;
  lineStyleName?: string;
}

export interface ToolGroup {
  id: string;
  slug: string;
  category: number;
  position: number;
  captions: { en: string; de: string };
  schemaVersion: number;
  toolCount: number;
  families: Record<PresetFamily, number>;
}

export interface Stamp {
  id: string;
  groupId: string;
  groupSlug: string;
  category: number;
  position: number;
  grouped: boolean;
  width: number;
  height: number;
  assetWidth: number;
  assetHeight: number;
  vectorInkBytes: number | null;
  artSource: "gif-raster" | "app-thumbnail" | "generated-text" | "studio-vector" | "missing";
  imageUrl: string | null;
  title: { en: string; de?: string };
}

export interface UserStamp {
  id: string;
  guid: string;
  groupId: string | null;
  groupSlug: string | null;
  groupName: string;
  position: number;
  grouped: boolean;
  name: string;
  width: number;
  height: number;
  inkWidth: number;
  inkHeight: number;
  imageUrl: string;
}

export type PaperStyle = "blank" | "line" | "karo" | "mm" | "grid";
export type PaperGroup = "blank" | "ruled" | "squared" | "millimeter" | "grid";

export interface PaperGrid {
  kind: "line" | "grid";
  widthMm: number;
  color: string;
  deltaXMm: number | null;
  deltaYMm: number | null;
  deltaMm: number | null;
  highlightMinor: number | null;
  highlightMajor: number | null;
}

export interface PaperTemplate {
  id: string;
  index: number;
  /** Base recipe without the size prefix; expands across sizes and inks. */
  baseId: string;
  kind: PaperKind;
  category: PaperCategory;
  categoryLabel: string;
  subtitle: string;
  style: PaperStyle;
  styleLabel: string;
  group: PaperGroup;
  isMetric: boolean;
  units: "metric" | "imperial";
  description: string;
  page: { size: string; landscape: boolean; widthMm: number; heightMm: number; count: number };
  bounds: { left: number; top: number; right: number; bottom: number } | null;
  grid: PaperGrid | null;
  name: string;
  detail: string;
}

export type PaperCategory = "basic" | "ruled" | "grid" | "structured";

export type PaperKind =
  | "blank"
  | "header-notes"
  | "dot-5"
  | "dot-7"
  | "ruled-6"
  | "ruled-7"
  | "ruled-8-5"
  | "ruled-margin"
  | "ruled-double-margin"
  | "squared-5"
  | "squared-7"
  | "squared-10"
  | "millimeter-1"
  | "engineering-2"
  | "isometric"
  | "hexagon-6"
  | "cornell"
  | "meeting"
  | "checklist"
  | "weekly"
  | "music"
  | "storyboard";

export interface PaperBase {
  id: string;
  name: string;
  subtitle: string;
  category: PaperCategory;
  kind: PaperKind;
  style: PaperStyle;
  styleLabel: string;
  group: PaperGroup;
}

export interface PaperSize {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
}

export interface PaperInk {
  id: string;
  label: string;
  color: string;
}

export type LineStyleName = "solid" | "dash" | "dot" | "dash-dot";

export interface ToolProps {
  color: string;
  thicknessMm: number;
  opacity: number;
  lineStyle: LineStyleName;
  arrowHead: number;
  arrowTail: number;
  fill: string | null;
  fontSize: number;
  fontName: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikeOut: boolean;
  textAlign: TextAlign;
  /** Paragraph direction for new text annotations. */
  dir: TextDir;
  /** Shrink new text to the box instead of growing the box in the editor. */
  autoFit: boolean;
  /** Text box frame style defaults for new annotations. */
  frameType?: 0 | 1 | 2 | 3;
  frameColor?: string;
  script?: TextScript;
  /** Unit printed by the Dimension tool. */
  dimensionUnit: DimensionUnit;
  pressureSensitive: boolean;
  smoothing: boolean;
  penStyle: PenStyle;
  /** 0..100, scales the thinning of pro and calligraphy ink. */
  pressureLevel: number;
  /** Highlighter nib orientation/shape. */
  tipStyle?: MarkerTip;
  /** Regular polygon sides drawn by the Polygon tool. */
  polygonSides?: 3 | 4 | 5 | 6 | 8;
  /** Highlighter collapses to a straight two-point segment. */
  straightHighlight?: boolean;
}

export type ToolId =
  | "hand"
  | "select"
  | "lasso"
  | "pen"
  | "marker"
  | "text"
  | "line"
  | "arrow"
  | "rectangle"
  | "ellipse"
  | "polygon"
  | "dimension"
  | "stamp"
  | "eraser"
  | "measure"
  | "formula"
  | "crop"
  | "snapshot"
  | "image";

export type ShapeTool = "line" | "arrow" | "rectangle" | "ellipse" | "polygon" | "dimension";

export type MarkdownMode = "reader" | "split" | "edit";

export interface MarkdownDocument {
  content: string;
  fileName?: string;
  mode: MarkdownMode;
}

export interface DocumentTab {
  id: string;
  title: string;
  templateId: string;
  landscape: boolean;
  pageCount: number;
  pages: DocumentPage[];
  pdf?: PdfSource;
  /** Present on a `.md` tab; a Markdown tab has no pages. */
  markdown?: MarkdownDocument;
  /** Real disk path of the opened/saved file; absent until a native save picks one. */
  filePath?: string;
  /** Native registry handle; never persisted, re-registered from `filePath` on restore. */
  fileId?: string;
  /** Changes since the last successful save; cleared by `markSaved`. */
  dirty?: boolean;
  /** Grid ink tone for paper pages; absent means the default neutral. */
  paperInk?: string;
}

export function isMarkdownTab(
  tab: DocumentTab | null | undefined,
): tab is DocumentTab & { markdown: MarkdownDocument } {
  return Boolean(tab?.markdown && typeof tab.markdown.content === "string");
}

/** A rasterised page from an opened PDF, addressed in page-local millimetres. */
export interface PdfPageSource {
  url: string;
  /** 1-based page number inside the source PDF. */
  pageNumber: number;
  widthMm: number;
  heightMm: number;
}

export interface DocumentPage {
  id: string;
  /** Parametric background recipe; used when `pdf` is absent. */
  templateId: string;
  rotation: 0 | 90 | 180 | 270;
  annotations: Annotation[];
  pdf?: PdfPageSource;
  /** Visible page box in page-local millimetres; absent means the full page. */
  cropBox?: { xMm: number; yMm: number; widthMm: number; heightMm: number };
  /** Overrides the tab ink tone for this page. */
  paperInk?: string;
}

export interface PdfBookmark {
  id: string;
  title: string;
  /** 0-based page index. */
  pageIndex: number;
  depth: number;
  /** Stable page identity; remaps the bookmark when pages move. */
  pageId?: string;
  custom?: boolean;
}

export interface PdfSource {
  url: string;
  name: string;
  pageCount: number;
  /** Kept so a reopened workspace can recreate the object URL. */
  bytes?: Uint8Array;
  /** Loaded from disk; with no bytes it streams through `pmpdf` on demand. */
  native?: boolean;
  bookmarks: PdfBookmark[];
  /**
   * Length of the clean base inside an incrementally saved file. When present,
   * a native save may append a tail instead of rebuilding the whole PDF.
   */
  baseLength?: number;
  /** The path the native registry `fileId` points at; Save As changes `filePath` only. */
  nativePath?: string;
  /** Read-only source path kept on duplicated native tabs so restore can reopen them. */
  sourcePath?: string;
}
