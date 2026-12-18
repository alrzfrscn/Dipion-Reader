export type McpToolErrorCode = 'UNKNOWN_TOOL' | 'VALIDATION_ERROR' | 'EXECUTION_ERROR';

export type McpToolError = {
  code: McpToolErrorCode;
  message: string;
  details?: unknown;
};

export type McpToolSuccess<T = unknown> = {
  ok: true;
  tool: string;
  data: T;
};

export type McpToolFailure = {
  ok: false;
  tool: string;
  error: McpToolError;
};

export type McpToolResult<T = unknown> = McpToolSuccess<T> | McpToolFailure;

export type ValidationOk = { ok: true };
export type ValidationFail = { ok: false; errors: string[] };
export type ValidationResult = ValidationOk | ValidationFail;
export type ValidateFn<TArgs = unknown> = (args: unknown) => ValidationResult | ValidationFail | ValidationOk;

export type McpToolHandler<TArgs = unknown, TResult = unknown, TCtx = unknown> = (
  args: TArgs,
  ctx: TCtx,
) => Promise<TResult> | TResult;

export type McpToolDefinition<TArgs = unknown, TResult = unknown, TCtx = unknown> = {
  name: string;
  description?: string;
  validate?: ValidateFn<TArgs>;
  handler: McpToolHandler<TArgs, TResult, TCtx>;
};

type RegisteredTool<TCtx> = {
  name: string;
  description?: string;
  validate?: ValidateFn<unknown>;
  handler: McpToolHandler<unknown, unknown, TCtx>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(tool: string, code: McpToolErrorCode, message: string, details?: unknown): McpToolFailure {
  return { ok: false, tool, error: details === undefined ? { code, message } : { code, message, details } };
}

export class McpRuntime<TCtx = unknown> {
  private readonly tools = new Map<string, RegisteredTool<TCtx>>();

  register<TArgs = unknown, TResult = unknown>(definition: McpToolDefinition<TArgs, TResult, TCtx>): this {
    const name = definition.name?.trim();
    if (!name) throw new Error('Tool name is required');
    if (this.tools.has(name)) throw new Error(`Tool already registered: ${name}`);
    this.tools.set(name, {
      name,
      description: definition.description,
      validate: definition.validate as ValidateFn<unknown> | undefined,
      handler: definition.handler as McpToolHandler<unknown, unknown, TCtx>,
    });
    return this;
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  listTools(): string[] {
    return [...this.tools.keys()];
  }

  async callTool<T = unknown>(name: string, args: unknown, ctx?: TCtx): Promise<McpToolResult<T>> {
    const tool = this.tools.get(name);
    if (!tool) {
      return fail(name, 'UNKNOWN_TOOL', `Unknown MCP tool: ${name}`, { available: this.listTools() });
    }

    if (tool.validate) {
      let validation: ValidationResult;
      try {
        validation = tool.validate(args);
      } catch (err) {
        return fail(name, 'VALIDATION_ERROR', `Validation hook threw for tool '${name}'`, {
          message: err instanceof Error ? err.message : String(err),
        });
      }
      if (!validation.ok) {
        return fail(name, 'VALIDATION_ERROR', `Invalid input for tool '${name}'`, { errors: validation.errors });
      }
    }

    try {
      const data = (await tool.handler(args, ctx as TCtx)) as T;
      return { ok: true, tool: name, data };
    } catch (err) {
      return fail(name, 'EXECUTION_ERROR', `Tool '${name}' failed`, {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

export type BuiltinMcpContext = {
  getDocument?: (documentId: string) => unknown | Promise<unknown>;
  putDocument?: (documentId: string, doc: unknown) => void | Promise<void>;
  document?: unknown;
  graph?: unknown;
  evaluator?: (node: unknown, ctx: unknown) => unknown;
  envHash?: string;
};

function requireRecord(name: string, args: unknown): ValidationResult {
  if (!isRecord(args)) return { ok: false, errors: [`${name} input must be an object`] };
  return { ok: true };
}

function requireStringField(name: string, args: unknown, field: string): ValidationResult {
  if (!isRecord(args)) return { ok: false, errors: [`${name} input must be an object`] };
  const value = args[field];
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { ok: false, errors: [`${field} must be a non-empty string`] };
  }
  return { ok: true };
}

function requireStringFields(name: string, args: unknown, fields: string[]): ValidationResult {
  if (!isRecord(args)) return { ok: false, errors: [`${name} input must be an object`] };
  const errors: string[] = [];
  for (const field of fields) {
    const value = args[field];
    if (typeof value !== 'string' || value.trim().length === 0) {
      errors.push(`${field} must be a non-empty string`);
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true };
}

function mergeValidation(...results: ValidationResult[]): ValidationResult {
  const errors = results.flatMap((r) => (r.ok ? [] : r.errors));
  return errors.length ? { ok: false, errors } : { ok: true };
}

export function createDefaultMcpRuntime(): McpRuntime<BuiltinMcpContext> {
  const runtime = new McpRuntime<BuiltinMcpContext>();

  runtime.register({
    name: 'document.get',
    description: 'Read a document or node from the UDM.',
    validate: (args) => mergeValidation(requireRecord('document.get', args), requireStringField('document.get', args, 'documentId')),
    handler: async (args, ctx) => {
      const input = args as { documentId: string; nodeId?: string; includeChildren?: boolean; maxDepth?: number; projection?: string };
      const doc = (ctx.getDocument ? await ctx.getDocument(input.documentId) : ctx.document) as
        | { documentId?: string; rootId?: string; nodes?: Record<string, unknown> }
        | undefined;
      if (!doc || !isRecord(doc)) {
        throw new Error(`Document not found: ${input.documentId}`);
      }
      if (input.nodeId) {
        const nodes = isRecord(doc.nodes) ? (doc.nodes as Record<string, unknown>) : {};
        const node = nodes[input.nodeId];
        if (!node) throw new Error(`Node not found: ${input.nodeId}`);
        return { documentId: input.documentId, nodeId: input.nodeId, node };
      }
      return { documentId: input.documentId, document: doc };
    },
  });

  runtime.register({
    name: 'document.applyEditOps',
    description: 'Validate and apply an EditOp batch to a document.',
    validate: (args) => {
      const base = mergeValidation(requireRecord('document.applyEditOps', args), requireStringField('document.applyEditOps', args, 'documentId'));
      if (!base.ok) return base;
      const input = args as { batch?: unknown };
      if (!isRecord(input.batch)) return { ok: false, errors: ['batch must be an object'] };
      if (!Array.isArray((input.batch as { ops?: unknown }).ops)) return { ok: false, errors: ['batch.ops must be an array'] };
      return { ok: true };
    },
    handler: async (args, ctx) => {
      const input = args as { documentId: string; batch: unknown; dryRun?: boolean };
      const doc = (ctx.getDocument ? await ctx.getDocument(input.documentId) : ctx.document) as any;
      if (!doc || !isRecord(doc)) throw new Error(`Document not found: ${input.documentId}`);
      const { validateEditOps } = await import('../core-model/validateEditOp');
      const { applyEditOps } = await import('../core-model/applyEditOp');
      const validation = validateEditOps(doc as any, input.batch as any);
      if (!validation.ok) {
        return { applied: false, dryRun: input.dryRun === true, validation };
      }
      if (input.dryRun === true) {
        return { applied: false, dryRun: true, validation, opsCount: Array.isArray((input.batch as any).ops) ? (input.batch as any).ops.length : 0 };
      }
      const result = applyEditOps(doc as any, input.batch as any);
      if (ctx.putDocument) await ctx.putDocument(input.documentId, result.doc);
      return { applied: true, dryRun: false, validation, appliedCount: result.applied, doc: result.doc, inverseOps: result.inverseOps };
    },
  });

  runtime.register({
    name: 'document.search',
    description: 'Search document content by query.',
    validate: (args) => {
      const base = mergeValidation(requireRecord('document.search', args), requireStringFields('document.search', args, ['documentId', 'query']));
      if (!base.ok) return base;
      const input = args as { limit?: unknown; caseSensitive?: unknown };
      if (input.limit !== undefined && (typeof input.limit !== 'number' || !Number.isFinite(input.limit) || input.limit < 1)) {
        return { ok: false, errors: ['limit must be a positive number when provided'] };
      }
      if (input.caseSensitive !== undefined && typeof input.caseSensitive !== 'boolean') {
        return { ok: false, errors: ['caseSensitive must be a boolean when provided'] };
      }
      return { ok: true };
    },
    handler: async (args, ctx) => {
      const input = args as { documentId: string; query: string; caseSensitive?: boolean; limit?: number; scopeNodeId?: string; projection?: string };
      const doc = (ctx.getDocument ? await ctx.getDocument(input.documentId) : ctx.document) as any;
      if (!doc || !isRecord(doc)) throw new Error(`Document not found: ${input.documentId}`);
      const { searchUdm } = await import('../search/index');
      const hits = searchUdm(doc as any, input.query, { caseSensitive: input.caseSensitive, limit: input.limit });
      // scopeNodeId is a stub filter (simple): include hits whose nodeId matches or when no scope given.
      const scoped = input.scopeNodeId ? hits.filter((h) => h.nodeId === input.scopeNodeId) : hits;
      return { documentId: input.documentId, query: input.query, count: scoped.length, hits: scoped };
    },
  });

  runtime.register({
    name: 'compute.evaluate',
    description: 'Evaluate compute graph targets.',
    validate: (args) => {
      const base = mergeValidation(requireRecord('compute.evaluate', args), requireStringField('compute.evaluate', args, 'documentId'));
      if (!base.ok) return base;
      const input = args as { targets?: unknown; force?: unknown; timeoutMs?: unknown };
      if (input.targets !== undefined && !Array.isArray(input.targets)) return { ok: false, errors: ['targets must be an array when provided'] };
      if (input.force !== undefined && typeof input.force !== 'boolean') return { ok: false, errors: ['force must be a boolean when provided'] };
      if (input.timeoutMs !== undefined && (typeof input.timeoutMs !== 'number' || !Number.isFinite(input.timeoutMs) || input.timeoutMs < 1)) {
        return { ok: false, errors: ['timeoutMs must be a positive number when provided'] };
      }
      return { ok: true };
    },
    handler: async (args, ctx) => {
      const input = args as { documentId: string; targets?: Array<{ kind: string; ref: string }>; force?: boolean };
      const graph = ctx.graph as any;
      if (!graph || !isRecord(graph) || !isRecord(graph.nodes)) {
        throw new Error('No compute graph available in MCP context');
      }
      const { evaluateGraph, markDirty } = await import('../compute-dag/index');
      let working = graph as any;
      if (input.force && Array.isArray(input.targets)) {
        for (const t of input.targets) {
          if (t && typeof t.ref === 'string' && working.nodes[t.ref]) {
            working = markDirty(working, t.ref);
          }
        }
      }
      const evaluator = (ctx.evaluator as any) ?? ((node: any) => node.value);
      const evaluated = evaluateGraph(working, evaluator, ctx.envHash ?? 'env:mcp');
      const targets = Array.isArray(input.targets) && input.targets.length > 0 ? input.targets.map((t) => t.ref) : evaluated.order;
      const results = targets.map((ref) => {
        const node = evaluated.nodes[ref];
        return node
          ? { ref, state: node.state, value: node.value ?? null, computedAt: node.computedAt ?? null, envHash: node.envHash ?? null, error: node.error ?? null }
          : { ref, state: 'missing', value: null, computedAt: null, envHash: null, error: 'Node not found' };
      });
      return { documentId: input.documentId, evaluated: true, envHash: ctx.envHash ?? 'env:mcp', results, graph: evaluated };
    },
  });

  runtime.register({
    name: 'verify.claim',
    description: 'Verify a claim using deterministic verifiers.',
    validate: (args) => {
      const base = mergeValidation(requireRecord('verify.claim', args), requireStringFields('verify.claim', args, ['documentId', 'claim', 'kind']));
      if (!base.ok) return base;
      const input = args as { kind: string };
      const allowed = new Set(['math', 'units', 'formula', 'code', 'chemistry', 'citation', 'stats', 'general']);
      if (!allowed.has(input.kind)) return { ok: false, errors: [`kind must be one of: ${[...allowed].join(', ')}`] };
      return { ok: true };
    },
    handler: async (args) => {
      const input = args as { documentId: string; claim: string; kind: string; evidence?: Array<Record<string, unknown>>; expected?: unknown; tolerance?: number };
      if (input.kind === 'general') {
        return {
          documentId: input.documentId,
          claim: input.claim,
          status: 'unverified',
          method: 'verifier:general:pending',
          details: { reason: 'no_specialized_verifier_for_general_claim' },
          verifiedAt: new Date().toISOString(),
        };
      }
      const { verifyClaim } = await import('../ai-verifier/index');
      const result = verifyClaim({
        kind: input.kind as 'math' | 'units' | 'formula' | 'code' | 'chemistry' | 'citation' | 'stats',
        claim: input.claim,
        context: { documentId: input.documentId, evidence: input.evidence ?? [], expected: input.expected, tolerance: input.tolerance },
      });
      return { documentId: input.documentId, claim: input.claim, ...result };
    },
  });

  return runtime;
}
