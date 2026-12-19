import { useMemo, useState } from "react";
import { RectangleHorizontal, RectangleVertical, Search, X } from "lucide-react";
import { paperBases, paperById, paperCategories, paperInks, paperSizes, paperTemplateFor } from "../lib/data";
import { DEFAULT_PAPER_INK, paperGeometry } from "../lib/paper";
import { isMarkdownTab, type PaperBase, type PaperCategory, type PaperTemplate } from "../lib/types";
import { useDocStore } from "../stores/useDocStore";
import { useUIStore } from "../stores/useUIStore";
import { Segmented } from "./ui/controls";

const THUMB_MAX_W = 70;
const THUMB_MAX_H = 92;

function TemplateThumb({ template, landscape, ink }: { template: PaperTemplate; landscape: boolean; ink: string }) {
  const geometry = useMemo(() => paperGeometry(template, landscape, ink), [template, landscape, ink]);
  const ratio = geometry.widthMm / geometry.heightMm;
  const boxW = ratio >= THUMB_MAX_W / THUMB_MAX_H ? THUMB_MAX_W : THUMB_MAX_H * ratio;
  const boxH = ratio >= THUMB_MAX_W / THUMB_MAX_H ? THUMB_MAX_W / ratio : THUMB_MAX_H;
  const dotFloor = geometry.widthMm / 150;
  // Very fine grids would merge into a solid tint at thumbnail scale.
  const density = geometry.lines.length > 400 ? 0.38 : geometry.lines.length > 200 ? 0.58 : 1;

  return (
    <div
      className="overflow-hidden rounded-[2px]"
      style={{
        width: boxW,
        height: boxH,
        background: "#ffffff",
        boxShadow: "0 1px 2px rgba(16,24,40,0.16), 0 10px 22px -12px rgba(16,24,40,0.35)",
      }}
    >
      <svg viewBox={`0 0 ${geometry.widthMm} ${geometry.heightMm}`} width={boxW} height={boxH} aria-hidden="true" style={{ display: "block" }}>
        {geometry.lines.map((l, i) => (
          <line
            key={`l${i}`}
            x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2}
            stroke={geometry.color}
            strokeWidth={l.layer === "major" ? 0.95 : l.layer === "minor" ? 0.7 : 0.5}
            strokeDasharray={l.dash?.join(" ")}
            vectorEffect="non-scaling-stroke"
            opacity={(l.layer === "major" ? 0.9 : l.layer === "minor" ? 0.58 : 0.34) * density}
          />
        ))}
        {geometry.rects.map((r, i) => (
          <rect
            key={`r${i}`}
            x={r.x} y={r.y} width={r.width} height={r.height} rx={r.rx}
            fill={r.fill ? geometry.color : "none"}
            stroke={geometry.color}
            strokeWidth={r.layer === "major" ? 0.95 : 0.7}
            vectorEffect="non-scaling-stroke"
            opacity={r.layer === "major" ? 0.9 : 0.6}
          />
        ))}
        {geometry.dots.map((d, i) => (
          <circle key={`d${i}`} cx={d.cx} cy={d.cy} r={Math.max(d.r, dotFloor)} fill={geometry.color} opacity={0.68} />
        ))}
      </svg>
    </div>
  );
}

export function NewDocumentModal() {
  const open = useUIStore((state) => state.newDocOpen);
  return open ? <NewDocumentBody /> : null;
}

/** Mounted only while open, so a closed modal never subscribes to the document. */
function NewDocumentBody() {
  const setNewDocOpen = useUIStore((state) => state.setNewDocOpen);
  const tabs = useDocStore((state) => state.tabs);
  const activeId = useDocStore((state) => state.activeId);
  const activePageIndex = useDocStore((state) => state.page);
  const applyTemplate = useDocStore((state) => state.applyTemplate);
  const newTab = useDocStore((state) => state.newTab);

  const tab = tabs.find((item) => item.id === activeId) ?? tabs[0];
  const activePage = tab?.pages[activePageIndex - 1] ?? tab?.pages?.[0];
  const initialTemplate = paperById.get(activePage?.templateId ?? tab?.templateId ?? "");
  const initialInk = (activePage?.paperInk ?? tab?.paperInk ?? "").toLowerCase();
  const initialInkId = paperInks.find((ink) => ink.color.toLowerCase() === initialInk)?.id ?? paperInks[0].id;

  const [category, setCategory] = useState<"all" | PaperCategory>("all");
  const [query, setQuery] = useState("");
  const [baseId, setBaseId] = useState(initialTemplate?.baseId ?? paperBases[0].id);
  const [sizeId, setSizeId] = useState(initialTemplate?.page.size ?? paperSizes[0].id);
  const [landscape, setLandscape] = useState(tab?.landscape ?? false);
  const [inkId, setInkId] = useState(initialInkId);

  const ink = paperInks.find((item) => item.id === inkId) ?? paperInks[0];
  const selectedBase = paperBases.find((base) => base.id === baseId) ?? paperBases[0];
  const selectedTemplate = paperTemplateFor(selectedBase.id, sizeId) ?? paperTemplateFor(selectedBase.id, paperSizes[0].id);
  const canApply = Boolean(tab && !tab.pdf && !isMarkdownTab(tab) && tab.pages.length > 0);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return paperBases.filter(
      (base) =>
        (category === "all" || base.category === category) &&
        (!needle || `${base.name} ${base.subtitle} ${base.styleLabel}`.toLowerCase().includes(needle)),
    );
  }, [category, query]);

  const close = () => setNewDocOpen(false);
  const place = (asNewTab: boolean, base: PaperBase = selectedBase) => {
    const template = paperTemplateFor(base.id, sizeId);
    if (!template) return;
    const inkColor = ink.color || DEFAULT_PAPER_INK;
    if (asNewTab || useDocStore.getState().tabs.length === 0) {
      newTab(template.id, template.name, landscape, inkColor);
    } else {
      applyTemplate(template.id, template.name, landscape, inkColor);
    }
    useDocStore.getState().setPage(1);
    close();
  };

  const pageW = selectedTemplate ? (landscape ? selectedTemplate.page.heightMm : selectedTemplate.page.widthMm) : 0;
  const pageH = selectedTemplate ? (landscape ? selectedTemplate.page.widthMm : selectedTemplate.page.heightMm) : 0;
  const mm = (value: number) => Number(value.toFixed(1));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-[3px]"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="glass-strong anim-in flex max-h-[88vh] w-full max-w-[860px] flex-col overflow-hidden rounded-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="New document"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-4 py-3">
          <div>
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">New document</h2>
            <p className="mt-0.5 text-[11px] text-muted">
              {paperBases.length} layouts · {paperSizes.length} sizes · {paperInks.length} inks, drawn as vector geometry.
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-4 py-2.5">
          <div className="scroll-thin flex max-w-full items-center gap-1 overflow-x-auto">
            <button type="button" className="chip" aria-pressed={category === "all"} onClick={() => setCategory("all")}>
              All
            </button>
            {paperCategories.map((item) => (
              <button
                key={item.id}
                type="button"
                className="chip"
                aria-pressed={category === item.id}
                onClick={() => setCategory(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <label className="relative ml-auto block w-[180px]">
            <Search size={13} strokeWidth={1.75} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              className="text-input pl-7"
              placeholder="Find a template…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="Find a template"
            />
          </label>
        </div>

        <div className="grid gap-2.5 border-b border-[var(--border)] px-4 py-2.5 sm:grid-cols-[auto_auto_1fr] sm:items-center">
          <div className="flex items-center gap-2">
            <span className="field-label">Size</span>
            <Segmented
              value={sizeId}
              options={paperSizes.map((size) => ({ value: size.id, label: size.label }))}
              onChange={setSizeId}
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="field-label">Orientation</span>
            <div className="seg" role="group" aria-label="Orientation">
              <button
                type="button"
                aria-pressed={!landscape}
                title="Portrait"
                aria-label="Portrait"
                onClick={() => setLandscape(false)}
              >
                <RectangleVertical size={12} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-pressed={landscape}
                title="Landscape"
                aria-label="Landscape"
                onClick={() => setLandscape(true)}
              >
                <RectangleHorizontal size={12} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:justify-end">
            <span className="field-label">Ink</span>
            <div className="flex items-center gap-1.5" role="group" aria-label="Ink tone">
              {paperInks.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="swatch"
                  style={{ background: item.color }}
                  aria-pressed={inkId === item.id}
                  aria-label={`${item.label} ink`}
                  title={item.label}
                  onClick={() => setInkId(item.id)}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2.5">
            {visible.map((base) => (
              <button
                key={base.id}
                type="button"
                className="tile flex flex-col items-center gap-1 px-2 pb-2.5 pt-3 text-center"
                aria-pressed={base.id === baseId}
                onClick={() => setBaseId(base.id)}
                onDoubleClick={() => {
                  setBaseId(base.id);
                  if (canApply) place(false, base);
                  else place(true, base);
                }}
                title={`${base.name} · ${base.subtitle}`}
              >
                <div className="mb-1.5 flex h-[96px] w-full items-center justify-center">
                  {selectedTemplate && (
                    <TemplateThumb
                      template={paperTemplateFor(base.id, sizeId) ?? selectedTemplate}
                      landscape={landscape}
                      ink={ink.color}
                    />
                  )}
                </div>
                <span className="w-full truncate text-[11.5px] font-medium leading-tight">{base.name}</span>
                <span className="w-full truncate text-[9.5px] text-muted">{base.subtitle}</span>
              </button>
            ))}
          </div>
          {visible.length === 0 && (
            <p className="py-10 text-center text-[12px] text-muted">No templates match these filters.</p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-3">
          <div className="min-w-0 truncate text-[11.5px] tabular-nums">
            <span className="font-medium">{selectedBase.name}</span>
            <span className="text-muted"> · {sizeId} {landscape ? "Landscape" : "Portrait"} · {mm(pageW)} × {mm(pageH)} mm</span>
          </div>
          <div className="flex gap-2">
            <button type="button" className="chip h-8 px-3" onClick={close}>
              Cancel
            </button>
            {canApply && (
              <button
                type="button"
                className="h-8 rounded-[10px] border border-[var(--border)] bg-[var(--hover)] px-3 text-[12px] font-medium hover:bg-[var(--active)]"
                onClick={() => place(false)}
              >
                Apply to tab
              </button>
            )}
            <button
              type="button"
              className="h-8 rounded-[10px] px-3.5 text-[12px] font-semibold"
              style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
              onClick={() => place(true)}
            >
              {canApply ? "New tab" : "Create"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
