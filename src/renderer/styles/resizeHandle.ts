/**
 * Shared look for drag-to-resize handles (sidebar edge, table column
 * edges): a thin line that fades in after a short hover, so passing over
 * an edge doesn't flash, and shows at once while dragging.
 *
 * Timing reuses the motion tokens (fade and hover delay are both
 * --motion-fast), so the reduced-motion override covers it.
 */

/** Line thickness in px. */
export const RESIZE_LINE_WIDTH = 2;

/** Line color for the given palette mode. */
export const resizeLineColor = (mode: 'light' | 'dark'): string =>
  mode === 'dark' ? 'rgba(255, 255, 255, 0.25)' : 'rgba(0, 0, 0, 0.2)';
