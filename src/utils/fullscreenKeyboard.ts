export type FullscreenFitMode = 'fit-height' | 'contain';

export const MIN_FULLSCREEN_SCALE = 0.5;
export const MAX_FULLSCREEN_SCALE = 4;
export const KEY_FULLSCREEN_ZOOM_STEP = 0.5;
export const WHEEL_FULLSCREEN_ZOOM_STEP = 0.25;

export interface FullscreenKeyboardEventLike {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}

export interface FullscreenWheelEventLike {
  ctrlKey: boolean;
  metaKey: boolean;
  deltaY: number;
}

export type FullscreenKeyboardAction =
  | 'ignore'
  | 'exit-zen'
  | 'close'
  | 'prev-photo'
  | 'next-photo'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'toggle-metadata'
  | 'toggle-zen';

const ZOOM_IN_KEYS = new Set(['+', '=']);
const ZOOM_IN_CODES = new Set(['Equal', 'NumpadAdd']);
const ZOOM_OUT_CODES = new Set(['Minus', 'NumpadSubtract']);
const ZOOM_RESET_CODES = new Set(['Digit0', 'Numpad0']);
const METADATA_KEYS = new Set(['i', 'I', 'ㅑ']);
const ZEN_KEYS = new Set(['f', 'F', 'h', 'H', 'ㅁ', 'ㅗ']);
const ZEN_CODES = new Set(['KeyF', 'KeyH']);

/**
 * Clamps the fullscreen viewer zoom scale within supported bounds.
 */
export function clampFullscreenScale(scale: number): number {
  if (!Number.isFinite(scale)) {
    return 1;
  }
  return Math.min(Math.max(scale, MIN_FULLSCREEN_SCALE), MAX_FULLSCREEN_SCALE);
}

/**
 * Returns true when browser/OS shortcut modifiers (Cmd/Ctrl/Alt) are pressed.
 */
export function hasFullscreenModifierKey(
  event: Pick<FullscreenKeyboardEventLike, 'metaKey' | 'ctrlKey' | 'altKey'>,
): boolean {
  return Boolean(event.metaKey || event.ctrlKey || event.altKey);
}

/**
 * Maps an unblocked fullscreen keydown event to a discrete viewer action.
 */
export function resolveFullscreenKeyboardAction(
  event: FullscreenKeyboardEventLike,
  isZenMode: boolean,
): FullscreenKeyboardAction {
  if (hasFullscreenModifierKey(event)) {
    return 'ignore';
  }
  const { key, code } = event;
  if (key === 'Escape') {
    return isZenMode ? 'exit-zen' : 'close';
  }
  if (key === 'ArrowLeft') return 'prev-photo';
  if (key === 'ArrowRight') return 'next-photo';
  if (ZOOM_IN_KEYS.has(key) || (code !== undefined && ZOOM_IN_CODES.has(code))) {
    return 'zoom-in';
  }
  if (key === '-' || (code !== undefined && ZOOM_OUT_CODES.has(code))) {
    return 'zoom-out';
  }
  if (key === '0' || (code !== undefined && ZOOM_RESET_CODES.has(code))) {
    return 'zoom-reset';
  }
  if (code === 'KeyI' || METADATA_KEYS.has(key)) {
    return 'toggle-metadata';
  }
  if ((code !== undefined && ZEN_CODES.has(code)) || ZEN_KEYS.has(key)) {
    return 'toggle-zen';
  }
  return 'ignore';
}

/**
 * Returns true when a wheel event should zoom the fullscreen image and block browser scroll/pinch.
 */
export function shouldInterceptFullscreenWheel(
  currentScale: number,
  event: Pick<FullscreenWheelEventLike, 'ctrlKey' | 'metaKey'>,
): boolean {
  return event.ctrlKey || event.metaKey || currentScale > 1;
}

/**
 * Computes the next fullscreen scale for a wheel event, or returns null when scale should stay unchanged.
 */
export function resolveFullscreenWheelScale(
  currentScale: number,
  event: FullscreenWheelEventLike,
): number | null {
  if (!shouldInterceptFullscreenWheel(currentScale, event) || event.deltaY === 0) {
    return null;
  }
  const delta = event.deltaY < 0 ? WHEEL_FULLSCREEN_ZOOM_STEP : -WHEEL_FULLSCREEN_ZOOM_STEP;
  return clampFullscreenScale(currentScale + delta);
}
