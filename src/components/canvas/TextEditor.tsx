import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Minus, Plus, Trash2 } from "lucide-react";
import type { AnnotationPatch, TextAnnotation, TextDir } from "../../lib/annotationTypes";
import { PX_PER_MM } from "../../lib/paper";
import { computeTextLayout, editorHeightMm, PT_TO_MM, TEXT_PADDING_MM } from "../../lib/textLayout";
import { resolveLineAlign, resolveTextDir } from "../../lib/bidi";
import { TEXT_FONT_IDS, textFontFamily } from "../../lib/textFonts";
import { pinTextBoxGrowth } from "../../lib/annotationGeometry";
import { CustomColorPicker } from "../ui/CustomColorPicker";
import { Select } from "../ui/Select";

interface Props {
  draft: TextAnnotation;
  onPatch: (patch: AnnotationPatch) => void;
  onFit: (text: string) => void;
  onCommit: (text: string, heightMm?: number) => void;
  onCancel: () => void;
  onDelete?: () => void;
}

const PORTAL_SELECTOR =
  "[data-pm-text-bar],[data-pm-select-portal],[data-pm-color-picker],[data-pm-inspector]";

function insidePortal(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(PORTAL_SELECTOR));
}

/**
 * In-place editor aligned to the text box: same mm position, font and frame,
 * scaled by the page's CSS zoom because it lives inside the page wrapper.
 */
export function TextEditor({ draft, onPatch, onFit, onCommit, onCancel, onDelete }: Props) {
  const [value, setValue] = useState(draft.text);
  const [grownPx, setGrownPx] = useState(0);
  const [anchor, setAnchor] = useState({ left: 0, top: 0, bottom: 0 });
  const [barSize, setBarSize] = useState({ width: 560, height: 40 });
  const done = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const heightRef = useRef(0);
  const blurTimer = useRef<number | null>(null);
  const finishRef = useRef<(commit: boolean) => void>(() => {});

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(
    () => () => {
      if (blurTimer.current !== null) window.clearTimeout(blurTimer.current);
    },
    [],
  );

  const layout = computeTextLayout({ ...draft, text: value, autoFit: draft.autoFit });
  const fontSizePx = layout.fontSizePt * PT_TO_MM * PX_PER_MM;
  const width = Math.max(12, draft.widthMm) * PX_PER_MM;
  const baseHeight = (draft.autoFit ? draft.heightMm : editorHeightMm({ ...draft, text: value })) * PX_PER_MM;
  const height = draft.autoFit ? Math.max(1, baseHeight) : Math.max(8, baseHeight, grownPx);
  heightRef.current = height;

  // The DOM font can wrap wider than the millimetre model; let the textarea
  // report its real content height so the box grows instead of clipping.
  useLayoutEffect(() => {
    if (draft.autoFit) {
      setGrownPx(0);
      return;
    }
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "0px";
    const contentHeight = input.scrollHeight;
    input.style.height = "100%";
    if (contentHeight > 0 && contentHeight !== grownPx) setGrownPx(contentHeight);
  }, [value, draft.autoFit, draft.widthMm, draft.fontFamily, draft.fontSizePt, draft.bold, draft.italic, grownPx]);

  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit(value, draft.autoFit ? draft.heightMm : heightRef.current / PX_PER_MM);
    else onCancel();
  };
  finishRef.current = finish;

  // Clicking the canvas/page after visiting the Inspector or a portal must close
  // the editor, even though the textarea already lost focus to that portal.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (wrapRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(PORTAL_SELECTOR)) return;
      finishRef.current(true);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  const heightMm = Math.max(draft.heightMm, height / PX_PER_MM);
  const pinned = pinTextBoxGrowth(draft, heightMm);
  const left = (draft.autoFit || heightMm <= draft.heightMm ? draft.xMm : pinned.xMm) * PX_PER_MM;
  const top = (draft.autoFit || heightMm <= draft.heightMm ? draft.yMm : pinned.yMm) * PX_PER_MM;
  const radius = Math.min(3, draft.widthMm / 4, heightMm / 4) * PX_PER_MM;
  const resolvedDir = resolveTextDir(draft.dir, value);
  const editorAlign = resolveLineAlign(draft.align, draft.dir, resolvedDir);
  const decoration =
    `${draft.underline ? "underline " : ""}${draft.strikeOut ? "line-through" : ""}`.trim() || "none";

  // Keep the floating bar anchored to the editor while it moves, scrolls or resizes.
  useLayoutEffect(() => {
    const update = () => {
      const element = wrapRef.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      setAnchor((previous) => {
        const next = { left: rect.left, top: rect.top, bottom: rect.bottom };
        return Math.abs(previous.left - next.left) < 0.5 &&
          Math.abs(previous.top - next.top) < 0.5 &&
          Math.abs(previous.bottom - next.bottom) < 0.5
          ? previous
          : next;
      });
      const bar = barRef.current;
      if (bar) {
        const widthNow = bar.offsetWidth || 560;
        const heightNow = bar.offsetHeight || 40;
        setBarSize((previous) =>
          previous.width === widthNow && previous.height === heightNow
            ? previous
            : { width: widthNow, height: heightNow },
        );
      }
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [draft.xMm, draft.yMm, draft.widthMm, height, draft.rotation, value, layout.fontSizePt]);

  // Portaled to <body>, outside the page's zoom transform: keep it screen-sized.
  const flipBelow = anchor.top - barSize.height - 10 < 8;
  const barTop = flipBelow ? anchor.bottom + 10 : anchor.top - barSize.height - 10;
  const barLeft = Math.min(
    Math.max(8, anchor.left),
    Math.max(8, (typeof window !== "undefined" ? window.innerWidth : 1280) - barSize.width - 8),
  );

  const toggleButton = (
    label: string,
    active: boolean,
    onClick: () => void,
    style?: React.CSSProperties,
  ) => (
    <button
      key={label}
      type="button"
      className="chip h-7 min-w-7 justify-center px-1.5"
      aria-pressed={active}
      aria-label={label}
      title={label}
      onClick={onClick}
      style={style}
    >
      {label}
    </button>
  );

  const bar =
    typeof document !== "undefined"
      ? createPortal(
          <div
            ref={barRef}
            data-pm-text-bar="true"
            role="toolbar"
            aria-label="Text formatting"
            className="glass-strong fixed z-[90] flex flex-wrap items-center gap-1 rounded-2xl border border-[var(--border)] p-1.5 shadow-lg"
            style={{
              left: barLeft,
              top: barTop,
              maxWidth: "calc(100vw - 24px)",
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <div className="w-[96px]">
              <Select
                value={draft.fontFamily}
                options={TEXT_FONT_IDS.map((font) => ({ value: font, label: font }))}
                onChange={(fontFamily) => onPatch({ fontFamily })}
                ariaLabel="Text font"
              />
            </div>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                className="icon-btn h-7 w-7"
                aria-label="Decrease font size"
                title="Decrease font size"
                onClick={() => onPatch({ fontSizePt: Math.max(4, Math.round(draft.fontSizePt) - 1) })}
              >
                <Minus size={13} />
              </button>
              <input
                type="number"
                className="text-input h-7 w-12 px-1 text-center tabular-nums"
                aria-label="Font size"
                min={4}
                max={300}
                value={Math.round(draft.fontSizePt)}
                onChange={(event) => {
                  const size = Number(event.target.value);
                  if (Number.isFinite(size) && size > 0) onPatch({ fontSizePt: Math.min(300, Math.max(4, size)) });
                }}
              />
              <button
                type="button"
                className="icon-btn h-7 w-7"
                aria-label="Increase font size"
                title="Increase font size"
                onClick={() => onPatch({ fontSizePt: Math.min(300, Math.round(draft.fontSizePt) + 1) })}
              >
                <Plus size={13} />
              </button>
            </div>
            {toggleButton("B", draft.bold, () => onPatch({ bold: !draft.bold }), { fontWeight: 700 })}
            {toggleButton("I", draft.italic, () => onPatch({ italic: !draft.italic }), { fontStyle: "italic" })}
            {toggleButton("U", draft.underline, () => onPatch({ underline: !draft.underline }), {
              textDecoration: "underline",
            })}
            {toggleButton("S", draft.strikeOut, () => onPatch({ strikeOut: !draft.strikeOut }), {
              textDecoration: "line-through",
            })}
            <CustomColorPicker value={draft.textColor} onChange={(textColor) => onPatch({ textColor })} />
            <div className="w-[86px]">
              <Select
                value={draft.align}
                options={[
                  { value: "left", label: "Left" },
                  { value: "center", label: "Centre" },
                  { value: "right", label: "Right" },
                ]}
                onChange={(align) => onPatch({ align })}
                ariaLabel="Text alignment"
              />
            </div>
            <div className="w-[74px]">
              <Select
                value={draft.dir ?? "auto"}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "ltr", label: "LTR" },
                  { value: "rtl", label: "RTL" },
                ]}
                onChange={(dir) => onPatch({ dir: dir as TextDir })}
                ariaLabel="Text direction"
              />
            </div>
            {toggleButton("Auto-fit", draft.autoFit, () => onPatch({ autoFit: !draft.autoFit }))}
            {toggleButton("Fit", false, () => onFit(value), {})}
            <div className="w-[84px]">
              <Select
                value={String(draft.frameType)}
                options={[
                  { value: "0", label: "No frame" },
                  { value: "1", label: "Box" },
                  { value: "2", label: "Round" },
                  { value: "3", label: "Shadow" },
                ]}
                onChange={(value) => onPatch({ frameType: Number(value) as 0 | 1 | 2 | 3 })}
                ariaLabel="Frame style"
              />
            </div>
            <button
              type="button"
              className="icon-btn h-7 w-7"
              aria-label="Delete text"
              title="Delete text"
              onClick={() => {
                done.current = true;
                if (onDelete) onDelete();
                else finish(true);
              }}
            >
              <Trash2 size={13} />
            </button>
            <button
              type="button"
              className="chip h-7 justify-center px-2"
              aria-label="Done"
              title="Done (Ctrl+Enter)"
              onClick={() => finish(true)}
            >
              Done
            </button>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <div
        ref={wrapRef}
        className="absolute z-30"
        style={{
          left,
          top,
          width,
          height,
          transform: draft.rotation ? `rotate(${draft.rotation}deg)` : undefined,
          transformOrigin: "center",
          opacity: draft.opacity,
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {draft.frameType === 3 && (
          <div
            className="absolute inset-0"
            style={{
              transform: `translate(${1.3 * PX_PER_MM}px, ${1.3 * PX_PER_MM}px)`,
              background: "rgba(20,22,27,0.18)",
              borderRadius: radius,
            }}
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background: draft.boxFillTransparent ? "transparent" : draft.boxFillColor,
            border:
              draft.frameType === 0
                ? "none"
                : `${Math.max(1, draft.lineWidthMm * PX_PER_MM)}px solid ${draft.frameColor}`,
            borderRadius: draft.frameType === 2 ? radius : 0,
            boxSizing: "border-box",
          }}
        />
        <textarea
          ref={inputRef}
          value={value}
          aria-label="Edit text box"
          spellCheck={false}
          dir={resolvedDir}
          onChange={(event) => setValue(event.target.value)}
          onBlur={(event) => {
            if (insidePortal(event.relatedTarget)) return;
            if (blurTimer.current !== null) window.clearTimeout(blurTimer.current);
            blurTimer.current = window.setTimeout(() => {
              blurTimer.current = null;
              if (insidePortal(document.activeElement)) return;
              finish(true);
            }, 0);
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") {
              event.preventDefault();
              finish(false);
              return;
            }
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              finish(true);
              return;
            }
            if (!(event.ctrlKey || event.metaKey)) return;
            const key = event.key.toLowerCase();
            if (key === "b") {
              event.preventDefault();
              onPatch({ bold: !draft.bold });
            } else if (key === "i") {
              event.preventDefault();
              onPatch({ italic: !draft.italic });
            } else if (key === "u") {
              event.preventDefault();
              onPatch({ underline: !draft.underline });
            } else if (key === "m") {
              event.preventDefault();
              onFit(value);
            }
          }}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            resize: "none",
            overflow: "hidden",
            padding: `${TEXT_PADDING_MM * PX_PER_MM}px`,
            fontFamily: textFontFamily(draft.fontFamily),
            fontSize: fontSizePx,
            fontStyle: draft.italic ? "italic" : "normal",
            fontWeight: draft.bold ? 700 : 400,
            textDecoration: decoration,
            lineHeight: 1.25,
            color: draft.textColor,
            textAlign: editorAlign,
            direction: resolvedDir,
            unicodeBidi: (draft.dir ?? "auto") === "auto" ? "plaintext" : "normal",
            background: "transparent",
            border: "none",
            outline: draft.frameType === 0 ? "1.5px dashed var(--accent)" : "none",
            outlineOffset: draft.frameType === 0 ? -1 : 0,
            borderRadius: draft.frameType === 2 ? radius : 0,
            caretColor: draft.textColor,
            boxSizing: "border-box",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            wordBreak: "break-word",
            userSelect: "text",
            WebkitUserSelect: "text",
            touchAction: "auto",
            pointerEvents: "auto",
          }}
        />
      </div>
      {bar}
    </>
  );
}
