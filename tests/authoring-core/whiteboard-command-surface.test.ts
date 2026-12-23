import { describe, expect, it } from 'vitest';
import {
  dispatchWhiteboardCommand,
  listWhiteboardCommands,
  whiteboardActionForCommand,
} from '../../src/authoring-core/whiteboard/commandSurface';
import { WhiteboardStore } from '../../src/authoring-core/whiteboard/store';

describe('whiteboard command surface', () => {
  it('exposes unique command ids and shortcuts', () => {
    const cmds = listWhiteboardCommands();
    const ids = cmds.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const shortcuts = cmds.map((c) => c.shortcut).filter(Boolean);
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
  });

  it('maps tool commands to store actions', () => {
    expect(whiteboardActionForCommand('tool.pen')).toEqual({ type: 'setTool', tool: 'pen' });
    expect(whiteboardActionForCommand('tool.rect')).toEqual({ type: 'setTool', tool: 'rect' });
  });

  it('maps edit commands and returns null for unknown', () => {
    expect(whiteboardActionForCommand('edit.undo')).toEqual({ type: 'undo' });
    expect(whiteboardActionForCommand('edit.deleteSelection')).toEqual({ type: 'deleteSelection' });
    expect(whiteboardActionForCommand('nope')).toBeNull();
  });

  it('dispatches commands into the whiteboard store', () => {
    const store = new WhiteboardStore();
    expect(dispatchWhiteboardCommand(store, 'tool.pen')).toBe(true);
    expect(store.getState().activeTool).toBe('pen');
    expect(dispatchWhiteboardCommand(store, 'edit.undo')).toBe(true);
    expect(dispatchWhiteboardCommand(store, 'missing.command')).toBe(false);
  });
});
