export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [k: string]: JsonValue };

export type OpId = string; // `${clock}:${actor}:${seq}`

type BaseOp = {
  id: OpId;
  actor: string;
  clock: number;
};

export type MapSetOp = BaseOp & {
  t: 'map.set';
  path: string;
  key: string;
  value: JsonValue;
};

export type MapDelOp = BaseOp & {
  t: 'map.del';
  path: string;
  key: string;
};

export type ListInsOp = BaseOp & {
  t: 'list.ins';
  path: string;
  /** id of the element this is inserted after, or null for list head */
  after: OpId | null;
  value: JsonValue;
};

export type ListDelOp = BaseOp & {
  t: 'list.del';
  path: string;
  /** id of the list element (the insert op id) to delete */
  target: OpId;
};

export type Op = MapSetOp | MapDelOp | ListInsOp | ListDelOp;

export type LocalOp =
  | { t: 'map.set'; path: string; key: string; value: JsonValue }
  | { t: 'map.del'; path: string; key: string }
  | { t: 'list.insert'; path: string; index: number; value: JsonValue }
  | { t: 'list.delete'; path: string; index: number };

export type Doc = {
  actor: string;
  clock: number;
  seq: number;
  /** All ops seen, keyed by op id for dedupe. */
  ops: Record<OpId, Op>;
};

function cmpId(a: { clock: number; actor: string; id?: string }, b: { clock: number; actor: string; id?: string }): number {
  if (a.clock !== b.clock) return a.clock - b.clock;
  if (a.actor !== b.actor) return a.actor < b.actor ? -1 : a.actor > b.actor ? 1 : 0;
  const ai = a.id ?? '';
  const bi = b.id ?? '';
  if (ai === bi) return 0;
  return ai < bi ? -1 : 1;
}

function winsLww(
  incoming: { clock: number; actor: string },
  current: { clock: number; actor: string } | undefined,
): boolean {
  if (!current) return true;
  if (incoming.clock !== current.clock) return incoming.clock > current.clock;
  return incoming.actor > current.actor;
}

function cloneDoc(doc: Doc): Doc {
  const ops: Record<OpId, Op> = {};
  for (const k of Object.keys(doc.ops)) {
    ops[k] = { ...doc.ops[k] } as Op;
  }
  return { actor: doc.actor, clock: doc.clock, seq: doc.seq, ops };
}

export function createDoc(actor: string): Doc {
  if (!actor) throw new Error('actor is required');
  return { actor, clock: 0, seq: 0, ops: {} };
}

function nextOpId(doc: Doc): { id: OpId; clock: number; seq: number } {
  const clock = doc.clock + 1;
  const seq = doc.seq + 1;
  return { id: `${clock}:${doc.actor}:${seq}`, clock, seq };
}

function addOp(doc: Doc, op: Op): Doc {
  if (doc.ops[op.id]) return doc;
  const next = cloneDoc(doc);
  next.ops[op.id] = op;
  if (op.clock > next.clock) next.clock = op.clock;
  return next;
}

type MapEntry = { value: JsonValue; clock: number; actor: string; deleted: boolean };

function materializeMap(doc: Doc, path: string): Record<string, JsonValue> {
  const byKey = new Map<string, MapEntry>();
  for (const id of Object.keys(doc.ops)) {
    const op = doc.ops[id];
    if (op.t !== 'map.set' && op.t !== 'map.del') continue;
    if (op.path !== path) continue;
    const cur = byKey.get(op.key);
    if (winsLww(op, cur)) {
      byKey.set(op.key, {
        value: op.t === 'map.set' ? op.value : null,
        clock: op.clock,
        actor: op.actor,
        deleted: op.t === 'map.del',
      });
    }
  }
  const out: Record<string, JsonValue> = {};
  const keys = Array.from(byKey.keys()).sort();
  for (const k of keys) {
    const e = byKey.get(k)!;
    if (!e.deleted) out[k] = e.value;
  }
  return out;
}

type ListNode = {
  id: OpId;
  after: OpId | null;
  value: JsonValue;
  clock: number;
  actor: string;
  deleted: boolean;
  delClock: number;
  delActor: string;
};

function materializeList(doc: Doc, path: string): JsonValue[] {
  const nodes = new Map<OpId, ListNode>();
  // Collect inserts.
  for (const id of Object.keys(doc.ops)) {
    const op = doc.ops[id];
    if (op.t !== 'list.ins' || op.path !== path) continue;
    nodes.set(op.id, {
      id: op.id,
      after: op.after,
      value: op.value,
      clock: op.clock,
      actor: op.actor,
      deleted: false,
      delClock: -1,
      delActor: '',
    });
  }
  // Apply deletes (LWW tombstone on element).
  for (const id of Object.keys(doc.ops)) {
    const op = doc.ops[id];
    if (op.t !== 'list.del' || op.path !== path) continue;
    const node = nodes.get(op.target);
    if (!node) continue;
    if (winsLww(op, { clock: node.delClock, actor: node.delActor })) {
      node.deleted = true;
      node.delClock = op.clock;
      node.delActor = op.actor;
    }
  }

  // Build children map: after -> nodes inserted after it.
  const children = new Map<string, ListNode[]>();
  const headKey = '__head__';
  for (const node of nodes.values()) {
    const key = node.after === null ? headKey : node.after;
    const arr = children.get(key) ?? [];
    arr.push(node);
    children.set(key, arr);
  }

  // Sort siblings: descending by (clock, actor, id) so concurrent inserts at
  // same position converge deterministically (RGA-style).
  for (const arr of children.values()) {
    arr.sort((a, b) => {
      const c = cmpId(a, b);
      return -c; // descending
    });
  }

  const out: JsonValue[] = [];
  const visit = (key: string) => {
    const arr = children.get(key);
    if (!arr) return;
    for (const node of arr) {
      if (!node.deleted) out.push(node.value);
      // Visit children of this node (inserted after this node) regardless of tombstone.
      visit(node.id);
    }
  };
  visit(headKey);

  // Also include orphan nodes (whose 'after' target doesn't exist in this list)
  // in a deterministic position at the end. This keeps merge robust.
  const visited = new Set<OpId>();
  const mark = (key: string) => {
    const arr = children.get(key);
    if (!arr) return;
    for (const node of arr) {
      visited.add(node.id);
      mark(node.id);
    }
  };
  mark(headKey);
  const orphans: ListNode[] = [];
  for (const node of nodes.values()) {
    if (!visited.has(node.id)) orphans.push(node);
  }
  if (orphans.length > 0) {
    orphans.sort((a, b) => {
      const c = cmpId(a, b);
      return c === 0 ? 0 : -c;
    });
    // Append orphans in a stable way (treat as after head at end).
    // To be safe, place them after traversal; but better to integrate.
    // Simple: append non-deleted orphans sorted deterministically.
    for (const node of orphans) {
      if (!node.deleted) out.push(node.value);
    }
  }

  return out;
}

function listElementIds(doc: Doc, path: string): OpId[] {
  // Return visible element ids in materialized order.
  const nodes = new Map<OpId, ListNode>();
  for (const id of Object.keys(doc.ops)) {
    const op = doc.ops[id];
    if (op.t !== 'list.ins' || op.path !== path) continue;
    nodes.set(op.id, {
      id: op.id, after: op.after, value: op.value, clock: op.clock, actor: op.actor,
      deleted: false, delClock: -1, delActor: '',
    });
  }
  for (const id of Object.keys(doc.ops)) {
    const op = doc.ops[id];
    if (op.t !== 'list.del' || op.path !== path) continue;
    const node = nodes.get(op.target);
    if (!node) continue;
    if (winsLww(op, { clock: node.delClock, actor: node.delActor })) {
      node.deleted = true;
      node.delClock = op.clock;
      node.delActor = op.actor;
    }
  }
  const children = new Map<string, ListNode[]>();
  const headKey = '__head__';
  for (const node of nodes.values()) {
    const key = node.after === null ? headKey : node.after;
    const arr = children.get(key) ?? [];
    arr.push(node);
    children.set(key, arr);
  }
  for (const arr of children.values()) {
    arr.sort((a, b) => -cmpId(a, b));
  }
  const out: OpId[] = [];
  const visit = (key: string) => {
    const arr = children.get(key);
    if (!arr) return;
    for (const node of arr) {
      if (!node.deleted) out.push(node.id);
      visit(node.id);
    }
  };
  visit(headKey);
  // orphans
  const visited = new Set<OpId>();
  const mark = (key: string) => {
    const arr = children.get(key);
    if (!arr) return;
    for (const node of arr) { visited.add(node.id); mark(node.id); }
  };
  mark(headKey);
  const orphans: ListNode[] = [];
  for (const node of nodes.values()) if (!visited.has(node.id)) orphans.push(node);
  orphans.sort((a, b) => -cmpId(a, b));
  for (const node of orphans) if (!node.deleted) out.push(node.id);
  return out;
}

/**
 * Apply a local operation to the doc. Stamps the op with a lamport clock and
 * actor id, appends it to the op log, and returns the updated doc.
 * The doc is treated immutably (a new object is returned).
 */
export function applyLocalOp(doc: Doc, op: LocalOp): Doc {
  const stamped = nextOpId(doc);
  const base = { id: stamped.id, actor: doc.actor, clock: stamped.clock };

  if (op.t === 'map.set') {
    const full: MapSetOp = { ...base, t: 'map.set', path: op.path, key: op.key, value: op.value };
    const next = addOp({ ...doc, clock: stamped.clock, seq: stamped.seq }, full);
    return next;
  }

  if (op.t === 'map.del') {
    const full: MapDelOp = { ...base, t: 'map.del', path: op.path, key: op.key };
    return addOp({ ...doc, clock: stamped.clock, seq: stamped.seq }, full);
  }

  if (op.t === 'list.insert') {
    const visible = listElementIds(doc, op.path);
    const index = Math.max(0, Math.min(op.index, visible.length));
    const after: OpId | null = index === 0 ? null : visible[index - 1] ?? null;
    const full: ListInsOp = { ...base, t: 'list.ins', path: op.path, after, value: op.value };
    return addOp({ ...doc, clock: stamped.clock, seq: stamped.seq }, full);
  }

  if (op.t === 'list.delete') {
    const visible = listElementIds(doc, op.path);
    const index = op.index;
    if (index < 0 || index >= visible.length) {
      // Nothing to delete; still advance clock to keep local intent monotonic.
      return { ...cloneDoc(doc), clock: stamped.clock, seq: stamped.seq };
    }
    const target = visible[index];
    const full: ListDelOp = { ...base, t: 'list.del', path: op.path, target };
    return addOp({ ...doc, clock: stamped.clock, seq: stamped.seq }, full);
  }

  const _exhaustive: never = op;
  return _exhaustive;
}

/**
 * Merge two docs deterministically. Union of op logs; conflicts resolved by
 * lamport clock + actor id tie-break during materialization. The merged doc
 * uses `a`'s actor identity and advances the clock to max(a.clock, b.clock).
 */
export function mergeDocs(a: Doc, b: Doc): Doc {
  const merged = createDoc(a.actor);
  merged.clock = Math.max(a.clock, b.clock);
  merged.seq = Math.max(a.seq, b.seq);
  const ops: Record<OpId, Op> = {};
  for (const id of Object.keys(a.ops)) ops[id] = { ...a.ops[id] } as Op;
  for (const id of Object.keys(b.ops)) {
    if (!ops[id]) ops[id] = { ...b.ops[id] } as Op;
  }
  merged.ops = ops;
  return merged;
}

export type DocValue =
  | { kind: 'map'; value: Record<string, JsonValue> }
  | { kind: 'list'; value: JsonValue[] }
  | undefined;

/**
 * Get the materialized value at `path`.
 * - If the path has list ops, returns the list as a plain array.
 * - If the path has map ops, returns the map as a plain object.
 * - If both exist, returns { map, list } (should not happen in normal use).
 * - If path is omitted/empty, returns an object of all named containers.
 */
export function getValue(doc: Doc, path?: string): unknown {
  if (path === undefined) {
    // Return all containers.
    const paths = new Set<string>();
    for (const id of Object.keys(doc.ops)) paths.add(doc.ops[id].path);
    const out: Record<string, unknown> = {};
    for (const p of Array.from(paths).sort()) {
      out[p] = getValue(doc, p);
    }
    return out;
  }

  let hasMap = false;
  let hasList = false;
  for (const id of Object.keys(doc.ops)) {
    const op = doc.ops[id];
    if (op.path !== path) continue;
    if (op.t === 'map.set' || op.t === 'map.del') hasMap = true;
    if (op.t === 'list.ins' || op.t === 'list.del') hasList = true;
    if (hasMap && hasList) break;
  }

  if (hasList && !hasMap) return materializeList(doc, path);
  if (hasMap && !hasList) return materializeMap(doc, path);
  if (hasMap && hasList) {
    return { map: materializeMap(doc, path), list: materializeList(doc, path) };
  }
  return undefined;
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) out[key] = canonicalize(obj[key]);
  return out;
}

export function serializeDoc(doc: Doc): string {
  const payload = {
    version: 1 as const,
    actor: doc.actor,
    clock: doc.clock,
    seq: doc.seq,
    // Serialize ops in deterministic order.
    ops: Object.keys(doc.ops)
      .sort()
      .map((k) => doc.ops[k]),
  };
  return JSON.stringify(canonicalize(payload));
}

export function deserializeDoc(serialized: string): Doc {
  const parsed = JSON.parse(serialized) as {
    version: number;
    actor: string;
    clock: number;
    seq: number;
    ops: Op[];
  };
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.ops) || typeof parsed.actor !== 'string') {
    throw new Error('Invalid CRDT doc payload');
  }
  const doc = createDoc(parsed.actor);
  doc.clock = typeof parsed.clock === 'number' ? parsed.clock : 0;
  doc.seq = typeof parsed.seq === 'number' ? parsed.seq : 0;
  for (const op of parsed.ops) {
    if (!op || typeof op.id !== 'string') continue;
    doc.ops[op.id] = { ...op } as Op;
  }
  return doc;
}

/** Exposed for tests/debugging: number of ops in the log. */
export function opCount(doc: Doc): number {
  return Object.keys(doc.ops).length;
}
