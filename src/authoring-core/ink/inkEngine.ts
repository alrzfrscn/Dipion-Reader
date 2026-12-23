export type InkPoint = {
  x: number;
  y: number;
  t: number;
  pressure?: number;
  tiltX?: number;
  tiltY?: number;
};

export type InkTool = 'pen' | 'highlighter';

export type InkPenStyle = 'round' | 'pencil' | 'marker' | 'chisel' | 'fountain';

export type InkStroke = {
  id: string;
  points: InkPoint[];
  color?: string;
  width?: number;
  tool: InkTool;
  style?: InkPenStyle;
  opacity?: number;
  /** Nib angle in radians for chisel/nastaliq strokes. */
  nibAngle?: number;
};

export type InkBounds = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
};

export type CreateStrokeOptions = {
  id: string;
  tool: InkTool;
  color?: string;
  width?: number;
  points?: InkPoint[];
  style?: InkPenStyle;
  opacity?: number;
  nibAngle?: number;
};

export type FinalizeStrokeOptions = {
  /**
   * Ramer-Douglas-Peucker perpendicular-distance tolerance in the same units as
   * point coordinates. Defaults to 0.75 for stable, low-noise simplification.
   */
  epsilon?: number;
};

export type FinalizedStroke = InkStroke & {
  bounds: InkBounds | null;
};

function clonePoint(point: InkPoint): InkPoint {
  return {
    x: point.x,
    y: point.y,
    t: point.t,
    ...(point.pressure !== undefined ? { pressure: point.pressure } : {}),
    ...(point.tiltX !== undefined ? { tiltX: point.tiltX } : {}),
    ...(point.tiltY !== undefined ? { tiltY: point.tiltY } : {}),
  };
}

function clonePoints(points: readonly InkPoint[]): InkPoint[] {
  return points.map(clonePoint);
}

function emptyBounds(): null {
  return null;
}

export function strokeBounds(points: readonly InkPoint[]): InkBounds | null {
  if (points.length === 0) {
    return emptyBounds();
  }

  let minX = points[0].x;
  let minY = points[0].y;
  let maxX = points[0].x;
  let maxY = points[0].y;

  for (let i = 1; i < points.length; i += 1) {
    const point = points[i];
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function createStroke(options: CreateStrokeOptions): InkStroke {
  return {
    id: options.id,
    tool: options.tool,
    points: clonePoints(options.points ?? []),
    ...(options.color !== undefined ? { color: options.color } : {}),
    ...(options.width !== undefined ? { width: options.width } : {}),
    ...(options.style !== undefined ? { style: options.style } : {}),
    ...(options.opacity !== undefined ? { opacity: options.opacity } : {}),
    ...(options.nibAngle !== undefined ? { nibAngle: options.nibAngle } : {}),
  };
}

/**
 * Appends sampled points to a stroke.
 *
 * `coalesced` points are real samples and are committed to the stroke.
 * `predicted` points are speculative future samples from the input pipeline and
 * are intentionally NOT committed, preserving coalesced/predicted separation.
 */
export function appendPoints(
  stroke: InkStroke,
  coalesced: readonly InkPoint[],
  predicted: readonly InkPoint[] = [],
): InkStroke {
  void predicted;

  if (coalesced.length === 0) {
    return {
      ...stroke,
      points: clonePoints(stroke.points),
    };
  }

  return {
    ...stroke,
    points: [...clonePoints(stroke.points), ...clonePoints(coalesced)],
  };
}

function perpendicularDistance(point: InkPoint, start: InkPoint, end: InkPoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;

  if (dx === 0 && dy === 0) {
    return Math.hypot(point.x - start.x, point.y - start.y);
  }

  const areaTwice = Math.abs(dy * point.x - dx * point.y + end.x * start.y - end.y * start.x);
  const segmentLength = Math.hypot(dx, dy);
  return areaTwice / segmentLength;
}

function rdpSimplify(points: readonly InkPoint[], epsilon: number): InkPoint[] {
  if (points.length <= 2) {
    return clonePoints(points);
  }

  // Keep flags make simplification deterministic: when distances tie, the first
  // maximal index found in scan order is used, and endpoint order is preserved.
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;

  const stack: Array<{ start: number; end: number }> = [
    { start: 0, end: points.length - 1 },
  ];

  while (stack.length > 0) {
    const segment = stack.pop();
    if (!segment) {
      continue;
    }
    const { start, end } = segment;

    let maxDistance = -1;
    let index = -1;

    for (let i = start + 1; i < end; i += 1) {
      const distance = perpendicularDistance(points[i], points[start], points[end]);
      if (distance > maxDistance) {
        maxDistance = distance;
        index = i;
      }
    }

    if (index !== -1 && maxDistance > epsilon) {
      keep[index] = true;
      stack.push({ start, end: index });
      stack.push({ start: index, end });
    }
  }

  const simplified: InkPoint[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) {
      simplified.push(clonePoint(points[i]));
    }
  }

  return simplified;
}

export function finalizeStroke(
  stroke: InkStroke,
  options: FinalizeStrokeOptions = {},
): FinalizedStroke {
  const epsilon = options.epsilon ?? 0.75;
  const safeEpsilon = Number.isFinite(epsilon) && epsilon >= 0 ? epsilon : 0.75;
  const points = rdpSimplify(stroke.points, safeEpsilon);

  return {
    ...stroke,
    points,
    bounds: strokeBounds(points),
  };
}
