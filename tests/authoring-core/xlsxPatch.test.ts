import { describe, expect, it } from 'vitest';
import { createShadowPackage, getPart } from '../../src/authoring-core/adapters-ooxml/shadowPackage';
import {
  SHARED_STRINGS_PATH,
  extractSheetCellStrings,
  patchSharedString,
} from '../../src/authoring-core/adapters-ooxml/xlsxPatch';

const SHARED_STRINGS_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="3">',
  '<si><t>Hello</t></si>',
  '<si><t>World</t></si>',
  '<si><t xml:space="preserve">Keep me</t></si>',
  '</sst>',
].join('');

function makePackage() {
  const unknownBin = new Uint8Array([5, 4, 3, 2, 1, 0, 255]);
  const pkg = createShadowPackage({
    '[Content_Types].xml': '<Types><Default Extension="xml"/></Types>',
    '_rels/.rels': '<Relationships/>',
    [SHARED_STRINGS_PATH]: SHARED_STRINGS_XML,
    'xl/workbook.xml': '<workbook><sheets><sheet name="Sheet1"/></sheets></workbook>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData/></worksheet>',
    'xl/media/image1.png': unknownBin,
    'docProps/app.xml': '<Properties><AppVersion>16.0</AppVersion></Properties>',
  });
  return { pkg, unknownBin };
}

describe('xlsxPatch (shadow patcher foundation)', () => {
  it('extractSheetCellStrings returns minimal <t> text per <si>', () => {
    const { pkg } = makePackage();
    expect(extractSheetCellStrings(pkg)).toEqual(['Hello', 'World', 'Keep me']);
  });

  it('patches only the target shared string in xl/sharedStrings.xml; other parts unchanged byte-for-byte', () => {
    const { pkg } = makePackage();
    const originalWorkbook = getPart(pkg, 'xl/workbook.xml');
    const originalSheet = getPart(pkg, 'xl/worksheets/sheet1.xml');
    const originalRels = getPart(pkg, '_rels/.rels');
    const originalContentTypes = getPart(pkg, '[Content_Types].xml');
    const originalImage = getPart(pkg, 'xl/media/image1.png') as Uint8Array;
    const originalAppProps = getPart(pkg, 'docProps/app.xml');

    const patched = patchSharedString(pkg, 1, 'Universe');

    // Target shared string changed.
    expect(extractSheetCellStrings(patched)).toEqual(['Hello', 'Universe', 'Keep me']);

    // Only the intended text node changed; surrounding structure preserved.
    const patchedXml = getPart(patched, SHARED_STRINGS_PATH) as string;
    expect(patchedXml).toContain('<si><t>Hello</t></si>');
    expect(patchedXml).toContain('<si><t>Universe</t></si>');
    expect(patchedXml).toContain('<si><t xml:space="preserve">Keep me</t></si>');
    expect(patchedXml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')).toBe(true);
    expect(patchedXml).toContain('count="3" uniqueCount="3"');

    // Other parts unchanged byte-for-byte (same references).
    expect(getPart(patched, 'xl/workbook.xml')).toBe(originalWorkbook);
    expect(getPart(patched, 'xl/worksheets/sheet1.xml')).toBe(originalSheet);
    expect(getPart(patched, '_rels/.rels')).toBe(originalRels);
    expect(getPart(patched, '[Content_Types].xml')).toBe(originalContentTypes);
    expect(getPart(patched, 'docProps/app.xml')).toBe(originalAppProps);
    expect(getPart(patched, 'xl/media/image1.png')).toBe(originalImage);
    expect(Array.from(getPart(patched, 'xl/media/image1.png') as Uint8Array)).toEqual([
      5, 4, 3, 2, 1, 0, 255,
    ]);

    // Original package is not mutated.
    expect(extractSheetCellStrings(pkg)).toEqual(['Hello', 'World', 'Keep me']);
    expect(getPart(pkg, SHARED_STRINGS_PATH)).toBe(SHARED_STRINGS_XML);
  });

  it('preserves unknown parts when patching (unknown parts not regenerated)', () => {
    const { pkg } = makePackage();
    const originalImage = getPart(pkg, 'xl/media/image1.png');
    const originalAppProps = getPart(pkg, 'docProps/app.xml');

    const patched = patchSharedString(pkg, 0, 'Salut');

    expect(extractSheetCellStrings(patched)).toEqual(['Salut', 'World', 'Keep me']);
    // Unknown/unrelated parts preserved byte-for-byte.
    expect(getPart(patched, 'xl/media/image1.png')).toBe(originalImage);
    expect(getPart(patched, 'docProps/app.xml')).toBe(originalAppProps);
    // Unrelated known part also preserved.
    expect(getPart(patched, 'xl/workbook.xml')).toBe(getPart(pkg, 'xl/workbook.xml'));
  });

  it('throws on missing sharedStrings.xml or invalid index', () => {
    const pkg = createShadowPackage({ 'xl/workbook.xml': '<workbook/>' });
    expect(() => extractSheetCellStrings(pkg)).toThrow(/missing required part/);
    expect(() => patchSharedString(pkg, 0, 'x')).toThrow(/missing required part/);

    const { pkg: good } = makePackage();
    expect(() => patchSharedString(good, 99, 'x')).toThrow(/out of range/);
    expect(() => patchSharedString(good, -1, 'x')).toThrow(/out of range/);
    expect(() => patchSharedString(good, 1.2, 'x')).toThrow(/must be an integer/);
  });
});
