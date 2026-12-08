/**
 * Shared look for drag-to-resize handles (sidebar edge, table column
 * edges): a thin line that fades in after a short hover, so passing over
 * an edge doesn't flash, and shows at once while dragging.
 *
 * Timing comes from the --resize-line-* tokens in App.css, so the CSS
 * file and sx share one source and the reduced-motion override applies.
 */

/** Line thickness in px. */
export const RESIZE_LINE_WIDTH = 2;

/** Hover hold before the line appears (none while dragging). */
export const RESIZE_LINE_DELAY = 'var(--resize-line-delay)';

/** `transition` for the line's fade in and out. */
export const RESIZE_LINE_TRANSITION =
  'opacity var(--resize-line-fade) var(--ease-out)';

/** Line color for the given palette mode. */
export const resizeLineColor = (mode: 'light' | 'dark'): string =>
  mode === 'dark' ? 'rgba(255, 255, 255, 0.25)' : 'rgba(0, 0, 0, 0.2)';
