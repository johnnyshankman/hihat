import React, {
  useMemo,
  useRef,
  useEffect,
  useCallback,
  useState,
} from 'react';
import { Track } from '../../types/dbTypes';
import focusByTestId from '../utils/focusByTestId';
import { indexAfterKey, valueAfterKey } from '../utils/keyboard';

interface BrowserProps {
  tracks: Track[];
  selectedArtist: string | null;
  selectedAlbum: string | null;
  onArtistSelect: (artist: string | null) => void;
  onAlbumSelect: (album: string | null) => void;
  height: number;
  onHeightChange: (h: number) => void;
  open: boolean;
  onClose?: () => void;
}

/** Matches .browser-item in virtualTable.css. */
const BROWSER_ROW_HEIGHT = 20;

const MIN_HEIGHT = 80;
const MAX_HEIGHT = 600;

// Strip leading "the " for sorting
function sortKey(name: string): string {
  const lower = name.toLowerCase();
  if (lower.startsWith('the ')) {
    return lower.slice(4);
  }
  return lower;
}

function Browser({
  tracks,
  selectedArtist,
  selectedAlbum,
  onArtistSelect,
  onAlbumSelect,
  height,
  onHeightChange,
  open,
  onClose,
}: BrowserProps) {
  const artistColumnRef = useRef<HTMLDivElement>(null);
  const albumColumnRef = useRef<HTMLDivElement>(null);
  const browserPanelRef = useRef<HTMLDivElement>(null);
  const revealRef = useRef<HTMLDivElement>(null);
  const resizeStartRef = useRef<{ startY: number; startHeight: number } | null>(
    null,
  );
  const [focusedColumn, setFocusedColumn] = useState<'artist' | 'album' | null>(
    null,
  );
  const [isResizing, setIsResizing] = useState(false);
  // Where the arrow keys are, per column: 0 is "All", then the list. Null until
  // the column is used, and then it starts from the selected item.
  const [activeRows, setActiveRows] = useState<{
    artist: number | null;
    album: number | null;
  }>({ artist: null, album: null });
  const typeAheadBufferRef = useRef('');
  const typeAheadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  // Sync inert attribute (React 18 doesn't type inert as a prop) and, on close,
  // return focus to the toggle button if focus lives inside the panel.
  useEffect(() => {
    const el = revealRef.current;
    if (!el) return;
    if (open) {
      el.removeAttribute('inert');
      return;
    }
    el.setAttribute('inert', '');
    if (browserPanelRef.current?.contains(document.activeElement)) {
      focusByTestId('browser-toggle');
    }
  }, [open]);

  // Compute unique album artists from tracks
  const artists = useMemo(() => {
    const artistSet = new Set<string>();
    tracks.forEach((track) => {
      const artist = track.albumArtist || track.artist || 'Unknown Artist';
      artistSet.add(artist);
    });
    const list = Array.from(artistSet);
    list.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    return list;
  }, [tracks]);

  // Compute unique albums, filtered by selected artist if any
  const albums = useMemo(() => {
    let filtered = tracks;
    if (selectedArtist) {
      filtered = tracks.filter((track) => {
        const artist = track.albumArtist || track.artist || 'Unknown Artist';
        return artist === selectedArtist;
      });
    }
    const albumSet = new Set<string>();
    filtered.forEach((track) => {
      const album = track.album || 'Unknown Album';
      albumSet.add(album);
    });
    const list = Array.from(albumSet);
    list.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    return list;
  }, [tracks, selectedArtist]);

  // Auto-scroll previously selected artist into view upon re-render/return
  useEffect(() => {
    if (selectedArtist && artistColumnRef.current) {
      const el = artistColumnRef.current.querySelector(
        `[data-artist="${CSS.escape(selectedArtist)}"]`,
      );
      if (el) {
        el.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [selectedArtist]);

  // Auto-scroll previously selected album into view upon re-render/return
  useEffect(() => {
    if (selectedAlbum && albumColumnRef.current) {
      const el = albumColumnRef.current.querySelector(
        `[data-album="${CSS.escape(selectedAlbum)}"]`,
      );
      if (el) {
        el.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [selectedAlbum]);

  // Clear focus and type-ahead buffer when clicking outside the browser panel
  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      if (
        browserPanelRef.current &&
        !browserPanelRef.current.contains(e.target as Node)
      ) {
        setFocusedColumn(null);
        typeAheadBufferRef.current = '';
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, []);

  // Type-ahead keyboard navigation (+ Escape closes)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Bail if panel is closed
      if (!open) return;

      // Escape closes the panel when a column has focus
      if (e.key === 'Escape' && focusedColumn && onClose) {
        e.preventDefault();
        setFocusedColumn(null);
        typeAheadBufferRef.current = '';
        onClose();
        return;
      }

      if (!focusedColumn) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.length !== 1) return;

      const activeEl = document.activeElement;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')
      ) {
        return;
      }

      e.preventDefault();

      typeAheadBufferRef.current += e.key.toLowerCase();

      if (typeAheadTimeoutRef.current) {
        clearTimeout(typeAheadTimeoutRef.current);
      }
      typeAheadTimeoutRef.current = setTimeout(() => {
        typeAheadBufferRef.current = '';
      }, 600);

      const buffer = typeAheadBufferRef.current;
      const list = focusedColumn === 'artist' ? artists : albums;
      const match = list.find((item) => sortKey(item).startsWith(buffer));

      if (match) {
        setActiveRows((prev) => ({
          ...prev,
          [focusedColumn]: list.indexOf(match) + 1,
        }));
        if (focusedColumn === 'artist') {
          onArtistSelect(match);
        } else {
          onAlbumSelect(match);
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [
    focusedColumn,
    artists,
    albums,
    onArtistSelect,
    onAlbumSelect,
    open,
    onClose,
  ]);

  const columns = {
    artist: {
      items: artists,
      onSelect: onArtistSelect,
      ref: artistColumnRef,
      selected: selectedArtist,
    },
    album: {
      items: albums,
      onSelect: onAlbumSelect,
      ref: albumColumnRef,
      selected: selectedAlbum,
    },
  };

  /** The row the arrow keys are on: the selected one, until they move. */
  const activeRowOf = (column: 'artist' | 'album') => {
    const { items, selected } = columns[column];
    const row =
      activeRows[column] ?? (selected ? items.indexOf(selected) + 1 : 0);
    return Math.min(row, items.length);
  };

  const handleColumnBlur = (column: 'artist' | 'album') => {
    setActiveRows((prev) => ({ ...prev, [column]: null }));
    setFocusedColumn(null);
    typeAheadBufferRef.current = '';
  };

  const handleColumnKeyDown = (
    column: 'artist' | 'album',
    e: React.KeyboardEvent,
  ) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const { items, onSelect, ref, selected } = columns[column];
    const activeRow = activeRowOf(column);
    if (e.key === 'Enter') {
      e.preventDefault();
      const item = activeRow === 0 ? null : items[activeRow - 1];
      onSelect(item === selected ? null : item);
      return;
    }
    const pageSize = Math.max(
      Math.floor((ref.current?.clientHeight ?? 0) / BROWSER_ROW_HEIGHT) - 1,
      1,
    );
    const next = indexAfterKey(e.key, activeRow, items.length + 1, pageSize);
    if (next === null) return;
    e.preventDefault();
    setActiveRows((prev) => ({ ...prev, [column]: next }));
    document
      .getElementById(`browser-${column}-${next}`)
      ?.scrollIntoView({ block: 'nearest' });
  };

  const itemClassName = (
    column: 'artist' | 'album',
    row: number,
    selected: boolean,
  ) =>
    `browser-item${selected ? ' browser-item-selected' : ''}${
      focusedColumn === column && activeRowOf(column) === row
        ? ' browser-item-active'
        : ''
    }`;

  // Resize handle logic — suppresses reveal transition while dragging
  const handleResizeMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setIsResizing(true);
      resizeStartRef.current = { startY: e.clientY, startHeight: height };

      const handleMouseMove = (moveEvent: MouseEvent) => {
        if (!resizeStartRef.current) return;
        const delta = moveEvent.clientY - resizeStartRef.current.startY;
        const newHeight = Math.max(
          MIN_HEIGHT,
          Math.min(MAX_HEIGHT, resizeStartRef.current.startHeight + delta),
        );
        onHeightChange(newHeight);
      };

      const handleMouseUp = () => {
        resizeStartRef.current = null;
        setIsResizing(false);
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [height, onHeightChange],
  );

  return (
    <div
      ref={revealRef}
      aria-hidden={!open}
      className={`browser-reveal${isResizing ? ' browser-resizing' : ''}`}
      data-testid="browser-panel"
      id="browser-panel"
      style={{ height: open ? height : 0 }}
    >
      <div ref={browserPanelRef} className="browser-panel">
        <div className="browser-columns">
          {/* Album Artist column */}
          <div
            ref={artistColumnRef}
            aria-activedescendant={`browser-artist-${activeRowOf('artist')}`}
            aria-label="Artists"
            className={`browser-column${focusedColumn === 'artist' ? ' browser-column-focused' : ''}`}
            data-testid="browser-artist-column"
            onBlur={() => handleColumnBlur('artist')}
            onFocus={() => setFocusedColumn('artist')}
            onKeyDown={(e) => handleColumnKeyDown('artist', e)}
            onMouseDown={() => {
              setFocusedColumn('artist');
              typeAheadBufferRef.current = '';
            }}
            role="listbox"
            tabIndex={0}
          >
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus */}
            <div
              aria-selected={selectedArtist === null}
              className={itemClassName('artist', 0, selectedArtist === null)}
              data-testid="browser-artist-all"
              id="browser-artist-0"
              onClick={() => {
                setActiveRows((prev) => ({ ...prev, artist: 0 }));
                onArtistSelect(null);
              }}
              role="option"
            >
              All Album Artists ({artists.length})
            </div>
            {artists.map((artist, index) => (
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
              <div
                key={artist}
                aria-selected={selectedArtist === artist}
                className={itemClassName(
                  'artist',
                  index + 1,
                  selectedArtist === artist,
                )}
                data-artist={artist}
                data-testid="browser-artist-item"
                id={`browser-artist-${index + 1}`}
                onClick={() => {
                  setActiveRows((prev) => ({ ...prev, artist: index + 1 }));
                  onArtistSelect(selectedArtist === artist ? null : artist);
                }}
                role="option"
              >
                {artist}
              </div>
            ))}
          </div>

          {/* Album column */}
          <div
            ref={albumColumnRef}
            aria-activedescendant={`browser-album-${activeRowOf('album')}`}
            aria-label="Albums"
            className={`browser-column${focusedColumn === 'album' ? ' browser-column-focused' : ''}`}
            data-testid="browser-album-column"
            onBlur={() => handleColumnBlur('album')}
            onFocus={() => setFocusedColumn('album')}
            onKeyDown={(e) => handleColumnKeyDown('album', e)}
            onMouseDown={() => {
              setFocusedColumn('album');
              typeAheadBufferRef.current = '';
            }}
            role="listbox"
            tabIndex={0}
          >
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus */}
            <div
              aria-selected={selectedAlbum === null}
              className={itemClassName('album', 0, selectedAlbum === null)}
              data-testid="browser-album-all"
              id="browser-album-0"
              onClick={() => {
                setActiveRows((prev) => ({ ...prev, album: 0 }));
                onAlbumSelect(null);
              }}
              role="option"
            >
              All Albums ({albums.length})
            </div>
            {albums.map((album, index) => (
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
              <div
                key={album}
                aria-selected={selectedAlbum === album}
                className={itemClassName(
                  'album',
                  index + 1,
                  selectedAlbum === album,
                )}
                data-album={album}
                data-testid="browser-album-item"
                id={`browser-album-${index + 1}`}
                onClick={() => {
                  setActiveRows((prev) => ({ ...prev, album: index + 1 }));
                  onAlbumSelect(selectedAlbum === album ? null : album);
                }}
                role="option"
              >
                {album}
              </div>
            ))}
          </div>
        </div>

        {/* Resize handle */}
        {/* A divider that takes keys is a control, whatever the rules say. */}
        {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
        <div
          aria-label="Resize browser"
          aria-orientation="horizontal"
          aria-valuemax={MAX_HEIGHT}
          aria-valuemin={MIN_HEIGHT}
          aria-valuenow={height}
          className="browser-resize-handle"
          data-testid="browser-resize-handle"
          onKeyDown={(e) => {
            const next = valueAfterKey(e, height, {
              decrease: 'ArrowUp',
              increase: 'ArrowDown',
              max: MAX_HEIGHT,
              min: MIN_HEIGHT,
              step: BROWSER_ROW_HEIGHT,
            });
            if (next === null) return;
            e.preventDefault();
            onHeightChange(next);
          }}
          onMouseDown={handleResizeMouseDown}
          role="separator"
          tabIndex={0}
        />
        {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      </div>
    </div>
  );
}

export default React.memo(Browser);
