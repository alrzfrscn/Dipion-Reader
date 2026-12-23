import { describe, expect, it } from 'vitest';
import {
  createShadowPackage,
  detectOoxmlKind,
  patchParagraphText,
  patchSharedString,
  patchSlideText,
} from '../../src/authoring-core/adapters-ooxml/index';

describe('OOXML reference round-trip (shadow-package safety)', () => {
  it('patches known parts while preserving unknown parts byte-for-byte (docx)', () => {
    const pkg = createShadowPackage({
      '[Content_Types].xml': '<Types/>',
      'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Old</w:t></w:r></w:p></w:body></w:document>',
      'word/unknownBlob.bin': new Uint8Array([1, 2, 3, 4]),
      'custom/meta.xml': '<meta>keep</meta>',
    });
    const next = patchParagraphText(pkg, 0, 'New');
    expect(detectOoxmlKind(next)).toBe('docx');
    expect(next['word/document.xml']).toContain('New');
    expect(next['custom/meta.xml']).toBe('<meta>keep</meta>');
    expect(Array.from(next['word/unknownBlob.bin'] as Uint8Array)).toEqual([1, 2, 3, 4]);
  });

  it('patches known parts while preserving unknown parts (xlsx)', () => {
    const pkg = createShadowPackage({
      'xl/workbook.xml': '<workbook/>',
      'xl/sharedStrings.xml': '<sst><si><t>One</t></si></sst>',
      'xl/diagrams/data1.xml': '<diag>keep</diag>',
    });
    const next = patchSharedString(pkg, 0, 'Two');
    expect(detectOoxmlKind(next)).toBe('xlsx');
    expect(String(next['xl/sharedStrings.xml'])).toContain('Two');
    expect(next['xl/diagrams/data1.xml']).toBe('<diag>keep</diag>');
  });

  it('patches known parts while preserving unknown parts (pptx)', () => {
    const pkg = createShadowPackage({
      'ppt/presentation.xml': '<p:presentation/>',
      'ppt/slides/slide1.xml': '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Hello</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
      'ppt/unknown/custom.xml': '<custom>keep</custom>',
    });
    const next = patchSlideText(pkg, 'ppt/slides/slide1.xml', 'Hello', 'World');
    expect(detectOoxmlKind(next)).toBe('pptx');
    expect(String(next['ppt/slides/slide1.xml'])).toContain('World');
    expect(next['ppt/unknown/custom.xml']).toBe('<custom>keep</custom>');
  });
});
