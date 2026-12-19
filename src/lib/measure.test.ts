import { beforeEach, describe, expect, it } from "vitest";
import {
  angleArcPath,
  angleAt,
  angleBisectorPoint,
  buildMeasureAnnotations,
  calibrateDenominator,
  customScaleLabel,
  distanceStats,
  formatArea,
  formatLength,
  perpendicularLabelPoint,
  polygonArea,
  polygonCentroid,
  polylineLength,
  segmentMidpoint,
  type MeasureMode,
} from "./measure";
import { formatDimension } from "./annotationGeometry";
import { measureSummary } from "../components/canvas/MeasureOverlay";
import { useAnnotationStore } from "../stores/useAnnotationStore";
import { newPage, useDocStore } from "../stores/useDocStore";
import type { DocumentTab } from "./types";
import type { Pt } from "./annotationTypes";

describe("measurement maths", () => {
  it("measures distance, angle and components", () => {
    const stats = distanceStats([0, 0], [30, 40]);
    expect(stats.distance).toBeCloseTo(50);
    expect(stats.dx).toBe(30);
    expect(stats.dy).toBe(40);
    expect(stats.angle).toBeCloseTo(53.13, 1);
  });

  it("formats lengths through the page scale and unit", () => {
    expect(formatLength(50, 1, "mm")).toBe("50 mm");
    expect(formatLength(50, 10, "cm")).toBe("50 cm");
    expect(formatLength(25.4, 1, "in")).toBe("1 in");
    expect(formatLength(70, 100, "mm")).toBe("7000 mm");
    expect(formatLength(10, 100, "mm")).toBe("1000 mm");
    expect(formatLength(50, 1, "cm")).toBe("5 cm");
  });

  it("formats areas through the squared scale", () => {
    expect(formatArea(1000, 1, "cm")).toBe("10 cm²");
    expect(formatArea(100, 10, "m")).toBe("0.01 m²");
  });

  it("measures polyline length and shoelace area", () => {
    expect(polylineLength([[0, 0], [3, 4], [3, 10]])).toBeCloseTo(11);
    expect(polygonArea([[0, 0], [10, 0], [10, 10], [0, 10]])).toBeCloseTo(100);
    expect(polygonArea([[0, 0], [1, 1]])).toBe(0);
  });

  it("measures the angle at a vertex", () => {
    expect(angleAt([1, 0], [0, 0], [0, 1])).toBeCloseTo(90);
    expect(angleAt([1, 0], [0, 0], [-1, 0])).toBeCloseTo(180);
    expect(angleAt([0, 0], [0, 0], [1, 0])).toBe(0);
  });

  it("calibrates a scale denominator and labels it", () => {
    expect(calibrateDenominator(50, 500, "mm")).toBeCloseTo(10);
    expect(calibrateDenominator(50, 5, "m")).toBeCloseTo(100);
    expect(calibrateDenominator(0, 5, "mm")).toBeNull();
    expect(calibrateDenominator(50, 0, "mm")).toBeNull();
    expect(customScaleLabel(12.5)).toBe("1:12.5");
  });

  it("finds area-weighted centroids and falls back on degenerate polygons", () => {
    const rectangle: Pt[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    expect(polygonCentroid(rectangle)).toEqual([5, 5]);
    const triangle: Pt[] = [[0, 0], [6, 0], [0, 6]];
    const centroid = polygonCentroid(triangle);
    expect(centroid[0]).toBeCloseTo(2);
    expect(centroid[1]).toBeCloseTo(2);
    const lShape: Pt[] = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]];
    const l = polygonCentroid(lShape);
    expect(l[0]).toBeCloseTo(9.5 / 7);
    expect(l[1]).toBeCloseTo(9.5 / 7);
    expect(polygonCentroid([[0, 0], [5, 0], [10, 0]])).toEqual([5, 0]);
  });

  it("offsets segment labels and keeps angle helpers finite", () => {
    expect(segmentMidpoint([0, 0], [10, 4])).toEqual([5, 2]);
    const label = perpendicularLabelPoint([0, 0], [10, 0], 5);
    expect(label[0]).toBeCloseTo(5);
    expect(label[1]).toBeCloseTo(-5);
    expect(perpendicularLabelPoint([2, 3], [2, 3], 5)).toEqual([2, 3]);

    const right = angleBisectorPoint([10, 0], [0, 0], [0, 10], 10);
    expect(right[0]).toBeCloseTo(10 / Math.SQRT2);
    expect(right[1]).toBeCloseTo(10 / Math.SQRT2);
    const acute = angleBisectorPoint([10, 0], [0, 0], [5, 5 * Math.sqrt(3)], 6);
    expect(acute[0]).toBeCloseTo(6 * Math.cos(Math.PI / 6));
    expect(acute[1]).toBeCloseTo(6 * Math.sin(Math.PI / 6));
    for (const point of [
      angleBisectorPoint([10, 0], [0, 0], [-10, 0], 7),
      angleBisectorPoint([0, 0], [0, 0], [10, 0], 7),
      angleBisectorPoint([0, 0], [0, 0], [0, 0], 7),
      angleBisectorPoint([10, 0], [0, 0], [10, 0], 7),
    ]) {
      expect(Number.isFinite(point[0])).toBe(true);
      expect(Number.isFinite(point[1])).toBe(true);
    }

    const arc = angleArcPath([10, 0], [0, 0], [0, 10], 5);
    expect(arc).toContain("A 5 5 0 0 1");
    expect(arc).not.toContain("NaN");
    expect(angleArcPath([10, 0], [0, 0], [-10, 0], 5)).toContain("A 5 5 0 0");
    expect(angleArcPath([10, 0], [0, 0], [-10, 0], 5)).not.toContain("NaN");
    expect(angleArcPath([0, 0], [0, 0], [10, 0], 5)).toBe("");
    expect(angleArcPath([10, 0], [0, 0], [0, 10], 0)).toBe("");
  });

  it("formats committed dimensions with the live formatter", () => {
    expect(formatDimension(500, "cm")).toBe(formatLength(500, 1, "cm"));
    expect(formatDimension(500, "cm")).toBe(formatLength(50, 10, "cm"));
  });
});

describe("measurement commit", () => {
  function setup(): DocumentTab {
    const tab: DocumentTab = {
      id: "doc-measure",
      title: "Measure",
      templateId: "paper-000",
      landscape: false,
      pageCount: 1,
      pages: [newPage("paper-000")],
    };
    useDocStore.setState({ tabs: [tab], activeId: tab.id, page: 1, history: {}, lastError: null });
    useAnnotationStore.setState({ selection: [], clipboard: [] });
    return tab;
  }

  function pageAnnotations() {
    const state = useDocStore.getState();
    const tab = state.tabs.find((item) => item.id === state.activeId);
    return tab?.pages[state.page - 1].annotations ?? [];
  }

  beforeEach(() => {
    setup();
  });

  const cases: { mode: MeasureMode; points: Pt[] }[] = [
    { mode: "distance", points: [[0, 0], [30, 40]] },
    { mode: "perimeter", points: [[0, 0], [30, 0], [30, 40]] },
    { mode: "area", points: [[0, 0], [30, 0], [0, 40]] },
    { mode: "angle", points: [[0, 0], [10, 0], [0, 10]] },
  ];

  for (const { mode, points } of cases) {
    it(`commits ${mode} with labels and a single undo step`, () => {
      let counter = 0;
      const annotations = buildMeasureAnnotations(mode, points, {
        scale: 10,
        unit: "cm",
        color: "#0a84ff",
        newId: (prefix) => `${prefix}-${(counter += 1)}`,
      });
      const state = { points, cursor: null, finished: true };
      if (mode === "distance") {
        expect(annotations).toHaveLength(1);
        const shape = annotations[0];
        expect(shape.type).toBe("shape");
        if (shape.type === "shape") {
          expect(shape.shapeType).toBe("dimension");
          expect(shape.dimensionUnit).toBe("cm");
          expect(shape.dimensionScale).toBe(10);
          const committed = formatLength(
            distanceStats(shape.start, shape.end).distance,
            shape.dimensionScale,
            shape.dimensionUnit,
          );
          expect(committed).toBe("50 cm");
          expect(measureSummary(mode, state, 10, "cm")).toBe("50 cm · ΔX 30 cm · ΔY 40 cm · 53.1°");
        }
      } else {
        const groupIds = annotations.map((annotation) => annotation.groupId);
        expect(groupIds.every((id) => typeof id === "string" && id.length > 0)).toBe(true);
        expect(new Set(groupIds).size).toBe(1);
        const texts = annotations.filter((annotation) => annotation.type === "text");
        expect(texts).toHaveLength(1);
        const label = texts[0];
        expect(label.type).toBe("text");
        if (label.type === "text") {
          if (mode === "perimeter") {
            expect(annotations).toHaveLength(2);
            expect(label.text).toBe(`P ${formatLength(polylineLength([...points, points[0]]), 10, "cm")}`);
            expect(measureSummary(mode, state, 10, "cm")).toBe(`3 pts · ${formatLength(polylineLength([...points, points[0]]), 10, "cm")}`);
          } else if (mode === "area") {
            expect(annotations).toHaveLength(2);
            const shape = annotations[0];
            expect(shape.type).toBe("shape");
            if (shape.type === "shape") {
              expect(shape.shapeType).toBe("polygon");
              expect(shape.fillTransparent).toBe(false);
            }
            expect(label.text).toBe(formatArea(polygonArea(points), 10, "cm"));
            expect(measureSummary(mode, state, 10, "cm")).toBe(
              `${label.text} · P ${formatLength(polylineLength([...points, points[0]]), 10, "cm")}`,
            );
            const center: Pt = [label.xMm + label.widthMm / 2, label.yMm + label.heightMm / 2];
            expect(center[0]).toBeCloseTo(10);
            expect(center[1]).toBeCloseTo(40 / 3);
          } else {
            expect(annotations).toHaveLength(3);
            expect(annotations.slice(0, 2).every((item) => item.type === "shape" && item.shapeType === "line")).toBe(true);
            expect(label.text).toBe("90.0°");
            expect(measureSummary(mode, state, 10, "cm")).toBe(label.text);
            const center: Pt = [label.xMm + label.widthMm / 2, label.yMm + label.heightMm / 2];
            expect(center[0]).toBeGreaterThan(0);
            expect(center[1]).toBeGreaterThan(0);
          }
        }
      }

      useAnnotationStore.getState().addMany(annotations);
      expect(pageAnnotations()).toHaveLength(annotations.length);
      useDocStore.getState().undo();
      expect(pageAnnotations()).toHaveLength(0);
    });
  }
});
