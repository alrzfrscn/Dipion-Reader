import type { Pt } from "../../lib/annotationTypes";
import { PX_PER_MM } from "../../lib/paper";
import {
  angleArcPath,
  angleAt,
  angleBisectorPoint,
  distanceStats,
  formatArea,
  formatLength,
  perpendicularLabelPoint,
  polygonArea,
  polygonCentroid,
  polylineLength,
} from "../../lib/measure";
import type { MeasureMode, MeasureUnit } from "../../lib/measure";

export interface MeasureState {
  points: Pt[];
  cursor: Pt | null;
  finished: boolean;
}

/** Live numbers for the viewport readout bar. */
export function measureSummary(
  mode: MeasureMode,
  state: MeasureState,
  scale: number,
  unit: MeasureUnit,
): string | null {
  const points = state.cursor ? [...state.points, state.cursor] : state.points;
  if (mode === "distance") {
    const [a, b] = points;
    if (!a || !b) return null;
    const stats = distanceStats(a, b);
    return `${formatLength(stats.distance, scale, unit)} · ΔX ${formatLength(Math.abs(stats.dx), scale, unit)} · ΔY ${formatLength(
      Math.abs(stats.dy),
      scale,
      unit,
    )} · ${stats.angle.toFixed(1)}°`;
  }
  if (mode === "perimeter") {
    if (points.length < 2) return null;
    const closed = state.finished && state.points.length >= 3 ? [...points, points[0]] : points;
    return `${state.points.length} pts · ${formatLength(polylineLength(closed), scale, unit)}`;
  }
  if (mode === "area") {
    const closed = points.length >= 3 ? points : state.points;
    if (closed.length < 3) return null;
    return `${formatArea(polygonArea(closed), scale, unit)} · P ${formatLength(
      polylineLength([...closed, closed[0]]),
      scale,
      unit,
    )}`;
  }
  const [vertex, first, second] = points;
  if (!vertex || !first || !second) return null;
  return `${angleAt(first, vertex, second).toFixed(1)}°`;
}

const FONT_PX = 11;

function Pill({ at, text, pxMm, strong = false }: { at: Pt; text: string; pxMm: number; strong?: boolean }) {
  const heightPx = 20;
  // Generous estimate so Inter tabular figures never clip at any zoom.
  const widthPx = Math.max(28, text.length * 7 + 18);
  const width = widthPx * pxMm;
  const height = heightPx * pxMm;
  return (
    <g pointerEvents="none">
      <rect
        x={at[0] - width / 2}
        y={at[1] - height / 2}
        width={width}
        height={height}
        rx={height / 2}
        fill="rgba(255,255,255,0.92)"
        stroke="var(--accent)"
        strokeOpacity={strong ? 0.5 : 0.3}
        strokeWidth={pxMm}
      />
      <text
        x={at[0]}
        y={at[1]}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={FONT_PX * pxMm}
        fill="var(--accent)"
        style={{
          fontFamily: "var(--font-sans, 'Inter Variable', Inter, sans-serif)",
          fontWeight: strong ? 700 : 600,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {text}
      </text>
    </g>
  );
}

/** Transient measurement preview; nothing here is persisted until Commit. */
export function MeasureOverlay({
  mode,
  state,
  scale,
  unit,
  zoom,
}: {
  mode: MeasureMode;
  state: MeasureState;
  scale: number;
  unit: MeasureUnit;
  zoom: number;
}) {
  const pxMm = 1 / (PX_PER_MM * Math.max(0.1, zoom));
  const strokeW = 1.5 * pxMm;
  const arcW = 1.25 * pxMm;
  const dash = `${4 * pxMm} ${3 * pxMm}`;
  const accent = "var(--accent)";
  const paper = "var(--paper)";
  const points = state.cursor ? [...state.points, state.cursor] : state.points;
  const solid = state.finished;
  const closeToStart =
    (mode === "perimeter" || mode === "area") &&
    !state.finished &&
    state.cursor !== null &&
    state.points.length >= 3 &&
    Math.hypot(state.cursor[0] - state.points[0][0], state.cursor[1] - state.points[0][1]) <= 14 * pxMm;

  const ring = (point: Pt, index: number, emphasized = false) => (
    <circle
      key={index}
      cx={point[0]}
      cy={point[1]}
      r={(emphasized ? 4.5 : 3.5) * pxMm}
      fill={paper}
      stroke={accent}
      strokeWidth={strokeW}
    />
  );

  const segmentPills = (segments: [Pt, Pt][], minPx: number, offsetPx: number) =>
    segments.map(([a, b], index) => {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length / pxMm < minPx) return null;
      return (
        <Pill
          key={`segment-${index}`}
          at={perpendicularLabelPoint(a, b, offsetPx * pxMm)}
          text={formatLength(length, scale, unit)}
          pxMm={pxMm}
        />
      );
    });

  if (mode === "distance") {
    const [a, b] = points;
    const screenLength = a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) / pxMm : 0;
    const showPill = a && b && screenLength >= 24;
    const labelAt = showPill ? perpendicularLabelPoint(a, b, 15 * pxMm) : null;
    return (
      <g data-measure-overlay className="measure-overlay" pointerEvents="none">
        {a && b && (
          <line
            x1={a[0]}
            y1={a[1]}
            x2={b[0]}
            y2={b[1]}
            stroke={accent}
            strokeWidth={strokeW}
            strokeLinecap="round"
            strokeDasharray={solid ? undefined : dash}
          />
        )}
        {points.map((point, index) => ring(point, index))}
        {labelAt && <Pill at={labelAt} text={formatLength(distanceStats(a, b).distance, scale, unit)} pxMm={pxMm} />}
      </g>
    );
  }

  if (mode === "perimeter") {
    const closed = solid && state.points.length >= 3;
    const outline = closed ? [...state.points, state.points[0]] : state.points;
    const cursor = state.cursor;
    const last = state.points[state.points.length - 1];
    const segments: [Pt, Pt][] = [];
    for (let index = 1; index < points.length; index += 1) {
      segments.push([points[index - 1], points[index]]);
    }
    if (closed) segments.push([state.points[state.points.length - 1], state.points[0]]);
    const total = closed ? polylineLength([...state.points, state.points[0]]) : polylineLength(points);
    let totalAt: Pt | null = null;
    if (points.length >= 2) {
      const a = points[points.length - 2];
      const b = points[points.length - 1];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const length = Math.hypot(dx, dy) || 1;
      let nx = -dy / length;
      let ny = dx / length;
      if (ny > 0) {
        nx = -nx;
        ny = -ny;
      }
      // Anchor near the last point so the total never hides the last segment pill.
      totalAt = [b[0] + nx * 26 * pxMm, b[1] + ny * 26 * pxMm];
    }
    return (
      <g data-measure-overlay className="measure-overlay" pointerEvents="none">
        {outline.length >= 2 && (
          <polyline
            points={outline.map((point) => point.join(",")).join(" ")}
            fill="none"
            stroke={accent}
            strokeWidth={strokeW}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {cursor && last && !solid && (
          <line
            x1={last[0]}
            y1={last[1]}
            x2={cursor[0]}
            y2={cursor[1]}
            stroke={accent}
            strokeWidth={strokeW}
            strokeLinecap="round"
            strokeDasharray={dash}
          />
        )}
        {segmentPills(segments, 52, 10)}
        {state.points.map((point, index) => {
          const close = closeToStart && index === 0;
          return (
            <g key={index}>
              {close && (
                <circle
                  cx={point[0]}
                  cy={point[1]}
                  r={8 * pxMm}
                  fill="none"
                  stroke={accent}
                  strokeOpacity={0.35}
                  strokeWidth={strokeW}
                />
              )}
              {ring(point, index, index === 0)}
            </g>
          );
        })}
        {totalAt && <Pill at={totalAt} text={`P ${formatLength(total, scale, unit)}`} pxMm={pxMm} strong />}
      </g>
    );
  }

  if (mode === "area") {
    const closed = points.length >= 3 ? points : state.points;
    const polygon = closed.length >= 3 ? closed : [];
    const segments: [Pt, Pt][] = [];
    if (polygon.length >= 3) {
      for (let index = 0; index < polygon.length; index += 1) {
        segments.push([polygon[index], polygon[(index + 1) % polygon.length]]);
      }
    }
    return (
      <g data-measure-overlay className="measure-overlay" pointerEvents="none">
        {polygon.length >= 3 && (
          <polygon
            points={polygon.map((point) => point.join(",")).join(" ")}
            fill="var(--accent-soft)"
            stroke={accent}
            strokeWidth={strokeW}
            strokeLinejoin="round"
            strokeDasharray={solid ? undefined : dash}
          />
        )}
        {polygon.length >= 3 && segmentPills(segments, 60, 10)}
        {state.points.map((point, index) => {
          const close = closeToStart && index === 0;
          return (
            <g key={index}>
              {close && (
                <circle
                  cx={point[0]}
                  cy={point[1]}
                  r={8 * pxMm}
                  fill="none"
                  stroke={accent}
                  strokeOpacity={0.35}
                  strokeWidth={strokeW}
                />
              )}
              {ring(point, index, index === 0)}
            </g>
          );
        })}
        {polygon.length >= 3 && (
          <Pill
            at={polygonCentroid(polygon)}
            text={formatArea(polygonArea(polygon), scale, unit)}
            pxMm={pxMm}
            strong
          />
        )}
      </g>
    );
  }

  const vertex = state.points[0];
  const first = state.points[1];
  const second = state.points[2] ?? state.cursor;
  const showArms = Boolean(vertex && first && second);
  const firstArm = vertex && first ? Math.hypot(first[0] - vertex[0], first[1] - vertex[1]) : 0;
  const secondArm = vertex && second ? Math.hypot(second[0] - vertex[0], second[1] - vertex[1]) : 0;
  const shorterArm = Math.min(firstArm, secondArm);
  const arcRadius = Math.min(34 * pxMm, shorterArm * 0.45);
  const arc = showArms && arcRadius > 0 ? angleArcPath(first, vertex, second, arcRadius) : "";
  const degrees = showArms ? angleAt(first, vertex, second) : 0;
  const labelAt = showArms ? angleBisectorPoint(first, vertex, second, arcRadius + 14 * pxMm) : null;
  return (
    <g data-measure-overlay className="measure-overlay" pointerEvents="none">
      {vertex && first && (
        <line
          x1={vertex[0]}
          y1={vertex[1]}
          x2={first[0]}
          y2={first[1]}
          stroke={accent}
          strokeWidth={strokeW}
          strokeLinecap="round"
        />
      )}
      {vertex && second && (
        <line
          x1={vertex[0]}
          y1={vertex[1]}
          x2={second[0]}
          y2={second[1]}
          stroke={accent}
          strokeWidth={strokeW}
          strokeLinecap="round"
          strokeDasharray={solid ? undefined : dash}
        />
      )}
      {arc && <path d={arc} fill="none" stroke={accent} strokeWidth={arcW} strokeLinecap="round" />}
      {state.points.map((point, index) => ring(point, index, index === 0))}
      {labelAt && <Pill at={labelAt} text={`${degrees.toFixed(1)}°`} pxMm={pxMm} />}
    </g>
  );
}
