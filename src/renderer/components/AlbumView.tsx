import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Tooltip,
} from '@mui/material';
import AlbumIcon from '@mui/icons-material/Album';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import ImageIcon from '@mui/icons-material/Image';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import VolumeUpIcon from '@mui/icons-material/VolumeUp';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import type { Track } from '../../types/dbTypes';
import useTrackListKeyboard, {
  scrollRowIntoView,
  trackRowId,
  type MenuTrigger,
  type SelectModifiers,
} from '../hooks/useTrackListKeyboard';
import { useAlbumArt, useSetAlbumArt } from '../queries';
import {
  useLibraryStore,
  useSettingsAndPlaybackStore,
  useUIStore,
} from '../stores';
import useLibraryTaskStore, {
  selectTaskRunning,
} from '../stores/libraryTaskStore';
import { mutedIconButtonSx } from '../styles/iconButtonStyles';
import useTableThemeVars from '../styles/useTableThemeVars';
import { groupTracksByAlbum, type AlbumGroup } from '../utils/albumGrouping';
import {
  ALBUM_PADDING,
  albumLayoutForWidth,
  buildAlbumSegments,
  rowHeight,
  segmentHeight,
  segmentRowsTop,
  type AlbumLayout,
  type AlbumSegment,
} from '../utils/albumLayout';
import { STATIC_ROW_HEIGHT } from '../utils/tableConfig';
import { formatDuration, formatRuntime } from '../utils/formatters';
import startTrackDrag from '../utils/trackDrag';
import AlbumMetadataDialog from './AlbumMetadataDialog';
import ConfirmationDialog from './ConfirmationDialog';
import '../styles/virtualTable.css';
import '../styles/albumView.css';

/** Gap between the artwork and the text beside it. */
const ART_GAP = 20;

export interface AlbumViewHandle {
  scrollToTrack: (trackId: string) => void;
}

interface AlbumArtworkProps {
  album: AlbumGroup;
  /** Hold off reading files, e.g. while albums are flying past. */
  paused: boolean;
  size: number;
}

function AlbumArtwork({ album, paused, size }: AlbumArtworkProps) {
  const { data, isPending } = useAlbumArt(album.tracks[0].filePath, {
    enabled: !paused,
  });
  // How far the cover `src` has got. Tied to the image it describes, so
  // artwork that's replaced starts over.
  const [cover, setCover] = useState<{
    src: string;
    state: 'fadingIn' | 'shown' | 'broken';
  } | null>(null);
  const coverState = data && cover?.src === data ? cover.state : null;
  // Includes waiting for scrolling to stop. An album without artwork isn't
  // loading, so its record stays still.
  const isLoading = isPending || (Boolean(data) && coverState !== 'broken');

  return (
    <div
      className={`album-art${coverState === 'fadingIn' || coverState === 'shown' ? ' album-art-ready' : ''}`}
      style={{ height: size, top: ALBUM_PADDING, width: size }}
    >
      {coverState !== 'shown' && (
        <div
          aria-hidden
          className={`album-record${isLoading ? ' album-record-loading' : ''}`}
        />
      )}
      {data && coverState !== 'broken' && (
        <img
          alt={`${album.album} cover`}
          onAnimationEnd={() => {
            if (coverState === 'fadingIn') {
              setCover({ src: data, state: 'shown' });
            }
          }}
          onError={() => setCover({ src: data, state: 'broken' })}
          onLoad={async (e) => {
            // Decode first: a large cover that's still decoding would miss
            // the start of its own fade and pop in.
            await e.currentTarget.decode().catch(() => {});
            setCover({ src: data, state: 'fadingIn' });
          }}
          src={data}
        />
      )}
    </div>
  );
}

interface AlbumHeaderProps {
  album: AlbumGroup;
  layout: AlbumLayout;
  onOpenMenu: (album: AlbumGroup, e: React.MouseEvent) => void;
  onPlay: (trackId: string) => void;
}

function AlbumHeader({ album, layout, onOpenMenu, onPlay }: AlbumHeaderProps) {
  const { tracks } = album;
  const genre = tracks[0].genre === 'Unknown Genre' ? null : tracks[0].genre;
  const details = [
    genre,
    tracks[0].year,
    `${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}`,
    formatRuntime(tracks),
  ].filter(Boolean);
  return (
    <div
      className="album-header"
      onContextMenu={(e) => onOpenMenu(album, e)}
      style={{ left: layout.artSize + ART_GAP, top: ALBUM_PADDING }}
    >
      <div className="album-header-text">
        <h2 className="album-title" title={album.album}>
          {album.album}
        </h2>
        <div className="album-artist">{album.artist}</div>
        <div className="album-details">{details.join(' · ')}</div>
      </div>
      <Tooltip title="Play album">
        <IconButton
          aria-label={`Play ${album.album}`}
          onClick={() => onPlay(tracks[0].id)}
          size="small"
          sx={mutedIconButtonSx}
        >
          <PlayArrowIcon sx={{ fontSize: 20 }} />
        </IconButton>
      </Tooltip>
      <Tooltip title="More">
        <IconButton
          aria-haspopup="menu"
          aria-label={`More options for ${album.album}`}
          onClick={(e) => onOpenMenu(album, e)}
          size="small"
          sx={mutedIconButtonSx}
        >
          <MoreHorizIcon sx={{ fontSize: 20 }} />
        </IconButton>
      </Tooltip>
    </div>
  );
}

interface AlbumViewProps {
  albums: AlbumGroup[];
  browserPanel: React.ReactNode;
  emptyState: React.ReactNode;
  getTrackClassName: (trackId: string, index: number) => string;
  /** The whole library, so editing an album reaches songs a filter hides. */
  libraryTracks: Track[];
  onPlay: (trackId: string) => void;
  onSelectAll: () => void;
  onTrackClick: (trackId: string, modifiers: SelectModifiers) => void;
  onTrackContextMenu: (trackId: string, trigger: MenuTrigger) => void;
  /** Returns the ids to drag: the whole selection if the track is in it. */
  onTrackDragStart: (trackId: string) => string[];
  /** The current song, if it's playing from this list. */
  playingTrackId?: string;
  ref: React.Ref<AlbumViewHandle>;
  selectedTrackIds: string[];
  toolbar: React.ReactNode;
}

export default function AlbumView({
  albums,
  browserPanel,
  emptyState,
  getTrackClassName,
  libraryTracks,
  onPlay,
  onSelectAll,
  onTrackClick,
  onTrackContextMenu,
  onTrackDragStart,
  playingTrackId,
  ref,
  selectedTrackIds,
  toolbar,
}: AlbumViewProps) {
  useTableThemeVars();
  const containerRef = useRef<HTMLDivElement>(null);
  const paused = useSettingsAndPlaybackStore((state) => state.paused);
  const setAlbumArt = useSetAlbumArt();
  const taskRunning = useLibraryTaskStore(selectTaskRunning);

  const [menu, setMenu] = useState<{ left: number; top: number } | null>(null);
  // The album being acted on. Outlives the menu and dialogs that act on it
  // so their text doesn't change while they animate out.
  const [target, setTarget] = useState<AlbumGroup | null>(null);
  const [dialog, setDialog] = useState<'edit' | 'removeArt' | null>(null);

  const [layout, setLayout] = useState(() => albumLayoutForWidth(Infinity));
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const update = () => setLayout(albumLayoutForWidth(container.clientWidth));
    update();
    // The container, not the window: the sidebar takes a variable share.
    const observer = new ResizeObserver(update);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const segments = useMemo(() => buildAlbumSegments(albums), [albums]);
  const virtualizer = useVirtualizer({
    count: segments.length,
    estimateSize: (index) => segmentHeight(segments[index], layout),
    // The virtualizer recomputes positions when this function's identity
    // changes, so it has to change whenever any height might.
    getItemKey: useCallback(
      (index: number) =>
        `${layout.stacked}:${segments[index].album.key}:${segments[index].part}`,
      [segments, layout],
    ),
    getScrollElement: () => containerRef.current,
    // Artwork loads when its album mounts, so this is also how far ahead
    // covers are ready before they scroll into view.
    overscan: 10,
    // Also keep the album with the focus, or scrolling would lose it.
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range);
      const focused = containerRef.current
        ?.querySelector(':focus')
        ?.closest<HTMLElement>('[data-segment]')?.dataset.segment;
      if (!focused) return indexes;
      const index = Number(focused);
      return index >= range.count || indexes.includes(index)
        ? indexes
        : [...indexes, index].sort((x, y) => x - y);
    },
  });

  /** Where a song's row starts in the scrolled content, or null if absent. */
  const trackTop = (trackId: string): number | null => {
    const rowOf = ({ rows }: AlbumSegment) =>
      rows.findIndex((r) => r.kind === 'track' && r.track.id === trackId);
    const index = segments.findIndex((s) => rowOf(s) !== -1);
    if (index === -1) return null;
    const segment = segments[index];
    return segment.rows
      .slice(0, rowOf(segment))
      .reduce(
        (top, r) => top + rowHeight(r),
        virtualizer.measurementsCache[index].start +
          segmentRowsTop(segment, layout),
      );
  };

  const scrollToTrack = (trackId: string) => {
    const container = containerRef.current;
    const top = trackTop(trackId);
    if (!container || top === null) return;
    container.scrollTop =
      top + STATIC_ROW_HEIGHT / 2 - container.clientHeight / 2;
  };
  useImperativeHandle(ref, () => ({ scrollToTrack }));

  // The track nearest the middle of the screen, kept so the user's place
  // survives a layout change here and a trip to another view.
  const middleTrackId = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (middleTrackId.current) scrollToTrack(middleTrackId.current);
    // Only when the layout flips; `scrollToTrack` is new every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || segments.length === 0) return;
    // At the very top there's no place to keep: stay at the top.
    if (container.scrollTop === 0) {
      middleTrackId.current = null;
      return;
    }
    const middle = container.scrollTop + container.clientHeight / 2;
    const item = virtualizer.getVirtualItemForOffset(middle);
    if (!item) return;
    const segment = segments[item.index];
    // Above the rows counts as the first song, below as the last, and a disc
    // heading as the song under it.
    let bottom = item.start + segmentRowsTop(segment, layout);
    let nearest: string | null = null;
    segment.rows.some((row) => {
      bottom += rowHeight(row);
      if (row.kind === 'track') nearest = row.track.id;
      return row.kind === 'track' && bottom > middle;
    });
    middleTrackId.current = nearest;
  });
  useEffect(
    () => () => {
      useLibraryStore
        .getState()
        .setLastViewedTrackId('albums', middleTrackId.current);
    },
    [],
  );

  // useMemo: O(n) over every song.
  const trackIds = useMemo(
    () => albums.flatMap((album) => album.tracks.map((track) => track.id)),
    [albums],
  );
  const selectedIdSet = new Set(selectedTrackIds);
  const virtualItems = virtualizer.getVirtualItems();
  const { activateTrack, activeId, handleFocus, handleKeyDown } =
    useTrackListKeyboard({
      containerRef,
      onOpenMenu: onTrackContextMenu,
      onPlay,
      onSelect: onTrackClick,
      onSelectAll,
      revealTrack: (trackId) => {
        const top = trackTop(trackId);
        if (!containerRef.current || top === null) return;
        scrollRowIntoView(containerRef.current, top);
      },
      selectedTrackIds: selectedIdSet,
      trackIds,
    });
  const hasActive = ({ rows }: AlbumSegment) =>
    rows.some((row) => row.kind === 'track' && row.track.id === activeId);
  // A long album is several grids but one Tab stop: the one with the active
  // song, else the first.
  const tabStops = new Map<string, number>();
  virtualItems.forEach(({ index }) => {
    const { key } = segments[index].album;
    if (!tabStops.has(key) || hasActive(segments[index])) {
      tabStops.set(key, index);
    }
  });

  const openMenu = (album: AlbumGroup, e: React.MouseEvent) => {
    e.preventDefault();
    // A search or browser filter may be hiding some of the album's songs.
    // Album edits apply to all of them, or they'd split the album in two.
    setTarget(
      groupTracksByAlbum(libraryTracks).find((a) => a.key === album.key) ??
        album,
    );
    // A click from the keyboard has no pointer position, so a click on the
    // button opens the menu under the button.
    const { bottom, left } = e.currentTarget.getBoundingClientRect();
    setMenu(
      e.type === 'click'
        ? { left, top: bottom }
        : { left: e.clientX, top: e.clientY },
    );
  };

  const changeArtwork = async (action: 'choose' | 'remove') => {
    if (!target) return;
    const targetIds = target.tracks.map((t) => t.id);
    try {
      const result = await setAlbumArt.mutateAsync({
        action,
        trackIds: targetIds,
      });
      if (result.canceled) return;
      useSettingsAndPlaybackStore.getState().refreshCurrentTrack(targetIds);
      const failed = result.failures.length;
      useUIStore
        .getState()
        .showNotification(
          failed === 0
            ? `Artwork ${action === 'remove' ? 'removed' : 'updated'}`
            : `Artwork couldn’t be changed in ${failed} of ${targetIds.length} files`,
          failed === 0 ? 'success' : 'warning',
        );
    } catch {
      // The mutation hook already showed the error.
    }
  };

  return (
    <div className={`vt-paper${paused ? ' vt-music-paused' : ''}`}>
      <div className="vt-toolbar">{toolbar}</div>
      {browserPanel}
      <div ref={containerRef} className="vt-container" data-testid="album-view">
        {segments.length === 0 ? (
          emptyState
        ) : (
          <div
            className="album-list"
            style={{ height: virtualizer.getTotalSize() }}
          >
            {virtualItems.map((item) => {
              const segment = segments[item.index];
              const { album, rows } = segment;
              const isAlbumStart = segment.part === 0;
              return (
                <div
                  key={item.key}
                  aria-label={album.album}
                  className={`album-segment${isAlbumStart && item.index > 0 ? ' album-segment-divided' : ''}`}
                  data-segment={item.index}
                  role="group"
                  style={{
                    height: item.size,
                    transform: `translateY(${item.start}px)`,
                  }}
                >
                  {isAlbumStart && (
                    <>
                      <AlbumArtwork
                        album={album}
                        paused={virtualizer.isScrolling}
                        size={layout.artSize}
                      />
                      <AlbumHeader
                        album={album}
                        layout={layout}
                        onOpenMenu={openMenu}
                        onPlay={onPlay}
                      />
                    </>
                  )}
                  <div
                    aria-activedescendant={
                      activeId && hasActive(segment)
                        ? trackRowId(activeId)
                        : undefined
                    }
                    aria-label={`Songs on ${album.album}`}
                    aria-multiselectable
                    className="album-tracks"
                    onFocus={(e) =>
                      handleFocus(
                        e,
                        rows.flatMap((row) =>
                          row.kind === 'track' ? [row.track.id] : [],
                        ),
                      )
                    }
                    onKeyDown={handleKeyDown}
                    role="grid"
                    style={{
                      left: layout.stacked ? 0 : layout.artSize + ART_GAP - 8,
                      top: segmentRowsTop(segment, layout),
                    }}
                    tabIndex={tabStops.get(album.key) === item.index ? 0 : -1}
                  >
                    {rows.map((row) => {
                      if (row.kind === 'disc') {
                        return (
                          <div key={`disc-${row.disc}`} role="row">
                            <div role="gridcell">
                              <h3
                                className="album-disc"
                                style={{ height: rowHeight(row) }}
                              >
                                <AlbumIcon aria-hidden sx={{ fontSize: 14 }} />
                                Disc {row.disc}
                              </h3>
                            </div>
                          </div>
                        );
                      }
                      const { index, track } = row;
                      const isPlaying = track.id === playingTrackId;
                      return (
                        // The list around it has the focus and handles keys.
                        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                        <div
                          key={track.id}
                          aria-current={isPlaying || undefined}
                          aria-selected={selectedIdSet.has(track.id)}
                          className={`album-track ${getTrackClassName(track.id, index)}${track.id === activeId ? ' vt-row-active' : ''}`}
                          data-track-id={track.id}
                          draggable
                          id={trackRowId(track.id)}
                          onClick={(e) => {
                            activateTrack(track.id);
                            onTrackClick(track.id, e);
                          }}
                          onContextMenu={(e) => {
                            activateTrack(track.id);
                            onTrackContextMenu(track.id, e);
                          }}
                          onDoubleClick={() => onPlay(track.id)}
                          onDragStart={(e) =>
                            startTrackDrag(
                              e,
                              onTrackDragStart(track.id),
                              track.title,
                            )
                          }
                          role="row"
                        >
                          <span className="album-track-number" role="gridcell">
                            {isPlaying ? (
                              <VolumeUpIcon className="vt-playing-icon" />
                            ) : (
                              track.trackNumber
                            )}
                          </span>
                          <span
                            className="album-track-title"
                            role="gridcell"
                            title={track.title}
                          >
                            {track.title || 'Unknown Title'}
                          </span>
                          {/*
                          TODO: drop this column and credit guests in the
                          title instead, as Apple Music does. "Name" on an
                          album by "Album Artist", with the artist tag "Album
                          Artist, Other Artist, Another One", would show as
                          "Name (Feat. Other Artist, Another One)".
                          - Display only: never change the song's tags.
                          - Leave the title alone if it already credits its
                            guests ("feat.", "ft.", "with", ...), so they
                            aren't listed twice.
                        */}
                          {album.hasGuestArtists && (
                            <span
                              className="album-track-artist"
                              role="gridcell"
                            >
                              {track.artist}
                            </span>
                          )}
                          <span
                            className="album-track-duration"
                            role="gridcell"
                          >
                            {formatDuration(track.duration)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Menu
        anchorPosition={menu ?? undefined}
        anchorReference="anchorPosition"
        onClose={() => setMenu(null)}
        open={menu !== null}
      >
        <MenuItem
          disabled={taskRunning}
          onClick={() => {
            setMenu(null);
            setDialog('edit');
          }}
        >
          <ListItemIcon>
            <EditIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Edit Album</ListItemText>
        </MenuItem>
        <MenuItem
          disabled={taskRunning}
          onClick={() => {
            setMenu(null);
            changeArtwork('choose');
          }}
        >
          <ListItemIcon>
            <ImageIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Change Artwork</ListItemText>
        </MenuItem>
        <MenuItem
          disabled={taskRunning}
          onClick={() => {
            setMenu(null);
            setDialog('removeArt');
          }}
        >
          <ListItemIcon>
            <DeleteIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Remove Artwork</ListItemText>
        </MenuItem>
      </Menu>

      {target && (
        <>
          <AlbumMetadataDialog
            album={target}
            onClose={() => setDialog(null)}
            open={dialog === 'edit'}
          />
          <ConfirmationDialog
            cancelText="Cancel"
            confirmButtonColor="error"
            confirmText="Remove"
            message={`This deletes the artwork stored in ${target.tracks.length === 1 ? 'the music file' : `all ${target.tracks.length} music files`} of “${target.album}”. It can’t be undone.`}
            onCancel={() => setDialog(null)}
            onConfirm={() => {
              setDialog(null);
              changeArtwork('remove');
            }}
            open={dialog === 'removeArt'}
            title="Remove Artwork"
          />
        </>
      )}
    </div>
  );
}
