import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Box } from '@mui/material';
import { useSettings, useUpdateSettings } from '../queries';
import { useUIStore } from '../stores';
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_PREFERRED_VAR,
  SIDEBAR_WIDTH_CSS,
  clampSidebarWidth,
} from '../utils/sidebarWidth';
import { ABOVE_PLAYER_HEIGHT } from '../styles/layout';

function applyPreferredWidth(width: number) {
  document.documentElement.style.setProperty(
    SIDEBAR_PREFERRED_VAR,
    `${width}px`,
  );
}

/** Keep the resize cursor and block text selection for the whole drag. */
function setDragBodyStyles(active: boolean) {
  const { style } = document.body;
  if (active) {
    style.cursor = 'col-resize';
    style.userSelect = 'none';
  } else {
    style.removeProperty('cursor');
    style.removeProperty('user-select');
  }
}

/**
 * Drag handle on the sidebar's right edge. Writes the preferred sidebar
 * width to a CSS variable; Sidebar and Main read it through
 * SIDEBAR_WIDTH_CSS, whose clamp() fits it to the window. A narrow window
 * shrinks the sidebar and widening it brings the preference back, with
 * no window listener here.
 *
 * While dragging, each pointer move writes the variable directly and
 * nothing in React state changes, so MainLayout and the track table above
 * it don't re-render per move. The browser lays out once per frame no
 * matter how many writes land in it, so no throttling is needed. The new
 * width is saved once, when the drag ends.
 *
 * The line's look comes from the shared .hihat-resize-handle class
 * (App.css), which the table's column handles use too.
 */
export default function SidebarResizeHandle() {
  const storedWidth = useSettings().data?.sidebarWidth ?? null;
  // `mutate` is stable across renders, unlike the mutation result object.
  const { mutate: updateSettings } = useUpdateSettings();
  const sidebarOpen = useUIStore((state) => state.sidebarOpen);
  const settingsOpen = useUIStore((state) => state.settingsOpen);
  // The Settings sheet covers the sidebar, but this handle sits one layer
  // above drawers so it can overlap the sidebar's edge. That also lifts it
  // over the sheet, so hide it while the sheet is open.
  const visible = sidebarOpen && !settingsOpen;
  const [dragging, setDragging] = useState(false);

  const preferredWidth = storedWidth ?? SIDEBAR_DEFAULT_WIDTH;

  const dragRef = useRef<{
    startX: number;
    startWidth: number;
    preferred: number;
    latest: number;
  } | null>(null);

  // Runs only when the saved width changes, never on a drop: a drag
  // doesn't touch React state, so the dropped width stays on screen until
  // the save reaches the settings cache and lands here.
  useLayoutEffect(() => {
    applyPreferredWidth(preferredWidth);
  }, [preferredWidth]);

  /** End a drag and save where it landed. Reads only refs. */
  const finishDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setDragBodyStyles(false);
    setDragging(false);
    if (drag.latest !== drag.startWidth) {
      updateSettings({ sidebarWidth: drag.latest });
    } else {
      // Moves wrote the shown (window-clamped) width over the preference.
      applyPreferredWidth(drag.preferred);
    }
  }, [updateSettings]);

  useEffect(
    () => () => {
      document.documentElement.style.removeProperty(SIDEBAR_PREFERRED_VAR);
      setDragBodyStyles(false);
    },
    [],
  );

  // Closing the sidebar or opening Settings mid-drag (keyboard shortcut)
  // unmounts the handle before pointerup ever reaches it, so finish the
  // drag here.
  useEffect(() => {
    if (!visible) finishDrag();
  }, [visible, finishDrag]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // Start from the width on screen, which the window may be clamping.
    const shown = clampSidebarWidth(preferredWidth, window.innerWidth);
    dragRef.current = {
      startX: e.clientX,
      startWidth: shown,
      preferred: preferredWidth,
      latest: shown,
    };
    setDragBodyStyles(true);
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    // Clamp here too, so dragging past a limit doesn't build up a dead
    // zone that has to be dragged back through.
    drag.latest = clampSidebarWidth(
      drag.startWidth + e.clientX - drag.startX,
      window.innerWidth,
    );
    applyPreferredWidth(drag.latest);
  };

  if (!visible) return null;

  return (
    <Box
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      className="hihat-resize-handle"
      data-resizing={dragging ? '' : undefined}
      data-testid="sidebar-resize-handle"
      onDoubleClick={() => updateSettings({ sidebarWidth: null })}
      onLostPointerCapture={finishDrag}
      onPointerCancel={finishDrag}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      role="separator"
      sx={{
        position: 'absolute',
        top: 0,
        // Stop above the player bar, like the sidebar itself.
        height: ABOVE_PLAYER_HEIGHT,
        left: `calc(${SIDEBAR_WIDTH_CSS} - var(--resize-handle-width) / 2)`,
        zIndex: (t) => t.zIndex.drawer + 1,
        WebkitAppRegion: 'no-drag',
      }}
    />
  );
}
