/**
 * Deterministic OOXML/OPC ZIP packaging (STORE, no compression).
 * Adapted from the same deterministic ZIP approach used by sciPackage.
 * - Entries sorted lexicographically by name.
 * - Fixed DOS timestamp: 1980-01-01 00:00:00.
 * - No extra fields, no comments.
 * This is an adapter utility; the UDM remains the source of truth.
 */

const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const METHOD_STORE = 0;
const VERSION = 20; // 2.0

let _crcTable: Uint32Array | null = null;
function crc32Table(): Uint32Array {
  if (_crcTable) return _crcTable;
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  _crcTable = t;
  return t;
}

function crc32(buf: Uint8Array): number {
  const table = crc32Table();
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const utf8 = new TextEncoder();
const utf8Dec = new TextDecoder('utf-8');

function toBytes(data: Uint8Array | string): Uint8Array {
  if (typeof data === 'string') return utf8.encode(data);
  // Copy to avoid sharing/mutation surprises.
  return new Uint8Array(data);
}

function u16(view: DataView, off: number, v: number): void {
  view.setUint16(off, v & 0xffff, true);
}
function u32(view: DataView, off: number, v: number): void {
  view.setUint32(off, v >>> 0, true);
}

function concat(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

type Entry = { name: string; nameBytes: Uint8Array; data: Uint8Array; crc: number };

export function packOoxml(parts: Record<string, Uint8Array | string>): Uint8Array {
  const names = Object.keys(parts).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const entries: Entry[] = names.map((name) => {
    const nameBytes = utf8.encode(name);
    const data = toBytes(parts[name]);
    return { name, nameBytes, data, crc: crc32(data) };
  });

  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const e of entries) {
    const local = new Uint8Array(30 + e.nameBytes.length);
    const lv = new DataView(local.buffer);
    u32(lv, 0, SIG_LOCAL);
    u16(lv, 4, VERSION);
    u16(lv, 6, 0); // flags
    u16(lv, 8, METHOD_STORE);
    u16(lv, 10, DOS_TIME);
    u16(lv, 12, DOS_DATE);
    u32(lv, 14, e.crc);
    u32(lv, 18, e.data.length); // compressed size
    u32(lv, 22, e.data.length); // uncompressed size
    u16(lv, 26, e.nameBytes.length);
    u16(lv, 28, 0); // extra len
    local.set(e.nameBytes, 30);

    localChunks.push(local, e.data);

    const central = new Uint8Array(46 + e.nameBytes.length);
    const cv = new DataView(central.buffer);
    u32(cv, 0, SIG_CENTRAL);
    u16(cv, 4, VERSION); // version made by
    u16(cv, 6, VERSION); // version needed
    u16(cv, 8, 0); // flags
    u16(cv, 10, METHOD_STORE);
    u16(cv, 12, DOS_TIME);
    u16(cv, 14, DOS_DATE);
    u32(cv, 16, e.crc);
    u32(cv, 20, e.data.length);
    u32(cv, 24, e.data.length);
    u16(cv, 28, e.nameBytes.length);
    u16(cv, 30, 0); // extra
    u16(cv, 32, 0); // comment
    u16(cv, 34, 0); // disk start
    u16(cv, 36, 0); // internal attrs
    u32(cv, 38, 0); // external attrs
    u32(cv, 42, offset); // local header offset
    central.set(e.nameBytes, 46);
    centralChunks.push(central);

    offset += local.length + e.data.length;
  }

  const centralOffset = offset;
  let centralSize = 0;
  for (const c of centralChunks) centralSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  u32(ev, 0, SIG_EOCD);
  u16(ev, 4, 0); // disk number
  u16(ev, 6, 0); // central dir disk
  u16(ev, 8, entries.length); // entries on disk
  u16(ev, 10, entries.length); // total entries
  u32(ev, 12, centralSize);
  u32(ev, 16, centralOffset);
  u16(ev, 20, 0); // comment len

  return concat([...localChunks, ...centralChunks, eocd]);
}

export function unpackOoxml(bytes: Uint8Array): Record<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Find EOCD by scanning backward (no comment in our format, but be safe).
  let eocdOff = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      eocdOff = i;
      break;
    }
  }
  if (eocdOff < 0) throw new Error('ooxml: invalid package (missing EOCD)');

  const totalEntries = view.getUint16(eocdOff + 10, true);
  let centralOff = view.getUint32(eocdOff + 16, true);
  const out: Record<string, Uint8Array> = {};

  for (let i = 0; i < totalEntries; i++) {
    if (view.getUint32(centralOff, true) !== SIG_CENTRAL) {
      throw new Error('ooxml: invalid central directory entry');
    }
    const compression = view.getUint16(centralOff + 10, true);
    const crc = view.getUint32(centralOff + 16, true);
    const compSize = view.getUint32(centralOff + 20, true);
    const nameLen = view.getUint16(centralOff + 28, true);
    const extraLen = view.getUint16(centralOff + 30, true);
    const commentLen = view.getUint16(centralOff + 32, true);
    const localOff = view.getUint32(centralOff + 42, true);
    const nameBytes = bytes.slice(centralOff + 46, centralOff + 46 + nameLen);
    const name = utf8Dec.decode(nameBytes);

    if (view.getUint32(localOff, true) !== SIG_LOCAL) {
      throw new Error(`ooxml: invalid local header for ${name}`);
    }
    const lhNameLen = view.getUint16(localOff + 26, true);
    const lhExtraLen = view.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lhNameLen + lhExtraLen;
    const data = bytes.slice(dataStart, dataStart + compSize);

    if (compression !== METHOD_STORE) {
      throw new Error(`ooxml: unsupported compression method ${compression} for ${name}`);
    }
    const actualCrc = crc32(data);
    if (actualCrc !== crc) {
      throw new Error(`ooxml: crc mismatch for ${name}`);
    }

    out[name] = data;
    centralOff += 46 + nameLen + extraLen + commentLen;
  }

  return out;
}
