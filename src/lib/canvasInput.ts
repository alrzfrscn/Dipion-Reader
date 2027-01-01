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
 * A mouse notch is a discrete jump (any line/page delta, or a standard ±100/±120
 * pixel notch: integer, at least 80, multiple of 20); a precision touchpad pinch
 * streams small fractional deltas. The two need different gains.
 */
export function isDiscreteWheel(deltaY: number, deltaMode: number): boolean {
  if (deltaMode !== 0) return true;
  return Number.isInteger(deltaY) && Math.abs(deltaY) >= 80 && Math.abs(deltaY) % 20 === 0;
}

/** Normalise a wheel delta to CSS pixels (line mode ×16, page mode ×400). */
export function normalizeWheelDelta(deltaY: number, deltaMode: number): number {
  return deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
}

export interface PageRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Converts viewport client coordinates into unrotated page-local millimetres
 * from the page element's bounding rect. Avoids SVG `getScreenCTM()`, which
 * WebKitGTK computes incorrectly under ancestor CSS `transform: scale(...)`.
 */
export function clientToPageMm(
  clientX: number,
  clientY: number,
  rect: PageRectLike,
  widthMm: number,
  heightMm: number,
  rotation: number = 0,
): [number, number] {
  if (!(rect.width > 0) || !(rect.height > 0) || !(widthMm > 0) || !(heightMm > 0)) {
    return [0, 0];
  }
  const dx = clientX - rect.left;
  const dy = clientY - rect.top;
  const norm = ((Math.round(rotation) % 360) + 360) % 360;
  if (norm === 90) {
    return [(dy / rect.height) * widthMm, ((rect.width - dx) / rect.width) * heightMm];
  }
  if (norm === 180) {
    return [((rect.width - dx) / rect.width) * widthMm, ((rect.height - dy) / rect.height) * heightMm];
  }
  if (norm === 270) {
    return [((rect.height - dy) / rect.height) * widthMm, (dx / rect.width) * heightMm];
  }
  return [(dx / rect.width) * widthMm, (dy / rect.height) * heightMm];
}

/**
 * Smooth proportional zoom factor for one wheel event: exp(-delta * gain),
 * clamped so no single event can jump the whole zoom range. Continuous
 * touchpad pinch gain is high (0.0115) for a natural Figma/Preview feel;
 * discrete mouse notches use 0.0022 (~25% per 100px notch).
 */
export function wheelZoomFactor(deltaY: number, deltaMode: number): number {
  const delta = normalizeWheelDelta(deltaY, deltaMode);
  const gain = isDiscreteWheel(deltaY, deltaMode) ? 0.0022 : 0.0115;
  return Math.min(1.38, Math.max(0.72, Math.exp(-delta * gain)));
}
