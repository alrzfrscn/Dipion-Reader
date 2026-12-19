import { describe, expect, it } from "vitest";
import { paperBases, paperInks, paperTemplateFor, paperTemplates } from "./data";
import { PX_PER_MM, clampPan, getWorkspaceInsets, paperGeometry, workspaceSafeArea } from "./paper";

const VIEWPORT = 1600;
const A4_WIDTH_PX = 210 * PX_PER_MM;

describe("workspace insets", () => {
  it("follows the floating chrome on the left", () => {
    expect(getWorkspaceInsets({}).leftInset).toBe(68);
    expect(getWorkspaceInsets({ favoritesOpen: true }).leftInset).toBe(124);
    expect(getWorkspaceInsets({ sidebarOpen: true }).leftInset).toBe(348);
    expect(getWorkspaceInsets({ sidebarOpen: true, favoritesOpen: true }).leftInset).toBe(404);
  });

  it("narrows to the simple page strip beside the favourite dock", () => {
    expect(getWorkspaceInsets({ sidebarOpen: true, pagesCompactMode: true }).leftInset).toBe(184);
    expect(getWorkspaceInsets({ sidebarOpen: true, pagesCompactMode: true, favoritesOpen: true }).leftInset).toBe(240);
    // The strip only exists while the pages drawer is open.
    expect(getWorkspaceInsets({ pagesCompactMode: true }).leftInset).toBe(68);
  });

  it("makes room for a pinned inspector on the right", () => {
    expect(getWorkspaceInsets({}).rightInset).toBe(76);
    // An unpinned tool popover floats over the page and closes on the first stroke.
    expect(getWorkspaceInsets({ inspectorOpen: true }).rightInset).toBe(76);
    expect(getWorkspaceInsets({ inspectorOpen: true, inspectorPinned: true }).rightInset).toBe(410);
  });
});

describe("safe-area centring", () => {
  it("centres between the rails for every open/closed combination", () => {
    for (const sidebarOpen of [false, true]) {
      for (const favoritesOpen of [false, true]) {
        const { leftInset, rightInset } = getWorkspaceInsets({ sidebarOpen, favoritesOpen });
        const { safeWidth, safeCenterX } = workspaceSafeArea(VIEWPORT, leftInset, rightInset);
        expect(safeWidth).toBe(VIEWPORT - leftInset - rightInset);
        expect(safeCenterX).toBe(leftInset + (VIEWPORT - leftInset - rightInset) / 2);
      }
    }
  });

  it("fit to width keeps the page inside the rails, never at x = 0", () => {
    for (const sidebarOpen of [false, true]) {
      for (const favoritesOpen of [false, true]) {
        const { leftInset, rightInset } = getWorkspaceInsets({ sidebarOpen, favoritesOpen });
        const { safeWidth, safeCenterX } = workspaceSafeArea(VIEWPORT, leftInset, rightInset);
        const zoom = (safeWidth - 24) / A4_WIDTH_PX;
        const pageWidth = A4_WIDTH_PX * zoom;
        const left = safeCenterX - pageWidth / 2;
        const right = safeCenterX + pageWidth / 2;
        expect(left).toBeCloseTo(leftInset + 12);
        expect(right).toBeCloseTo(VIEWPORT - rightInset - 12);
        expect(left).toBeGreaterThanOrEqual(leftInset);
      }
    }
  });

  it("fit to page stays centred in the same strip", () => {
    const { leftInset, rightInset } = getWorkspaceInsets({ favoritesOpen: true });
    const { safeWidth, safeCenterX } = workspaceSafeArea(VIEWPORT, leftInset, rightInset);
    const rowHeightPx = 297 * PX_PER_MM;
    const zoom = Math.min((safeWidth - 24) / A4_WIDTH_PX, (900 - 16) / rowHeightPx);
    const pageWidth = A4_WIDTH_PX * zoom;
    expect(pageWidth).toBeLessThanOrEqual(safeWidth - 24);
    expect(safeCenterX - pageWidth / 2).toBeGreaterThanOrEqual(leftInset);
  });

  it("keeps a usable strip on a very narrow window", () => {
    expect(workspaceSafeArea(400, 404, 76).safeWidth).toBe(200);
  });
});

describe("pan clamping", () => {
  const viewportWidth = 1600;
  const viewportHeight = 900;
  const { leftInset, rightInset } = getWorkspaceInsets({});
  const safeWidth = viewportWidth - leftInset - rightInset;

  it("keeps a fitted single page near the safe centre", () => {
    const pageWidth = 400;
    const pageHeight = 400;
    const clamped = clampPan(
      { x: 9999, y: -9999 },
      pageWidth,
      pageHeight,
      viewportWidth,
      viewportHeight,
      leftInset,
      rightInset,
    );
    expect(clamped.x).toBeCloseTo((safeWidth - 24 - pageWidth) / 2);
    expect(clamped.y).toBeCloseTo(-(viewportHeight - 32 - pageHeight) / 2);
  });

  it("lets a zoomed page pan but never off the safe strip", () => {
    const rowWidth = safeWidth * 2;
    const clamped = clampPan({ x: 99999, y: 0 }, rowWidth, 2000, viewportWidth, viewportHeight, leftInset, rightInset);
    expect(clamped.x).toBeCloseTo((rowWidth - safeWidth) / 2 + 24);
  });

  it("leaves a pan inside the bounds untouched", () => {
    const pan = { x: 20, y: -20 };
    expect(clampPan(pan, safeWidth * 2, 2000, viewportWidth, viewportHeight, leftInset, rightInset)).toEqual(pan);
  });

  it("clamps both axes symmetrically", () => {
    const rowHeight = viewportHeight * 2;
    const clamped = clampPan({ x: 0, y: -99999 }, 100, rowHeight, viewportWidth, viewportHeight, leftInset, rightInset);
    expect(clamped.y).toBeCloseTo(-((rowHeight - viewportHeight) / 2 + 32));
  });

  it("keeps a fitted page 12px inside the horizontal rails and 16px from the top and bottom", () => {
    const pageWidth = 1000;
    const pageHeight = 600;
    const clamped = clampPan({ x: 9999, y: 9999 }, pageWidth, pageHeight, viewportWidth, viewportHeight, leftInset, rightInset);
    const { safeCenterX } = workspaceSafeArea(viewportWidth, leftInset, rightInset);
    expect(safeCenterX + pageWidth / 2 + clamped.x).toBeCloseTo(viewportWidth - rightInset - 12);
    expect(viewportHeight / 2 + pageHeight / 2 + clamped.y).toBeCloseTo(viewportHeight - 16);
  });

  it("stops an oversized page with 24px beside the rail and 32px below the top bar", () => {
    const rowWidth = safeWidth * 2;
    const rowHeight = viewportHeight * 2;
    const clamped = clampPan({ x: 99999, y: 99999 }, rowWidth, rowHeight, viewportWidth, viewportHeight, leftInset, rightInset);
    const { safeCenterX } = workspaceSafeArea(viewportWidth, leftInset, rightInset);
    expect(safeCenterX - rowWidth / 2 + clamped.x).toBeCloseTo(leftInset + 24);
    expect(viewportHeight / 2 - rowHeight / 2 + clamped.y).toBeCloseTo(32);
  });
});

describe("paper catalog and geometry", () => {
  const portrait = (templateId: string, landscape = false, ink?: string) =>
    paperGeometry(paperTemplates.find((candidate) => candidate.id === templateId)!, landscape, ink);

  it("expands 22 layouts across A4, Letter and A5 while keeping legacy ids", () => {
    expect(paperBases.length).toBe(22);
    expect(paperTemplates.length).toBe(66);
    expect(paperTemplates[0].id).toBe("paper-000");
    expect(paperTemplates[0].name).toBe("A4 Blank");
    expect(paperTemplates.find((t) => t.id === "paper-001")?.name).toBe("A4 Squared 5 mm");
    expect(paperTemplates.find((t) => t.id === "paper-103")?.name).toBe("A4 Millimeter 1 mm");
    expect(paperTemplateFor("blank", "Letter")).toMatchObject({ name: "Letter Blank", page: { size: "Letter" } });
    expect(paperTemplateFor("cornell", "A5")?.name).toBe("A5 Cornell Notes");
    expect(paperTemplateFor("blank", "Letter")?.units).toBe("imperial");
  });

  it("keeps Blank empty and draws ink from the chosen tone", () => {
    const blank = portrait("paper-000");
    expect(blank.hasGrid).toBe(false);
    expect(blank.lines).toHaveLength(0);
    expect(blank.dots).toHaveLength(0);
    expect(blank.rects).toHaveLength(0);

    const blue = portrait("paper-001", false, "#5b9bd5");
    expect(blue.color).toBe("#5b9bd5");
    expect(blue.lines.length).toBeGreaterThan(10);
    expect(portrait("paper-001", false, "not-a-color").color).toBe("#94a3b8");
  });

  it("layers ruled, squared, dot and millimetre recipes as structured primitives", () => {
    const ruled = portrait("paper-001");
    expect(ruled.lines.length).toBeGreaterThan(10);
    expect(ruled.dots).toHaveLength(0);
    expect(ruled.rects).toHaveLength(0);

    const mm = portrait("paper-103");
    const layers = new Set(mm.lines.map((line) => line.layer));
    expect(layers.has("base")).toBe(true);
    expect(layers.has("minor")).toBe(true);
    expect(layers.has("major")).toBe(true);
    // 10 mm majors and 5 mm minors.
    const majorY = mm.lines.filter((line) => line.layer === "major" && line.y1 === line.y2).map((line) => line.y1);
    expect(majorY.length).toBeGreaterThan(2);
    expect(majorY[1] - majorY[0]).toBeCloseTo(10, 1);
    const minorY = mm.lines.filter((line) => line.layer === "minor" && line.y1 === line.y2).map((line) => line.y1);
    expect(minorY[0] - majorY[0]).toBeCloseTo(5, 1);

    const dots = portrait("paper-a4-dot-5");
    expect(dots.lines).toHaveLength(0);
    expect(dots.dots.length).toBeGreaterThan(100);
    expect(dots.rects).toHaveLength(0);

    const header = portrait("paper-a4-header-notes");
    expect(header.rects.length).toBe(1);
    expect(header.dots.length).toBeGreaterThan(50);

    const cornell = portrait("paper-a4-cornell");
    expect(cornell.lines.filter((line) => line.layer === "major").length).toBeGreaterThanOrEqual(3);
    expect(cornell.lines.some((line) => line.layer === "base")).toBe(true);

    const checklist = portrait("paper-a4-checklist");
    expect(checklist.rects.length).toBeGreaterThan(10);

    const storyboard = portrait("paper-a4-storyboard");
    expect(storyboard.rects.length).toBe(6);
  });

  it("centres periodic grids on the sheet", () => {
    for (const template of paperTemplates) {
      const periodic = template.kind.startsWith("squared-") || template.kind === "millimeter-1" || template.kind === "engineering-2";
      const dotty = template.kind.startsWith("dot-");
      const ruled = ["ruled-6", "ruled-7", "ruled-8-5"].includes(template.kind);
      for (const landscape of [false, true]) {
        const geometry = paperGeometry(template, landscape);
        if (periodic) {
          const horiz = geometry.lines.filter((line) => line.y1 === line.y2 && Math.abs(line.x2 - line.x1) > geometry.widthMm - 30);
          const vert = geometry.lines.filter((line) => line.x1 === line.x2 && Math.abs(line.y2 - line.y1) > geometry.heightMm - 30);
          expect(horiz.length).toBeGreaterThan(2);
          expect(vert.length).toBeGreaterThan(2);
          const ys = horiz.map((line) => line.y1);
          const xs = vert.map((line) => line.x1);
          expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(geometry.heightMm, 1);
          expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(geometry.widthMm, 1);
          for (const line of horiz) expect(line.x1 + line.x2).toBeCloseTo(geometry.widthMm, 2);
          for (const line of vert) expect(line.y1 + line.y2).toBeCloseTo(geometry.heightMm, 2);
        }
        if (dotty) {
          const xs = geometry.dots.map((dot) => dot.cx);
          const ys = geometry.dots.map((dot) => dot.cy);
          expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(geometry.widthMm, 1);
          expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(geometry.heightMm, 1);
        }
        if (ruled) {
          const ys = geometry.lines.filter((line) => Math.abs(line.x2 - line.x1) > geometry.widthMm - 30).map((line) => line.y1);
          expect(ys.length).toBeGreaterThan(2);
          expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(geometry.heightMm, 1);
        }
      }
    }
  });

  it("keeps every primitive finite and inside all sizes, orientations and inks", () => {
    const violations: string[] = [];
    const inside = (value: number, max: number) => Number.isFinite(value) && value >= -0.001 && value <= max + 0.001;
    for (const template of paperTemplates) {
      for (const ink of paperInks) {
        for (const landscape of [false, true]) {
          const geometry = paperGeometry(template, landscape, ink.color);
          const { widthMm: W, heightMm: H } = geometry;
          const label = `${template.id}/${ink.id}/${landscape ? "L" : "P"}`;
          if (geometry.color !== ink.color) violations.push(`${label}: color`);
          for (const line of geometry.lines) {
            if (![line.x1, line.x2].every((v) => inside(v, W)) || ![line.y1, line.y2].every((v) => inside(v, H))) {
              violations.push(`${label}: line`);
            }
          }
          for (const dot of geometry.dots) {
            if (!inside(dot.cx, W) || !inside(dot.cy, H)) violations.push(`${label}: dot`);
          }
          for (const rect of geometry.rects) {
            if (!inside(rect.x, W) || !inside(rect.y, H) || !inside(rect.x + rect.width, W) || !inside(rect.y + rect.height, H)) {
              violations.push(`${label}: rect`);
            }
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
