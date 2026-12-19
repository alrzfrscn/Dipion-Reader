/**
 * Authoring transaction channel (ADR-0006).
 *
 * Path-based ops (`set` / `delete` / `insert`) mutate a deep clone of the UDM
 * and return inverse ops so a single transaction is one undo unit. Canonical
 * AI-shaped `EditOp[]` batches can also pass through after `validateEditOps`.
 */
import type { EditOp, UdmDocument } from '../core-model/types';
import { applyEditOps } from '../core-model/applyEditOp';
import { validateEditOps } from '../core-model/validateEditOp';

export interface EditOpLike {
  op: string;
  path: string;
  value?: unknown;
}

export interface AuthoringTxResult {
  udm: UdmDocument;
  inverse: EditOpLike[];
}

export interface EditBusOptions {
  label?: string;
}

export interface EditBus {
  /** Applies path ops; returns false and commits nothing when any op is invalid. */
  dispatch(ops: EditOpLike[], opts?: EditBusOptions): boolean;
  /** Validates and applies canonical AI-shaped EditOp[]. */
  dispatchEditOps(ops: EditOp[], opts?: EditBusOptions): boolean;
  /** Pure preview of path ops; null when invalid. */
  preview(ops: EditOpLike[]): AuthoringTxResult | null;
  readonly lastInverse: EditOpLike[] | null;
  readonly lastLabel: string | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function unescapeToken(token: string): string {
  return token.replace(/~1/g, '/').replace(/~0/g, '~');
}

function escapeToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

function parsePointer(path: string): string[] {
  if (typeof path !== 'string' || !path.startsWith('/')) {
    throw new Error(`Path must be a JSON pointer starting with "/": ${String(path)}`);
  }
  const raw = path.slice(1).split('/');
  if (raw.length === 0 || raw.some((part) => part.length === 0)) {
    throw new Error(`Invalid empty path segment: ${path}`);
  }
  return raw.map((part) => {
    const token = unescapeToken(part);
    if (UNSAFE_KEYS.has(token)) throw new Error(`Unsafe path segment: ${token}`);
    return token;
  });
}

function canonicalPointer(parentTokens: string[], lastKey: string | number): string {
  return '/' + [...parentTokens.map(escapeToken), escapeToken(String(lastKey))].join('/');
}

function parseArrayIndex(token: string, length: number, allowAppendDash: boolean, allowEqualLength: boolean): number {
  if (token === '-' && allowAppendDash) return length;
  if (!/^(0|[1-9][0-9]*)$/.test(token)) throw new Error(`Invalid array index: ${token}`);
  const index = Number(token);
  if (index > length || (!allowEqualLength && index === length)) {
    throw new Error(`Array index out of range: ${token}`);
  }
  return index;
}

interface ResolvedParent {
  container: Record<string, unknown> | unknown[];
  key: string | number;
  exists: boolean;
}

function resolveParent(root: unknown, tokens: string[]): ResolvedParent {
  let current: any = root;
  for (let i = 0; i < tokens.length - 1; i++) {
    const token = tokens[i];
    if (Array.isArray(current)) {
      const index = parseArrayIndex(token, current.length, false, false);
      current = current[index];
    } else if (isRecord(current) && Object.prototype.hasOwnProperty.call(current, token)) {
      current = current[token];
    } else {
      throw new Error(`Path not found at segment "${token}"`);
    }
    if (current === null || typeof current !== 'object') {
      throw new Error(`Path parent is not a container at segment "${token}"`);
    }
  }
  const last = tokens[tokens.length - 1];
  if (Array.isArray(current)) {
    const index = parseArrayIndex(last, current.length, true, true);
    return { container: current, key: index, exists: index < current.length };
  }
  if (!isRecord(current)) throw new Error('Target parent is not an object');
  return { container: current, key: last, exists: Object.prototype.hasOwnProperty.call(current, last) };
}

function applyOne(doc: UdmDocument, op: EditOpLike): EditOpLike[] {
  if (!isRecord(op) || typeof op.op !== 'string' || typeof op.path !== 'string') {
    throw new Error('Operation must be an object with string op and path');
  }
  if (op.op !== 'set' && op.op !== 'delete' && op.op !== 'insert') {
    throw new Error(`Unsupported authoring op: ${op.op}`);
  }
  if (op.op !== 'delete' && op.value === undefined) {
    throw new Error(`${op.op} requires a defined value`);
  }
  const tokens = parsePointer(op.path);
  const parentTokens = tokens.slice(0, -1);
  const resolved = resolveParent(doc, tokens);
  const { container, key, exists } = resolved;
  const inversePath = canonicalPointer(parentTokens, key);

  if (op.op === 'set') {
    const nextValue = structuredClone(op.value);
    if (Array.isArray(container)) {
      const index = key as number;
      const previous = structuredClone(container[index]);
      if (index === container.length) container.push(nextValue);
      else container[index] = nextValue;
      return [exists ? { op: 'set', path: inversePath, value: previous } : { op: 'delete', path: inversePath }];
    }
    const previous = exists ? structuredClone(container[key as string]) : undefined;
    container[key as string] = nextValue;
    return [exists ? { op: 'set', path: inversePath, value: previous } : { op: 'delete', path: inversePath }];
  }

  if (op.op === 'insert') {
    if (!Array.isArray(container)) throw new Error(`insert requires an array target: ${op.path}`);
    const index = parseArrayIndex(tokens[tokens.length - 1], container.length, true, true);
    const insertPath = canonicalPointer(parentTokens, index);
    container.splice(index, 0, structuredClone(op.value));
    return [{ op: 'delete', path: insertPath }];
  }

  // delete
  if (!exists) throw new Error(`Cannot delete missing path: ${op.path}`);
  if (Array.isArray(container)) {
    const index = key as number;
    const [previous] = container.splice(index, 1);
    return [{ op: 'insert', path: inversePath, value: structuredClone(previous) }];
  }
  const previous = container[key as string];
  delete container[key as string];
  return [{ op: 'set', path: inversePath, value: structuredClone(previous) }];
}

function isValidUdm(doc: unknown): doc is UdmDocument {
  if (!isRecord(doc)) return false;
  if (typeof doc.schemaVersion !== 'string' || !doc.schemaVersion.startsWith('udm@')) return false;
  if (typeof doc.documentId !== 'string' || !doc.documentId) return false;
  if (typeof doc.rootId !== 'string' || !doc.rootId) return false;
  if (!isRecord(doc.nodes) || !isRecord(doc.nodes[doc.rootId])) return false;
  return true;
}

/**
 * Applies ops atomically to a clone of `udm`. Throws on any invalid op,
 * leaving the caller's document untouched.
 */
export function applyAuthoringOps(udm: UdmDocument, ops: EditOpLike[]): AuthoringTxResult {
  if (!isValidUdm(udm)) throw new Error('Base document is not a valid UDM');
  if (!Array.isArray(ops)) throw new Error('ops must be an array');
  const next = structuredClone(udm);
  const inverse: EditOpLike[] = [];
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index];
    let inverses: EditOpLike[];
    try {
      inverses = applyOne(next, op);
    } catch (error) {
      throw new Error(
        `Invalid authoring op #${index}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    inverse.unshift(...inverses);
  }
  if (!isValidUdm(next)) throw new Error('Transaction would leave an invalid UDM');
  return { udm: next, inverse };
}

/** Applies a canonical EditOp[] batch after contract validation; null when rejected. */
export function applyValidatedEditOps(udm: UdmDocument, ops: EditOp[]): AuthoringTxResult | null {
  if (!Array.isArray(ops)) return null;
  const validation = validateEditOps(udm, { version: 'editop@1', ops });
  if (!validation.ok) return null;
  try {
    const result = applyEditOps(udm, ops);
    return { udm: result.doc, inverse: result.inverseOps as unknown as EditOpLike[] };
  } catch {
    return null;
  }
}

export function createEditBus(
  get: () => UdmDocument,
  commit: (next: UdmDocument) => void,
): EditBus {
  let lastInverse: EditOpLike[] | null = null;
  let lastLabel: string | undefined;

  const accept = (result: AuthoringTxResult | null, opts?: EditBusOptions): boolean => {
    if (!result) return false;
    commit(result.udm);
    lastInverse = result.inverse;
    lastLabel = opts?.label;
    return true;
  };

  return {
    dispatch(ops, opts) {
      let result: AuthoringTxResult;
      try {
        result = applyAuthoringOps(get(), ops);
      } catch {
        return false;
      }
      return accept(result, opts);
    },
    dispatchEditOps(ops, opts) {
      const result = applyValidatedEditOps(get(), ops);
      return accept(result, opts);
    },
    preview(ops) {
      try {
        return applyAuthoringOps(get(), ops);
      } catch {
        return null;
      }
    },
    get lastInverse() {
      return lastInverse;
    },
    get lastLabel() {
      return lastLabel;
    },
  };
}
