import { useMemo } from "react";
import { PX_PER_MM, pageMm, paperGeometry } from "../../lib/paper";
import type { PaperTemplate } from "../../lib/types";

interface PaperSheetProps {
  template: PaperTemplate;
  landscape?: boolean;
  /** Ink tone override; absent uses the default neutral. */
  ink?: string;
  /** Dashed margin and centre guides for aligning annotations. */
  aux?: boolean;
  /** Off when an unscaled sheet frame already casts the shadow. */
  shadow?: boolean;
  className?: string;
}

const LINE_STROKE = { base: 0.7, minor: 0.9, major: 1.1 };
const LINE_OPACITY = { base: 0.55, minor: 0.72, major: 0.9 };
const DOT_OPACITY = { base: 0.62, minor: 0.7, major: 0.85 };

/**
 * Parametric paper engine: one SVG per recipe, drawn in millimetres so every
 * line width and margin survives zooming without re-rasterising.
 */
export function PaperSheet({
  template, landscape = false, ink, aux = false, shadow = true, className = "",
}: PaperSheetProps) {
  const geometry = useMemo(() => paperGeometry(template, landscape, ink), [template, landscape, ink]);
  const page = pageMm(template, landscape);
  const widthPx = page.widthMm * PX_PER_MM;
  const heightPx = page.heightMm * PX_PER_MM;
  const bounds = template.bounds;

  return (
    <div
      className={`overflow-hidden ${shadow ? "paper-shadow" : ""} ${className}`}
      style={{ width: widthPx, height: heightPx }}
      data-template={template.id}
    >
      <svg
        viewBox={`0 0 ${geometry.widthMm} ${geometry.heightMm}`}
        width={widthPx}
        height={heightPx}
        role="img"
        aria-label={`${template.name} paper`}
        style={{ display: "block" }}
      >
        <rect width={geometry.widthMm} height={geometry.heightMm} fill="var(--paper)" />
        {geometry.hasGrid && (
          <g fill="none" stroke={geometry.color}>
            {geometry.lines.map((l, i) => (
              <line
                key={`l${i}`}
                x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2}
                strokeWidth={LINE_STROKE[l.layer]}
                strokeDasharray={l.dash?.join(" ")}
                vectorEffect="non-scaling-stroke"
                opacity={LINE_OPACITY[l.layer]}
              />
            ))}
            {geometry.rects.map((r, i) => (
              <rect
                key={`r${i}`}
                x={r.x} y={r.y} width={r.width} height={r.height} rx={r.rx}
                fill={r.fill ? geometry.color : "none"}
                strokeWidth={LINE_STROKE[r.layer]}
                vectorEffect="non-scaling-stroke"
                opacity={LINE_OPACITY[r.layer]}
              />
            ))}
          </g>
        )}
        {geometry.dots.length > 0 && (
          <g fill={geometry.color} stroke="none">
            {geometry.dots.map((d, i) => (
              <circle key={`d${i}`} cx={d.cx} cy={d.cy} r={d.r} opacity={DOT_OPACITY[d.layer]} />
            ))}
          </g>
        )}
        {aux && (
          <g
            fill="none"
            stroke="var(--accent)"
            strokeWidth={1}
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
            opacity={0.55}
          >
            <line x1={geometry.widthMm / 2} y1="0" x2={geometry.widthMm / 2} y2={geometry.heightMm} />
            <line x1="0" y1={geometry.heightMm / 2} x2={geometry.widthMm} y2={geometry.heightMm / 2} />
            {bounds && (
              <rect
                x={bounds.left}
                y={bounds.top}
                width={geometry.widthMm - bounds.left - bounds.right}
                height={geometry.heightMm - bounds.top - bounds.bottom}
              />
            )}
          </g>
        )}
      </svg>
    </div>
  );
}
