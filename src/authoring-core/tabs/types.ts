/**
 * Document tab kinds and authoring payload (ADR-0004).
 *
 * A tab is either a legacy PDF/Markdown tab (no `kind`) or an authoring tab
 * (`board` / `doc` / `sheet` / `deck`) whose editable source of truth is the
 * UDM stored in `authoring.udm`.
 */
import type { DocumentTab } from '../../lib/types';
import type { UdmDocument, UdmNode } from '../core-model/types';

export type TabKind = 'pdf' | 'markdown' | 'board' | 'doc' | 'sheet' | 'deck';
export type AuthoringKind = 'board' | 'doc' | 'sheet' | 'deck';

export interface AuthoringShadowMeta {
  packageHash: string;
  unknownParts: string[];
}

export interface AuthoringPayload {
  udm: UdmDocument;
  format?: 'sci' | 'docx' | 'xlsx' | 'pptx';
  shadow?: AuthoringShadowMeta;
}

const AUTHORING_KINDS: readonly AuthoringKind[] = ['board', 'doc', 'sheet', 'deck'];
const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function isAuthoringKind(kind: unknown): kind is AuthoringKind {
  return typeof kind === 'string' && (AUTHORING_KINDS as readonly string[]).includes(kind);
}

export function newUlid(now: number = Date.now()): string {
  // 48-bit timestamp (10 chars) + 80 bits of randomness (16 chars), Crockford base32.
  let time = Math.max(0, Math.floor(now));
  let timePart = '';
  for (let i = 0; i < 10; i++) {
    timePart = CROCKFORD[time % 32] + timePart;
    time = Math.floor(time / 32);
  }
  let randomPart = '';
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoObj?.getRandomValues) {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    for (let i = 0; i < 16; i++) randomPart += CROCKFORD[bytes[i] % 32];
  } else {
    for (let i = 0; i < 16; i++) randomPart += CROCKFORD[Math.floor(Math.random() * 32)];
  }
  return timePart + randomPart;
}

export function isUlid(value: string): boolean {
  return ULID_RE.test(value);
}

/** Legacy records without `kind` keep the pre-ADR-0004 derivation. */
export function tabKindOf(tab: DocumentTab | null | undefined): TabKind {
  if (!tab) return 'pdf';
  if (tab.kind) return tab.kind;
  return tab.markdown && typeof tab.markdown.content === 'string' ? 'markdown' : 'pdf';
}

export function isAuthoringTab(
  tab: DocumentTab | null | undefined,
): tab is DocumentTab & { kind: AuthoringKind; authoring: AuthoringPayload } {
  return Boolean(tab && isAuthoringKind(tab.kind) && tab.authoring?.udm);
}

/** The authoring kind of a tab, or null for a legacy PDF/Markdown tab. */
export function authoringKindOf(tab: DocumentTab | null | undefined): AuthoringKind | null {
  const kind = tabKindOf(tab);
  return isAuthoringKind(kind) ? kind : null;
}

function makeTabId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  const suffix = g.crypto?.randomUUID
    ? g.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `doc_${suffix}`;
}

function baseUdm(rootId: string, documentId: string, title: string, root: UdmNode): UdmDocument {
  return {
    schemaVersion: 'udm@1.0.0',
    documentId,
    rootId,
    title,
    locale: 'fa-IR',
    direction: 'rtl',
    nodes: { [rootId]: root },
    assets: {},
    compute: { nodes: [], edges: [], manifest: {} },
    provenance: { entries: {} },
    styles: {},
    settings: {},
    extensions: {},
  };
}

/** Creates the initial UDM for a new authoring document of the given kind. */
export function createAuthoringUdm(kind: AuthoringKind, title: string): UdmDocument {
  const rootId = newUlid();
  const documentId = newUlid();
  if (kind === 'board') {
    return baseUdm(rootId, documentId, title, {
      id: rootId,
      type: 'canvas',
      parent: null,
      children: [],
      attrs: { kind: 'board' },
    });
  }
  if (kind === 'deck') {
    const slideId = newUlid();
    const udm = baseUdm(rootId, documentId, title, {
      id: rootId,
      type: 'slideDeck',
      parent: null,
      children: [slideId],
      attrs: { kind: 'deck', slideSize: { w: 960, h: 540 } },
    });
    udm.nodes[slideId] = {
      id: slideId,
      type: 'slide',
      parent: rootId,
      children: [],
      attrs: { kind: 'slide', bounds: { x: 0, y: 0, w: 960, h: 540 }, nodes: [] },
    };
    return udm;
  }
  if (kind === 'sheet') {
    const sheetId = newUlid();
    const udm = baseUdm(rootId, documentId, title, {
      id: rootId,
      type: 'document',
      parent: null,
      children: [sheetId],
      attrs: { kind: 'sheet' },
    });
    udm.nodes[sheetId] = {
      id: sheetId,
      type: 'sheet',
      parent: rootId,
      children: [],
      attrs: { name: 'Sheet1', cells: {} },
    };
    return udm;
  }
  // doc
  return baseUdm(rootId, documentId, title, {
    id: rootId,
    type: 'document',
    parent: null,
    children: [],
    attrs: {
      kind: 'doc',
      pageSetup: { width: 595, height: 842, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
    },
  });
}

export function createAuthoringTab(
  kind: AuthoringKind,
  title: string,
  udm: UdmDocument = createAuthoringUdm(kind, title),
): DocumentTab {
  return {
    id: makeTabId(),
    title: title.trim() || kind,
    templateId: 'authoring',
    landscape: false,
    pageCount: 0,
    pages: [],
    kind,
    authoring: { udm },
    dirty: false,
  };
}
