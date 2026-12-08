/**
 * Sidebar width limits and clamping.
 *
 * The width is applied through a CSS custom property on the document root
 * so dragging the resize handle never re-renders the React tree that hosts
 * the track table: Sidebar and Main read the variable, and only the table's
 * own ResizeObserver reacts (exactly as it does for a window resize).
 */

import { MAIN_WINDOW_MIN_WIDTH } from '../../types/windowLimits';

/** Width used on first launch, and restored by double-clicking the handle. */
export const SIDEBAR_DEFAULT_WIDTH = 200;

/** Narrowest sidebar: window controls and short playlist names still fit. */
export const SIDEBAR_MIN_WIDTH = 160;

/** Widest sidebar: room for long playlist names without wasting the window. */
export const SIDEBAR_MAX_WIDTH = 360;

/**
 * The track table always keeps at least this much width: whatever the
 * smallest window leaves next to a default-width sidebar (640 - 200), so
 * at that size the sidebar can shrink but not grow past its default.
 */
export const MAIN_CONTENT_MIN_WIDTH =
  MAIN_WINDOW_MIN_WIDTH - SIDEBAR_DEFAULT_WIDTH;

/** Step for keyboard resizing (arrow keys on the focused handle). */
export const SIDEBAR_KEYBOARD_STEP = 10;

export const SIDEBAR_WIDTH_VAR = '--hihat-sidebar-width';

/** CSS value for the current sidebar width, with the default as fallback. */
export const SIDEBAR_WIDTH_CSS = `var(${SIDEBAR_WIDTH_VAR}, ${SIDEBAR_DEFAULT_WIDTH}px)`;

/** Largest width allowed for a window of the given width. */
export function sidebarMaxWidth(windowWidth: number): number {
  return Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(SIDEBAR_MAX_WIDTH, windowWidth - MAIN_CONTENT_MIN_WIDTH),
  );
}

/**
 * Clamp a preferred width to what fits. Non-finite input (a corrupted
 * setting) falls back to the default before clamping.
 */
export function clampSidebarWidth(width: number, windowWidth: number): number {
  const preferred = Number.isFinite(width) ? width : SIDEBAR_DEFAULT_WIDTH;
  return Math.round(
    Math.min(
      sidebarMaxWidth(windowWidth),
      Math.max(SIDEBAR_MIN_WIDTH, preferred),
    ),
  );
}
