export type ComputeNode = {
  id: string;
  kind: string;
  inputs: string[];
  formula?: string;
  value?: unknown;
  state: 'clean' | 'stale' | 'error';
  computedAt?: string;
  envHash?: string;
  error?: string;
};

export type ComputeGraph = {
  nodes: Record<string, ComputeNode>;
  order: string[];
};

export type EvalContext = {
  values: Record<string, unknown>;
  envHash: string;
};

export type Evaluator = (node: ComputeNode, ctx: EvalContext) => unknown;

function normalizeNodes(nodes: ComputeNode[] | Record<string, ComputeNode>): Record<string, ComputeNode> {
  if (Array.isArray(nodes)) {
    const out: Record<string, ComputeNode> = {};
    for (const n of nodes) out[n.id] = { ...n, inputs: [...n.inputs] };
    return out;
  }
  const out: Record<string, ComputeNode> = {};
  for (const [id, n] of Object.entries(nodes)) out[id] = { ...n, inputs: [...n.inputs] };
  return out;
}

export function topoOrder(graph: Pick<ComputeGraph, 'nodes'>): string[] {
  const nodes = graph.nodes;
  const ids = Object.keys(nodes);
  const idSet = new Set(ids);
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const id of ids) {
    indegree.set(id, 0);
    dependents.set(id, []);
  }

  for (const id of ids) {
    const node = nodes[id];
    for (const input of node.inputs) {
      if (!idSet.has(input)) {
        throw new Error(`Missing input '${input}' for node '${id}'`);
      }
      indegree.set(id, (indegree.get(id) ?? 0) + 1);
      dependents.get(input)!.push(id);
    }
  }

  // Deterministic: process nodes in Object.keys order when available
  const queue: string[] = ids.filter((id) => (indegree.get(id) ?? 0) === 0);
  const order: string[] = [];

  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    const deps = dependents.get(id) ?? [];
    // keep deterministic by iterating in insertion order filtered to graph order
    for (const dep of deps) {
      const next = (indegree.get(dep) ?? 0) - 1;
      indegree.set(dep, next);
      if (next === 0) queue.push(dep);
    }
  }

  if (order.length !== ids.length) {
    const remaining = ids.filter((id) => !order.includes(id));
    throw new Error(`Cycle detected in compute graph: ${remaining.join(', ')}`);
  }

  return order;
}

export function createGraph(nodes: ComputeNode[] | Record<string, ComputeNode>): ComputeGraph {
  const normalized = normalizeNodes(nodes);
  const graph: ComputeGraph = { nodes: normalized, order: [] };
  return { ...graph, order: topoOrder(graph) };
}

function collectDownstream(graph: ComputeGraph, startId: string): Set<string> {
  const dependents = new Map<string, string[]>();
  for (const id of Object.keys(graph.nodes)) dependents.set(id, []);
  for (const [id, node] of Object.entries(graph.nodes)) {
    for (const input of node.inputs) {
      if (dependents.has(input)) dependents.get(input)!.push(id);
    }
  }

  const affected = new Set<string>();
  const stack = [startId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const dep of dependents.get(cur) ?? []) {
      if (!affected.has(dep)) {
        affected.add(dep);
        stack.push(dep);
      }
    }
  }
  return affected;
}

export function markDirty(graph: ComputeGraph, nodeId: string): ComputeGraph {
  if (!graph.nodes[nodeId]) throw new Error(`Node not found: ${nodeId}`);
  const affected = collectDownstream(graph, nodeId);
  affected.add(nodeId);

  const nodes: Record<string, ComputeNode> = { ...graph.nodes };
  for (const id of affected) {
    const node = nodes[id];
    nodes[id] = {
      ...node,
      state: 'stale',
      error: undefined,
    };
  }
  return { ...graph, nodes };
}

export function evaluateGraph(
  graph: ComputeGraph,
  evaluator: Evaluator,
  envHash = 'env:default',
): ComputeGraph {
  const order = topoOrder(graph);
  const nodes: Record<string, ComputeNode> = { ...graph.nodes };
  const values: Record<string, unknown> = {};

  // seed values from existing clean nodes (useful for partial eval), but stale/error will be recomputed
  for (const id of order) {
    const node = nodes[id];
    if (node.state === 'clean') values[id] = node.value;
  }

  for (const id of order) {
    const node = nodes[id];

    // If any input is errored or stale, this node cannot be cleanly evaluated.
    const blockedBy = node.inputs.find((input) => {
      const dep = nodes[input];
      return dep && (dep.state === 'error' || dep.state === 'stale');
    });
    if (blockedBy) {
      nodes[id] = {
        ...node,
        state: 'error',
        value: undefined,
        computedAt: new Date().toISOString(),
        envHash,
        error: `Blocked by dependency '${blockedBy}'`,
      };
      continue;
    }

    try {
      const ctx: EvalContext = { values: { ...values }, envHash };
      const value = evaluator({ ...node }, ctx);
      const computedAt = new Date().toISOString();
      nodes[id] = {
        ...node,
        value,
        state: 'clean',
        computedAt,
        envHash,
        error: undefined,
      };
      values[id] = value;
    } catch (err) {
      nodes[id] = {
        ...node,
        state: 'error',
        value: undefined,
        computedAt: new Date().toISOString(),
        envHash,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return { ...graph, nodes, order };
}
