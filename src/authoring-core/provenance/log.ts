export type ProvenanceActor =
  | { kind: 'human'; id: string; displayName?: string }
  | { kind: 'ai'; id: string; model?: string; provider?: string }
  | { kind: 'system'; id: string }
  | { kind: string; id: string; [key: string]: unknown };

export type VerificationStatus = 'verified' | 'unverified' | 'failed' | 'skipped';

export type VerificationRecord = {
  status: VerificationStatus;
  method?: string;
  detail?: string;
  checkedAt?: string;
  evidence?: Record<string, unknown>;
};

export type PolicyDecision = {
  allowed: boolean;
  tier?: string;
  reasonCodes?: string[];
  dataClass?: string;
  [key: string]: unknown;
};

export type ProvenanceEntry = {
  id: string;
  timestamp: string;
  actor: ProvenanceActor;
  action: string;
  source: string;
  reason?: string;
  inputRefs: string[];
  outputRefs: string[];
  verification?: VerificationRecord | null;
  policy?: PolicyDecision | null;
  /** Hash of this entry (includes prevHash). Present when appended via appendEntry. */
  hash?: string;
  /** Hash of the previous entry in the log, or "GENESIS" for the first. */
  prevHash?: string;
};

export type ProvenanceLog = {
  version: 1;
  entries: ProvenanceEntry[];
};

export type ProvenanceFilter = {
  action?: string | string[];
  actor?: string | { kind?: string; id?: string };
  source?: string;
  since?: string;
  until?: string;
  verificationStatus?: VerificationStatus;
};

export type IntegrityReport = {
  ok: boolean;
  /** Index of the first broken entry, or -1 when ok. */
  brokenAt: number;
  errors: string[];
};

export type CreateProvenanceEntryInput = {
  id?: string;
  timestamp?: string;
  actor: ProvenanceActor;
  action: string;
  source: string;
  reason?: string;
  inputRefs?: string[];
  outputRefs?: string[];
  verification?: VerificationRecord | null;
  policy?: PolicyDecision | null;
};

type DocWithProvenance = {
  provenance?: {
    log?: ProvenanceLog;
    entries?: ProvenanceEntry[] | Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

const GENESIS_HASH = 'GENESIS';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProvenanceLog(value: unknown): value is ProvenanceLog {
  return (
    isRecord(value) &&
    value.version === 1 &&
    Array.isArray(value.entries)
  );
}

function looksLikeDoc(value: unknown): value is DocWithProvenance {
  if (!isRecord(value)) return false;
  // Heuristic: a UDM-like doc carries documentId/nodes/rootId/schemaVersion, or an explicit provenance object.
  return (
    'documentId' in value ||
    'nodes' in value ||
    'rootId' in value ||
    'schemaVersion' in value ||
    'provenance' in value
  );
}

function normalizeLog(input: ProvenanceLog | DocWithProvenance): { kind: 'log'; log: ProvenanceLog } | { kind: 'doc'; doc: DocWithProvenance; log: ProvenanceLog } {
  if (isProvenanceLog(input)) {
    return { kind: 'log', log: input };
  }
  if (isRecord(input)) {
    const prov = (input as DocWithProvenance).provenance;
    if (isRecord(prov)) {
      if (isProvenanceLog(prov.log)) {
        return { kind: 'doc', doc: input as DocWithProvenance, log: prov.log };
      }
      if (Array.isArray(prov.entries)) {
        // Accept a doc whose provenance.entries is already an array log.
        return {
          kind: 'doc',
          doc: input as DocWithProvenance,
          log: { version: 1, entries: prov.entries as ProvenanceEntry[] },
        };
      }
      // provenance exists but is not a log (e.g. { entries: { ... } } map) -> treat as empty log.
      if (looksLikeDoc(input)) {
        return { kind: 'doc', doc: input as DocWithProvenance, log: createProvenanceLog() };
      }
    }
    // Doc-like object with no provenance yet.
    if (looksLikeDoc(input)) {
      return { kind: 'doc', doc: input as DocWithProvenance, log: createProvenanceLog() };
    }
  }
  throw new Error('appendEntry/queryEntries: expected a ProvenanceLog or a document with provenance.log/provenance.entries[]');
}

function cloneEntry(entry: ProvenanceEntry): ProvenanceEntry {
  return {
    ...entry,
    inputRefs: [...entry.inputRefs],
    outputRefs: [...entry.outputRefs],
    actor: { ...entry.actor } as ProvenanceActor,
    verification: entry.verification ? { ...entry.verification } : entry.verification ?? null,
    policy: entry.policy ? { ...entry.policy, reasonCodes: entry.policy.reasonCodes ? [...entry.policy.reasonCodes] : undefined } : entry.policy ?? null,
  };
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

/**
 * Small deterministic non-cryptographic hash (FNV-1a 32-bit, hex encoded).
 * Sufficient for tamper detection in an in-memory audit chain; not a
 * cryptographic signature.
 */
export function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    // FNV prime 16777619, keep 32-bit unsigned.
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function entryPayloadForHash(entry: ProvenanceEntry, prevHash: string): string {
  // Hash covers the semantic content + chain link. The hash/prevHash fields
  // themselves are excluded to avoid circularity.
  const payload = {
    id: entry.id,
    timestamp: entry.timestamp,
    actor: entry.actor,
    action: entry.action,
    source: entry.source,
    reason: entry.reason ?? null,
    inputRefs: entry.inputRefs,
    outputRefs: entry.outputRefs,
    verification: entry.verification ?? null,
    policy: entry.policy ?? null,
    prevHash,
  };
  return JSON.stringify(canonicalize(payload));
}

export function computeEntryHash(entry: ProvenanceEntry, prevHash: string): string {
  return hashString(entryPayloadForHash(entry, prevHash));
}

let idCounter = 0;
function defaultId(): string {
  idCounter += 1;
  return `prov_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

/** Create a fresh, empty provenance log. */
export function createProvenanceLog(): ProvenanceLog {
  return { version: 1, entries: [] };
}

/**
 * Create a normalized ProvenanceEntry. Does not append it to any log.
 * `id` and `timestamp` default when omitted.
 */
export function createProvenanceEntry(input: CreateProvenanceEntryInput): ProvenanceEntry {
  if (!input || !isRecord(input as unknown as Record<string, unknown>)) {
    throw new Error('createProvenanceEntry: input is required');
  }
  if (!input.actor || typeof input.actor.id !== 'string' || typeof input.actor.kind !== 'string') {
    throw new Error('createProvenanceEntry: actor.kind and actor.id are required');
  }
  if (typeof input.action !== 'string' || input.action.length === 0) {
    throw new Error('createProvenanceEntry: action is required');
  }
  if (typeof input.source !== 'string' || input.source.length === 0) {
    throw new Error('createProvenanceEntry: source is required');
  }

  return {
    id: input.id ?? defaultId(),
    timestamp: input.timestamp ?? new Date().toISOString(),
    actor: { ...input.actor } as ProvenanceActor,
    action: input.action,
    source: input.source,
    reason: input.reason,
    inputRefs: [...(input.inputRefs ?? [])],
    outputRefs: [...(input.outputRefs ?? [])],
    verification: input.verification ?? null,
    policy: input.policy ?? null,
  };
}

/**
 * Append an entry immutably to a log or to a document carrying a provenance log.
 * - If `docOrLog` is a ProvenanceLog, returns a new ProvenanceLog.
 * - If `docOrLog` is a document with `provenance.log` (or `provenance.entries[]`),
 *   returns a new document with the updated provenance log.
 *
 * The appended entry receives `prevHash` and `hash` forming a hash chain.
 */
export function appendEntry<T extends ProvenanceLog | DocWithProvenance>(
  docOrLog: T,
  entry: ProvenanceEntry,
): T {
  const normalized = normalizeLog(docOrLog);
  const base = normalized.log;
  const prevHash = base.entries.length > 0
    ? (base.entries[base.entries.length - 1].hash ?? computeEntryHash(base.entries[base.entries.length - 1], getPrevHashAt(base, base.entries.length - 1)))
    : GENESIS_HASH;

  const nextEntry = cloneEntry(entry);
  nextEntry.prevHash = prevHash;
  nextEntry.hash = computeEntryHash(nextEntry, prevHash);

  const nextLog: ProvenanceLog = {
    version: 1,
    entries: [...base.entries.map(cloneEntry), nextEntry],
  };

  if (normalized.kind === 'log') {
    return nextLog as T;
  }

  const doc = normalized.doc;
  const prevProv = isRecord(doc.provenance) ? doc.provenance : {};
  const nextDoc: DocWithProvenance = {
    ...doc,
    provenance: {
      ...prevProv,
      log: nextLog,
      // Keep entries mirror in sync for consumers that read provenance.entries as array.
      entries: nextLog.entries,
    },
  };
  return nextDoc as T;
}

function getPrevHashAt(log: ProvenanceLog, index: number): string {
  if (index === 0) return GENESIS_HASH;
  const prev = log.entries[index - 1];
  return prev.hash ?? computeEntryHash(prev, getPrevHashAt(log, index - 1));
}

/**
 * Query entries from a log (or a doc carrying one) by filter.
 * All provided filter constraints must match (AND).
 */
export function queryEntries(
  docOrLog: ProvenanceLog | DocWithProvenance,
  filter: ProvenanceFilter = {},
): ProvenanceEntry[] {
  const { log } = normalizeLog(docOrLog);
  const actions = filter.action === undefined
    ? null
    : Array.isArray(filter.action)
      ? new Set(filter.action)
      : new Set([filter.action]);

  return log.entries.filter((entry) => {
    if (actions && !actions.has(entry.action)) return false;

    if (filter.actor !== undefined) {
      if (typeof filter.actor === 'string') {
        if (entry.actor.id !== filter.actor) return false;
      } else {
        if (filter.actor.kind !== undefined && entry.actor.kind !== filter.actor.kind) return false;
        if (filter.actor.id !== undefined && entry.actor.id !== filter.actor.id) return false;
      }
    }

    if (filter.source !== undefined && entry.source !== filter.source) return false;
    if (filter.verificationStatus !== undefined) {
      const status = entry.verification?.status ?? null;
      if (status !== filter.verificationStatus) return false;
    }
    if (filter.since !== undefined && entry.timestamp < filter.since) return false;
    if (filter.until !== undefined && entry.timestamp > filter.until) return false;
    return true;
  }).map(cloneEntry);
}

/**
 * Verify the hash chain integrity of a provenance log.
 * Detects tampering: modified entry content, reordered entries, removed entries,
 * or broken prevHash links.
 */
export function verifyLogIntegrity(docOrLog: ProvenanceLog | DocWithProvenance): IntegrityReport {
  const { log } = normalizeLog(docOrLog);
  const errors: string[] = [];

  let prevHash = GENESIS_HASH;
  for (let i = 0; i < log.entries.length; i++) {
    const entry = log.entries[i];

    if (entry.prevHash !== prevHash) {
      errors.push(`entry[${i}] (${entry.id}): prevHash mismatch (expected ${prevHash}, got ${String(entry.prevHash)})`);
      return { ok: false, brokenAt: i, errors };
    }

    const expectedHash = computeEntryHash(entry, prevHash);
    if (entry.hash !== expectedHash) {
      errors.push(`entry[${i}] (${entry.id}): hash mismatch (expected ${expectedHash}, got ${String(entry.hash)})`);
      return { ok: false, brokenAt: i, errors };
    }

    prevHash = entry.hash;
  }

  return { ok: true, brokenAt: -1, errors };
}

/** Convenience: read entries as a plain array (cloned) from a log or doc. */
export function getEntries(docOrLog: ProvenanceLog | DocWithProvenance): ProvenanceEntry[] {
  const { log } = normalizeLog(docOrLog);
  return log.entries.map(cloneEntry);
}

