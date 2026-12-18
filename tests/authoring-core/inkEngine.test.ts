import { describe, expect, it } from 'vitest';
import {
  appendPoints,
  createStroke,
  finalizeStroke,
  strokeBounds,
  type InkPoint,
  type InkStroke,
} from '../../src/authoring-core/ink/inkEngine';

function p(x: number, y: number, t: number, pressure = 0.5): InkPoint {
  return { x, y, t, pressure };
}

describe('inkEngine', () => {
  it('creates a stroke and appends only coalesced points (predicted are separated)', () => {
    const base = createStroke({
      id: 's1',
      tool: 'pen',
      color: '#111827',
      width: 2,
      points: [p(0, 0, 0)],
    });

    const coalesced = [p(1, 0.1, 10), p(2, -0.1, 20)];
    const predicted = [p(3, 0.2, 30), p(4, 0, 40)];

    const appended = appendPoints(base, coalesced, predicted);

    expect(appended.id).toBe('s1');
    expect(appended.tool).toBe('pen');
    expect(appended.color).toBe('#111827');
    expect(appended.width).toBe(2);
    expect(appended.points).toEqual([p(0, 0, 0), p(1, 0.1, 10), p(2, -0.1, 20)]);
    // Predicted points must not be committed.
    expect(appended.points).toHaveLength(3);
    expect(appended.points.some((point) => point.t === 30 || point.t === 40)).toBe(false);

    // Original stroke is not mutated.
    expect(base.points).toEqual([p(0, 0, 0)]);
  });

  it('finalizeStroke simplifies noisy points but keeps endpoints and is deterministic', () => {
    const noisy: InkPoint[] = [
      p(0, 0, 0),
      p(1, 0.2, 1),
      p(2, -0.2, 2),
      p(3, 0.15, 3),
      p(4, -0.15, 4),
      p(5, 0.2, 5),
      p(6, -0.1, 6),
      p(7, 0.1, 7),
      p(8, -0.2, 8),
      p(9, 0.05, 9),
      p(10, 0, 10),
    ];

    const stroke = createStroke({
      id: 's2',
      tool: 'pen',
      points: noisy,
    });

    const finalizedA = finalizeStroke(stroke, { epsilon: 0.5 });
    const finalizedB = finalizeStroke(stroke, { epsilon: 0.5 });

    expect(finalizedA.points.length).toBeLessThan(noisy.length);
    expect(finalizedA.points[0]).toEqual(noisy[0]);
    expect(finalizedA.points[finalizedA.points.length - 1]).toEqual(noisy[noisy.length - 1]);

    // Deterministic: same input/options produce identical output.
    expect(finalizedA).toEqual(finalizedB);

    // Finalized stroke preserves metadata.
    expect(finalizedA.id).toBe('s2');
    expect(finalizedA.tool).toBe('pen');
  });

  it('computes bounds correctly for points and finalized strokes', () => {
    const points: InkPoint[] = [
      p(-10, 5, 0),
      p(2, -3, 1),
      p(7, 9, 2),
      p(1, 4, 3),
    ];

    expect(strokeBounds(points)).toEqual({
      minX: -10,
      minY: -3,
      maxX: 7,
      maxY: 9,
      width: 17,
      height: 12,
    });

    const stroke: InkStroke = createStroke({
      id: 's3',
      tool: 'highlighter',
      color: '#ff0',
      width: 8,
      points,
    });

    const finalized = finalizeStroke(stroke, { epsilon: 100 });
    // Aggressive epsilon collapses to endpoints but bounds reflect the kept points.
    expect(finalized.points).toEqual([points[0], points[points.length - 1]]);
    expect(finalized.bounds).toEqual({
      minX: -10,
      minY: 4,
      maxX: 1,
      maxY: 5,
      width: 11,
      height: 1,
    });
  });

  it('handles empty and small strokes safely', () => {
    const empty = createStroke({ id: 'empty', tool: 'pen' });
    expect(empty.points).toEqual([]);
    expect(strokeBounds([])).toBeNull();

    const finalizedEmpty = finalizeStroke(empty);
    expect(finalizedEmpty.points).toEqual([]);
    expect(finalizedEmpty.bounds).toBeNull();

    const single = createStroke({ id: 'one', tool: 'pen', points: [p(3, 4, 1)] });
    const finalizedSingle = finalizeStroke(single);
    expect(finalizedSingle.points).toEqual([p(3, 4, 1)]);
    expect(finalizedSingle.bounds).toEqual({
      minX: 3,
      minY: 4,
      maxX: 3,
      maxY: 4,
      width: 0,
      height: 0,
    });
  });
});
