import { beforeEach, describe, expect, it } from "vitest";
import type { PenAnnotation, ShapeAnnotation, ShapeType } from "../lib/annotationTypes";
import { annotationBounds } from "../lib/annotationGeometry";
import { useAnnotationStore, applySelectionTransform, selectionForAnnotation } from "./useAnnotationStore";
import { newPage, useDocStore } from "./useDocStore";
import type { DocumentTab } from "../lib/types";

function shape(id: string, x = 10, y = 10, shapeType: ShapeType = "rectangle"): ShapeAnnotation {
  return {
    id,
    type: "shape",
    shapeType,
    start: [x, y],
    end: [x + 20, y + 10],
    points: [],
    strokeColor: "#101114",
    fillColor: null,
    fillTransparent: true,
    lineWidthMm: 0.5,
    lineStyle: "solid",
    opacity: 1,
    arrowHead: 0,
    arrowTail: 0,
    dimensionUnit: "mm",
    dimensionScale: 1,
  };
}

function pen(id: string, y: number): PenAnnotation {
  return {
    id,
    type: "pen",
    points: [[10, y, 0.5], [30, y, 0.5]],
    color: "#101114",
    thicknessMm: 1,
    opacity: 1,
    sensitivity: true,
    smoothed: false,
  };
}

function setup(): DocumentTab {
  const tab: DocumentTab = {
    id: "doc-test",
    title: "Test",
    templateId: "paper-000",
    landscape: false,
    pageCount: 1,
    pages: [newPage("paper-000")],
  };
  useDocStore.setState({ tabs: [tab], activeId: tab.id, page: 1, history: {}, lastError: null });
  useAnnotationStore.setState({ selection: [], clipboard: [] });
  return tab;
}

function annotations() {
  const state = useDocStore.getState();
  const tab = state.tabs.find((item) => item.id === state.activeId);
  return tab?.pages[state.page - 1].annotations ?? [];
}

function startOf(id: string): [number, number] {
  const annotation = annotations().find((item) => item.id === id);
  return annotation?.type === "shape" ? annotation.start : [-1, -1];
}

describe("annotation store", () => {
  beforeEach(() => setup());

  it("adds annotations and selects the new one", () => {
    useAnnotationStore.getState().add(shape("a1"));
    expect(annotations()).toHaveLength(1);
    expect(useAnnotationStore.getState().selection).toEqual(["a1"]);
  });

  it("writes an explicit tab/page commit instead of the newly active tab", () => {
    const first = setup();
    const second: DocumentTab = { ...first, id: "doc-other", title: "Other", pages: [newPage("paper-000")] };
    useDocStore.setState({ tabs: [first, second], activeId: second.id, page: 1 });
    const mark = pen("pen-target", 20);
    const target = () => useDocStore.getState().tabs.find((tab) => tab.id === first.id)?.pages[0].annotations ?? [];
    const other = () => useDocStore.getState().tabs.find((tab) => tab.id === second.id)?.pages[0].annotations ?? [];

    useAnnotationStore.getState().addAt(first.id, 0, mark);
    expect(target().map((annotation) => annotation.id)).toEqual(["pen-target"]);
    expect(other()).toEqual([]);

    useAnnotationStore.getState().updateAt(first.id, 0, [mark.id], { opacity: 0.4 });
    expect(target()[0]).toMatchObject({ opacity: 0.4 });
    expect(other()).toEqual([]);

    // The tab/page was closed while the editor was open: a safe no-op, never a
    // write to whichever tab is active now.
    expect(() => useAnnotationStore.getState().updateAt("closed-tab", 0, [mark.id], { opacity: 0.2 })).not.toThrow();
    expect(() => useAnnotationStore.getState().addAt("closed-tab", 0, pen("late", 30))).not.toThrow();
  });

  it("translates every selected annotation", () => {
    useAnnotationStore.getState().add(shape("a1", 10, 10));
    useAnnotationStore.getState().add(shape("a2", 40, 40));
    useAnnotationStore.getState().select(["a1", "a2"]);
    useAnnotationStore.getState().nudge(2, -3);
    const [first, second] = annotations();
    expect(first.type === "shape" && first.start).toEqual([12, 7]);
    expect(second.type === "shape" && second.start).toEqual([42, 37]);
  });

  it("aligns and distributes a mixed selection", () => {
    useAnnotationStore.getState().addMany([shape("a1", 10, 10), shape("a2", 40, 30), shape("a3", 90, 60)]);
    useAnnotationStore.getState().select(["a1", "a2", "a3"]);
    useAnnotationStore.getState().align("left");
    const boxes = annotations().map((annotation) => annotationBounds(annotation));
    expect(new Set(boxes.map((box) => Number(box.x.toFixed(2)))).size).toBe(1);

    useAnnotationStore.getState().align("top");
    const tops = annotations().map((annotation) => annotationBounds(annotation).y);
    expect(new Set(tops.map((top) => Number(top.toFixed(2)))).size).toBe(1);

    useAnnotationStore.getState().select(["a1", "a2", "a3"]);
    useAnnotationStore.getState().distribute("x");
    const ordered = annotations()
      .map((annotation) => annotationBounds(annotation))
      .sort((a, b) => a.x - b.x);
    const gap1 = ordered[1].x - (ordered[0].x + ordered[0].width);
    const gap2 = ordered[2].x - (ordered[1].x + ordered[1].width);
    expect(gap1).toBeCloseTo(gap2, 1);
  });

  it("groups, moves as a group, and ungroups", () => {
    useAnnotationStore.getState().addMany([shape("a1", 10, 10), shape("a2", 40, 40)]);
    useAnnotationStore.getState().select(["a1", "a2"]);
    useAnnotationStore.getState().groupSelection();
    const groupId = annotations()[0].groupId;
    expect(groupId).toBeTruthy();
    expect(annotations()[1].groupId).toBe(groupId);

    useAnnotationStore.getState().ungroupSelection();
    expect(annotations().every((annotation) => !annotation.groupId)).toBe(true);
  });

  it("undoes and redoes annotation changes per tab", () => {
    const store = useAnnotationStore.getState();
    store.add(shape("a1"));
    expect(annotations()).toHaveLength(1);
    useDocStore.getState().undo();
    expect(annotations()).toHaveLength(0);
    useDocStore.getState().redo();
    expect(annotations()).toHaveLength(1);
  });

  it("scratch-out removes only annotations under the gesture box", () => {
    useAnnotationStore.getState().addMany([shape("near", 10, 10), shape("far", 120, 180)]);
    useAnnotationStore.getState().scratchOut({ x: 8, y: 8, width: 8, height: 8 });
    expect(annotations().map((annotation) => annotation.id)).toEqual(["far"]);
  });

  it("split-erases ink and keeps the untouched runs", () => {
    const points = Array.from({ length: 17 }, (_, index) => [10 + index * 2.5, 10, 0.5] as [number, number, number]);
    useAnnotationStore.getState().add({
      id: "ink",
      type: "pen",
      points,
      color: "#101114",
      thicknessMm: 1,
      opacity: 1,
      sensitivity: true,
      smoothed: false,
    });
    useAnnotationStore.getState().eraseAt([30, 10], true, 3);
    const runs = annotations();
    expect(runs.length).toBe(2);
    expect(runs.every((annotation) => annotation.type === "pen")).toBe(true);
  });

  it("removes an annotation on an explicit page in one undo step", () => {
    const first = setup();
    useAnnotationStore.getState().addAt(first.id, 0, pen("empty-target", 20));
    expect(annotations()).toHaveLength(1);

    useAnnotationStore.getState().removeAt(first.id, 0, ["empty-target"]);
    expect(annotations()).toHaveLength(0);
    useDocStore.getState().undo();
    expect(annotations().map((annotation) => annotation.id)).toEqual(["empty-target"]);
  });

  it("records one history entry for a whole erase gesture", () => {
    useAnnotationStore.getState().addMany([pen("ink-1", 10), pen("ink-2", 20)]);
    useAnnotationStore.getState().eraseAt([20, 10], false, 3, true);
    useAnnotationStore.getState().eraseAt([20, 20], false, 3, false);
    expect(annotations()).toHaveLength(0);

    useDocStore.getState().undo();
    expect(annotations().map((annotation) => annotation.id)).toEqual(["ink-1", "ink-2"]);
  });

  it("records one history entry for a whole slider drag", () => {
    useAnnotationStore.getState().add(shape("a1"));
    useAnnotationStore.getState().select(["a1"]);
    const update = useAnnotationStore.getState().update;

    // The first change of a drag opens the undo step; the rest ride along.
    update(["a1"], { opacity: 0.9 }, true);
    update(["a1"], { opacity: 0.8 }, false);
    update(["a1"], { opacity: 0.7 }, false);
    expect(annotations()[0].opacity).toBe(0.7);

    useDocStore.getState().undo();
    expect(annotations()[0].opacity).toBe(1);
  });

  it("selects only the clicked annotation when it has no group", () => {
    useAnnotationStore.getState().addMany([shape("a1", 10, 10), shape("a2", 40, 10), shape("a3", 70, 10)]);
    const hit = annotations()[0];
    const ids = selectionForAnnotation(annotations(), hit);
    useAnnotationStore.getState().select(ids);
    expect(ids).toEqual(["a1"]);
    expect(useAnnotationStore.getState().selection).toHaveLength(1);
    expect(useAnnotationStore.getState().selection).not.toContain("a2");
  });

  it("gives duplicated groups a fresh group id", () => {
    useAnnotationStore.getState().addMany([shape("a1"), shape("a2")]);
    useAnnotationStore.getState().select(["a1", "a2"]);
    useAnnotationStore.getState().groupSelection();
    useAnnotationStore.getState().duplicateSelection();

    const all = annotations();
    expect(all).toHaveLength(4);
    const original = all[0].groupId;
    const copies = all.slice(2);
    expect(original).toBeTruthy();
    expect(copies[0].groupId).toBeTruthy();
    expect(copies[0].groupId).toBe(copies[1].groupId);
    expect(copies[0].groupId).not.toBe(original);
  });

  it("transforms only selected unlocked annotations", () => {
    useAnnotationStore.getState().addMany([
      shape("a1", 10, 10),
      { ...shape("a2", 40, 40), locked: true },
      shape("a3", 70, 70),
    ]);
    useAnnotationStore.getState().select(["a1", "a2"]);

    applySelectionTransform("translate", { dx: 5, dy: 7 });
    expect(startOf("a1")).toEqual([15, 17]);
    expect(startOf("a2")).toEqual([40, 40]);
    expect(startOf("a3")).toEqual([70, 70]);

    applySelectionTransform("rotate", { origin: [0, 0], degrees: 90 });
    expect(startOf("a1")).not.toEqual([15, 17]);
    expect(startOf("a2")).toEqual([40, 40]);
    expect(startOf("a3")).toEqual([70, 70]);

    applySelectionTransform("flip", { origin: [0, 0], axis: "h" });
    const [flippedX, flippedY] = startOf("a1");
    expect(flippedX).toBeCloseTo(17);
    expect(flippedY).toBeCloseTo(15);
    expect(startOf("a2")).toEqual([40, 40]);
    expect(startOf("a3")).toEqual([70, 70]);

    useAnnotationStore.getState().transform((annotation) => ({ ...annotation, opacity: 0.5 }));
    const [first, second, third] = annotations();
    expect(first.opacity).toBe(0.5);
    expect(second.opacity).toBe(1);
    expect(third.opacity).toBe(1);
  });

  it("ignores style updates on locked annotations but still unlocks them", () => {
    useAnnotationStore.getState().addMany([shape("a1"), { ...shape("a2"), locked: true }]);
    useAnnotationStore.getState().update(["a1", "a2"], { opacity: 0.5 });
    expect(annotations().find((annotation) => annotation.id === "a1")?.opacity).toBe(0.5);
    expect(annotations().find((annotation) => annotation.id === "a2")?.opacity).toBe(1);

    useAnnotationStore.getState().update(["a2"], { locked: false });
    useAnnotationStore.getState().update(["a2"], { opacity: 0.5 });
    expect(annotations().find((annotation) => annotation.id === "a2")?.opacity).toBe(0.5);
  });

  it("keeps locked annotations through nudge, align, z-order and delete", () => {
    useAnnotationStore.getState().addMany([
      shape("a1", 10, 10),
      { ...shape("a2", 40, 40), locked: true },
      shape("a3", 70, 70),
    ]);
    useAnnotationStore.getState().select(["a1", "a2", "a3"]);

    useAnnotationStore.getState().nudge(2, 3);
    expect(startOf("a2")).toEqual([40, 40]);

    useAnnotationStore.getState().align("left");
    expect(startOf("a2")).toEqual([40, 40]);

    useAnnotationStore.getState().bringToFront();
    expect(annotations().map((annotation) => annotation.id)).toEqual(["a2", "a1", "a3"]);

    useAnnotationStore.getState().sendToBack();
    expect(annotations().map((annotation) => annotation.id)).toEqual(["a1", "a3", "a2"]);

    useAnnotationStore.getState().deleteSelection();
    expect(annotations().map((annotation) => annotation.id)).toEqual(["a2"]);
    expect(useAnnotationStore.getState().selection).toEqual(["a2"]);
  });
});
