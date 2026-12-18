import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { packOoxml, unpackOoxml } from '../../src/authoring-core/adapters-ooxml/zip';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const fixture = {
  '[Content_Types].xml': '<?xml version="1.0"?><Types/>',
  '_rels/.rels': '<?xml version="1.0"?><Relationships/>',
  'word/document.xml': '<?xml version="1.0"?><w:document><w:body><w:p/></w:body></w:document>',
};

describe('ooxml zip', () => {
  it('round-trips parts with byte-equal contents', () => {
    const packed = packOoxml(fixture);
    const unpacked = unpackOoxml(packed);

    expect(Object.keys(unpacked).sort()).toEqual(Object.keys(fixture).sort());

    const decoder = new TextDecoder('utf-8');
    for (const key of Object.keys(fixture)) {
      expect(decoder.decode(unpacked[key])).toBe(fixture[key]);
    }
  });

  it('round-trips binary parts byte-for-byte', () => {
    const bytes = new Uint8Array([0, 1, 2, 3, 255, 254, 65, 66, 0]);
    const packed = packOoxml({
      'word/media/image1.png': bytes,
      '[Content_Types].xml': fixture['[Content_Types].xml'],
    });
    const unpacked = unpackOoxml(packed);

    expect(Array.from(unpacked['word/media/image1.png'])).toEqual(Array.from(bytes));
    expect(new TextDecoder().decode(unpacked['[Content_Types].xml'])).toBe(
      fixture['[Content_Types].xml'],
    );
  });

  it('is deterministic (same input -> identical bytes) regardless of key order', () => {
    const a = packOoxml({
      'word/document.xml': fixture['word/document.xml'],
      '[Content_Types].xml': fixture['[Content_Types].xml'],
      '_rels/.rels': fixture['_rels/.rels'],
    });
    const b = packOoxml({
      '_rels/.rels': fixture['_rels/.rels'],
      '[Content_Types].xml': fixture['[Content_Types].xml'],
      'word/document.xml': fixture['word/document.xml'],
    });

    expect(sha256(a)).toBe(sha256(b));
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('round-trips bytes (pack output is stable after unpack/pack)', () => {
    const packed1 = packOoxml(fixture);
    const unpacked = unpackOoxml(packed1);
    const packed2 = packOoxml(unpacked);

    expect(Array.from(packed2)).toEqual(Array.from(packed1));
    expect(sha256(packed2)).toBe(sha256(packed1));
  });
});
