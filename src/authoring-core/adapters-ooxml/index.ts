import type { ShadowPackage, ShadowPart } from './shadowPackage';
import { getPart, listParts } from './shadowPackage';

export type OoxmlKind = 'docx' | 'xlsx' | 'pptx' | 'unknown';

export interface OoxmlPackageSummary {
  kind: OoxmlKind;
  partCount: number;
  parts: string[];
  mediaParts: string[];
  hasContentTypes: boolean;
  contentTypesPath: string | null;
  mainPartPath: string | null;
}

const CONTENT_TYPES_PATH = '[Content_Types].xml';

const KIND_MAIN_PARTS: Array<{ kind: Exclude<OoxmlKind, 'unknown'>; path: string }> = [
  { kind: 'docx', path: 'word/document.xml' },
  { kind: 'xlsx', path: 'xl/workbook.xml' },
  { kind: 'pptx', path: 'ppt/presentation.xml' },
];

function decodePart(part: ShadowPart): string {
  return typeof part === 'string' ? part : new TextDecoder('utf-8').decode(part);
}

/** Detect OOXML document kind from package parts. */
export function detectOoxmlKind(pkg: ShadowPackage): OoxmlKind {
  for (const entry of KIND_MAIN_PARTS) {
    if (getPart(pkg, entry.path) !== undefined) return entry.kind;
  }
  return 'unknown';
}

/** Return the `[Content_Types].xml` content as text, or null when absent. */
export function getContentTypes(pkg: ShadowPackage): string | null {
  const part = getPart(pkg, CONTENT_TYPES_PATH);
  if (part === undefined) return null;
  return decodePart(part);
}

/** List media part paths (deterministic, lexicographic). */
export function listMediaParts(pkg: ShadowPackage): string[] {
  return listParts(pkg).filter((p) => /(^|\/)media\//.test(p));
}

/** Basic summary of an OOXML shadow package. */
export function getPackageSummary(pkg: ShadowPackage): OoxmlPackageSummary {
  const parts = listParts(pkg);
  const kind = detectOoxmlKind(pkg);
  const main = KIND_MAIN_PARTS.find((e) => e.kind === kind);
  return {
    kind,
    partCount: parts.length,
    parts,
    mediaParts: parts.filter((p) => /(^|\/)media\//.test(p)),
    hasContentTypes: getPart(pkg, CONTENT_TYPES_PATH) !== undefined,
    contentTypesPath: getPart(pkg, CONTENT_TYPES_PATH) !== undefined ? CONTENT_TYPES_PATH : null,
    mainPartPath: main ? main.path : null,
  };
}

export * from './shadowPackage';
export * from './docxPatch';
export * from './xlsxPatch';
export * from './pptxPatch';
