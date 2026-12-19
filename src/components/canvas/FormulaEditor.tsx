import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, Sigma, X } from "lucide-react";
import {
  formulaError,
  getFormulaHtml,
  measureFormulaSize,
  preloadKatex,
} from "../../lib/formula";
import { PX_PER_MM } from "../../lib/paper";
import { PT_TO_MM } from "../../lib/textLayout";
import { ColorRow, Segmented, SliderRow } from "../ui/controls";
import { Select } from "../ui/Select";

export interface FormulaDraft {
  latex: string;
  color: string;
  fontSizePt: number;
  displayMode: boolean;
  fillColor: string;
  fillTransparent: boolean;
  opacity: number;
}

export const FORMULA_PANEL = { width: 368, height: 460 };

interface PaletteItem {
  label: string;
  insert: string;
  caretBack?: number;
}

interface PaletteCategory {
  id: string;
  name: string;
  fullName?: string;
  items: PaletteItem[];
}

const symbol = (command: string): PaletteItem => ({ label: command, insert: command });

const PALETTES: PaletteCategory[] = [
  {
    id: "common",
    name: "Common",
    fullName: "Common",
    items: [
      { label: String.raw`\frac{a}{b}`, insert: String.raw`\frac{a}{b}` },
      symbol(String.raw`\sqrt{x}`),
      symbol(String.raw`\sqrt[n]{x}`),
      symbol(String.raw`x^{n}`),
      symbol(String.raw`x_{n}`),
      symbol(String.raw`\pm`),
      symbol(String.raw`\times`),
      symbol(String.raw`\cdot`),
      symbol(String.raw`\div`),
      symbol(String.raw`\infty`),
      symbol("="),
      symbol(String.raw`\neq`),
      symbol(String.raw`\approx`),
      symbol(String.raw`\leq`),
      symbol(String.raw`\geq`),
    ],
  },
  {
    id: "calculus",
    name: "Calc",
    fullName: "Calculus",
    items: [
      { label: String.raw`\int`, insert: String.raw`\int_{a}^{b} f(x)\,dx` },
      { label: String.raw`\iint`, insert: String.raw`\iint_{D} f\,dA` },
      { label: String.raw`\oint`, insert: String.raw`\oint_{C} f\,dz` },
      { label: String.raw`\sum`, insert: String.raw`\sum_{i=1}^{n}` },
      { label: String.raw`\prod`, insert: String.raw`\prod_{i=1}^{n}` },
      { label: String.raw`\lim`, insert: String.raw`\lim_{x \to 0}` },
      symbol(String.raw`\frac{d}{dx}`),
      symbol(String.raw`\frac{\partial}{\partial x}`),
      symbol(String.raw`\nabla`),
      symbol(String.raw`\to`),
      symbol(String.raw`\infty`),
    ],
  },
  {
    id: "matrices",
    name: "Matrix",
    fullName: "Matrices",
    items: [
      { label: String.raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix}`, insert: String.raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix}` },
      { label: String.raw`\begin{bmatrix} a & b \\ c & d \end{bmatrix}`, insert: String.raw`\begin{bmatrix} a & b \\ c & d \end{bmatrix}` },
      { label: String.raw`\begin{vmatrix} a & b \\ c & d \end{vmatrix}`, insert: String.raw`\begin{vmatrix} a & b \\ c & d \end{vmatrix}` },
      { label: String.raw`\begin{cases} x & x \ge 0 \\ -x & x < 0 \end{cases}`, insert: String.raw`\begin{cases} x & x \ge 0 \\ -x & x < 0 \end{cases}` },
      { label: String.raw`\begin{aligned} a &= b \\ c &= d \end{aligned}`, insert: String.raw`\begin{aligned} a &= b \\ c &= d \end{aligned}` },
      symbol(String.raw`\left( x \right)`),
      symbol(String.raw`\left[ x \right]`),
      symbol(String.raw`\left\{ x \right\}`),
      symbol(String.raw`\left| x \right|`),
      symbol(String.raw`\langle x \rangle`),
    ],
  },
  {
    id: "greek",
    name: "Greek",
    fullName: "Greek",
    items: [
      "alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu",
      "nu", "xi", "pi", "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega",
      "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Phi", "Psi", "Omega",
    ].map((name) => symbol(`\\${name}`)),
  },
  {
    id: "relations",
    name: "Logic",
    fullName: "Relations & Logic",
    items: [
      "leftarrow", "rightarrow", "leftrightarrow", "Rightarrow", "Leftrightarrow", "mapsto", "in", "notin",
      "subset", "subseteq", "cup", "cap", "emptyset", "forall", "exists", "equiv", "propto", "perp", "parallel",
    ].map((name) => symbol(`\\${name}`)),
  },
  {
    id: "accents",
    name: "Accents",
    fullName: "Accents & Units",
    items: [
      symbol(String.raw`\hat{a}`),
      symbol(String.raw`\bar{a}`),
      symbol(String.raw`\vec{a}`),
      symbol(String.raw`\dot{a}`),
      symbol(String.raw`\tilde{a}`),
      symbol(String.raw`\overline{ab}`),
      { label: String.raw`\text{abc}`, insert: String.raw`\text{}`, caretBack: 1 },
      symbol(String.raw`\mathrm{d}`),
      symbol(String.raw`^\circ`),
      symbol(String.raw`\%`),
    ],
  },
];

const EXAMPLES: { name: string; latex: string }[] = [
  { name: "Quadratic", latex: String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}` },
  { name: "Definite integral", latex: String.raw`\int_{0}^{\infty} e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}` },
  { name: "2×2 Matrix", latex: String.raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix}` },
  { name: "Piecewise", latex: String.raw`\begin{cases} x^2 & x \ge 0 \\ -x & x < 0 \end{cases}` },
];

const EXAMPLE_OPTIONS = [
  { value: "", label: "Examples" },
  ...EXAMPLES.map((example) => ({ value: example.name, label: example.name })),
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(min, value), Math.max(min, max));
}

/** WCAG luminance; very light ink gets a dark preview backing so it stays visible. */
function luminance(hex: string): number {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3 || clean.length === 4
      ? clean
          .slice(0, 3)
          .split("")
          .map((part) => part + part)
          .join("")
      : clean.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(full)) return 0;
  const channel = (offset: number) => {
    const value = Number.parseInt(full.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

const SIDE_MARGIN = 12;
// TopBar is 56px tall; leave 12px of air before the dialog starts.
const MIN_TOP = 68;
const BOTTOM_MARGIN = 12;

export function FormulaEditor({
  initial,
  anchor,
  onSave,
  onClose,
}: {
  initial: FormulaDraft;
  anchor: { x: number; y: number };
  onSave: (draft: FormulaDraft) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<FormulaDraft>(() => ({ ...initial, displayMode: initial.displayMode !== false }));
  const [category, setCategory] = useState(PALETTES[0].id);
  const [panel, setPanel] = useState<"symbols" | "style">("symbols");
  const [exampleName, setExampleName] = useState("");
  const [, setKathexReady] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [position, setPosition] = useState(() => ({
    left: clamp(anchor.x, SIDE_MARGIN, window.innerWidth - FORMULA_PANEL.width - SIDE_MARGIN),
    top: clamp(anchor.y, MIN_TOP, window.innerHeight - FORMULA_PANEL.height - BOTTOM_MARGIN),
  }));

  useEffect(() => {
    let alive = true;
    void preloadKatex().then(() => {
      if (alive) setKathexReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useLayoutEffect(() => {
    const place = () => {
      const root = rootRef.current;
      // offsetWidth/Height ignore the entrance transform, unlike getBoundingClientRect.
      if (!root || root.offsetWidth <= 0 || root.offsetHeight <= 0) return;
      const left = clamp(anchor.x, SIDE_MARGIN, window.innerWidth - root.offsetWidth - SIDE_MARGIN);
      const top = clamp(anchor.y, MIN_TOP, window.innerHeight - root.offsetHeight - BOTTOM_MARGIN);
      setPosition((current) => (current.left === left && current.top === top ? current : { left, top }));
    };
    place();
    const observer = new ResizeObserver(place);
    if (rootRef.current) observer.observe(rootRef.current);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [anchor.x, anchor.y]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    const end = textarea.value.length;
    textarea.setSelectionRange(end, end);
  }, []);

  // Capture Escape so App's global handler never toggles the sidebar behind the
  // modal. If the colour picker or example dropdown is open it owns the first Escape.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (
        document.querySelector("[data-pm-color-picker]") ||
        document.querySelector("[data-pm-select-portal]")
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const activeCategory = PALETTES.find((item) => item.id === category) ?? PALETTES[0];
  const trimmed = draft.latex.trim();
  const error = trimmed ? formulaError(trimmed, draft.displayMode) : null;
  const canApply = trimmed.length > 0 && !error;
  const previewHtml = getFormulaHtml(draft.latex, draft.displayMode, "html") ?? "";
  const size = useMemo(
    () => measureFormulaSize(draft.latex, draft.fontSizePt, draft.displayMode),
    [draft.latex, draft.fontSizePt, draft.displayMode, previewHtml],
  );
  const lightInk = luminance(draft.color) > 0.6;
  const previewBacking = lightInk ? "#171b24" : "#ffffff";
  const fontSizePx = draft.fontSizePt * PT_TO_MM * PX_PER_MM;

  const insert = (item: PaletteItem) => {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? draft.latex.length;
    const end = textarea?.selectionEnd ?? start;
    const next = draft.latex.slice(0, start) + item.insert + draft.latex.slice(end);
    setDraft((current) => ({ ...current, latex: next }));
    setExampleName("");
    const caret = start + item.insert.length - (item.caretBack ?? 0);
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(caret, caret);
    });
  };

  const submit = () => {
    if (!canApply) return;
    onSave({ ...draft, latex: trimmed });
  };

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Formula studio"
      className="menu-surface anim-in fixed z-[140] flex max-h-[calc(100vh-88px)] w-[368px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl shadow-2xl"
      style={{ left: position.left, top: position.top }}
      // Portal events bubble through the React tree into the paper viewport; stop
      // them here so a click or drag inside the studio never pans or captures.
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onPointerCancel={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Sigma size={15} aria-hidden="true" style={{ color: "var(--accent)" }} />
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">Formula studio</h2>
        </div>
        <button type="button" className="icon-btn h-7 w-7" aria-label="Close formula editor" title="Close" onClick={onClose}>
          <X size={15} />
        </button>
      </header>

      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3.5 py-2.5">
        <label className="field">
          <span className="field-label">
            <span>LaTeX</span>
            <span className="field-value tabular-nums" aria-label="Formula size">
              {Math.round(size.widthMm)} × {Math.round(size.heightMm)} mm
            </span>
          </span>
          <textarea
            ref={textareaRef}
            className="h-[52px] min-h-[46px] resize-y rounded-xl border border-[var(--border)] p-2 font-mono text-[12px] leading-snug outline-none"
            style={{ background: "var(--panel)" }}
            value={draft.latex}
            aria-label="LaTeX source"
            aria-invalid={Boolean(error)}
            placeholder={String.raw`Type LaTeX, e.g. E = mc^2`}
            spellCheck={false}
            onChange={(event) => {
              const latex = event.target.value;
              setDraft((current) => ({ ...current, latex }));
              setExampleName("");
            }}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                event.preventDefault();
                submit();
              }
            }}
          />
          {error && (
            <p
              role="alert"
              className="truncate text-[11px] leading-4"
              style={{ color: "var(--danger)" }}
              title={error}
            >
              {error}
            </p>
          )}
        </label>

        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 [&_.seg]:w-full">
            <Segmented
              value={draft.displayMode ? "display" : "inline"}
              options={[
                { value: "display", label: "Display" },
                { value: "inline", label: "Inline" },
              ]}
              onChange={(value) => setDraft((current) => ({ ...current, displayMode: value === "display" }))}
            />
          </div>
          <Select
            value={exampleName}
            options={EXAMPLE_OPTIONS}
            onChange={(value) => {
              setExampleName(value);
              const example = EXAMPLES.find((item) => item.name === value);
              if (example) {
                setDraft((current) => ({ ...current, latex: example.latex, displayMode: true }));
              }
            }}
            ariaLabel="Examples"
            className="h-8 w-[126px] shrink-0 text-[11.5px]"
          />
        </div>

        <div
          className="scroll-thin flex max-h-[72px] min-h-[48px] shrink-0 items-center justify-center overflow-auto rounded-xl border border-[var(--border)] px-2 py-2"
          style={{ background: previewBacking }}
          aria-label="Formula preview"
          role="img"
        >
          {trimmed ? (
            <div
              className="formula-render shrink-0"
              style={{
                color: draft.color,
                fontSize: `${fontSizePx}px`,
                lineHeight: 1.15,
                whiteSpace: "nowrap",
                pointerEvents: "none",
              }}
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          ) : (
            <span className="text-[12px]" style={{ color: lightInk ? "rgba(255,255,255,0.55)" : "var(--muted)" }}>
              Type LaTeX to preview
            </span>
          )}
        </div>

        <div className="flex gap-1 rounded-lg p-0.5" style={{ background: "var(--track)" }} role="tablist" aria-label="Formula options">
          {(["symbols", "style"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`formula-panel-tab-${tab}`}
              aria-selected={panel === tab}
              aria-controls={`formula-panel-${tab}`}
              className="chip h-6 flex-1 justify-center rounded-md border-transparent px-2 text-[11.5px]"
              style={panel === tab ? { background: "var(--glass-strong)", color: "var(--fg)" } : { border: "1px solid transparent" }}
              onClick={() => setPanel(tab)}
            >
              {tab === "symbols" ? "Symbols" : "Style"}
            </button>
          ))}
        </div>

        {panel === "symbols" ? (
          <div
            id="formula-panel-symbols"
            role="tabpanel"
            aria-labelledby="formula-panel-tab-symbols"
            className="flex flex-col gap-1.5"
          >
            <div
              className="scroll-thin flex gap-0.5 overflow-x-auto border-b border-[var(--border)] pb-1"
              role="tablist"
              aria-label="Symbol categories"
            >
              {PALETTES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  id={`formula-tab-${item.id}`}
                  aria-selected={category === item.id}
                  aria-controls="formula-palette-panel"
                  title={item.fullName ?? item.name}
                  className="chip h-6 shrink-0 px-1.5 text-[10px]"
                  onClick={() => setCategory(item.id)}
                >
                  {item.name}
                </button>
              ))}
            </div>
            <div
              id="formula-palette-panel"
              role="tabpanel"
              aria-labelledby={`formula-tab-${activeCategory.id}`}
              className="scroll-thin flex max-h-[104px] flex-wrap content-start gap-1 overflow-y-auto pr-0.5"
            >
              {activeCategory.items.map((item, index) => {
                const labelHtml = getFormulaHtml(item.label, false, "html") ?? "";
                return (
                  <button
                    key={`${activeCategory.id}-${index}`}
                    type="button"
                    className="chip h-8 min-h-8 min-w-8 justify-center rounded-lg px-1.5 py-0"
                    style={{ borderRadius: 8 }}
                    title={item.insert}
                    aria-label={`Insert ${item.insert}`}
                    onClick={() => insert(item)}
                  >
                    {labelHtml ? (
                      <span
                        className="formula-render pointer-events-none select-none"
                        style={{ fontSize: "13px", color: "var(--fg)" }}
                        dangerouslySetInnerHTML={{ __html: labelHtml }}
                      />
                    ) : (
                      <span className="font-mono text-[10px]">{item.insert}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div
            id="formula-panel-style"
            role="tabpanel"
            aria-labelledby="formula-panel-tab-style"
            className="flex flex-col gap-1.5 [&_.field]:gap-1"
          >
            <ColorRow
              label="Text colour"
              value={draft.color}
              onChange={(value) => value && setDraft((current) => ({ ...current, color: value }))}
            />
            <ColorRow
              label="Fill"
              value={draft.fillTransparent ? null : draft.fillColor}
              allowNone
              onChange={(value) =>
                setDraft((current) => ({
                  ...current,
                  fillColor: value ?? current.fillColor,
                  fillTransparent: value === null,
                }))
              }
            />
            <div className="grid grid-cols-2 gap-x-2">
              <SliderRow
                label="Font size"
                value={draft.fontSizePt}
                min={6}
                max={96}
                step={1}
                unit="pt"
                onChange={(value) => setDraft((current) => ({ ...current, fontSizePt: value }))}
              />
              <SliderRow
                label="Opacity"
                value={Math.round(draft.opacity * 100)}
                min={5}
                max={100}
                step={1}
                unit="%"
                onChange={(value) => setDraft((current) => ({ ...current, opacity: value / 100 }))}
              />
            </div>
          </div>
        )}
      </div>

      <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] px-3.5 py-2.5">
        <button type="button" className="chip h-8 px-3.5" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="chip h-8 gap-1.5 border-transparent px-4 font-medium"
          style={{
            background: "var(--accent)",
            color: "#ffffff",
            opacity: canApply ? 1 : 0.45,
            cursor: canApply ? "pointer" : "not-allowed",
          }}
          disabled={!canApply}
          onClick={submit}
        >
          <Check size={13} /> Apply
        </button>
      </footer>
    </div>
  );
}
