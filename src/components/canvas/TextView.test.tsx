// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import type { TextAnnotation } from "../../lib/annotationTypes";
import { PX_PER_MM } from "../../lib/paper";
import { TextView } from "./TextView";

const annotation: TextAnnotation = {
  id: "text-1",
  type: "text",
  xMm: 10,
  yMm: 20,
  widthMm: 60,
  heightMm: 16,
  text: "سلام / Hello",
  fontFamily: "Helvetica",
  fontSizePt: 12,
  textColor: "#101114",
  bold: false,
  italic: false,
  underline: false,
  strikeOut: false,
  align: "left",
  script: "normal",
  dir: "auto",
  boxFillColor: "#ffffff",
  boxFillTransparent: true,
  frameType: 0,
  frameColor: "#101114",
  lineWidthMm: 0.4,
  autoFit: false,
  rotation: 0,
  opacity: 1,
};

describe("TextView", () => {
  it("serializes the clipped XHTML root with the XHTML namespace", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <svg>
          <TextView annotation={annotation} />
        </svg>,
      );
    });

    const foreign = host.querySelector("foreignObject");
    const content = foreign?.firstElementChild;
    expect(content?.tagName.toLowerCase()).toBe("div");
    expect(content?.getAttribute("xmlns")).toBe("http://www.w3.org/1999/xhtml");
    expect(content?.closest("g")?.getAttribute("transform")).toContain("rotate(0");
    const xml = new XMLSerializer().serializeToString(host.querySelector("svg")!);
    expect(xml).toContain('xmlns="http://www.w3.org/1999/xhtml"');

    act(() => root.unmount());
    host.remove();
  });

  it("renders the XHTML root in true CSS pixels with a unique clip path", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <svg>
          <TextView annotation={annotation} />
          <TextView annotation={{ ...annotation, id: "text-2" }} />
        </svg>,
      );
    });

    const foreign = host.querySelector("foreignObject")!;
    const content = foreign.firstElementChild as HTMLElement;
    const layoutSizePx = 12 * (25.4 / 72) * PX_PER_MM;
    expect(Number(foreign.getAttribute("width"))).toBeCloseTo(annotation.widthMm * PX_PER_MM);
    expect(Number(foreign.getAttribute("height"))).toBeCloseTo(annotation.heightMm * PX_PER_MM);
    expect(parseFloat(content.style.fontSize)).toBeCloseTo(layoutSizePx);
    expect(content.style.pointerEvents).toBe("none");
    expect(foreign.getAttribute("clip-path")).toBe("url(#text-clip-text-1)");
    const clips = host.querySelectorAll("clipPath");
    expect(clips).toHaveLength(2);
    expect(clips[0].id).not.toBe(clips[1].id);
    const clipRect = clips[0].querySelector("rect")!;
    expect(Number(clipRect.getAttribute("width"))).toBeCloseTo(annotation.widthMm * PX_PER_MM);

    act(() => root.unmount());
    host.remove();
  });

  it("directs and aligns each paragraph independently under auto", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <svg>
          <TextView annotation={{ ...annotation, text: "Hello\nسلام دنیا", dir: "auto", align: "left" }} />
        </svg>,
      );
    });

    const content = host.querySelector("foreignObject")!.firstElementChild as HTMLElement;
    const paragraphs = Array.from(content.children) as HTMLElement[];
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0].style.direction).toBe("ltr");
    expect(paragraphs[1].style.direction).toBe("rtl");
    expect(paragraphs[1].style.textAlign).toBe("right");

    act(() => root.unmount());
    host.remove();
  });

  it("uses the same shadow radius as the rounded frame", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <svg>
          <TextView annotation={{ ...annotation, frameType: 3, rotation: 45 }} />
        </svg>,
      );
    });

    const rects = Array.from(host.querySelectorAll("g > rect"));
    expect(rects).toHaveLength(2);
    const shadow = rects[0];
    expect(Number(shadow.getAttribute("rx"))).toBeCloseTo(Math.min(3, annotation.widthMm / 4, annotation.heightMm / 4));
    expect(host.querySelector("g")?.getAttribute("transform")).toContain("rotate(45");
    expect(rects[0].getAttribute("fill")).toBe("#14161b");

    act(() => root.unmount());
    host.remove();
  });
});
