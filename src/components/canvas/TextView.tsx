import { useId } from "react";
import type { TextAnnotation } from "../../lib/annotationTypes";
import { layoutText, PT_TO_MM, TEXT_PADDING_MM } from "../../lib/textLayout";
import { resolveLineAlign, resolveParagraphDir, resolveTextDir, splitParagraphs } from "../../lib/bidi";
import { PX_PER_MM } from "../../lib/paper";
import { textFontFamily } from "../../lib/textFonts";

/** Vector text box: shared by the canvas and (mirrored in pdf-lib) the export. */
export function TextView({ annotation }: { annotation: TextAnnotation }) {
  const layout = layoutText(annotation);
  const cx = annotation.xMm + annotation.widthMm / 2;
  const cy = annotation.yMm + annotation.heightMm / 2;
  const widthPx = annotation.widthMm * PX_PER_MM;
  const heightPx = annotation.heightMm * PX_PER_MM;
  const fontSizePx = layout.fontSizePt * PT_TO_MM * PX_PER_MM;
  const paddingPx = TEXT_PADDING_MM * PX_PER_MM;
  const frameStroke = annotation.frameType === 0 ? "none" : annotation.frameColor;
  const fill = annotation.boxFillTransparent ? "none" : annotation.boxFillColor;
  const radius = Math.min(3, annotation.widthMm / 4, annotation.heightMm / 4);
  const resolvedDir = resolveTextDir(annotation.dir, annotation.text);
  const paragraphs = splitParagraphs(annotation.text);
  const decoration =
    `${annotation.underline ? "underline " : ""}${annotation.strikeOut ? "line-through" : ""}`.trim() || "none";
  const scriptSize = annotation.script === "normal" ? undefined : "0.72em";
  const scriptAlign = annotation.script === "sub" ? "sub" : annotation.script === "super" ? "super" : undefined;
  const rawId = useId();
  const clipId = `text-clip-${annotation.id.replace(/[^a-zA-Z0-9_-]/g, "") || rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <g transform={`rotate(${annotation.rotation} ${cx} ${cy})`} opacity={annotation.opacity}>
      <defs>
        <clipPath id={clipId}>
          <rect
            x={0}
            y={0}
            width={widthPx}
            height={heightPx}
            rx={annotation.frameType === 2 ? radius * PX_PER_MM : 0}
          />
        </clipPath>
      </defs>
      {annotation.frameType === 3 && (
        <rect
          x={annotation.xMm + 1.3}
          y={annotation.yMm + 1.3}
          width={annotation.widthMm}
          height={annotation.heightMm}
          rx={radius}
          fill="#14161b"
          opacity={0.18}
        />
      )}
      <rect
        x={annotation.xMm}
        y={annotation.yMm}
        width={annotation.widthMm}
        height={annotation.heightMm}
        rx={annotation.frameType === 2 ? radius : 0}
        fill={fill}
        stroke={frameStroke}
        strokeWidth={annotation.frameType === 0 ? 0 : annotation.lineWidthMm}
      />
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
              // XHTML namespace keeps XMLSerializer output valid inside SVG foreignObject.
              {...({ xmlns: "http://www.w3.org/1999/xhtml" } as Record<string, unknown>)}
              style={{
                width: `${widthPx}px`,
                height: `${heightPx}px`,
                boxSizing: "border-box",
                padding: `${paddingPx}px`,
                overflow: "hidden",
                color: annotation.textColor,
                fontFamily: textFontFamily(annotation.fontFamily),
                fontSize: `${fontSizePx}px`,
                fontWeight: annotation.bold ? 700 : 400,
                fontStyle: annotation.italic ? "italic" : "normal",
                lineHeight: 1.25,
                textAlign: annotation.align,
                direction: resolvedDir,
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                wordBreak: "break-word",
                textDecoration: decoration,
                pointerEvents: "none",
                userSelect: "none",
              }}
            >
              {paragraphs.map((paragraph, index) => {
                const dir = resolveParagraphDir(annotation.dir, paragraph);
                return (
                  <div
                    key={index}
                    style={{
                      direction: dir,
                      textAlign: resolveLineAlign(annotation.align, annotation.dir, dir),
                      minHeight: "1.25em",
                    }}
                  >
                    <span style={{ fontSize: scriptSize, verticalAlign: scriptAlign }}>
                      {paragraph || "\u00A0"}
                    </span>
                  </div>
                );
              })}
            </div>
      </foreignObject>
    </g>
  );
}
