/**
 * Sidebar width limits and clamping.
 *
 * The preferred width lives in a CSS custom property on the document root,
 * so dragging the resize handle never re-renders the React tree that hosts
 * the track table: Sidebar and Main read SIDEBAR_WIDTH_CSS, and only the
 * table's own ResizeObserver reacts (exactly as it does for a window
 * resize). The window limits are applied by CSS clamp(), from the same
 * constants as clampSidebarWidth, which the handle uses mid-drag.
 */

import { MAIN_WINDOW_MIN_WIDTH } from '../../types/windowLimits';

/** Width used on first launch, and restored by double-clicking the handle. */
export const SIDEBAR_DEFAULT_WIDTH = 200;

/**
 * Narrowest sidebar: the window controls stay clearly apart from the settings
 * and sidebar buttons, and the built-in playlist names fit.
 */
export const SIDEBAR_MIN_WIDTH = 180;

/** Widest sidebar: room for long playlist names without wasting the window. */
export const SIDEBAR_MAX_WIDTH = 360;

/**
 * The track table always keeps at least this much width: whatever the
 * smallest window leaves next to a default-width sidebar (640 - 200), so
 * at that size the sidebar can shrink but not grow past its default.
 */
export const MAIN_CONTENT_MIN_WIDTH =
  MAIN_WINDOW_MIN_WIDTH - SIDEBAR_DEFAULT_WIDTH;

/** The user's preferred width, before fitting it to the window. */
export const SIDEBAR_PREFERRED_VAR = '--hihat-sidebar-preferred-width';

/**
 * CSS value for the sidebar width: the preference (default as fallback)
 * clamped the same way as clampSidebarWidth, against the live window.
 */
export const SIDEBAR_WIDTH_CSS =
  `clamp(${SIDEBAR_MIN_WIDTH}px, var(${SIDEBAR_PREFERRED_VAR}, ${SIDEBAR_DEFAULT_WIDTH}px), ` +
  `min(${SIDEBAR_MAX_WIDTH}px, 100vw - ${MAIN_CONTENT_MIN_WIDTH}px))`;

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
