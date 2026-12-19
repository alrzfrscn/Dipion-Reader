/**
 * Per-tab UDM snapshot history for authoring tabs (ADR-0006).
 *
 * Interval is deliberately snapshot-based: every accepted transaction stores
 * the previous UDM, capped at 40 entries. The storage shape is isolated here so
 * it can later be swapped for inverse ops / CRDT history behind the same API.
 */
import type { UdmDocument } from '../core-model/types';

export const AUTHORING_HISTORY_LIMIT = 40;

export interface AuthoringHistoryEntry {
  past: UdmDocument[];
  future: UdmDocument[];
}

export function emptyAuthoringHistory(): AuthoringHistoryEntry {
  return { past: [], future: [] };
}

/** Records `previous` as the state to undo to, clearing redo and capping size. */
export function pushAuthoringHistory(
  entry: AuthoringHistoryEntry | undefined,
  previous: UdmDocument,
  limit = AUTHORING_HISTORY_LIMIT,
): AuthoringHistoryEntry {
  const past = [...(entry?.past ?? []), previous];
  return { past: past.slice(-limit), future: [] };
}

export function undoAuthoringHistory(
  entry: AuthoringHistoryEntry | undefined,
  current: UdmDocument,
  limit = AUTHORING_HISTORY_LIMIT,
): { entry: AuthoringHistoryEntry; next: UdmDocument } | null {
  const previous = entry?.past[entry.past.length - 1];
  if (!entry || previous === undefined) return null;
  return {
    next: previous,
    entry: {
      past: entry.past.slice(0, -1),
      future: [current, ...entry.future].slice(0, limit),
    },
  };
}

export function redoAuthoringHistory(
  entry: AuthoringHistoryEntry | undefined,
  current: UdmDocument,
  limit = AUTHORING_HISTORY_LIMIT,
): { entry: AuthoringHistoryEntry; next: UdmDocument } | null {
  const next = entry?.future[0];
  if (!entry || next === undefined) return null;
  return {
    next,
    entry: {
      past: [...entry.past, current].slice(-limit),
      future: entry.future.slice(1),
    },
  };
}
