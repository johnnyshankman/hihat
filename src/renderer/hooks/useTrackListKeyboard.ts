import { useLayoutEffect, useRef, useState } from 'react';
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

/** The list a song's row is in, or null if the row isn't rendered. */
const gridOf = (trackId: string) =>
  document
    .getElementById(trackRowId(trackId))
    ?.closest<HTMLElement>('[role="grid"]') ?? null;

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
  /** Every song in the view, in the order shown. */
  trackIds: string[];
}

/**
 * Makes a list of songs one Tab stop that works like a native list. The list
 * itself keeps the focus and points at one active row, rather than moving
 * focus from row to row: rows off screen don't exist, so a focused one would
 * vanish while scrolling.
 *
 * Put `handleFocus` and `handleKeyDown` on the element with role="grid", and
 * give each row `id={trackRowId(id)}`. A view can split its songs over several
 * grids, each its own Tab stop: the arrow keys carry on from one to the next.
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

  // The arrow keys can lead into another grid, which may only render once it
  // has scrolled into view. Focus follows as soon as it's there.
  const focusFollows = useRef(false);
  useLayoutEffect(() => {
    if (!focusFollows.current || !activeId) return;
    const grid = gridOf(activeId);
    if (!grid) return;
    focusFollows.current = false;
    if (grid !== document.activeElement) grid.focus({ preventScroll: true });
  });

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
    focusFollows.current = true;
    onSelect(trackIds[next], {
      ctrlKey: false,
      metaKey: false,
      shiftKey: e.shiftKey,
    });
    revealTrack(trackIds[next]);
  };

  /** `gridTrackIds` are the grid's own songs, if it doesn't have them all. */
  const handleFocus = (e: React.FocusEvent, gridTrackIds = trackIds) => {
    if (e.target !== e.currentTarget) return;
    let id = activeId;
    if (!id || !gridTrackIds.includes(id)) {
      // Start from the selection, else from the first song on screen.
      const container = containerRef.current;
      const firstOnScreen = Array.from(
        e.currentTarget.querySelectorAll<HTMLElement>('[data-track-id]'),
      ).find(
        (row) =>
          container &&
          row.getBoundingClientRect().top >=
            container.getBoundingClientRect().top,
      )?.dataset.trackId;
      id =
        gridTrackIds.find((trackId) => selectedTrackIds.has(trackId)) ??
        firstOnScreen ??
        gridTrackIds[0];
      if (!id) return;
      activate(trackIds.indexOf(id));
    }
    // Show where the keyboard is, but don't undo the user's scrolling when
    // they only come back from another app (nothing had the focus before).
    if (e.relatedTarget && e.currentTarget.matches(':focus-visible')) {
      revealTrack(id);
    }
  };

  return {
    activeId,
    /** Call when a row is clicked, so the keyboard carries on from there. */
    activateTrack: (trackId: string) => {
      // Focus first: on its own it would pick a song to start from.
      gridOf(trackId)?.focus({ preventScroll: true });
      activate(trackIds.indexOf(trackId));
    },
    handleFocus,
    handleKeyDown,
  };
}
