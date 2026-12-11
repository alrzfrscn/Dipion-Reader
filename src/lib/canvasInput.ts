/**
 * Chromium applies `touch-action` to pens as well as fingers, so the canvas keeps
 * `touch-action: none` in every mode; anything else cancels a stylus stroke after
 * a few pixels. Finger scrolling is therefore done in code, not by the browser.
 */
export const CANVAS_TOUCH_ACTION = "none";

/** A stylus or mouse always draws; a finger only when palm rejection is off. */
export function drawsWithPointer(pointerType: string, touchDrawEnabled: boolean): boolean {
  return pointerType !== "touch" || touchDrawEnabled;
}

/** One finger pans while finger drawing is off, or with the hand tool; pen and mouse never pan by drag. */
export function pansWithPointer(pointerType: string, touchDrawEnabled: boolean, canPan: boolean): boolean {
  if (pointerType === "touch") return !touchDrawEnabled || canPan;
  return canPan;
}

/**
 * A touch or mouse drag that starts on the empty workspace beside a page always
 * pans, even while finger drawing is on: the background is never a drawing surface.
 */
export function pansFromBackground(
  pointerType: string,
  onPaper: boolean,
  touchDrawEnabled: boolean,
  canPan: boolean,
): boolean {
  if (!onPaper && (pointerType === "touch" || pointerType === "mouse")) return true;
  return pansWithPointer(pointerType, touchDrawEnabled, canPan);
}

/** Grace window after pen-up during which a resting palm must not take over the page. */
export const PALM_REJECTION_GRACE_MS = 120;
/** Below this separation two contacts are a palm edge, not a pinch. */
export const MIN_PINCH_DISTANCE_PX = 14;

export interface PenTrackingState {
  activePenId: number | null;
  lastPenUpAt: number;
}

/**
 * Palm rejection: while a stylus is pressed, every touch is rejected. In the
 * short grace window after pen-up, touches on paper are rejected too (the palm
 * is usually still resting there); touches beside the page may pan.
 */
export function penRejectsTouch(state: PenTrackingState, now: number, onPaper: boolean): boolean {
  if (state.activePenId !== null) return true;
  return onPaper && now - state.lastPenUpAt < PALM_REJECTION_GRACE_MS;
}

/** Strict pointer ownership: an in-progress gesture ignores every other pointer id. */
export function ownsPointer(ownerId: number | null, pointerId: number): boolean {
  return ownerId === null || ownerId === pointerId;
}

export type PinchPair = readonly [number, number];

export function isPinchPointer(pair: PinchPair | null, pointerId: number): boolean {
  return pair !== null && (pair[0] === pointerId || pair[1] === pointerId);
}

export function canStartPinch(distancePx: number): boolean {
  return distancePx >= MIN_PINCH_DISTANCE_PX;
}

export function pinchDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * A mouse notch is a discrete jump (integer, multiple of 50 in pixel mode, or
 * any line/page delta); a precision touchpad pinch streams small fractional
 * deltas. The two need different gains so neither feels violent or sticky.
 */
export function isDiscreteWheel(deltaY: number, deltaMode: number): boolean {
  if (deltaMode !== 0) return true;
  return Number.isInteger(deltaY) && Math.abs(deltaY) >= 50 && Math.abs(deltaY) % 50 === 0;
}

/** Normalise a wheel delta to CSS pixels (line mode ×16, page mode ×400). */
export function normalizeWheelDelta(deltaY: number, deltaMode: number): number {
  return deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
}

/**
 * Smooth proportional zoom factor for one wheel event: exp(-delta * gain),
 * clamped so no single event can jump the whole zoom range. The discrete and
 * trackpad gains are close enough that the factor stays continuous across the
 * classification boundary (no 4× discontinuity).
 */
export function wheelZoomFactor(deltaY: number, deltaMode: number): number {
  const delta = normalizeWheelDelta(deltaY, deltaMode);
  const gain = isDiscreteWheel(deltaY, deltaMode) ? 0.0028 : 0.0038;
  return Math.min(1.38, Math.max(0.72, Math.exp(-delta * gain)));
}
