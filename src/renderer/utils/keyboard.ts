import type React from 'react';

type Keys = Pick<React.KeyboardEvent, 'key' | 'shiftKey'>;

/** Shift+F10, or the menu key on a PC keyboard: the keyboard's right-click. */
export const isMenuKey = ({ key, shiftKey }: Keys): boolean =>
  key === 'ContextMenu' || (key === 'F10' && shiftKey);

/**
 * Where an arrow, Home, End or Page key goes from `index` in a list, or null
 * if the key doesn't move. An `index` of -1 means nowhere yet.
 */
export function indexAfterKey(
  key: string,
  index: number,
  count: number,
  pageSize: number,
): number | null {
  if (count === 0) return null;
  const clamp = (i: number) => Math.min(Math.max(i, 0), count - 1);
  switch (key) {
    case 'ArrowDown':
      return clamp(index + 1);
    case 'ArrowUp':
      return clamp(index - 1);
    case 'PageDown':
      return clamp(index + pageSize);
    case 'PageUp':
      return clamp(index - pageSize);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/**
 * The new size after a key press on a divider between two panels, or null if
 * the key doesn't resize.
 */
export function valueAfterKey(
  e: Pick<React.KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'metaKey'>,
  value: number,
  range: {
    decrease: string;
    increase: string;
    max: number;
    min: number;
    step: number;
  },
): number | null {
  // Cmd+arrows skip songs and change the volume.
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  switch (e.key) {
    case range.decrease:
      return Math.max(value - range.step, range.min);
    case range.increase:
      return Math.min(value + range.step, range.max);
    case 'Home':
      return range.min;
    case 'End':
      return range.max;
    default:
      return null;
  }
}

/** Something that uses the Space key itself, or that text is typed into. */
const USES_SPACE = [
  'a',
  'button',
  'input:not([type="range"])',
  'select',
  'textarea',
  '[contenteditable="true"]',
  '[role="button"]',
  '[role="dialog"]',
  '[role="listbox"]',
  '[role="menu"]',
].join(',');

/**
 * Whether a key press is the Space shortcut for Play/Pause, as opposed to a
 * space being typed or a focused button being pressed.
 */
export const isPlayPauseKey = (e: KeyboardEvent): boolean =>
  e.key === ' ' &&
  !e.metaKey &&
  !e.ctrlKey &&
  !e.altKey &&
  !e.shiftKey &&
  !e.repeat &&
  !e.defaultPrevented &&
  !(e.target as Element).closest?.(USES_SPACE);
