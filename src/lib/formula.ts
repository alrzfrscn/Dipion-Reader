import "katex/dist/katex.min.css";
import { PX_PER_MM } from "./paper";
import { PT_TO_MM } from "./textLayout";

export type FormulaOutputMode = "html" | "mathml";

type KatexModule = typeof import("katex").default;

/** Padding baked into an auto-fitted formula box, in millimetres. */
export const FORMULA_PADDING_X_MM = 3;
export const FORMULA_PADDING_Y_MM = 2;
export const MIN_FORMULA_WIDTH_MM = 12;
export const MIN_FORMULA_HEIGHT_MM = 8;

const CACHE_LIMIT = 200;
const cache = new Map<string, string>();
let katexModule: KatexModule | null = null;
let loading: Promise<KatexModule> | null = null;

function cacheKey(latex: string, displayMode: boolean, mode: FormulaOutputMode): string {
  return `${latex}\u0001${displayMode ? "1" : "0"}\u0001${mode}`;
}

function loadKatex(): Promise<KatexModule> {
  if (katexModule) return Promise.resolve(katexModule);
  if (!loading) {
    loading = import("katex").then((module) => {
      katexModule = module.default;
      return module.default;
    });
  }
  return loading;
}

/** Resolves once the synchronous renderer can be used without flashing. */
export function preloadKatex(): Promise<void> {
  return loadKatex().then(() => undefined);
}

// Start loading as soon as this module is imported so a persisted formula on a
// cold document usually has its cached markup on the first render.
void loadKatex();

function renderMarkup(
  module: KatexModule,
  latex: string,
  displayMode: boolean,
  mode: FormulaOutputMode,
  throwOnError: boolean,
): string {
  const source = latex.trim();
  if (!source) return "";
  const markup = module.renderToString(source, {
    displayMode,
    throwOnError,
    strict: false,
    output: mode,
    trust: false,
    maxExpand: 1000,
    maxSize: 50,
  });
  if (mode !== "mathml") return markup;
  // Snapshot export embeds bare MathML in an isolated SVG document; the KaTeX
  // wrapper span carries no useful styling there.
  const math = markup.match(/<math[\s\S]*<\/math>/);
  return math ? math[0] : markup;
}

function cached(module: KatexModule, latex: string, displayMode: boolean, mode: FormulaOutputMode): string {
  const key = cacheKey(latex, displayMode, mode);
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const markup = renderMarkup(module, latex, displayMode, mode, false);
  cache.set(key, markup);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return markup;
}

/**
 * Synchronous renderer for already-loaded KaTeX. Returns null only while the
 * lazy module is still in flight, so a cached formula never flashes blank.
 */
export function getFormulaHtml(
  latex: string,
  displayMode = true,
  mode: FormulaOutputMode = "html",
): string | null {
  if (!katexModule) return null;
  return cached(katexModule, latex, displayMode, mode);
}

/** Async renderer kept for callers that may run before KaTeX finished loading. */
export async function latexToHtml(latex: string, displayMode = true): Promise<string> {
  const module = await loadKatex();
  return cached(module, latex, displayMode, "html");
}

export async function latexToMathml(latex: string, displayMode = true): Promise<string> {
  const module = await loadKatex();
  return cached(module, latex, displayMode, "mathml");
}

/** First line of the KaTeX parse error for `throwOnError` validation, or null. */
export function formulaError(latex: string, displayMode = true): string | null {
  const source = latex.trim();
  if (!source || !katexModule) return null;
  try {
    katexModule.renderToString(source, {
      displayMode,
      throwOnError: true,
      strict: false,
      output: "html",
      trust: false,
      maxExpand: 1000,
      maxSize: 50,
    });
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const first = message.split("\n")[0].trim();
    return first.replace(/^KaTeX parse error:\s*/i, "") || "Invalid LaTeX";
  }
}

/** Measures the rendered formula in CSS pixels and returns its fitted box in mm. */
export function measureFormulaSize(
  latex: string,
  fontSizePt: number,
  displayMode = true,
): { widthMm: number; heightMm: number } {
  const empty = { widthMm: MIN_FORMULA_WIDTH_MM, heightMm: MIN_FORMULA_HEIGHT_MM };
  if (typeof document === "undefined") return empty;
  const html = getFormulaHtml(latex, displayMode, "html");
  if (!html) return empty;
  const fontPx = Math.max(1, fontSizePt) * PT_TO_MM * PX_PER_MM;
  const probe = document.createElement("div");
  probe.className = "formula-render";
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = `position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none;display:inline-block;width:max-content;font-size:${fontPx}px;line-height:1.15;white-space:nowrap;`;
  probe.innerHTML = html;
  document.body.appendChild(probe);
  try {
    const target = probe.querySelector<HTMLElement>(".katex") ?? probe;
    const rect = target.getBoundingClientRect();
    const widthPx = rect.width > 0 ? rect.width : probe.scrollWidth;
    const heightPx = rect.height > 0 ? rect.height : probe.scrollHeight;
    if (widthPx <= 0 || heightPx <= 0) return empty;
    return {
      widthMm: Math.max(MIN_FORMULA_WIDTH_MM, widthPx / PX_PER_MM + FORMULA_PADDING_X_MM),
      heightMm: Math.max(MIN_FORMULA_HEIGHT_MM, heightPx / PX_PER_MM + FORMULA_PADDING_Y_MM),
    };
  } finally {
    probe.remove();
  }
}

/** Auto-fits a box around `center`, clamped inside the page bounds. */
export function fitFormulaBox(
  latex: string,
  fontSizePt: number,
  displayMode: boolean,
  center: [number, number],
  pageWidthMm: number,
  pageHeightMm: number,
): { xMm: number; yMm: number; widthMm: number; heightMm: number } {
  const measured = measureFormulaSize(latex, fontSizePt, displayMode);
  const widthMm = Math.max(0.5, Math.min(measured.widthMm, Math.max(0.5, pageWidthMm)));
  const heightMm = Math.max(0.5, Math.min(measured.heightMm, Math.max(0.5, pageHeightMm)));
  const xMm = Math.max(0, Math.min(Math.max(0, pageWidthMm - widthMm), center[0] - widthMm / 2));
  const yMm = Math.max(0, Math.min(Math.max(0, pageHeightMm - heightMm), center[1] - heightMm / 2));
  return { xMm, yMm, widthMm, heightMm };
}
