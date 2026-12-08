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
  SIDEBAR_KEYBOARD_STEP,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_WIDTH_CSS,
  SIDEBAR_WIDTH_VAR,
  clampSidebarWidth,
  sidebarMaxWidth,
} from '../utils/sidebarWidth';
import { ABOVE_PLAYER_HEIGHT } from '../styles/layout';

const KEYBOARD_PERSIST_DELAY_MS = 400;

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
 * While dragging, the width is written straight to the CSS variable once
 * per frame and nothing in React state changes, so MainLayout and the
 * track table above it don't re-render per pointer move. The new width is
 * committed to state and saved once, when the drag ends.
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

  // A width chosen this session, waiting for its save to reach the
  // settings cache. It applies only while the setting still holds the
  // value it was chosen against: the drop frame never shows the old
  // width, and any later change to the setting (the save landing, a
  // database reset) takes over again on its own.
  const [pending, setPending] = useState<{
    width: number;
    against: number | null;
  } | null>(null);
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const [dragging, setDragging] = useState(false);

  const preferredWidth =
    pending && pending.against === storedWidth
      ? pending.width
      : (storedWidth ?? SIDEBAR_DEFAULT_WIDTH);
  const width = clampSidebarWidth(preferredWidth, windowWidth);
  const maxWidth = sidebarMaxWidth(windowWidth);

  const dragRef = useRef<{
    startX: number;
    startWidth: number;
    against: number | null;
    latest: number;
  } | null>(null);
  const frameRef = useRef<number | null>(null);
  const keyboardPersistRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    // Mid-drag the CSS variable is the source of truth; a window resize
    // re-rendering here must not snap the sidebar back.
    if (!dragRef.current) applyWidth(width);
  }, [width]);

  const cancelKeyboardPersist = useCallback(() => {
    if (keyboardPersistRef.current) {
      clearTimeout(keyboardPersistRef.current);
      keyboardPersistRef.current = null;
    }
  }, []);

  /**
   * Show and save a chosen width (null restores the default). `against`
   * is the saved value the choice was made over.
   */
  const choose = useCallback(
    (next: number | null, against: number | null) => {
      // Any pending keyboard save is older than this choice.
      cancelKeyboardPersist();
      setPending({ width: next ?? SIDEBAR_DEFAULT_WIDTH, against });
      updateSettings({ sidebarWidth: next });
    },
    [cancelKeyboardPersist, updateSettings],
  );

  /** End a drag and save where it landed. Reads only refs. */
  const finishDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    setDragBodyStyles(false);
    // A cancelled frame may have left an intermediate width on screen.
    applyWidth(drag.latest);
    setDragging(false);
    if (drag.latest !== drag.startWidth) choose(drag.latest, drag.against);
  }, [choose]);

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      cancelKeyboardPersist();
      document.documentElement.style.removeProperty(SIDEBAR_WIDTH_VAR);
      setDragBodyStyles(false);
    };
  }, [cancelKeyboardPersist]);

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
      against: storedWidth,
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
    if (frameRef.current === null) {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null;
        if (dragRef.current) applyWidth(dragRef.current.latest);
      });
    }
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
    setPending({ width: next, against: storedWidth });
    // Held arrow keys repeat quickly; save once they settle.
    cancelKeyboardPersist();
    keyboardPersistRef.current = setTimeout(() => {
      keyboardPersistRef.current = null;
      updateSettings({ sidebarWidth: next });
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
      className="hihat-resize-handle"
      data-resizing={dragging ? '' : undefined}
      data-testid="sidebar-resize-handle"
      onDoubleClick={() => choose(null, storedWidth)}
      onKeyDown={handleKeyDown}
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
      tabIndex={0}
    />
  );
}
