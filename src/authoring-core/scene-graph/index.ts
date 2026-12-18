export type Vec2 = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

export type SceneNode = {
  id: string;
  type: 'frame' | 'shape' | 'ink' | 'text' | 'equation' | 'image' | 'chart' | 'group';
  parent: string | null;
  children: string[];
  transform: { x: number; y: number; rotation: number; scaleX: number; scaleY: number };
  bounds: Rect;
  attrs: Record<string, unknown>;
  data?: Record<string, unknown>;
};

export type SceneGraph = {
  rootId: string;
  nodes: Record<string, SceneNode>;
};

export function createScene(rootId = 'root'): SceneGraph {
  return {
    rootId,
    nodes: {
      [rootId]: {
        id: rootId,
        type: 'frame',
        parent: null,
        children: [],
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        bounds: { x: 0, y: 0, w: 0, h: 0 },
        attrs: { kind: 'canvas-root' },
      },
    },
  };
}

export function insertNode(graph: SceneGraph, parentId: string, node: SceneNode, index?: number): SceneGraph {
  if (!graph.nodes[parentId]) throw new Error(`Parent not found: ${parentId}`);
  if (graph.nodes[node.id]) throw new Error(`Node exists: ${node.id}`);
  const nodes = { ...graph.nodes, [node.id]: { ...node, parent: parentId } };
  const parent = { ...nodes[parentId] };
  const children = [...parent.children];
  const at = index ?? children.length;
  children.splice(at, 0, node.id);
  parent.children = children;
  nodes[parentId] = parent;
  return { ...graph, nodes };
}

export function moveNode(graph: SceneGraph, nodeId: string, newParentId: string, index?: number): SceneGraph {
  const node = graph.nodes[nodeId];
  const newParent = graph.nodes[newParentId];
  if (!node) throw new Error(`Node not found: ${nodeId}`);
  if (!newParent) throw new Error(`Parent not found: ${newParentId}`);
  const nodes = { ...graph.nodes };
  if (node.parent && nodes[node.parent]) {
    const oldParent = { ...nodes[node.parent] };
    oldParent.children = oldParent.children.filter((id) => id !== nodeId);
    nodes[node.parent] = oldParent;
  }
  const target = { ...nodes[newParentId] };
  const children = [...target.children.filter((id) => id !== nodeId)];
  children.splice(index ?? children.length, 0, nodeId);
  target.children = children;
  nodes[newParentId] = target;
  nodes[nodeId] = { ...node, parent: newParentId };
  return { ...graph, nodes };
}

export function updateNode(graph: SceneGraph, nodeId: string, patch: Partial<SceneNode>): SceneGraph {
  const node = graph.nodes[nodeId];
  if (!node) throw new Error(`Node not found: ${nodeId}`);
  return { ...graph, nodes: { ...graph.nodes, [nodeId]: { ...node, ...patch, id: node.id } } };
}

export function hitTest(graph: SceneGraph, point: Vec2): string | null {
  // reverse order = topmost first among siblings in DFS order
  const order: string[] = [];
  const walk = (id: string) => { order.push(id); (graph.nodes[id]?.children ?? []).forEach(walk); };
  walk(graph.rootId);
  for (let i = order.length - 1; i >= 0; i--) {
    const n = graph.nodes[order[i]];
    if (!n || n.id === graph.rootId) continue;
    const b = n.bounds;
    if (point.x >= b.x && point.x <= b.x + b.w && point.y >= b.y && point.y <= b.y + b.h) return n.id;
  }
  return null;
}
