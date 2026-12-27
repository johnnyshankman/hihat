import type React from 'react';

/** Start dragging tracks onto a sidebar playlist. */
export default function startTrackDrag(
  e: React.DragEvent,
  trackIds: string[],
  title: string,
): void {
  e.dataTransfer.setData(
    'application/x-hihat-tracks',
    JSON.stringify(trackIds),
  );
  e.dataTransfer.effectAllowed = 'copy';
  const preview = document.createElement('div');
  preview.style.cssText =
    'position:absolute;top:-1000px;padding:4px 8px;background:#333;color:#fff;border-radius:4px;font-size:12px;white-space:nowrap;';
  preview.textContent =
    trackIds.length > 1 ? `${trackIds.length} tracks` : title;
  document.body.appendChild(preview);
  e.dataTransfer.setDragImage(preview, 0, 0);
  requestAnimationFrame(() => preview.remove());
}
