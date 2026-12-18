import { describe, expect, it } from 'vitest';
import {
  appendEntry,
  createProvenanceEntry,
  createProvenanceLog,
  getEntries,
  queryEntries,
  verifyLogIntegrity,
  type ProvenanceEntry,
  type ProvenanceLog,
} from '../../src/authoring-core/provenance/log';

function makeEntry(overrides: Partial<Parameters<typeof createProvenanceEntry>[0]> = {}) {
  return createProvenanceEntry({
    actor: { kind: 'human', id: 'u1', displayName: 'Alice' },
    action: 'edit.apply',
    source: 'editor',
    reason: 'user edit',
    inputRefs: ['node:a'],
    outputRefs: ['node:a@2'],
    verification: { status: 'verified', method: 'schema' },
    policy: { allowed: true, tier: 'T0', reasonCodes: ['OK'] },
    ...overrides,
  });
}

describe('provenance/log', () => {
  it('createProvenanceEntry normalizes defaults and clones arrays', () => {
    const e = createProvenanceEntry({
      actor: { kind: 'ai', id: 'agent-1', model: 'gpt-x' },
      action: 'ai.suggest',
      source: 'ai-gateway',
      inputRefs: ['n1'],
    });

    expect(e.id).toMatch(/^prov_/);
    expect(typeof e.timestamp).toBe('string');
    expect(e.actor).toEqual({ kind: 'ai', id: 'agent-1', model: 'gpt-x' });
    expect(e.action).toBe('ai.suggest');
    expect(e.source).toBe('ai-gateway');
    expect(e.inputRefs).toEqual(['n1']);
    expect(e.outputRefs).toEqual([]);
    expect(e.verification).toBeNull();
    expect(e.policy).toBeNull();
  });

  it('appendEntry creates entries immutably and builds a hash chain', () => {
    const log0 = createProvenanceLog();
    const e1 = makeEntry({ id: 'e1', timestamp: '2026-01-01T00:00:00.000Z', action: 'doc.create' });
    const log1 = appendEntry(log0, e1);

    expect(log0.entries).toHaveLength(0); // original unchanged
    expect(log1.entries).toHaveLength(1);
    expect(log1).not.toBe(log0);
    expect(log1.entries[0].id).toBe('e1');
    expect(log1.entries[0].prevHash).toBe('GENESIS');
    expect(typeof log1.entries[0].hash).toBe('string');
    expect(log1.entries[0].hash).toHaveLength(8);

    const e2 = makeEntry({
      id: 'e2',
      timestamp: '2026-01-01T00:00:01.000Z',
      action: 'edit.apply',
      actor: { kind: 'human', id: 'u2' },
    });
    const log2 = appendEntry(log1, e2);

    expect(log1.entries).toHaveLength(1); // previous log unchanged
    expect(log2.entries).toHaveLength(2);
    expect(log2.entries[1].prevHash).toBe(log2.entries[0].hash);
    expect(log2.entries[1].hash).not.toBe(log2.entries[0].hash);

    // Appended entries are clones (mutating source input does not affect log).
    e1.reason = 'MUTATED';
    expect(log1.entries[0].reason).toBe('user edit');
  });

  it('appendEntry works on a document with provenance log', () => {
    const doc = {
      schemaVersion: '1.0.0',
      documentId: 'doc1',
      rootId: 'root',
      nodes: {},
      provenance: { log: createProvenanceLog() },
    };

    const doc1 = appendEntry(doc, makeEntry({ id: 'e1', action: 'doc.create' }));
    expect(doc.provenance.log.entries).toHaveLength(0); // immutable
    expect(doc1).not.toBe(doc);
    expect(doc1.provenance.log.entries).toHaveLength(1);
    expect(doc1.provenance.entries).toHaveLength(1); // mirror kept in sync
    expect(doc1.documentId).toBe('doc1');

    const doc2 = appendEntry(doc1, makeEntry({ id: 'e2', action: 'edit.apply' }));
    expect(doc1.provenance.log.entries).toHaveLength(1);
    expect(doc2.provenance.log.entries).toHaveLength(2);
    expect(doc2.provenance.log.entries[1].prevHash).toBe(doc2.provenance.log.entries[0].hash);
  });

  it('queryEntries filters by action and actor', () => {
    let log = createProvenanceLog();
    log = appendEntry(log, makeEntry({ id: 'e1', action: 'doc.create', actor: { kind: 'human', id: 'u1' } }));
    log = appendEntry(log, makeEntry({ id: 'e2', action: 'edit.apply', actor: { kind: 'human', id: 'u2' } }));
    log = appendEntry(log, makeEntry({ id: 'e3', action: 'edit.apply', actor: { kind: 'ai', id: 'agent-1' } }));
    log = appendEntry(log, makeEntry({ id: 'e4', action: 'ai.verify', actor: { kind: 'ai', id: 'agent-1' } }));

    expect(queryEntries(log, { action: 'edit.apply' }).map((e) => e.id)).toEqual(['e2', 'e3']);
    expect(queryEntries(log, { action: ['doc.create', 'ai.verify'] }).map((e) => e.id)).toEqual(['e1', 'e4']);

    // actor by id string
    expect(queryEntries(log, { actor: 'agent-1' }).map((e) => e.id)).toEqual(['e3', 'e4']);
    // actor by kind
    expect(queryEntries(log, { actor: { kind: 'human' } }).map((e) => e.id)).toEqual(['e1', 'e2']);
    // actor by kind + id
    expect(queryEntries(log, { actor: { kind: 'ai', id: 'agent-1' } }).map((e) => e.id)).toEqual(['e3', 'e4']);
    // combined filter (AND)
    expect(queryEntries(log, { action: 'edit.apply', actor: { kind: 'ai' } }).map((e) => e.id)).toEqual(['e3']);

    // No match
    expect(queryEntries(log, { action: 'missing' })).toEqual([]);

    // Query returns clones (not live references).
    const res = queryEntries(log, { action: 'doc.create' });
    res[0].reason = 'mutated';
    expect(log.entries[0].reason).toBe('user edit');
  });

  it('verifyLogIntegrity detects tampering', () => {
    let log = createProvenanceLog();
    log = appendEntry(log, makeEntry({ id: 'e1', action: 'doc.create', timestamp: '2026-01-01T00:00:00.000Z' }));
    log = appendEntry(log, makeEntry({ id: 'e2', action: 'edit.apply', timestamp: '2026-01-01T00:00:01.000Z' }));
    log = appendEntry(log, makeEntry({ id: 'e3', action: 'ai.verify', timestamp: '2026-01-01T00:00:02.000Z' }));

    const ok = verifyLogIntegrity(log);
    expect(ok.ok).toBe(true);
    expect(ok.brokenAt).toBe(-1);
    expect(ok.errors).toEqual([]);

    // Tamper: change an action without recomputing hash.
    const tampered: ProvenanceLog = {
      version: 1,
      entries: log.entries.map((e, i) => (i === 1 ? { ...e, action: 'edit.TAMPERED' } : { ...e })),
    };
    const bad = verifyLogIntegrity(tampered);
    expect(bad.ok).toBe(false);
    expect(bad.brokenAt).toBe(1);
    expect(bad.errors[0]).toMatch(/hash mismatch/);

    // Tamper: break the chain link.
    const brokenChain: ProvenanceLog = {
      version: 1,
      entries: log.entries.map((e, i) => (i === 2 ? { ...e, prevHash: 'deadbeef' } : { ...e })),
    };
    const badChain = verifyLogIntegrity(brokenChain);
    expect(badChain.ok).toBe(false);
    expect(badChain.brokenAt).toBe(2);
    expect(badChain.errors[0]).toMatch(/prevHash mismatch/);

    // Tamper: reorder entries (detected because prevHash/hash no longer match).
    const reordered: ProvenanceLog = {
      version: 1,
      entries: [log.entries[0], log.entries[2], log.entries[1]],
    };
    const badOrder = verifyLogIntegrity(reordered);
    expect(badOrder.ok).toBe(false);
    expect(badOrder.brokenAt).toBe(1);
  });

  it('verifyLogIntegrity works on a doc wrapper and getEntries returns clones', () => {
    let log = createProvenanceLog();
    log = appendEntry(log, makeEntry({ id: 'e1', action: 'doc.create' }));
    const doc = { provenance: { log } };

    expect(verifyLogIntegrity(doc).ok).toBe(true);

    const entries = getEntries(doc);
    expect(entries).toHaveLength(1);
    entries[0].action = 'mutated';
    expect(getEntries(doc)[0].action).toBe('doc.create');
  });
});
