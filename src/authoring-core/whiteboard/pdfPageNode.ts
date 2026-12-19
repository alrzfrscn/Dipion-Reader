/**
 * PDF page as a whiteboard scene node (ADR-0005).
 *
 * World units are CSS pixels at zoom 1. PDF page geometry and annotations are
 * stored in millimetres, so the bridge is a pure scale by PX_PER_MM.
 */
import type { SceneNode } from '../scene-graph';

/** CSS pixels per millimetre at 96 DPI. */
export const PX_PER_MM = 96 / 25.4;

export interface PdfPageNodeSource {
  tabId?: string;
  pageId?: string;
  pdfUrl: string;
  pageNumber: number;
  widthMm: number;
  heightMm: number;
}

export type PdfPageNode = SceneNode & {
  type: 'image';
  attrs: {
    kind: 'pdf-page';
    source: PdfPageNodeSource;
    overlay: 'annotations';
  };
};

export function mmToWorld(mm: number): number {
  return mm * PX_PER_MM;
}

export function worldToMm(px: number): number {
  return px / PX_PER_MM;
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Stable source key for a PDF page reference. */
export function pdfPageSourceKey(source: Pick<PdfPageNodeSource, 'tabId' | 'pageId' | 'pdfUrl' | 'pageNumber'>): string {
  return `${source.tabId ?? ''}|${source.pageId ?? ''}|${source.pdfUrl}|${source.pageNumber}`;
}

/** Deterministic node id base for a source (used in tests/lookup). */
export function pdfPageNodeId(source: Pick<PdfPageNodeSource, 'tabId' | 'pageId' | 'pdfUrl' | 'pageNumber'>): string {
  return `pdf-page-${fnv1a(pdfPageSourceKey(source))}`;
}

export function createPdfPageNode(
  source: PdfPageNodeSource,
  at: { x: number; y: number },
  opts?: { id?: string },
): PdfPageNode {
  const width = mmToWorld(source.widthMm);
  const height = mmToWorld(source.heightMm);
  const unique =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return {
    id: opts?.id ?? `${pdfPageNodeId(source)}-${unique}`,
    type: 'image',
    parent: null,
    children: [],
    transform: { x: at.x, y: at.y, rotation: 0, scaleX: 1, scaleY: 1 },
    bounds: { x: at.x, y: at.y, w: width, h: height },
    attrs: {
      kind: 'pdf-page',
      source: { ...source },
      overlay: 'annotations',
    },
  };
}
