/**
 * Local persistence adapter for .sci document packages.
 * Source of truth remains the UDM; this stores packaged bytes.
 */
import { packSci, unpackSci } from '../core-model/sciPackage';

export interface StorageAdapter {
  get(key: string): Promise<Uint8Array | null>;
  set(key: string, value: Uint8Array): Promise<void>;
  remove(key: string): Promise<void>;
  listKeys(prefix?: string): Promise<string[]>;
}

export class MemoryStorageAdapter implements StorageAdapter {
  private readonly map = new Map<string, Uint8Array>();

  async get(key: string): Promise<Uint8Array | null> {
    const value = this.map.get(key);
    if (!value) return null;
    // Return a copy to preserve isolation.
    return new Uint8Array(value);
  }

  async set(key: string, value: Uint8Array): Promise<void> {
    this.map.set(key, new Uint8Array(value));
  }

  async remove(key: string): Promise<void> {
    this.map.delete(key);
  }

  async listKeys(prefix?: string): Promise<string[]> {
    const keys: string[] = [];
    for (const key of this.map.keys()) {
      if (prefix === undefined || key.startsWith(prefix)) keys.push(key);
    }
    keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return keys;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  // btoa is available in browsers and modern Node.
  const btoaFn = (globalThis as unknown as { btoa?: (s: string) => string }).btoa;
  if (typeof btoaFn !== 'function') {
    throw new Error('Base64 encoding is not available in this environment');
  }
  return btoaFn(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const atobFn = (globalThis as unknown as { atob?: (s: string) => string }).atob;
  if (typeof atobFn !== 'function') {
    throw new Error('Base64 decoding is not available in this environment');
  }
  const binary = atobFn(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

type LocalStorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
};

function getBrowserLocalStorage(): LocalStorageLike {
  const ls = (globalThis as unknown as { localStorage?: LocalStorageLike }).localStorage;
  if (!ls || typeof ls.getItem !== 'function' || typeof ls.setItem !== 'function') {
    throw new Error('BrowserLocalStorageAdapter requires a browser localStorage environment');
  }
  return ls;
}

/**
 * Adapter backed by browser localStorage.
 * Guarded for non-browser environments: constructing or using it outside a
 * browser (no global localStorage) throws a clear error.
 */
export class BrowserLocalStorageAdapter implements StorageAdapter {
  private readonly storage: LocalStorageLike;

  constructor(storage?: LocalStorageLike) {
    this.storage = storage ?? getBrowserLocalStorage();
  }

  async get(key: string): Promise<Uint8Array | null> {
    const raw = this.storage.getItem(key);
    if (raw === null) return null;
    return base64ToBytes(raw);
  }

  async set(key: string, value: Uint8Array): Promise<void> {
    this.storage.setItem(key, bytesToBase64(value));
  }

  async remove(key: string): Promise<void> {
    this.storage.removeItem(key);
  }

  async listKeys(prefix?: string): Promise<string[]> {
    const keys: string[] = [];
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i);
      if (key === null) continue;
      if (prefix === undefined || key.startsWith(prefix)) keys.push(key);
    }
    keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return keys;
  }
}

const DOC_PREFIX = 'sci:doc:';

export function documentStorageKey(docId: string): string {
  return `${DOC_PREFIX}${docId}`;
}

export function documentIdFromStorageKey(key: string): string | null {
  if (!key.startsWith(DOC_PREFIX)) return null;
  const id = key.slice(DOC_PREFIX.length);
  return id.length > 0 ? id : null;
}

/**
 * Pack document parts into a .sci package and persist via the adapter.
 * Returns the packed bytes (deterministic for identical input).
 */
export async function saveDocument(
  adapter: StorageAdapter,
  docId: string,
  parts: Record<string, Uint8Array | string>,
): Promise<Uint8Array> {
  const bytes = await packSci(parts);
  await adapter.set(documentStorageKey(docId), bytes);
  return bytes;
}

/**
 * Load a .sci package from the adapter and unpack its parts.
 * Returns null when the document does not exist.
 */
export async function loadDocument(
  adapter: StorageAdapter,
  docId: string,
): Promise<Record<string, Uint8Array> | null> {
  const bytes = await adapter.get(documentStorageKey(docId));
  if (!bytes) return null;
  return unpackSci(bytes);
}

/**
 * List stored document IDs (without the storage prefix), sorted lexicographically.
 */
export async function listDocuments(adapter: StorageAdapter): Promise<string[]> {
  const keys = await adapter.listKeys(DOC_PREFIX);
  const ids: string[] = [];
  for (const key of keys) {
    const id = documentIdFromStorageKey(key);
    if (id !== null) ids.push(id);
  }
  return ids;
}
