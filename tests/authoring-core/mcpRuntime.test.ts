import { describe, expect, it, vi } from 'vitest';
import { McpRuntime, createDefaultMcpRuntime } from '../../src/authoring-core/ai-gateway/mcpRuntime';
import type { UdmDocument } from '../../src/authoring-core/core-model/types';

function baseDoc(): UdmDocument {
  return {
    schemaVersion: 'udm@1.0.0',
    documentId: '01J00000000000000000000000',
    rootId: '01J00000000000000000000001',
    locale: 'fa-IR',
    direction: 'rtl',
    nodes: {
      '01J00000000000000000000001': {
        id: '01J00000000000000000000001',
        type: 'document',
        parent: null,
        children: ['01J00000000000000000000002'],
        attrs: {},
      },
      '01J00000000000000000000002': {
        id: '01J00000000000000000000002',
        type: 'paragraph',
        parent: '01J00000000000000000000001',
        children: [],
        text: 'Hello world',
        attrs: { title: 'Intro', styleId: 'Normal' },
      },
    },
  };
}

describe('McpRuntime', () => {
  it('dispatches a known tool and returns structured result', async () => {
    const runtime = new McpRuntime<{ prefix: string }>();
    const handler = vi.fn((args: { name: string }, ctx: { prefix: string }) => `${ctx.prefix}:${args.name}`);

    runtime.register({
      name: 'echo.hello',
      description: 'Echo a name',
      validate: (args) => {
        if (!args || typeof args !== 'object' || typeof (args as any).name !== 'string') {
          return { ok: false, errors: ['name must be a string'] };
        }
        return { ok: true };
      },
      handler,
    });

    const result = await runtime.callTool('echo.hello', { name: 'Ada' }, { prefix: 'hi' });

    expect(result).toEqual({
      ok: true,
      tool: 'echo.hello',
      data: 'hi:Ada',
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ name: 'Ada' }, { prefix: 'hi' });
  });

  it('returns structured error for unknown tool', async () => {
    const runtime = new McpRuntime();
    runtime.register({ name: 'known.tool', handler: () => 'ok' });

    const result = await runtime.callTool('missing.tool', {});

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.tool).toBe('missing.tool');
    expect(result.error.code).toBe('UNKNOWN_TOOL');
    expect(result.error.message).toContain('missing.tool');
    expect(result.error.details).toMatchObject({ available: ['known.tool'] });
  });

  it('returns structured validation error when validation hook fails', async () => {
    const runtime = new McpRuntime();
    const handler = vi.fn(() => 'should-not-run');

    runtime.register({
      name: 'doc.get',
      validate: (args) => {
        const a = args as any;
        if (!a || typeof a !== 'object' || typeof a.documentId !== 'string') {
          return { ok: false, errors: ['documentId must be a string'] };
        }
        return { ok: true };
      },
      handler,
    });

    const result = await runtime.callTool('doc.get', { documentId: 123 });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error.code).toBe('VALIDATION_ERROR');
    expect(result.error.message).toContain('doc.get');
    expect(result.error.details).toEqual({ errors: ['documentId must be a string'] });
    expect(handler).not.toHaveBeenCalled();
  });

  it('returns execution error when handler throws', async () => {
    const runtime = new McpRuntime();
    runtime.register({
      name: 'boom',
      handler: () => {
        throw new Error('kaboom');
      },
    });

    const result = await runtime.callTool('boom', {});

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error.code).toBe('EXECUTION_ERROR');
    expect(result.error.details).toMatchObject({ message: 'kaboom' });
  });
});

describe('createDefaultMcpRuntime built-in handlers', () => {
  it('registers the expected built-in tool names', () => {
    const runtime = createDefaultMcpRuntime();
    expect(runtime.listTools().sort()).toEqual([
      'compute.evaluate',
      'document.applyEditOps',
      'document.get',
      'document.search',
      'verify.claim',
    ]);
  });

  it('dispatches document.search wired to search module', async () => {
    const runtime = createDefaultMcpRuntime();
    const doc = baseDoc();

    const result = await runtime.callTool('document.search', {
      documentId: doc.documentId,
      query: 'hello',
    }, { document: doc });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected success');
    expect(result.tool).toBe('document.search');
    const data = result.data as any;
    expect(data.count).toBe(1);
    expect(data.hits[0]).toMatchObject({ nodeId: '01J00000000000000000000002', field: 'text' });
  });

  it('dispatches document.applyEditOps wired to validate/apply modules', async () => {
    const runtime = createDefaultMcpRuntime();
    const doc = baseDoc();

    const result = await runtime.callTool('document.applyEditOps', {
      documentId: doc.documentId,
      batch: {
        version: 'editop@1',
        batchId: '01J00000000000000000000010',
        ops: [{ op: 'replaceText', node: '01J00000000000000000000002', range: [0, 5], text: 'Salam' }],
      },
    }, { document: doc });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected success');
    const data = result.data as any;
    expect(data.applied).toBe(true);
    expect(data.appliedCount).toBe(1);
    expect(data.validation.ok).toBe(true);
    expect(data.doc.nodes['01J00000000000000000000002'].text).toBe('Salam world');
    // original context doc is not mutated (applyEditOps clones)
    expect(doc.nodes['01J00000000000000000000002'].text).toBe('Hello world');
  });

  it('returns validation error for invalid built-in input', async () => {
    const runtime = createDefaultMcpRuntime();

    const result = await runtime.callTool('document.search', { documentId: '01J00000000000000000000000' });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error.code).toBe('VALIDATION_ERROR');
    expect(result.error.details).toMatchObject({ errors: expect.arrayContaining([expect.stringContaining('query')]) });
  });

  it('dispatches verify.claim wired to verifier module', async () => {
    const runtime = createDefaultMcpRuntime();
    const result = await runtime.callTool('verify.claim', {
      documentId: '01J00000000000000000000000',
      kind: 'citation',
      claim: 'Cited fact',
      evidence: [],
    }, { document: baseDoc() });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected success');
    const data = result.data as any;
    expect(data.status).toBe('failed'); // missing anchor
    expect(data.method).toBe('anchor-presence-v1');
  });
});
