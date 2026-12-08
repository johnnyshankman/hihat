import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Box } from '@mui/material';
import { useSettings, useUpdateSettings } from '../queries';
import { useUIStore } from '../stores';
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_KEYBOARD_STEP,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_WIDTH_CSS,
  SIDEBAR_WIDTH_VAR,
  clampSidebarWidth,
  sidebarMaxWidth,
} from '../utils/sidebarWidth';
import { RESIZE_LINE_WIDTH, resizeLineColor } from '../styles/resizeHandle';
import { duration, easing } from '../styles/motion';

const HANDLE_WIDTH = 8;
const KEYBOARD_PERSIST_DELAY_MS = 400;

function applyWidth(width: number) {
  document.documentElement.style.setProperty(SIDEBAR_WIDTH_VAR, `${width}px`);
}

/**
 * Drag handle on the sidebar's right edge. Owns the sidebar width end to
 * end: it reads the saved width, clamps it to the window, and writes it to
 * a CSS variable that Sidebar and Main read.
 *
 * While dragging, the width is written straight to the CSS variable once
 * per frame and nothing in React state changes, so MainLayout and the
 * track table above it don't re-render per pointer move. The new width is
 * committed to state and saved once, when the drag ends.
 *
 * The saved value is the user's preference; the width shown is that value
 * clamped to the current window, so a narrow window shrinks the sidebar
 * and widening it again brings the preferred width back.
 */
export default function SidebarResizeHandle() {
  const storedWidth = useSettings().data?.sidebarWidth ?? null;
  const updateSettings = useUpdateSettings();
  const sidebarOpen = useUIStore((state) => state.sidebarOpen);

  // Width chosen this session. Takes precedence over the cached setting so
  // the drop frame never shows the old width while the save is in flight.
  const [chosenWidth, setChosenWidth] = useState<number | null>(null);
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const [dragging, setDragging] = useState(false);

  const preferredWidth = chosenWidth ?? storedWidth ?? SIDEBAR_DEFAULT_WIDTH;
  const width = clampSidebarWidth(preferredWidth, windowWidth);
  const maxWidth = sidebarMaxWidth(windowWidth);

  const dragRef = useRef<{
    startX: number;
    startWidth: number;
    latest: number;
  } | null>(null);
  const frameRef = useRef<number | null>(null);
  const keyboardPersistRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    applyWidth(width);
  }, [width]);

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      if (keyboardPersistRef.current) clearTimeout(keyboardPersistRef.current);
      document.documentElement.style.removeProperty(SIDEBAR_WIDTH_VAR);
      document.body.style.removeProperty('cursor');
      document.body.style.removeProperty('user-select');
    };
  }, []);

  const commit = (next: number) => {
    if (next === width) return;
    setChosenWidth(next);
    updateSettings.mutate({ sidebarWidth: next });
  };

  const endDrag = () => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    document.body.style.removeProperty('cursor');
    document.body.style.removeProperty('user-select');
    // A cancelled frame may have left an intermediate width on screen.
    applyWidth(drag.latest);
    setDragging(false);
    commit(drag.latest);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startWidth: width, latest: width };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    drag.latest = clampSidebarWidth(
      drag.startWidth + e.clientX - drag.startX,
      window.innerWidth,
    );
    if (frameRef.current === null) {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null;
        if (dragRef.current) applyWidth(dragRef.current.latest);
      });
    }
  };

  const handleDoubleClick = () => {
    if (keyboardPersistRef.current) clearTimeout(keyboardPersistRef.current);
    setChosenWidth(SIDEBAR_DEFAULT_WIDTH);
    updateSettings.mutate({ sidebarWidth: null });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number;
    if (e.key === 'ArrowLeft') next = width - SIDEBAR_KEYBOARD_STEP;
    else if (e.key === 'ArrowRight') next = width + SIDEBAR_KEYBOARD_STEP;
    else if (e.key === 'Home') next = SIDEBAR_MIN_WIDTH;
    else if (e.key === 'End') next = maxWidth;
    else return;
    e.preventDefault();
    next = clampSidebarWidth(next, windowWidth);
    if (next === width) return;
    setChosenWidth(next);
    // Held arrow keys repeat quickly; save once they settle.
    if (keyboardPersistRef.current) clearTimeout(keyboardPersistRef.current);
    keyboardPersistRef.current = setTimeout(() => {
      keyboardPersistRef.current = null;
      updateSettings.mutate({ sidebarWidth: next });
    }, KEYBOARD_PERSIST_DELAY_MS);
  };

  if (!sidebarOpen) return null;

  return (
    <Box
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      aria-valuemax={maxWidth}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuenow={width}
      data-dragging={dragging ? 'true' : undefined}
      data-testid="sidebar-resize-handle"
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      onLostPointerCapture={endDrag}
      onPointerCancel={endDrag}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      role="separator"
      sx={{
        position: 'absolute',
        top: 0,
        // Stop above the fixed 100px player bar, like the sidebar itself.
        height: 'calc(100vh - 100px)',
        left: `calc(${SIDEBAR_WIDTH_CSS} - ${HANDLE_WIDTH / 2}px)`,
        width: `${HANDLE_WIDTH}px`,
        zIndex: (t) => t.zIndex.drawer + 1,
        cursor: 'col-resize',
        touchAction: 'none',
        outline: 'none',
        WebkitAppRegion: 'no-drag',
        '&::after': {
          content: '""',
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: `${(HANDLE_WIDTH - RESIZE_LINE_WIDTH) / 2}px`,
          width: `${RESIZE_LINE_WIDTH}px`,
          backgroundColor: (t) => resizeLineColor(t.palette.mode),
          opacity: 0,
          transition: `opacity ${duration.fast} ${easing.standard}`,
        },
        // Delay the hover reveal so passing the edge doesn't flash a line.
        '&:hover::after': { opacity: 1, transitionDelay: duration.fast },
        '&[data-dragging="true"]::after, &:focus-visible::after': {
          opacity: 1,
          transitionDelay: '0ms',
        },
      }}
      tabIndex={0}
    />
  );
}
