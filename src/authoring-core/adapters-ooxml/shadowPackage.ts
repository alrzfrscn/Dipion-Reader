/**
 * OOXML Shadow Package adapter (foundation).
 *
 * Represents an OOXML/OPC package as a plain map of part path -> bytes/text.
 * This is an ADAPTER boundary, not the Authoring Core's source of truth (UDM is).
 *
 * Key invariant: unknown parts are preserved byte-for-byte on save/patch.
 * Only "understood" parts may be surgically patched.
 */

export type ShadowPart = Uint8Array | string;
export type ShadowPackage = Readonly<Record<string, ShadowPart>>;

function copyPart(part: ShadowPart): ShadowPart {
  if (typeof part === 'string') return part;
  // Copy bytes so callers cannot mutate package contents after creation.
  return new Uint8Array(part);
}

function assertPartPath(partPath: string): void {
  if (!partPath || partPath.trim().length === 0) {
    throw new Error('shadowPackage: partPath must be a non-empty string');
  }
}

/**
 * Create a shadow package from a path->part map.
 * Entry order is not significant; listParts() is the canonical deterministic view.
 * Binary parts are copied defensively.
 */
export function createShadowPackage(
  parts: Record<string, ShadowPart>,
): ShadowPackage {
  const out: Record<string, ShadowPart> = {};
  for (const [path, part] of Object.entries(parts)) {
    assertPartPath(path);
    out[path] = copyPart(part);
  }
  return out;
}

/** Read a part. Returns undefined when missing. */
export function getPart(pkg: ShadowPackage, partPath: string): ShadowPart | undefined {
  return pkg[partPath];
}

/** Return a new package with the given part set (immutable update). */
export function setPart(
  pkg: ShadowPackage,
  partPath: string,
  value: ShadowPart,
): ShadowPackage {
  assertPartPath(partPath);
  return { ...pkg, [partPath]: copyPart(value) };
}

/** Deterministic (lexicographic) list of part paths. */
export function listParts(pkg: ShadowPackage): string[] {
  return Object.keys(pkg).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function toBytes(value: Uint8Array | string): Uint8Array {
  return typeof value === 'string' ? new TextEncoder().encode(value) : value;
}

function indexOfSubarray(haystack: Uint8Array, needle: Uint8Array): number {
  if (needle.length === 0) return 0;
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function replaceOnceBytes(
  haystack: Uint8Array,
  needle: Uint8Array,
  replacement: Uint8Array,
): Uint8Array {
  const idx = indexOfSubarray(haystack, needle);
  if (idx < 0) throw new Error('shadowPackage: surgical patch target not found');
  const out = new Uint8Array(haystack.length - needle.length + replacement.length);
  out.set(haystack.subarray(0, idx), 0);
  out.set(replacement, idx);
  out.set(haystack.subarray(idx + needle.length), idx + replacement.length);
  return out;
}

/**
 * Surgically patch a single understood part by replacing the first occurrence
 * of `find` with `replace`. Supports string parts and binary (Uint8Array) parts.
 *
 * Only the target part is modified; all other parts keep their identity.
 * Throws if the part is missing or the target is not found (no silent corruption).
 */
export function applySurgicalPatch(
  pkg: ShadowPackage,
  partPath: string,
  find: ShadowPart,
  replace: ShadowPart,
): ShadowPackage {
  const existing = pkg[partPath];
  if (existing === undefined) {
    throw new Error(`shadowPackage: cannot patch missing part '${partPath}'`);
  }

  let next: ShadowPart;
  if (typeof existing === 'string') {
    const haystack = existing;
    const needle = typeof find === 'string' ? find : new TextDecoder('utf-8').decode(find);
    const repl = typeof replace === 'string' ? replace : new TextDecoder('utf-8').decode(replace);
    const idx = haystack.indexOf(needle);
    if (idx < 0) throw new Error('shadowPackage: surgical patch target not found');
    next = haystack.slice(0, idx) + repl + haystack.slice(idx + needle.length);
  } else {
    const needle = toBytes(find);
    const repl = toBytes(replace);
    next = replaceOnceBytes(existing, needle, repl);
  }

  // New package object; unchanged parts keep the same reference (byte-for-byte identity).
  return { ...pkg, [partPath]: next };
}

/**
 * Merge a modified package back over an original while preserving unknown parts
 * byte-for-byte.
 *
 * - Paths in `understoodPaths`: taken from `modified` when present (the patched
 *   version), otherwise fall back to original.
 * - Paths NOT in `understoodPaths`: taken from `original` exactly as-is
 *   (same reference / byte-for-byte preserved), even if `modified` changed them.
 * - Understood paths that are newly added in `modified` (not in original) are kept.
 *
 * This is the core OOXML fidelity invariant: we never rewrite bytes we don't understand.
 */
export function preserveUnknownParts(
  original: ShadowPackage,
  modified: ShadowPackage,
  understoodPaths: ReadonlySet<string> | readonly string[],
): ShadowPackage {
  const understood = understoodPaths instanceof Set
    ? understoodPaths
    : new Set(understoodPaths);

  const out: Record<string, ShadowPart> = {};

  // Start from original: preserve unknowns byte-for-byte, allow understood to update.
  for (const path of Object.keys(original)) {
    if (understood.has(path)) {
      out[path] = Object.prototype.hasOwnProperty.call(modified, path)
        ? (modified[path] as ShadowPart)
        : original[path];
    } else {
      // Byte-for-byte preservation: keep the original reference/value.
      out[path] = original[path];
    }
  }

  // Include understood parts that were added by the modification (new parts).
  for (const path of Object.keys(modified)) {
    if (!Object.prototype.hasOwnProperty.call(out, path) && understood.has(path)) {
      out[path] = modified[path] as ShadowPart;
    }
  }

  return out;
}
