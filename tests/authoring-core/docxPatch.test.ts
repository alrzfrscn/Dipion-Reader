import { describe, expect, it } from 'vitest';
import { createShadowPackage, getPart } from '../../src/authoring-core/adapters-ooxml/shadowPackage';
import {
  DOC_XML_PATH,
  extractParagraphTexts,
  patchParagraphText,
} from '../../src/authoring-core/adapters-ooxml/docxPatch';

const DOCUMENT_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
  '<w:body>',
  '<w:p w14:paraId="P1"><w:r><w:t>Hello</w:t></w:r></w:p>',
  '<w:p w14:paraId="P2"><w:r><w:t>World</w:t></w:r></w:p>',
  '<w:p><w:r><w:t>Keep me</w:t></w:r></w:p>',
  '</w:body>',
  '</w:document>',
].join('');

function makePackage() {
  const unknownBin = new Uint8Array([0, 1, 2, 3, 255, 16, 32]);
  const pkg = createShadowPackage({
    '[Content_Types].xml': '<Types><Default Extension="xml"/></Types>',
    '_rels/.rels': '<Relationships/>',
    [DOC_XML_PATH]: DOCUMENT_XML,
    'word/styles.xml': '<w:styles><w:style w:styleId="Normal"/></w:styles>',
    'word/media/image1.png': unknownBin,
    'customXml/item1.xml': '<custom>original-unknown</custom>',
  });
  return { pkg, unknownBin };
}

describe('docxPatch (A2 shadow patcher foundation)', () => {
  it('extractParagraphTexts returns simple <w:t> text per paragraph', () => {
    const { pkg } = makePackage();
    expect(extractParagraphTexts(pkg)).toEqual(['Hello', 'World', 'Keep me']);
  });

  it('patches only the target paragraph text in word/document.xml; other parts unchanged byte-for-byte', () => {
    const { pkg } = makePackage();
    const originalStyles = getPart(pkg, 'word/styles.xml');
    const originalRels = getPart(pkg, '_rels/.rels');
    const originalContentTypes = getPart(pkg, '[Content_Types].xml');
    const originalImage = getPart(pkg, 'word/media/image1.png') as Uint8Array;
    const originalCustom = getPart(pkg, 'customXml/item1.xml');

    const patched = patchParagraphText(pkg, 1, 'Universe');

    // Target paragraph changed.
    expect(extractParagraphTexts(patched)).toEqual(['Hello', 'Universe', 'Keep me']);

    // Only the intended text node changed; surrounding document structure preserved.
    const patchedXml = getPart(patched, DOC_XML_PATH) as string;
    expect(patchedXml).toContain('<w:p w14:paraId="P1"><w:r><w:t>Hello</w:t></w:r></w:p>');
    expect(patchedXml).toContain('<w:p w14:paraId="P2"><w:r><w:t>Universe</w:t></w:r></w:p>');
    expect(patchedXml).toContain('<w:p><w:r><w:t>Keep me</w:t></w:r></w:p>');
    expect(patchedXml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')).toBe(true);

    // Other parts unchanged byte-for-byte (same references).
    expect(getPart(patched, 'word/styles.xml')).toBe(originalStyles);
    expect(getPart(patched, '_rels/.rels')).toBe(originalRels);
    expect(getPart(patched, '[Content_Types].xml')).toBe(originalContentTypes);
    expect(getPart(patched, 'customXml/item1.xml')).toBe(originalCustom);
    expect(getPart(patched, 'word/media/image1.png')).toBe(originalImage);
    expect(Array.from(getPart(patched, 'word/media/image1.png') as Uint8Array)).toEqual([
      0, 1, 2, 3, 255, 16, 32,
    ]);

    // Original package is not mutated.
    expect(extractParagraphTexts(pkg)).toEqual(['Hello', 'World', 'Keep me']);
    expect(getPart(pkg, DOC_XML_PATH)).toBe(DOCUMENT_XML);
  });

  it('preserves unknown parts when patching (unknown parts not regenerated)', () => {
    const { pkg } = makePackage();
    const originalImage = getPart(pkg, 'word/media/image1.png');
    const originalCustom = getPart(pkg, 'customXml/item1.xml');

    const patched = patchParagraphText(pkg, 'Hello', 'Salut');

    expect(extractParagraphTexts(patched)).toEqual(['Salut', 'World', 'Keep me']);
    // Unknown/unrelated parts preserved byte-for-byte.
    expect(getPart(patched, 'word/media/image1.png')).toBe(originalImage);
    expect(getPart(patched, 'customXml/item1.xml')).toBe(originalCustom);
    // Unrelated known part also preserved.
    expect(getPart(patched, 'word/styles.xml')).toBe(getPart(pkg, 'word/styles.xml'));
  });

  it('accepts a string marker (paraId) for targeted patching', () => {
    const { pkg } = makePackage();
    const patched = patchParagraphText(pkg, 'P2', 'Monde');
    expect(extractParagraphTexts(patched)).toEqual(['Hello', 'Monde', 'Keep me']);
  });

  it('throws on missing document.xml or missing target', () => {
    const pkg = createShadowPackage({ 'word/styles.xml': '<styles/>' });
    expect(() => extractParagraphTexts(pkg)).toThrow(/missing required part/);
    expect(() => patchParagraphText(pkg, 0, 'x')).toThrow(/missing required part/);

    const { pkg: good } = makePackage();
    expect(() => patchParagraphText(good, 99, 'x')).toThrow(/out of range/);
    expect(() => patchParagraphText(good, 'NOPE', 'x')).toThrow(/marker not found/);
  });
});
