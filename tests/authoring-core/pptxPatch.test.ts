import { describe, expect, it } from 'vitest';
import { createShadowPackage, getPart } from '../../src/authoring-core/adapters-ooxml/shadowPackage';
import {
  extractSlideTexts,
  patchSlideText,
} from '../../src/authoring-core/adapters-ooxml/pptxPatch';

const SLIDE1_PATH = 'ppt/slides/slide1.xml';
const SLIDE2_PATH = 'ppt/slides/slide2.xml';

const SLIDE1_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  ' xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">',
  '<p:cSld>',
  '<p:spTree>',
  '<p:sp>',
  '<p:txBody>',
  '<a:bodyPr/>',
  '<a:p><a:r><a:rPr lang="en-US"/><a:t>Hello Slide</a:t></a:r></a:p>',
  '<a:p><a:r><a:rPr lang="en-US"/><a:t>Second line</a:t></a:r></a:p>',
  '</p:txBody>',
  '</p:sp>',
  '</p:spTree>',
  '</p:cSld>',
  '</p:sld>',
].join('');

const SLIDE2_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  ' xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">',
  '<p:cSld><p:spTree><p:sp><p:txBody>',
  '<a:p><a:r><a:t>Other slide</a:t></a:r></a:p>',
  '</p:txBody></p:sp></p:spTree></p:cSld>',
  '</p:sld>',
].join('');

function makePackage() {
  const imageBin = new Uint8Array([137, 80, 78, 71, 0, 1, 2, 3]);
  const pkg = createShadowPackage({
    '[Content_Types].xml': '<Types><Override PartName="/ppt/slides/slide1.xml"/></Types>',
    '_rels/.rels': '<Relationships/>',
    'ppt/presentation.xml': '<p:presentation><p:sldIdLst/></p:presentation>',
    [SLIDE1_PATH]: SLIDE1_XML,
    [SLIDE2_PATH]: SLIDE2_XML,
    'ppt/slides/_rels/slide1.xml.rels': '<Relationships><Relationship Id="rId1"/></Relationships>',
    'ppt/media/image1.png': imageBin,
  });
  return { pkg, imageBin };
}

describe('pptxPatch (shadow patcher foundation)', () => {
  it('extractSlideTexts returns text per <a:p> paragraph from the target slide', () => {
    const { pkg } = makePackage();
    expect(extractSlideTexts(pkg, SLIDE1_PATH)).toEqual(['Hello Slide', 'Second line']);
    expect(extractSlideTexts(pkg, SLIDE2_PATH)).toEqual(['Other slide']);
  });

  it('patchSlideText patches only the target slide xml; other parts unchanged byte-for-byte', () => {
    const { pkg } = makePackage();
    const originalSlide2 = getPart(pkg, SLIDE2_PATH);
    const originalPresentation = getPart(pkg, 'ppt/presentation.xml');
    const originalRels = getPart(pkg, '_rels/.rels');
    const originalContentTypes = getPart(pkg, '[Content_Types].xml');
    const originalSlideRels = getPart(pkg, 'ppt/slides/_rels/slide1.xml.rels');
    const originalImage = getPart(pkg, 'ppt/media/image1.png') as Uint8Array;

    const patched = patchSlideText(pkg, SLIDE1_PATH, 'Hello Slide', 'Welcome');

    // Target slide changed.
    expect(extractSlideTexts(patched, SLIDE1_PATH)).toEqual(['Welcome', 'Second line']);

    // Only the intended text node changed; surrounding structure preserved.
    const patchedXml = getPart(patched, SLIDE1_PATH) as string;
    expect(patchedXml).toContain('<a:t>Welcome</a:t>');
    expect(patchedXml).toContain('<a:t>Second line</a:t>');
    expect(patchedXml).not.toContain('w14:paraId'); // sanity: no docx markers
    expect(patchedXml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')).toBe(true);
    expect(patchedXml).toContain('<a:rPr lang="en-US"/>'); // attributes preserved

    // Other slide and all other parts unchanged byte-for-byte (same references).
    expect(getPart(patched, SLIDE2_PATH)).toBe(originalSlide2);
    expect(getPart(patched, 'ppt/presentation.xml')).toBe(originalPresentation);
    expect(getPart(patched, '_rels/.rels')).toBe(originalRels);
    expect(getPart(patched, '[Content_Types].xml')).toBe(originalContentTypes);
    expect(getPart(patched, 'ppt/slides/_rels/slide1.xml.rels')).toBe(originalSlideRels);
    expect(getPart(patched, 'ppt/media/image1.png')).toBe(originalImage);
    expect(Array.from(getPart(patched, 'ppt/media/image1.png') as Uint8Array)).toEqual([
      137, 80, 78, 71, 0, 1, 2, 3,
    ]);

    // Original package is not mutated.
    expect(extractSlideTexts(pkg, SLIDE1_PATH)).toEqual(['Hello Slide', 'Second line']);
    expect(getPart(pkg, SLIDE1_PATH)).toBe(SLIDE1_XML);
  });

  it('preserves unknown/binary parts when patching a slide (unknown parts not regenerated)', () => {
    const { pkg } = makePackage();
    const originalImage = getPart(pkg, 'ppt/media/image1.png');
    const originalSlide2 = getPart(pkg, SLIDE2_PATH);

    const patched = patchSlideText(pkg, SLIDE1_PATH, 'Second line', 'Line two');

    expect(extractSlideTexts(patched, SLIDE1_PATH)).toEqual(['Hello Slide', 'Line two']);
    // Other slide untouched.
    expect(getPart(patched, SLIDE2_PATH)).toBe(originalSlide2);
    expect(extractSlideTexts(patched, SLIDE2_PATH)).toEqual(['Other slide']);
    // Binary/unknown part preserved byte-for-byte.
    expect(getPart(patched, 'ppt/media/image1.png')).toBe(originalImage);
  });

  it('supports Uint8Array slide parts and preserves part type', () => {
    const pkg = createShadowPackage({
      [SLIDE1_PATH]: new TextEncoder().encode(SLIDE1_XML),
      [SLIDE2_PATH]: SLIDE2_XML,
    });

    const patched = patchSlideText(pkg, SLIDE1_PATH, 'Hello Slide', 'Binary ok');
    const part = getPart(patched, SLIDE1_PATH);
    expect(part).toBeInstanceOf(Uint8Array);
    expect(extractSlideTexts(patched, SLIDE1_PATH)).toEqual(['Binary ok', 'Second line']);
    // Other part reference preserved.
    expect(getPart(patched, SLIDE2_PATH)).toBe(getPart(pkg, SLIDE2_PATH));
  });

  it('throws on missing slide part or missing text target', () => {
    const { pkg } = makePackage();
    expect(() => extractSlideTexts(pkg, 'ppt/slides/slide99.xml')).toThrow(/missing required part/);
    expect(() => patchSlideText(pkg, 'ppt/slides/slide99.xml', 'x', 'y')).toThrow(/missing required part/);
    expect(() => patchSlideText(pkg, SLIDE1_PATH, 'NOT THERE', 'y')).toThrow(/text not found/);
  });
});
