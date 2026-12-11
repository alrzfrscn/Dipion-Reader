import { describe, expect, it } from "vitest";
import { paperTemplates } from "./data";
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

describe("centred paper grids", () => {
  interface ParsedLines {
    horiz: { x0: number; y: number; x1: number }[];
    vert: { x: number; y0: number; y1: number }[];
    widthMm: number;
    heightMm: number;
  }

  function parsedLines(templateIdOrObject: string | (typeof paperTemplates)[number], landscape = false): ParsedLines {
    const template =
      typeof templateIdOrObject === "string"
        ? paperTemplates.find((candidate) => candidate.id === templateIdOrObject)!
        : templateIdOrObject;
    const geometry = paperGeometry(template, landscape);
    const all = geometry.base + geometry.minor + geometry.major;
    const horiz = [...all.matchAll(/M([\d.]+) ([\d.]+)H([\d.]+)/g)].map((match) => ({
      x0: Number(match[1]),
      y: Number(match[2]),
      x1: Number(match[3]),
    }));
    const vert = [...all.matchAll(/M([\d.]+) ([\d.]+)V([\d.]+)/g)].map((match) => ({
      x: Number(match[1]),
      y0: Number(match[2]),
      y1: Number(match[3]),
    }));
    return { horiz, vert, widthMm: geometry.widthMm, heightMm: geometry.heightMm };
  }

  function expectCentered(lines: ParsedLines) {
    const { horiz, vert, widthMm, heightMm } = lines;
    for (const line of horiz) {
      for (const coord of [line.x0, line.y, line.x1]) {
        expect(Number.isFinite(coord)).toBe(true);
        expect(coord).toBeGreaterThanOrEqual(0);
      }
      expect(line.y).toBeLessThanOrEqual(heightMm);
      expect(line.x0 + line.x1).toBeCloseTo(widthMm, 2);
    }
    for (const line of vert) {
      for (const coord of [line.x, line.y0, line.y1]) {
        expect(Number.isFinite(coord)).toBe(true);
        expect(coord).toBeGreaterThanOrEqual(0);
      }
      expect(line.x).toBeLessThanOrEqual(widthMm);
      expect(line.y0 + line.y1).toBeCloseTo(heightMm, 2);
    }
    if (vert.length > 0) {
      const xs = vert.map((line) => line.x);
      expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(widthMm, 2);
    }
    if (horiz.length > 0) {
      const ys = horiz.map((line) => line.y);
      expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(heightMm, 2);
    }
  }

  it("centres A4 Millimeter 1 mm (paper-103) with equal opposite margins", () => {
    const lines = parsedLines("paper-103");
    expect(lines.horiz.length).toBeGreaterThan(10);
    expect(lines.vert.length).toBeGreaterThan(10);
    expectCentered(lines);
  });

  it("centres A4 Squared, A4 Grid and Letter sheets, portrait and landscape", () => {
    const squared = paperTemplates.find((t) => t.name.includes("A4") && t.name.includes("Squared"))!;
    const grid = paperTemplates.find((t) => t.style === "grid" && t.page.widthMm === 210)!;
    const letter = paperTemplates.find((t) => t.name.startsWith("Letter"))!;
    const millimetre = paperTemplates.find((t) => t.id === "paper-103")!;
    for (const template of [squared, grid, letter, millimetre]) {
      expectCentered(parsedLines(template));
      expectCentered(parsedLines(template, true));
    }
  });

  it("keeps every one of the 129 templates finite, in-bounds and centred", () => {
    expect(paperTemplates.length).toBeGreaterThanOrEqual(129);
    for (const template of paperTemplates) {
      for (const landscape of [false, true]) {
        const lines = parsedLines(template, landscape);
        expectCentered(lines);
        for (const line of lines.horiz) {
          expect(line.x0).toBeLessThanOrEqual(lines.widthMm);
          expect(line.x1).toBeLessThanOrEqual(lines.widthMm);
        }
        for (const line of lines.vert) {
          expect(line.y0).toBeLessThanOrEqual(lines.heightMm);
          expect(line.y1).toBeLessThanOrEqual(lines.heightMm);
        }
      }
    }
  });
});
