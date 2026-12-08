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
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_WIDTH_CSS,
  SIDEBAR_WIDTH_VAR,
  clampSidebarWidth,
  sidebarMaxWidth,
} from '../utils/sidebarWidth';
import { ABOVE_PLAYER_HEIGHT } from '../styles/layout';

function applyWidth(width: number) {
  document.documentElement.style.setProperty(SIDEBAR_WIDTH_VAR, `${width}px`);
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
 * Drag handle on the sidebar's right edge. Owns the sidebar width end to
 * end: it reads the saved width, clamps it to the window, and writes it to
 * a CSS variable that Sidebar and Main read.
 *
 * While dragging, each pointer move writes the CSS variable directly and
 * nothing in React state changes, so MainLayout and the track table above
 * it don't re-render per move. The browser lays out once per frame no
 * matter how many writes land in it, so no throttling is needed. The new
 * width is committed to state and saved once, when the drag ends.
 *
 * The saved value is the user's preference; the width shown is that value
 * clamped to the current window, so a narrow window shrinks the sidebar
 * and widening it again brings the preferred width back.
 *
 * The line's look comes from the shared .hihat-resize-handle class
 * (App.css), which the table's column handles use too.
 */
export default function SidebarResizeHandle() {
  const storedWidth = useSettings().data?.sidebarWidth ?? null;
  // `mutate` is stable across renders, unlike the mutation result object.
  const { mutate: updateSettings } = useUpdateSettings();
  const sidebarOpen = useUIStore((state) => state.sidebarOpen);

  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const [dragging, setDragging] = useState(false);

  const preferredWidth = storedWidth ?? SIDEBAR_DEFAULT_WIDTH;
  const width = clampSidebarWidth(preferredWidth, windowWidth);
  const maxWidth = sidebarMaxWidth(windowWidth);

  const dragRef = useRef<{
    startX: number;
    startWidth: number;
    latest: number;
  } | null>(null);

  // Runs only when the width React computes changes, never on a drop:
  // a drag doesn't touch React state, so the dropped width stays on
  // screen until the save reaches the settings cache and lands here.
  useLayoutEffect(() => {
    // Mid-drag the CSS variable is the source of truth; a window resize
    // re-rendering here must not snap the sidebar back.
    if (!dragRef.current) applyWidth(width);
  }, [width]);

  /** End a drag and save where it landed. Reads only refs. */
  const finishDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setDragBodyStyles(false);
    setDragging(false);
    if (drag.latest !== drag.startWidth) {
      updateSettings({ sidebarWidth: drag.latest });
    }
  }, [updateSettings]);

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      document.documentElement.style.removeProperty(SIDEBAR_WIDTH_VAR);
      setDragBodyStyles(false);
    };
  }, []);

  // Closing the sidebar mid-drag (keyboard shortcut) unmounts the handle
  // before pointerup ever reaches it, so finish the drag here.
  useEffect(() => {
    if (!sidebarOpen) finishDrag();
  }, [sidebarOpen, finishDrag]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startWidth: width,
      latest: width,
    };
    setDragBodyStyles(true);
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    drag.latest = clampSidebarWidth(
      drag.startWidth + e.clientX - drag.startX,
      window.innerWidth,
    );
    applyWidth(drag.latest);
  };

  if (!sidebarOpen) return null;

  return (
    <Box
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      aria-valuemax={maxWidth}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuenow={width}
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
