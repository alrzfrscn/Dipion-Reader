import { describe, expect, it } from 'vitest';
import {
  applySurgicalPatch,
  createShadowPackage,
  getPart,
  listParts,
  preserveUnknownParts,
  setPart,
} from '../../src/authoring-core/adapters-ooxml/shadowPackage';

describe('shadowPackage (OOXML adapter stub)', () => {
  it('lists parts deterministically (lexicographic), independent of insertion order', () => {
    const pkg = createShadowPackage({
      'word/styles.xml': '<styles/>',
      '[Content_Types].xml': '<Types/>',
      'word/document.xml': '<document/>',
      '_rels/.rels': '<Relationships/>',
    });

    expect(listParts(pkg)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml',
      'word/styles.xml',
    ]);

    // Same parts, different insertion order -> same deterministic listing.
    const pkg2 = createShadowPackage({
      '_rels/.rels': '<Relationships/>',
      'word/document.xml': '<document/>',
      '[Content_Types].xml': '<Types/>',
      'word/styles.xml': '<styles/>',
    });
    expect(listParts(pkg2)).toEqual(listParts(pkg));
  });

  it('applies surgical patch to only the target part (other parts unchanged)', () => {
    const originalBin = new Uint8Array([1, 2, 3, 4, 5]);
    const pkg = createShadowPackage({
      'word/document.xml': '<w:document><w:body><w:p/></w:body></w:document>',
      'word/media/image1.png': originalBin,
    });

    const patched = applySurgicalPatch(
      pkg,
      'word/document.xml',
      '<w:p/>',
      '<w:p><w:r><w:t>Hello</w:t></w:r></w:p>',
    );

    // Target part changed.
    expect(getPart(patched, 'word/document.xml')).toBe(
      '<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>',
    );

    // Non-target part is preserved byte-for-byte (same reference).
    expect(getPart(patched, 'word/media/image1.png')).toBe(getPart(pkg, 'word/media/image1.png'));
    expect(Array.from(getPart(patched, 'word/media/image1.png') as Uint8Array)).toEqual([
      1, 2, 3, 4, 5,
    ]);

    // Original package is not mutated.
    expect(getPart(pkg, 'word/document.xml')).toBe(
      '<w:document><w:body><w:p/></w:body></w:document>',
    );
  });

  it('preserveUnknownParts keeps unknown parts byte-for-byte from original', () => {
    const unknownBytes = new Uint8Array([10, 20, 30, 40, 255]);
    const original = createShadowPackage({
      'word/document.xml': '<doc>v1</doc>',
      'word/embeddings/oleObject1.bin': unknownBytes,
      'customXml/item1.xml': '<custom>original</custom>',
    });

    // Simulate a modified package that touched an understood part but also
    // (incorrectly) tampered with unknown parts. The merge must ignore tampering.
    const modified = setPart(
      setPart(
        setPart(original, 'word/document.xml', '<doc>v2</doc>'),
        'customXml/item1.xml',
        '<custom>TAMPERED</custom>',
      ),
      'word/embeddings/oleObject1.bin',
      new Uint8Array([99, 99, 99]),
    );

    const merged = preserveUnknownParts(original, modified, new Set(['word/document.xml']));

    // Understood part takes the modified value.
    expect(getPart(merged, 'word/document.xml')).toBe('<doc>v2</doc>');

    // Unknown parts preserved byte-for-byte: same reference as original, not modified.
    expect(getPart(merged, 'customXml/item1.xml')).toBe(getPart(original, 'customXml/item1.xml'));
    expect(getPart(merged, 'customXml/item1.xml')).toBe('<custom>original</custom>');

    const mergedBin = getPart(merged, 'word/embeddings/oleObject1.bin') as Uint8Array;
    const originalBin = getPart(original, 'word/embeddings/oleObject1.bin') as Uint8Array;
    expect(mergedBin).toBe(originalBin); // same reference = byte-for-byte preserved
    expect(Array.from(mergedBin)).toEqual([10, 20, 30, 40, 255]);
  });
});
