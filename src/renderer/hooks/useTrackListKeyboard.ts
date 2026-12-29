import { useRef, useState } from 'react';
import type React from 'react';
import { STATIC_ROW_HEIGHT } from '../utils/tableConfig';
import { indexAfterKey, isMenuKey } from '../utils/keyboard';

/** The parts of a click that decide how it changes the selection. */
export type SelectModifiers = Pick<
  React.MouseEvent,
  'ctrlKey' | 'metaKey' | 'shiftKey'
>;

/** What opening a song's menu needs from a right-click. */
export type MenuTrigger = Pick<
  React.MouseEvent,
  'clientX' | 'clientY' | 'preventDefault'
>;

/** Id of a song's row, for `aria-activedescendant`. */
export const trackRowId = (trackId: string): string => `track-row-${trackId}`;

/**
 * Scroll just enough to show a row. `coveredTop` is the height of a header
 * that sticks to the top of the container, above the rows.
 */
export function scrollRowIntoView(
  container: HTMLElement,
  rowTop: number,
  coveredTop = 0,
): void {
  const visibleHeight = container.clientHeight - coveredTop;
  if (rowTop < container.scrollTop) {
    container.scrollTop = rowTop;
  } else if (rowTop + STATIC_ROW_HEIGHT > container.scrollTop + visibleHeight) {
    container.scrollTop = rowTop + STATIC_ROW_HEIGHT - visibleHeight;
  }
}

interface TrackListKeyboardOptions {
  containerRef: React.RefObject<HTMLElement | null>;
  onOpenMenu: (trackId: string, trigger: MenuTrigger) => void;
  onPlay: (trackId: string) => void;
  onSelect: (trackId: string, modifiers: SelectModifiers) => void;
  onSelectAll: () => void;
  /** Bring a song that may not be rendered into view. */
  revealTrack: (trackId: string) => void;
  selectedTrackIds: ReadonlySet<string>;
  /** Every song in the list, in the order shown. */
  trackIds: string[];
}

/**
 * Makes a list of songs one Tab stop that works like a native list. The list
 * itself keeps the focus and points at one active row, rather than moving
 * focus from row to row: rows off screen don't exist, so a focused one would
 * vanish while scrolling.
 *
 * Put `listRef`, `handleFocus` and `handleKeyDown` on the element with
 * role="grid", and give each row `id={trackRowId(id)}`.
 */
export default function useTrackListKeyboard({
  containerRef,
  onOpenMenu,
  onPlay,
  onSelect,
  onSelectAll,
  revealTrack,
  selectedTrackIds,
  trackIds,
}: TrackListKeyboardOptions) {
  const listRef = useRef<HTMLElement>(null);
  const [active, setActive] = useState<{ id: string; index: number } | null>(
    null,
  );

  // The active song can go away (deleted, filtered out). Whichever song took
  // its place is active then.
  let activeIndex = -1;
  if (active) {
    activeIndex =
      trackIds[active.index] === active.id
        ? active.index
        : trackIds.indexOf(active.id);
    if (activeIndex === -1) {
      activeIndex = Math.min(active.index, trackIds.length - 1);
    }
  }
  const activeId = trackIds[activeIndex] ?? null;

  const activate = (index: number) => setActive({ id: trackIds[index], index });

  const openMenu = (trackId: string) => {
    revealTrack(trackId);
    // A row that was far off screen isn't rendered yet.
    const row = document.getElementById(trackRowId(trackId));
    const rect = (row ?? containerRef.current)?.getBoundingClientRect();
    if (!rect) return;
    onOpenMenu(trackId, {
      clientX: rect.left + 24,
      clientY: row ? rect.bottom : rect.top,
      preventDefault: () => {},
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Buttons inside the list (column headers, albums) have keys of their own.
    if (e.target !== e.currentTarget) return;

    if (isMenuKey(e)) {
      e.preventDefault();
      if (activeId) openMenu(activeId);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      onSelectAll();
      return;
    }
    // Cmd+arrows skip songs and change the volume.
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (activeId) onPlay(activeId);
      return;
    }

    const pageSize = Math.max(
      Math.floor(
        (containerRef.current?.clientHeight ?? 0) / STATIC_ROW_HEIGHT,
      ) - 2,
      1,
    );
    let next = indexAfterKey(e.key, activeIndex, trackIds.length, pageSize);
    if (next === null) return;
    // The first arrow press selects the active song, not the one after it.
    if (
      selectedTrackIds.size === 0 &&
      activeIndex !== -1 &&
      e.key.startsWith('Arrow')
    ) {
      next = activeIndex;
    }
    e.preventDefault();
    activate(next);
    onSelect(trackIds[next], {
      ctrlKey: false,
      metaKey: false,
      shiftKey: e.shiftKey,
    });
    revealTrack(trackIds[next]);
  };

  const handleFocus = (e: React.FocusEvent) => {
    if (e.target !== e.currentTarget || activeIndex !== -1) return;
    // Start from the selection, else from the first song on screen.
    const selected = trackIds.findIndex((id) => selectedTrackIds.has(id));
    const container = containerRef.current;
    const firstOnScreen = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('[data-track-id]') ?? [],
    ).find(
      (row) =>
        container &&
        row.getBoundingClientRect().top >=
          container.getBoundingClientRect().top,
    )?.dataset.trackId;
    const index =
      selected !== -1 ? selected : trackIds.indexOf(firstOnScreen ?? '');
    if (index !== -1) activate(index);
  };

  return {
    activeId,
    /** Call when a row is clicked, so the keyboard carries on from there. */
    activateTrack: (trackId: string) => {
      activate(trackIds.indexOf(trackId));
      listRef.current?.focus({ preventScroll: true });
    },
    handleFocus,
    handleKeyDown,
    listRef,
  };
}
