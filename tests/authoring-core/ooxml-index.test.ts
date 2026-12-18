import { describe, expect, it } from 'vitest';
import {
  createShadowPackage,
  detectOoxmlKind,
  getContentTypes,
  getPackageSummary,
  listMediaParts,
  // re-exports (smoke)
  extractParagraphTexts,
  extractSheetCellStrings,
  extractSlideTexts,
  patchParagraphText,
  patchSharedString,
  patchSlideText,
} from '../../src/authoring-core/adapters-ooxml/index';
import type { ShadowPackage } from '../../src/authoring-core/adapters-ooxml/index';

function docxFixture(): ShadowPackage {
  return createShadowPackage({
    '[Content_Types].xml': '<Types><Override PartName="/word/document.xml"/></Types>',
    '_rels/.rels': '<Relationships/>',
    'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Hi</w:t></w:r></w:p></w:body></w:document>',
    'word/styles.xml': '<w:styles/>',
    'word/media/logo.png': new Uint8Array([137, 80, 78, 71]),
    'word/media/photo.jpeg': new Uint8Array([255, 216, 255]),
  });
}

function xlsxFixture(): ShadowPackage {
  return {
    '[Content_Types].xml': '<Types><Override PartName="/xl/workbook.xml"/></Types>',
    'xl/workbook.xml': '<workbook/>',
    'xl/worksheets/sheet1.xml': '<worksheet/>',
    'xl/sharedStrings.xml': '<sst><si><t>A</t></si></sst>',
    'xl/media/chart.png': new Uint8Array([1, 2, 3]),
  };
}

function pptxFixture(): ShadowPackage {
  return {
    '[Content_Types].xml': '<Types><Override PartName="/ppt/presentation.xml"/></Types>',
    'ppt/presentation.xml': '<p:presentation/>',
    'ppt/slides/slide1.xml': '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Hello</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
    'ppt/media/pic1.png': new Uint8Array([9, 8, 7]),
  };
}

describe('adapters-ooxml index', () => {
  it('detects kind from fixture package maps', () => {
    expect(detectOoxmlKind(docxFixture())).toBe('docx');
    expect(detectOoxmlKind(xlsxFixture())).toBe('xlsx');
    expect(detectOoxmlKind(pptxFixture())).toBe('pptx');
  });

  it('returns unknown when no main OOXML part is present', () => {
    const pkg = createShadowPackage({
      '[Content_Types].xml': '<Types/>',
      '_rels/.rels': '<Relationships/>',
      'custom/item.xml': '<x/>',
    });
    expect(detectOoxmlKind(pkg)).toBe('unknown');
    expect(detectOoxmlKind({})).toBe('unknown');
  });

  it('lists media parts deterministically', () => {
    expect(listMediaParts(docxFixture())).toEqual([
      'word/media/logo.png',
      'word/media/photo.jpeg',
    ]);
    expect(listMediaParts(xlsxFixture())).toEqual(['xl/media/chart.png']);
    expect(listMediaParts(pptxFixture())).toEqual(['ppt/media/pic1.png']);
    expect(listMediaParts(createShadowPackage({ 'word/document.xml': '<w:document/>' }))).toEqual([]);
  });

  it('returns content types text when present', () => {
    expect(getContentTypes(docxFixture())).toBe('<Types><Override PartName="/word/document.xml"/></Types>');
    expect(getContentTypes(createShadowPackage({ 'word/document.xml': '<w:document/>' }))).toBeNull();
  });

  it('builds a basic package summary', () => {
    const summary = getPackageSummary(xlsxFixture());
    expect(summary.kind).toBe('xlsx');
    expect(summary.mainPartPath).toBe('xl/workbook.xml');
    expect(summary.hasContentTypes).toBe(true);
    expect(summary.contentTypesPath).toBe('[Content_Types].xml');
    expect(summary.mediaParts).toEqual(['xl/media/chart.png']);
    expect(summary.partCount).toBe(summary.parts.length);
    expect(summary.parts).toEqual([
      '[Content_Types].xml',
      'xl/media/chart.png',
      'xl/sharedStrings.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
  });

  it('re-exports patchers and shadow package helpers', () => {
    // shadowPackage
    const pkg = createShadowPackage({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>A</w:t></w:r></w:p></w:body></w:document>' });
    expect(extractParagraphTexts(pkg)).toEqual(['A']);
    const patchedDocx = patchParagraphText(pkg, 0, 'B');
    expect(extractParagraphTexts(patchedDocx)).toEqual(['B']);

    // xlsx
    const x = createShadowPackage({ 'xl/sharedStrings.xml': '<sst><si><t>One</t></si></sst>' });
    expect(extractSheetCellStrings(x)).toEqual(['One']);
    expect(extractSheetCellStrings(patchSharedString(x, 0, 'Two'))).toEqual(['Two']);

    // pptx
    const p = createShadowPackage({
      'ppt/slides/slide1.xml': '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Hello</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
    });
    expect(extractSlideTexts(p, 'ppt/slides/slide1.xml')).toEqual(['Hello']);
    const p2 = patchSlideText(p, 'ppt/slides/slide1.xml', 'Hello', 'World');
    expect(extractSlideTexts(p2, 'ppt/slides/slide1.xml')).toEqual(['World']);
  });
});
