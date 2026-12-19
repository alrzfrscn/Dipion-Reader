import {
  createScene,
  insertNode,
  type SceneGraph,
  type SceneNode,
} from '../scene-graph';
import {
  zoomAt as cameraZoomAt,
  type Camera,
  type Point,
} from '../scene-graph/camera';
import { strokeBounds, type InkStroke } from '../ink/inkEngine';

export type WhiteboardToolId =
  | 'select'
  | 'pan'
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'line'
  | 'text'
  | 'sticky'
  | 'equation';

export interface HistoryEntry {
  scene: SceneGraph;
  selectedIds: string[];
}

export interface WhiteboardHistory {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export interface WhiteboardStoreState {
  scene: SceneGraph;
  camera: Camera;
  selectedIds: string[];
  activeTool: WhiteboardToolId;
  history: WhiteboardHistory;
}

export type WhiteboardAction =
  | { type: 'setTool'; tool: WhiteboardToolId }
  | { type: 'pan'; dx: number; dy: number }
  | { type: 'zoomAt'; screenPoint: Point; nextZoom: number }
  | { type: 'addShape'; node: SceneNode; parentId?: string }
  | { type: 'addInkStroke'; stroke: InkStroke; parentId?: string; nodeId?: string }
  | { type: 'select'; ids: string[] }
  | { type: 'moveSelection'; dx: number; dy: number }
  | { type: 'updateNode'; id: string; patch: Partial<Pick<SceneNode, 'attrs' | 'bounds' | 'data'>> }
  | { type: 'deleteSelection' }
  | { type: 'undo' }
  | { type: 'redo' };

export const DEFAULT_CAMERA: Camera = {
  x: 0,
  y: 0,
  zoom: 1,
  width: 1280,
  height: 720,
};

export function createInitialWhiteboardState(
  initial?: Partial<Pick<WhiteboardStoreState, 'scene' | 'camera' | 'selectedIds' | 'activeTool'>>,
): WhiteboardStoreState {
  return {
    scene: initial?.scene ?? createScene(),
    camera: { ...DEFAULT_CAMERA, ...(initial?.camera ?? {}) },
    selectedIds: initial?.selectedIds ? [...initial.selectedIds] : [],
    activeTool: initial?.activeTool ?? 'select',
    history: { past: [], future: [] },
  };
}

function snapshot(state: WhiteboardStoreState): HistoryEntry {
  return {
    scene: state.scene,
    selectedIds: [...state.selectedIds],
  };
}

function pushHistory(state: WhiteboardStoreState, next: Pick<WhiteboardStoreState, 'scene' | 'selectedIds'>): WhiteboardStoreState {
  return {
    ...state,
    scene: next.scene,
    selectedIds: next.selectedIds,
    history: {
      past: [...state.history.past, snapshot(state)],
      future: [],
    },
  };
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function normalizeZoom(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 0.1;
  return Math.min(32, Math.max(0.1, zoom));
}

function inkStrokeToNode(stroke: InkStroke, nodeId?: string): SceneNode {
  const bounds = strokeBounds(stroke.points);
  return {
    id: nodeId ?? stroke.id,
    type: 'ink',
    parent: null,
    children: [],
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    bounds: bounds
      ? { x: bounds.minX, y: bounds.minY, w: bounds.width, h: bounds.height }
      : { x: 0, y: 0, w: 0, h: 0 },
    attrs: {
      tool: stroke.tool,
      ...(stroke.color !== undefined ? { color: stroke.color } : {}),
      ...(stroke.width !== undefined ? { width: stroke.width } : {}),
    },
    data: { stroke },
  };
}

export function setTool(state: WhiteboardStoreState, tool: WhiteboardToolId): WhiteboardStoreState {
  if (state.activeTool === tool) return state;
  return { ...state, activeTool: tool };
}

export function pan(state: WhiteboardStoreState, dx: number, dy: number): WhiteboardStoreState {
  if (dx === 0 && dy === 0) return state;
  return {
    ...state,
    camera: {
      ...state.camera,
      x: state.camera.x + dx,
      y: state.camera.y + dy,
    },
  };
}

export function zoomAt(
  state: WhiteboardStoreState,
  screenPoint: Point,
  nextZoom: number,
): WhiteboardStoreState {
  const clamped = normalizeZoom(nextZoom);
  const nextCamera = cameraZoomAt(state.camera, screenPoint, clamped);
  if (
    nextCamera.x === state.camera.x
    && nextCamera.y === state.camera.y
    && nextCamera.zoom === state.camera.zoom
  ) {
    return state;
  }
  return { ...state, camera: nextCamera };
}

export function addShape(
  state: WhiteboardStoreState,
  node: SceneNode,
  parentId = state.scene.rootId,
): WhiteboardStoreState {
  const nextScene = insertNode(state.scene, parentId, node);
  return pushHistory(state, { scene: nextScene, selectedIds: state.selectedIds });
}

export function addInkStroke(
  state: WhiteboardStoreState,
  stroke: InkStroke,
  parentId = state.scene.rootId,
  nodeId?: string,
): WhiteboardStoreState {
  const node = inkStrokeToNode(stroke, nodeId);
  const nextScene = insertNode(state.scene, parentId, node);
  return pushHistory(state, { scene: nextScene, selectedIds: state.selectedIds });
}

export function moveSelection(state: WhiteboardStoreState, dx: number, dy: number): WhiteboardStoreState {
  if ((dx === 0 && dy === 0) || state.selectedIds.length === 0) return state;
  const selected = new Set(state.selectedIds);
  let changed = false;
  const nextNodes = { ...state.scene.nodes };
  for (const id of selected) {
    const node = nextNodes[id];
    if (!node) continue;
    changed = true;
    nextNodes[id] = {
      ...node,
      bounds: { ...node.bounds, x: node.bounds.x + dx, y: node.bounds.y + dy },
    };
  }
  if (!changed) return state;
  return pushHistory(state, { scene: { ...state.scene, nodes: nextNodes }, selectedIds: state.selectedIds });
}

export function select(state: WhiteboardStoreState, ids: string[]): WhiteboardStoreState {
  const nextIds = [...ids];
  if (sameIds(state.selectedIds, nextIds)) return state;
  return { ...state, selectedIds: nextIds };
}

export function updateNode(
  state: WhiteboardStoreState,
  id: string,
  patch: Partial<Pick<SceneNode, 'attrs' | 'bounds' | 'data'>>,
): WhiteboardStoreState {
  const node = state.scene.nodes[id];
  if (!node) return state;
  const nextNode: SceneNode = {
    ...node,
    ...(patch.bounds ? { bounds: { ...node.bounds, ...patch.bounds } } : {}),
    ...(patch.attrs ? { attrs: { ...node.attrs, ...patch.attrs } } : {}),
    ...(patch.data ? { data: { ...(node.data ?? {}), ...patch.data } } : {}),
  };
  return pushHistory(state, {
    scene: { ...state.scene, nodes: { ...state.scene.nodes, [id]: nextNode } },
    selectedIds: state.selectedIds,
  });
}

export function deleteSelection(state: WhiteboardStoreState): WhiteboardStoreState {
  if (state.selectedIds.length === 0) return state;

  const toDelete = new Set(state.selectedIds);
  let changed = false;
  const nextNodes: SceneGraph['nodes'] = {};

  for (const [id, node] of Object.entries(state.scene.nodes)) {
    if (toDelete.has(id)) {
      changed = true;
      continue;
    }
    if (node.parent && toDelete.has(node.parent)) {
      // Orphaned by parent deletion: drop from scene to keep graph consistent.
      changed = true;
      continue;
    }
    const filteredChildren = node.children.filter((childId) => !toDelete.has(childId));
    if (filteredChildren.length !== node.children.length) {
      changed = true;
      nextNodes[id] = { ...node, children: filteredChildren };
    } else {
      nextNodes[id] = node;
    }
  }

  // Also remove descendants of deleted nodes (recursive cleanup).
  let removedInPass = true;
  while (removedInPass) {
    removedInPass = false;
    for (const [id, node] of Object.entries(nextNodes)) {
      if (node.parent && !nextNodes[node.parent]) {
        delete nextNodes[id];
        removedInPass = true;
        changed = true;
      }
    }
  }
  // Re-filter children after descendant cleanup.
  for (const [id, node] of Object.entries(nextNodes)) {
    const filteredChildren = node.children.filter((childId) => !!nextNodes[childId]);
    if (filteredChildren.length !== node.children.length) {
      nextNodes[id] = { ...node, children: filteredChildren };
    }
  }

  if (!changed) {
    return state.selectedIds.length === 0 ? state : { ...state, selectedIds: [] };
  }

  return pushHistory(state, {
    scene: { ...state.scene, nodes: nextNodes },
    selectedIds: [],
  });
}

export function undo(state: WhiteboardStoreState): WhiteboardStoreState {
  if (state.history.past.length === 0) return state;
  const previous = state.history.past[state.history.past.length - 1];
  const past = state.history.past.slice(0, -1);
  return {
    ...state,
    scene: previous.scene,
    selectedIds: [...previous.selectedIds],
    history: {
      past,
      future: [snapshot(state), ...state.history.future],
    },
  };
}

export function redo(state: WhiteboardStoreState): WhiteboardStoreState {
  if (state.history.future.length === 0) return state;
  const [next, ...future] = state.history.future;
  return {
    ...state,
    scene: next.scene,
    selectedIds: [...next.selectedIds],
    history: {
      past: [...state.history.past, snapshot(state)],
      future,
    },
  };
}

export function whiteboardReducer(
  state: WhiteboardStoreState,
  action: WhiteboardAction,
): WhiteboardStoreState {
  switch (action.type) {
    case 'setTool':
      return setTool(state, action.tool);
    case 'pan':
      return pan(state, action.dx, action.dy);
    case 'zoomAt':
      return zoomAt(state, action.screenPoint, action.nextZoom);
    case 'addShape':
      return addShape(state, action.node, action.parentId);
    case 'addInkStroke':
      return addInkStroke(state, action.stroke, action.parentId, action.nodeId);
    case 'select':
      return select(state, action.ids);
    case 'moveSelection':
      return moveSelection(state, action.dx, action.dy);
    case 'updateNode':
      return updateNode(state, action.id, action.patch);
    case 'deleteSelection':
      return deleteSelection(state);
    case 'undo':
      return undo(state);
    case 'redo':
      return redo(state);
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

/**
 * Small convenience store wrapper around the pure reducer.
 * Useful when a reducer-style API is not ergonomic.
 */
export class WhiteboardStore {
  private state: WhiteboardStoreState;
  private readonly listeners = new Set<(state: WhiteboardStoreState) => void>();

  constructor(initial?: Partial<Pick<WhiteboardStoreState, 'scene' | 'camera' | 'selectedIds' | 'activeTool'>>) {
    this.state = createInitialWhiteboardState(initial);
  }

  getState(): WhiteboardStoreState {
    return this.state;
  }

  dispatch(action: WhiteboardAction): WhiteboardStoreState {
    this.state = whiteboardReducer(this.state, action);
    for (const listener of this.listeners) listener(this.state);
    return this.state;
  }

  subscribe(listener: (state: WhiteboardStoreState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setTool(tool: WhiteboardToolId): WhiteboardStoreState {
    return this.dispatch({ type: 'setTool', tool });
  }

  pan(dx: number, dy: number): WhiteboardStoreState {
    return this.dispatch({ type: 'pan', dx, dy });
  }

  zoomAt(screenPoint: Point, nextZoom: number): WhiteboardStoreState {
    return this.dispatch({ type: 'zoomAt', screenPoint, nextZoom });
  }

  addShape(node: SceneNode, parentId?: string): WhiteboardStoreState {
    return this.dispatch({ type: 'addShape', node, parentId });
  }

  addInkStroke(stroke: InkStroke, parentId?: string, nodeId?: string): WhiteboardStoreState {
    return this.dispatch({ type: 'addInkStroke', stroke, parentId, nodeId });
  }

  select(ids: string[]): WhiteboardStoreState {
    return this.dispatch({ type: 'select', ids });
  }

  moveSelection(dx: number, dy: number): WhiteboardStoreState {
    return this.dispatch({ type: 'moveSelection', dx, dy });
  }

  deleteSelection(): WhiteboardStoreState {
    return this.dispatch({ type: 'deleteSelection' });
  }

  undo(): WhiteboardStoreState {
    return this.dispatch({ type: 'undo' });
  }

  redo(): WhiteboardStoreState {
    return this.dispatch({ type: 'redo' });
  }
}
