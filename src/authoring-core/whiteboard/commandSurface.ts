import type { WhiteboardAction, WhiteboardToolId, WhiteboardStore } from './store';

/**
 * Canonical command surface for whiteboard (AI/MCP/UI).
 * Inspired by command-driven reference projects (WordCraft/Lattice) but implemented clean-room.
 */
export interface WhiteboardCommandDescriptor {
  id: string;
  title: string;
  shortcut?: string;
  kind: 'tool' | 'edit' | 'view';
}

export const WHITEBOARD_COMMANDS: readonly WhiteboardCommandDescriptor[] = [
  { id: 'tool.select', title: 'Select', shortcut: 'V', kind: 'tool' },
  { id: 'tool.pan', title: 'Pan', shortcut: 'H', kind: 'tool' },
  { id: 'tool.pen', title: 'Pen', shortcut: 'P', kind: 'tool' },
  { id: 'tool.highlighter', title: 'Highlighter', shortcut: 'M', kind: 'tool' },
  { id: 'tool.eraser', title: 'Eraser', shortcut: 'E', kind: 'tool' },
  { id: 'tool.rect', title: 'Rectangle', shortcut: 'R', kind: 'tool' },
  { id: 'tool.ellipse', title: 'Ellipse', shortcut: 'O', kind: 'tool' },
  { id: 'tool.arrow', title: 'Arrow', shortcut: 'A', kind: 'tool' },
  { id: 'tool.line', title: 'Line', shortcut: 'L', kind: 'tool' },
  { id: 'tool.text', title: 'Text', shortcut: 'T', kind: 'tool' },
  { id: 'tool.equation', title: 'Equation', shortcut: 'Q', kind: 'tool' },
  { id: 'edit.deleteSelection', title: 'Delete Selection', shortcut: 'Delete', kind: 'edit' },
  { id: 'edit.undo', title: 'Undo', shortcut: 'Ctrl+Z', kind: 'edit' },
  { id: 'edit.redo', title: 'Redo', shortcut: 'Ctrl+Y', kind: 'edit' },
] as const;

const TOOL_BY_COMMAND: Record<string, WhiteboardToolId> = {
  'tool.select': 'select',
  'tool.pan': 'pan',
  'tool.pen': 'pen',
  'tool.highlighter': 'highlighter',
  'tool.eraser': 'eraser',
  'tool.rect': 'rect',
  'tool.ellipse': 'ellipse',
  'tool.arrow': 'arrow',
  'tool.line': 'line',
  'tool.text': 'text',
  'tool.equation': 'equation',
};

export function whiteboardActionForCommand(commandId: string): WhiteboardAction | null {
  const tool = TOOL_BY_COMMAND[commandId];
  if (tool) return { type: 'setTool', tool };
  if (commandId === 'edit.deleteSelection') return { type: 'deleteSelection' };
  if (commandId === 'edit.undo') return { type: 'undo' };
  if (commandId === 'edit.redo') return { type: 'redo' };
  return null;
}

export function listWhiteboardCommands(): readonly WhiteboardCommandDescriptor[] {
  return WHITEBOARD_COMMANDS;
}

export function dispatchWhiteboardCommand(
  store: Pick<WhiteboardStore, 'dispatch'>,
  commandId: string,
): boolean {
  const action = whiteboardActionForCommand(commandId);
  if (!action) return false;
  store.dispatch(action);
  return true;
}
