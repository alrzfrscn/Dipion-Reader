import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { packSci, unpackSci } from '../../src/authoring-core/core-model/sciPackage';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const fixture = {
  'manifest.json': JSON.stringify({ format: 'sci@1', title: 'Test' }),
  'model/udm.json': JSON.stringify({ schemaVersion: 'udm@1.0.0', documentId: 'doc1', rootId: 'r', nodes: {} }),
  'provenance/log.json': JSON.stringify({ entries: [{ id: 'p1', actor: 'human' }] }),
};

describe('sciPackage', () => {
  it('packs identical input to identical bytes (deterministic hash)', async () => {
    const a = await packSci(fixture);
    const b = await packSci(fixture);
    expect(sha256(a)).toBe(sha256(b));
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('is deterministic regardless of input key order', async () => {
    const a = await packSci({
      'provenance/log.json': fixture['provenance/log.json'],
      'manifest.json': fixture['manifest.json'],
      'model/udm.json': fixture['model/udm.json'],
    });
    const b = await packSci({
      'model/udm.json': fixture['model/udm.json'],
      'manifest.json': fixture['manifest.json'],
      'provenance/log.json': fixture['provenance/log.json'],
    });
    expect(sha256(a)).toBe(sha256(b));
  });

  it('round-trips required entries with byte-equal contents', async () => {
    const packed = await packSci(fixture);
    const unpacked = await unpackSci(packed);

    expect(Object.keys(unpacked).sort()).toEqual([
      'manifest.json',
      'model/udm.json',
      'provenance/log.json',
    ]);

    const decoder = new TextDecoder('utf-8');
    for (const key of Object.keys(fixture)) {
      expect(decoder.decode(unpacked[key])).toBe(fixture[key]);
    }
  });

  it('accepts Uint8Array values and round-trips bytes exactly', async () => {
    const bytes = new Uint8Array([0, 1, 2, 255, 65, 66, 67]);
    const packed = await packSci({ 'bin/data.bin': bytes, 'manifest.json': fixture['manifest.json'] });
    const unpacked = await unpackSci(packed);
    expect(Array.from(unpacked['bin/data.bin'])).toEqual(Array.from(bytes));
    expect(new TextDecoder().decode(unpacked['manifest.json'])).toBe(fixture['manifest.json']);
  });

  it('sorts entry names lexicographically in the package', async () => {
    const packed = await packSci({
      'z-last.txt': 'z',
      'a-first.txt': 'a',
      'm-mid.txt': 'm',
    });
    const unpacked = await unpackSci(packed);
    // Object key order follows insertion in our unpacker; central dir order is the source of truth.
    expect(Object.keys(unpacked)).toEqual(['a-first.txt', 'm-mid.txt', 'z-last.txt']);
  });
});
