import { describe, expect, it } from 'vitest';
import {
  BrowserLocalStorageAdapter,
  MemoryStorageAdapter,
  documentIdFromStorageKey,
  documentStorageKey,
  listDocuments,
  loadDocument,
  saveDocument,
} from '../../src/authoring-core/persistence/localStore';

function sampleParts(): Record<string, Uint8Array | string> {
  return {
    'manifest.json': JSON.stringify({ format: 'sci@1', title: 'Doc' }),
    'model/udm.json': JSON.stringify({ schemaVersion: 'udm@1.0.0', documentId: 'doc1', rootId: 'r', nodes: {} }),
    'provenance/log.json': JSON.stringify({ entries: [{ id: 'p1', actor: 'human' }] }),
  };
}

describe('MemoryStorageAdapter', () => {
  it('get/set/remove/listKeys round trip bytes', async () => {
    const adapter = new MemoryStorageAdapter();
    expect(await adapter.get('missing')).toBeNull();

    const bytes = new Uint8Array([0, 1, 2, 255, 65]);
    await adapter.set('k', bytes);
    const got = await adapter.get('k');
    expect(Array.from(got ?? [])).toEqual([0, 1, 2, 255, 65]);

    // Stored copy is isolated from caller mutations.
    bytes[0] = 9;
    expect(Array.from((await adapter.get('k')) ?? [])).toEqual([0, 1, 2, 255, 65]);

    expect(await adapter.listKeys()).toEqual(['k']);
    await adapter.remove('k');
    expect(await adapter.get('k')).toBeNull();
  });

  it('listKeys filters by prefix and sorts', async () => {
    const adapter = new MemoryStorageAdapter();
    await adapter.set('b:2', new Uint8Array([2]));
    await adapter.set('a:1', new Uint8Array([1]));
    await adapter.set('b:1', new Uint8Array([3]));
    expect(await adapter.listKeys('b:')).toEqual(['b:1', 'b:2']);
    expect(await adapter.listKeys()).toEqual(['a:1', 'b:1', 'b:2']);
  });
});

describe('BrowserLocalStorageAdapter', () => {
  it('is guarded for non-browser environments', () => {
    const original = (globalThis as unknown as { localStorage?: unknown }).localStorage;
    // Ensure localStorage is not present (Node test environment).
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
    expect(() => new BrowserLocalStorageAdapter()).toThrow(/localStorage/);
    // Restore (in case environment had it).
    if (original !== undefined) {
      (globalThis as unknown as { localStorage?: unknown }).localStorage = original;
    }
  });

  it('works with an injected localStorage-like storage', async () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      key: (index: number) => Array.from(store.keys()).sort()[index] ?? null,
      get length() {
        return store.size;
      },
    };

    const adapter = new BrowserLocalStorageAdapter(fakeStorage);
    const bytes = new Uint8Array([10, 20, 30, 255, 0]);
    await adapter.set('doc', bytes);
    expect(Array.from((await adapter.get('doc')) ?? [])).toEqual([10, 20, 30, 255, 0]);
    expect(await adapter.listKeys()).toEqual(['doc']);
    await adapter.remove('doc');
    expect(await adapter.get('doc')).toBeNull();
  });
});

describe('document persistence (sci pack/unpack)', () => {
  it('round trips doc bytes via save/load using MemoryStorageAdapter', async () => {
    const adapter = new MemoryStorageAdapter();
    const parts = sampleParts();

    const savedBytes = await saveDocument(adapter, 'doc-1', parts);
    expect(savedBytes).toBeInstanceOf(Uint8Array);
    expect(savedBytes.length).toBeGreaterThan(0);

    // Raw stored bytes round-trip exactly.
    const raw = await adapter.get(documentStorageKey('doc-1'));
    expect(raw).not.toBeNull();
    expect(Array.from(raw ?? [])).toEqual(Array.from(savedBytes));

    // Loaded document parts round-trip with byte-equal contents.
    const loaded = await loadDocument(adapter, 'doc-1');
    expect(loaded).not.toBeNull();
    const decoder = new TextDecoder('utf-8');
    for (const key of Object.keys(parts)) {
      expect(decoder.decode((loaded as Record<string, Uint8Array>)[key])).toBe(parts[key]);
    }
    expect(Object.keys(loaded as Record<string, Uint8Array>).sort()).toEqual(Object.keys(parts).sort());
  });

  it('saveDocument returns deterministic bytes and loadDocument uses unpackSci', async () => {
    const adapter = new MemoryStorageAdapter();
    const parts = sampleParts();
    const a = await saveDocument(adapter, 'a', parts);
    const b = await saveDocument(adapter, 'b', { ...parts }); // same content
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('loadDocument returns null for missing document', async () => {
    const adapter = new MemoryStorageAdapter();
    expect(await loadDocument(adapter, 'nope')).toBeNull();
  });

  it('listDocuments returns stored document IDs sorted', async () => {
    const adapter = new MemoryStorageAdapter();
    await saveDocument(adapter, 'z-doc', sampleParts());
    await saveDocument(adapter, 'a-doc', sampleParts());
    await adapter.set('unrelated:key', new Uint8Array([1]));
    expect(await listDocuments(adapter)).toEqual(['a-doc', 'z-doc']);
  });

  it('documentStorageKey/documentIdFromStorageKey are inverse for valid keys', () => {
    const key = documentStorageKey('my/doc:1');
    expect(key).toBe('sci:doc:my/doc:1');
    expect(documentIdFromStorageKey(key)).toBe('my/doc:1');
    expect(documentIdFromStorageKey('other')).toBeNull();
    expect(documentIdFromStorageKey('sci:doc:')).toBeNull();
  });
});
