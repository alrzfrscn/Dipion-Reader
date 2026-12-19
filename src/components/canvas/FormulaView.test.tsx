// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it } from "vitest";
import type { FormulaAnnotation } from "../../lib/annotationTypes";
import { getFormulaHtml, preloadKatex } from "../../lib/formula";
import { PX_PER_MM } from "../../lib/paper";
import { FormulaView } from "./FormulaView";

const annotation: FormulaAnnotation = {
  id: "formula-1",
  type: "formula",
  latex: "\\frac{a}{b}",
  xMm: 10,
  yMm: 20,
  widthMm: 40,
  heightMm: 16,
  color: "#0a84ff",
  fontSizePt: 16,
  displayMode: true,
  fillColor: "#ffffff",
  fillTransparent: true,
  rotation: 0,
  opacity: 1,
};

describe("FormulaView", () => {
  beforeAll(async () => {
    await preloadKatex();
    getFormulaHtml(annotation.latex, true, "html");
  });

  it("renders KaTeX in a px-scaled XHTML foreignObject with a unique clip path", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <svg>
          <FormulaView annotation={annotation} />
          <FormulaView annotation={{ ...annotation, id: "formula-2" }} />
        </svg>,
      );
    });

    const foreign = host.querySelector("foreignObject")!;
    const content = foreign.firstElementChild as HTMLElement;
    expect(foreign.getAttribute("transform")).toContain("translate(10 20)");
    expect(foreign.getAttribute("transform")).toContain(`scale(${1 / PX_PER_MM})`);
    expect(Number(foreign.getAttribute("width"))).toBeCloseTo(annotation.widthMm * PX_PER_MM);
    expect(Number(foreign.getAttribute("height"))).toBeCloseTo(annotation.heightMm * PX_PER_MM);
    expect(content.style.pointerEvents).toBe("none");
    expect(foreign.style.pointerEvents).toBe("none");
    // 16pt is ~21 CSS px, never the ~4px from stuffing pt values into the mm viewBox.
    expect(parseFloat(content.style.fontSize)).toBeCloseTo(16 * (25.4 / 72) * PX_PER_MM);
    expect(parseFloat(content.style.fontSize)).toBeGreaterThan(20);
    expect(foreign.getAttribute("clip-path")).toBe("url(#formula-clip-formula-1)");
    const clips = host.querySelectorAll("clipPath");
    expect(clips).toHaveLength(2);
    expect(clips[0].id).not.toBe(clips[1].id);
    const clipRect = clips[0].querySelector("rect")!;
    expect(Number(clipRect.getAttribute("width"))).toBeCloseTo(annotation.widthMm * PX_PER_MM);

    expect(content.getAttribute("data-formula-mathml")).toContain("<math");
    const xml = new XMLSerializer().serializeToString(host.querySelector("svg")!);
    expect(xml).toContain('xmlns="http://www.w3.org/1999/xhtml"');
    expect(xml).toContain("data-formula-mathml");
    const parsed = new DOMParser().parseFromString(xml, "image/svg+xml");
    expect(parsed.querySelector("parsererror")).toBeNull();

    act(() => root.unmount());
    host.remove();
  });

  it("has markup on the first render when the formula is already cached (no blank flash)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <svg>
          <FormulaView annotation={annotation} />
        </svg>,
      );
    });

    const content = host.querySelector("foreignObject")!.firstElementChild as HTMLElement;
    expect(content.innerHTML).toContain("katex");
    expect(content.textContent?.trim().length).toBeGreaterThan(0);
    expect(content.getAttribute("data-formula-mathml")).toContain("<math");

    act(() => root.unmount());
    host.remove();
  });

  it("keeps the point size centred inside a much larger box", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <svg>
          <FormulaView annotation={{ ...annotation, widthMm: 120, heightMm: 60 }} />
        </svg>,
      );
    });

    const foreign = host.querySelector("foreignObject")!;
    const content = foreign.firstElementChild as HTMLElement;
    expect(Number(foreign.getAttribute("width"))).toBeCloseTo(120 * PX_PER_MM);
    expect(Number(foreign.getAttribute("height"))).toBeCloseTo(60 * PX_PER_MM);
    expect(content.style.alignItems).toBe("center");
    expect(content.style.justifyContent).toBe("center");
    expect(parseFloat(content.style.fontSize)).toBeCloseTo(16 * (25.4 / 72) * PX_PER_MM);

    act(() => root.unmount());
    host.remove();
  });

  it("rotates about the box centre and draws an opaque fill only when requested", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <svg>
          <FormulaView
            annotation={{
              ...annotation,
              rotation: 45,
              opacity: 0.6,
              fillTransparent: false,
              fillColor: "#fff3b0",
              displayMode: false,
            }}
          />
        </svg>,
      );
    });

    const group = host.querySelector("g")!;
    expect(group.getAttribute("transform")).toBe("rotate(45 30 28)");
    expect(group.getAttribute("opacity")).toBe("0.6");
    const fill = host.querySelector("g > rect");
    expect(fill?.getAttribute("fill")).toBe("#fff3b0");
    const content = host.querySelector("foreignObject")!.firstElementChild as HTMLElement;
    expect(content.getAttribute("data-formula-display")).toBe("0");

    act(() => root.unmount());
    host.remove();
  });
});
