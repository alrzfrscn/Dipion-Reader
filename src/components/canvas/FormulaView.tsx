import { useEffect, useId, useState } from "react";
import type { FormulaAnnotation } from "../../lib/annotationTypes";
import { DEFAULT_FILL_COLOR, DEFAULT_INK_COLOR, safeHexColor } from "../../lib/annotationSanitize";
import { getFormulaHtml, latexToHtml } from "../../lib/formula";
import { PX_PER_MM } from "../../lib/paper";
import { PT_TO_MM } from "../../lib/textLayout";

/** KaTeX rendered as XHTML inside a CSS-pixel foreignObject, mirroring TextView. */
export function FormulaView({ annotation }: { annotation: FormulaAnnotation }) {
  const displayMode = annotation.displayMode !== false;
  const [html, setHtml] = useState(() => getFormulaHtml(annotation.latex, displayMode, "html") ?? "");

  useEffect(() => {
    const cached = getFormulaHtml(annotation.latex, displayMode, "html");
    if (cached !== null) {
      setHtml(cached);
      return;
    }
    let alive = true;
    void latexToHtml(annotation.latex, displayMode).then((markup) => {
      if (alive) setHtml(markup);
    });
    return () => {
      alive = false;
    };
  }, [annotation.latex, displayMode]);

  const rawId = useId();
  const clipId = `formula-clip-${annotation.id.replace(/[^a-zA-Z0-9_-]/g, "") || rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const cx = annotation.xMm + annotation.widthMm / 2;
  const cy = annotation.yMm + annotation.heightMm / 2;
  const widthPx = annotation.widthMm * PX_PER_MM;
  const heightPx = annotation.heightMm * PX_PER_MM;
  const fontSizePx = annotation.fontSizePt * PT_TO_MM * PX_PER_MM;
  const color = safeHexColor(annotation.color, DEFAULT_INK_COLOR);
  const fill = safeHexColor(annotation.fillColor, DEFAULT_FILL_COLOR);
  // Snapshot export serialises the layer into an isolated SVG data URL where
  // KaTeX's CSS fonts cannot load, so the same render also carries native MathML.
  const mathml = html ? (getFormulaHtml(annotation.latex, displayMode, "mathml") ?? "") : "";

  return (
    <g transform={`rotate(${annotation.rotation} ${cx} ${cy})`} opacity={annotation.opacity}>
      <defs>
        <clipPath id={clipId}>
          <rect x={0} y={0} width={widthPx} height={heightPx} />
        </clipPath>
      </defs>
      {!annotation.fillTransparent && (
        <rect
          x={annotation.xMm}
          y={annotation.yMm}
          width={annotation.widthMm}
          height={annotation.heightMm}
          fill={fill}
        />
      )}
      <foreignObject
        x={0}
        y={0}
        width={widthPx}
        height={heightPx}
        transform={`translate(${annotation.xMm} ${annotation.yMm}) scale(${1 / PX_PER_MM})`}
        clipPath={`url(#${clipId})`}
        style={{ overflow: "hidden", pointerEvents: "none" }}
      >
        <div
          className="formula-render"
          data-formula-latex={annotation.latex}
          data-formula-display={displayMode ? "1" : "0"}
          data-formula-mathml={mathml}
          style={{
            width: `${widthPx}px`,
            height: `${heightPx}px`,
            boxSizing: "border-box",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
            whiteSpace: "nowrap",
            color,
            fontSize: `${fontSizePx}px`,
            lineHeight: 1.15,
            pointerEvents: "none",
            userSelect: "none",
          }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </foreignObject>
    </g>
  );
}
