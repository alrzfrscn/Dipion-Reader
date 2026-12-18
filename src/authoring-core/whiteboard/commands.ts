export type WhiteboardToolId =
  | 'select'
  | 'pan'
  | 'pen'
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'text'
  | 'equation';

export interface WhiteboardCameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface WhiteboardState {
  tool: WhiteboardToolId;
  camera: WhiteboardCameraState;
  /** Selected node ids (top-level selection model for command operations). */
  selection: string[];
  /** Optional node map so commands like delete-selection can operate purely on state. */
  nodes?: Record<string, unknown>;
}

export interface WhiteboardCommand {
  id: string;
  title: string;
  shortcut?: string;
  run: (state: WhiteboardState) => WhiteboardState;
}

export const WHITEBOARD_MIN_ZOOM = 0.1;
export const WHITEBOARD_MAX_ZOOM = 8;
export const WHITEBOARD_ZOOM_STEP = 1.2;

export function clampWhiteboardZoom(zoom: number): number {
  return Math.min(WHITEBOARD_MAX_ZOOM, Math.max(WHITEBOARD_MIN_ZOOM, zoom));
}

export function createDefaultWhiteboardState(
  initial?: Partial<WhiteboardState>,
): WhiteboardState {
  return {
    tool: initial?.tool ?? 'select',
    camera: {
      x: initial?.camera?.x ?? 0,
      y: initial?.camera?.y ?? 0,
      zoom: clampWhiteboardZoom(initial?.camera?.zoom ?? 1),
    },
    selection: initial?.selection ? [...initial.selection] : [],
    ...(initial?.nodes ? { nodes: { ...initial.nodes } } : {}),
  };
}

function setTool(tool: WhiteboardToolId): (state: WhiteboardState) => WhiteboardState {
  return (state) => (state.tool === tool ? state : { ...state, tool });
}

function zoomCamera(state: WhiteboardState, nextZoom: number): WhiteboardState {
  const clamped = clampWhiteboardZoom(nextZoom);
  if (clamped === state.camera.zoom) return state;
  return {
    ...state,
    camera: { ...state.camera, zoom: clamped },
  };
}

export function zoomIn(state: WhiteboardState): WhiteboardState {
  return zoomCamera(state, state.camera.zoom * WHITEBOARD_ZOOM_STEP);
}

export function zoomOut(state: WhiteboardState): WhiteboardState {
  return zoomCamera(state, state.camera.zoom / WHITEBOARD_ZOOM_STEP);
}

export function resetZoom(state: WhiteboardState): WhiteboardState {
  if (state.camera.x === 0 && state.camera.y === 0 && state.camera.zoom === 1) return state;
  return {
    ...state,
    camera: { x: 0, y: 0, zoom: 1 },
  };
}

export function deleteSelection(state: WhiteboardState): WhiteboardState {
  if (state.selection.length === 0) {
    // Nothing selected: state is unchanged (pure/no-op).
    return state;
  }

  const selectionSet = new Set(state.selection);
  let nodes = state.nodes;
  if (nodes) {
    let changed = false;
    const nextNodes: Record<string, unknown> = {};
    for (const [id, node] of Object.entries(nodes)) {
      if (selectionSet.has(id)) {
        changed = true;
        continue;
      }
      nextNodes[id] = node;
    }
    nodes = changed ? nextNodes : nodes;
  }

  return {
    ...state,
    selection: [],
    ...(nodes ? { nodes } : {}),
  };
}

export const defaultWhiteboardCommands: readonly WhiteboardCommand[] = [
  { id: 'tool.select', title: 'Select', shortcut: 'V', run: setTool('select') },
  { id: 'tool.pan', title: 'Pan', shortcut: 'H', run: setTool('pan') },
  { id: 'tool.pen', title: 'Pen', shortcut: 'P', run: setTool('pen') },
  { id: 'tool.rect', title: 'Rectangle', shortcut: 'R', run: setTool('rect') },
  { id: 'tool.ellipse', title: 'Ellipse', shortcut: 'O', run: setTool('ellipse') },
  { id: 'tool.arrow', title: 'Arrow', shortcut: 'A', run: setTool('arrow') },
  { id: 'tool.text', title: 'Text', shortcut: 'T', run: setTool('text') },
  { id: 'tool.equation', title: 'Equation', shortcut: 'E', run: setTool('equation') },
  { id: 'view.zoomIn', title: 'Zoom In', shortcut: 'Ctrl+=', run: zoomIn },
  { id: 'view.zoomOut', title: 'Zoom Out', shortcut: 'Ctrl+-', run: zoomOut },
  { id: 'view.resetZoom', title: 'Reset Zoom', shortcut: 'Ctrl+0', run: resetZoom },
  { id: 'edit.deleteSelection', title: 'Delete Selection', shortcut: 'Delete', run: deleteSelection },
];

export type WhiteboardCommandRegistry = ReadonlyMap<string, WhiteboardCommand>;

export function createWhiteboardCommandRegistry(
  commands: readonly WhiteboardCommand[] = defaultWhiteboardCommands,
): WhiteboardCommandRegistry {
  const map = new Map<string, WhiteboardCommand>();
  for (const command of commands) {
    if (map.has(command.id)) {
      throw new Error(`Duplicate whiteboard command id: ${command.id}`);
    }
    map.set(command.id, command);
  }
  return map;
}

export function getWhiteboardCommand(
  registry: WhiteboardCommandRegistry,
  id: string,
): WhiteboardCommand | undefined {
  return registry.get(id);
}

export function executeWhiteboardCommand(
  state: WhiteboardState,
  commandOrId: WhiteboardCommand | string,
  registry: WhiteboardCommandRegistry = createWhiteboardCommandRegistry(),
): WhiteboardState {
  const command =
    typeof commandOrId === 'string' ? registry.get(commandOrId) : commandOrId;
  if (!command) {
    throw new Error(`Unknown whiteboard command: ${String(commandOrId)}`);
  }
  return command.run(state);
}
