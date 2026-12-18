export type LwwValue = unknown;

export type LwwOp = {
  actor: string;
  clock: number;
  nodeId: string;
  field: string;
  value: LwwValue;
};

export type LwwRegister = {
  value: LwwValue;
  clock: number;
  actor: string;
};

export type LwwState = {
  /** nodeId -> field -> winning register */
  entries: Record<string, Record<string, LwwRegister>>;
};

export type SerializedLwwState = {
  version: 1;
  entries: Record<string, Record<string, LwwRegister>>;
};

function wins(
  incomingClock: number,
  incomingActor: string,
  current: LwwRegister | undefined,
): boolean {
  if (!current) return true;
  if (incomingClock > current.clock) return true;
  if (incomingClock < current.clock) return false;
  // Tie-break: higher actor id wins (lexicographic, deterministic).
  return incomingActor > current.actor;
}

function cloneEntries(
  entries: Record<string, Record<string, LwwRegister>>,
): Record<string, Record<string, LwwRegister>> {
  const out: Record<string, Record<string, LwwRegister>> = {};
  for (const nodeId of Object.keys(entries)) {
    const fields = entries[nodeId];
    const outFields: Record<string, LwwRegister> = {};
    for (const field of Object.keys(fields)) {
      const r = fields[field];
      outFields[field] = { value: r.value, clock: r.clock, actor: r.actor };
    }
    out[nodeId] = outFields;
  }
  return out;
}

export function createState(): LwwState {
  return { entries: {} };
}

/**
 * Apply an LWW operation to state.
 * Returns a new state (immutable). The op is applied only if it wins
 * the LWW comparison (higher clock wins; tie-break by actor id).
 */
export function applyOp(state: LwwState, op: LwwOp): LwwState {
  const nodeFields = state.entries[op.nodeId];
  const current = nodeFields ? nodeFields[op.field] : undefined;
  if (!wins(op.clock, op.actor, current)) {
    return state;
  }

  const nextEntries = cloneEntries(state.entries);
  const nextNodeFields = nextEntries[op.nodeId] ? { ...nextEntries[op.nodeId] } : {};
  nextNodeFields[op.field] = { value: op.value, clock: op.clock, actor: op.actor };
  nextEntries[op.nodeId] = nextNodeFields;
  return { entries: nextEntries };
}

/**
 * Merge two LWW states deterministically.
 * Commutative, associative, and idempotent: for each field the register
 * with the higher (clock, actor) wins.
 */
export function mergeStates(a: LwwState, b: LwwState): LwwState {
  const out = createState();
  const nodeIds = new Set<string>([...Object.keys(a.entries), ...Object.keys(b.entries)]);
  for (const nodeId of nodeIds) {
    const aFields = a.entries[nodeId] ?? {};
    const bFields = b.entries[nodeId] ?? {};
    const fields = new Set<string>([...Object.keys(aFields), ...Object.keys(bFields)]);
    const outFields: Record<string, LwwRegister> = {};
    for (const field of fields) {
      const ra = aFields[field];
      const rb = bFields[field];
      if (ra && rb) {
        outFields[field] = wins(rb.clock, rb.actor, ra)
          ? { value: rb.value, clock: rb.clock, actor: rb.actor }
          : { value: ra.value, clock: ra.clock, actor: ra.actor };
      } else {
        const r = (ra ?? rb) as LwwRegister;
        outFields[field] = { value: r.value, clock: r.clock, actor: r.actor };
      }
    }
    out.entries[nodeId] = outFields;
  }
  return out;
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    out[key] = canonicalize(obj[key]);
  }
  return out;
}

export function serialize(state: LwwState): string {
  const payload: SerializedLwwState = { version: 1, entries: state.entries };
  return JSON.stringify(canonicalize(payload));
}

export function deserialize(serialized: string): LwwState {
  const parsed = JSON.parse(serialized) as SerializedLwwState;
  if (!parsed || parsed.version !== 1 || typeof parsed.entries !== 'object' || parsed.entries === null) {
    throw new Error('Invalid LWW state payload');
  }
  // Defensive copy to avoid sharing references with caller-owned objects.
  return { entries: cloneEntries(parsed.entries) };
}

/** Read the winning value for a node field, or undefined if absent. */
export function getValue(state: LwwState, nodeId: string, field: string): LwwValue | undefined {
  return state.entries[nodeId]?.[field]?.value;
}

/** Read the full winning register for a node field. */
export function getRegister(
  state: LwwState,
  nodeId: string,
  field: string,
): LwwRegister | undefined {
  const r = state.entries[nodeId]?.[field];
  return r ? { value: r.value, clock: r.clock, actor: r.actor } : undefined;
}
