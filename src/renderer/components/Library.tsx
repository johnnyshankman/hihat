import React, {
  useState,
  useMemo,
  useRef,
  useEffect,
  useCallback,
  useDeferredValue,
} from 'react';
import { Box, Typography, IconButton, Tooltip } from '@mui/material';
import { keyframes } from '@mui/system';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import SearchOffRoundedIcon from '@mui/icons-material/SearchOffRounded';
import { type SortingState, type Table } from '@tanstack/react-table';
import { type Virtualizer } from '@tanstack/react-virtual';
import type { Settings, Track } from '../../types/dbTypes';
import {
  useLibraryStore,
  useSettingsAndPlaybackStore,
  useUIStore,
} from '../stores';
import {
  useTracks,
  useDeleteTrack,
  useUpdatePlaylist,
  useDeleteFile,
  getPlaylistsSnapshot,
  useSettings,
  saveSettings,
  DEFAULT_COLUMNS,
} from '../queries';
import TrackContextMenu from './TrackContextMenu';
import MultiSelectContextMenu from './MultiSelectContextMenu';
import PlaylistSelectionDialog from './PlaylistSelectionDialog';
import EditMetadataDialog from './EditMetadataDialog';
import ConfirmationDialog from './ConfirmationDialog';
import SidebarToggle from './SidebarToggle';
import Browser from './Browser';
import SearchBar from './SearchBar';
import VirtualTable from './VirtualTable';
import NotificationButton from './NotificationButton';
import TableSkeleton from './TableSkeleton';
import LibraryWelcome from './LibraryWelcome';
import AlbumView, { type AlbumViewHandle } from './AlbumView';
import MaterialSymbolIcon from './MaterialSymbolIcon';
import {
  getRowClassName,
  getCommonColumnDefs,
  type TableData,
} from '../utils/tableConfig';
import { getFilteredAndSortedTrackIds } from '../utils/trackSelectionUtils';
import { groupTracksByAlbum, type AlbumGroup } from '../utils/albumGrouping';
import { filterTracks } from '../utils/trackFilters';
import { calculateTotalHours } from '../utils/formatters';
import { duration, easing, fadeIn } from '../styles/motion';

const searchExpandAnimation = keyframes`
  from {
    max-width: 0;
    opacity: 0;
  }
  to {
    max-width: 600px;
    opacity: 1;
  }
`;

// Stable module-level default so the `librarySorting` selector fallback
// returns the same reference every render, preventing spurious re-renders
// from Zustand equality checks when no persisted sorting exists yet.
const DEFAULT_LIBRARY_SORTING: SortingState = [
  { id: 'albumArtist', desc: false },
];

// Stable empty array used as the fallback for `useTracks().data?.tracks`.
// Module-level constant so a missing cache doesn't allocate a new []
// every render, which would bust downstream useMemo dependencies.
const EMPTY_TRACKS: Track[] = [];
const NO_ALBUMS: AlbumGroup[] = [];

interface Selection {
  selectedTracks: Record<string, boolean>;
  // Where a Shift+Click range starts. An id, since a row's index changes
  // with sorting and filtering.
  lastClickedId: string | null;
}
const NO_SELECTION: Selection = { selectedTracks: {}, lastClickedId: null };

export default function Library() {
  // Subscribe directly so the parent doesn't need a drawer prop.
  const drawerOpen = useUIStore((state) => state.sidebarOpen);
  const onDrawerToggle = useUIStore((state) => state.toggleSidebar);

  // Server state (tracks) lives in TanStack Query; libraryStore keeps
  // only UI/view state. The error path doesn't need to render inline
  // here — MainLayout already toasts the failure for both queries; the
  // empty array fallback below renders the empty-state CTA.
  const { data: tracksData, isLoading: tracksLoading } = useTracks();
  const tracks = tracksData?.tracks ?? EMPTY_TRACKS;
  const hasTracks = tracks.length > 0;
  const getTrackById = (id: string | null | undefined) =>
    id ? tracksData?.indexes.trackIndex.get(id) : undefined;
  // Mutation hooks for the bulk-delete flow at the bottom of this file.
  // isPending isn't currently surfaced to a button (the bulk delete is
  // a confirm-then-execute flow), but the error path shows toasts via
  // the mutation's onError.
  const deleteTrackMutation = useDeleteTrack();
  const updatePlaylistMutation = useUpdatePlaylist();
  const deleteFileMutation = useDeleteFile();
  // Library's global filter lives in the libraryStore keyed by view ID.
  // Reading it directly here means the store is the single source of truth
  // — no local mirror, no ref, no manual fan-out on change.
  const globalFilter = useLibraryStore(
    (state) => state.searchFilters.library ?? '',
  );
  // Settings live in TanStack Query. saveSettings is the
  // unified write surface; the cross-store fan-out from sort changes
  // (into libraryStore.libraryViewState so trackSelectionUtils sees
  // the new sort for next/prev math) happens explicitly at the call
  // site below.
  const settings = useSettings().data;
  const columnVisibility = settings?.columns ?? DEFAULT_COLUMNS;
  const columnWidths = settings?.columnWidths ?? null;
  const persistedSorting = settings?.librarySorting ?? DEFAULT_LIBRARY_SORTING;
  // Deferred, so the toggle in Settings moves before a large list re-sorts.
  const sortArtistByAlbumArtist = useDeferredValue(
    settings?.sortArtistByAlbumArtist ?? true,
  );
  const viewMode = settings?.libraryViewMode ?? 'table';
  const isAlbumView = viewMode === 'albums';
  // Re-mint the sorting reference when the artist-comparator toggle flips
  // so @tanstack/react-table's `getSortedRowModel` memo (keyed on the
  // sorting state reference + the pre-sorted row model) invalidates and
  // re-sorts without requiring a manual header click. Changing only the
  // column's `sortingFn` is not enough — the sort memo doesn't depend on
  // column metadata. The useEffect-based approach (pushing a re-sort
  // signal through setSorting → onSortingChange → saveSettings)
  // fails in practice because the async mutation path collapses the new
  // librarySorting reference back via TanStack Query's structural sharing
  // when the content is unchanged. `slice()` is O(k) where k ≤ 2.
  const sorting = useMemo(
    () => persistedSorting.slice(),
    // sortArtistByAlbumArtist isn't read in the body — it's a tripwire
    // dep that mints a fresh array reference when the toggle flips.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [persistedSorting, sortArtistByAlbumArtist],
  );
  const columnOrder = settings?.columnOrder ?? null;
  const updateLibraryViewState = useLibraryStore(
    (state) => state.updateLibraryViewState,
  );

  // Get state from playback store
  const currentTrack = useSettingsAndPlaybackStore(
    (state) => state.currentTrack,
  );
  const playbackSource = useSettingsAndPlaybackStore(
    (state) => state.playbackSource,
  );
  const playTrack = useSettingsAndPlaybackStore(
    (state) => state.selectSpecificSong,
  );

  // Ref to store the table instance for scrollToTrack
  const tableRef = useRef<Table<TableData> | null>(null);

  // Set only while the Albums view is on screen. The table's refs keep
  // pointing at its last instance after it unmounts, so check this first.
  const albumViewRef = useRef<AlbumViewHandle>(null);

  // Ref to track if the table is ready for scrolling (fully rendered with correct sorting)
  const tableReadyRef = useRef<boolean>(false);

  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    mouseX: number;
    mouseY: number;
  } | null>(null);
  const [playlistDialogOpen, setPlaylistDialogOpen] = useState(false);
  const [editMetadataTrackId, setEditMetadataTrackId] = useState<string | null>(
    null,
  );
  // Songs and Albums each keep their own selection.
  const [selections, setSelections] = useState<
    Record<Settings['libraryViewMode'], Selection>
  >({ table: NO_SELECTION, albums: NO_SELECTION });
  const { selectedTracks, lastClickedId } = selections[viewMode];
  const updateSelection = (changes: Partial<Selection>) =>
    setSelections((prev) => ({
      ...prev,
      [viewMode]: { ...prev[viewMode], ...changes },
    }));
  const [multiSelectPlaylistDialogOpen, setMultiSelectPlaylistDialogOpen] =
    useState(false);
  const browserFilters = useLibraryStore((state) => state.browserFilters);
  const setBrowserFilter = useLibraryStore((state) => state.setBrowserFilter);
  const setSearchFilter = useLibraryStore((state) => state.setSearchFilter);
  const browserOpen = useUIStore((state) => state.browserOpen);
  const setBrowserOpen = useUIStore((state) => state.setBrowserOpen);
  const showNotification = useUIStore((state) => state.showNotification);
  const [showSearch, setShowSearch] = useState(
    () => !!useLibraryStore.getState().searchFilters.library,
  );
  const [browserHeight, setBrowserHeight] = useState(200);

  // Derive artist/album filter scalars directly from the browser filter
  // dictionary. No useMemo: each value is a primitive, and the consumers
  // below only need the scalar values or construct their own object.
  const artistFilter = browserFilters.library?.artist ?? null;
  const albumFilter = browserFilters.library?.album ?? null;

  const handleArtistSelect = useCallback(
    (artist: string | null) => {
      setBrowserFilter('library', { artist, album: null });
    },
    [setBrowserFilter],
  );

  const handleAlbumSelect = useCallback(
    (album: string | null) => {
      setBrowserFilter('library', { artist: artistFilter, album });
    },
    [setBrowserFilter, artistFilter],
  );

  // Add row virtualizer ref
  const rowVirtualizerRef = useRef<Virtualizer<HTMLDivElement, Element> | null>(
    null,
  );

  const handlePlayTrack = (trackId: string) => {
    playTrack(trackId, 'library');
  };

  // useMemo: O(n log n) grouping, skipped while the table is showing.
  const albums = useMemo(
    () =>
      isAlbumView
        ? groupTracksByAlbum(
            filterTracks(tracks, {
              artist: artistFilter,
              album: albumFilter,
              search: globalFilter,
            }),
          )
        : NO_ALBUMS,
    [isAlbumView, tracks, artistFilter, albumFilter, globalFilter],
  );

  const handleContextMenu = (event: React.MouseEvent, trackId: string) => {
    event.preventDefault();
    setContextMenu({
      mouseX: event.clientX,
      mouseY: event.clientY,
    });
    setSelectedTrackId(trackId);
  };

  const handleCloseContextMenu = () => {
    setContextMenu(null);
  };

  const handleAddToPlaylist = () => {
    setPlaylistDialogOpen(true);
  };

  const handleEditMetadata = (trackId: string) => {
    setEditMetadataTrackId(trackId);
  };

  const handleClosePlaylistDialog = () => {
    setPlaylistDialogOpen(false);
  };

  // Multi-select handlers
  const handleMultiSelectAddToPlaylist = () => {
    setMultiSelectPlaylistDialogOpen(true);
  };

  const handleCloseMultiSelectPlaylistDialog = () => {
    setMultiSelectPlaylistDialogOpen(false);
  };

  // Set while Songs is waiting to return to its saved position.
  const restorePendingRef = useRef(false);

  // Scroll to a specific track by ID. Stable across renders — refs are
  // stable containers, and the fallback path reads browser filters from
  // the store at call time rather than closing over reactive values.
  const scrollToTrack = useCallback((trackId: string) => {
    if (albumViewRef.current) {
      albumViewRef.current.scrollToTrack(trackId);
      return;
    }
    if (!rowVirtualizerRef.current) return;
    restorePendingRef.current = false;

    let trackIndex = -1;
    if (tableRef.current) {
      const { rows } = tableRef.current.getRowModel();
      trackIndex = rows.findIndex((row) => row.original.id === trackId);
    }

    // Fallback: if tanstack's row model isn't populated yet, compute
    // the index from the store directly.
    if (trackIndex === -1) {
      const libState = useLibraryStore.getState();
      const af = libState.browserFilters.library?.artist ?? null;
      const alf = libState.browserFilters.library?.album ?? null;
      const trackIds = getFilteredAndSortedTrackIds('library', af, alf);
      trackIndex = trackIds.indexOf(trackId);
    }

    if (trackIndex !== -1) {
      rowVirtualizerRef.current.scrollToIndex(trackIndex, { align: 'center' });
    }
  }, []);

  // Function that waits for the table to be ready before scrolling.
  // `immediate` skips the settle wait when rows are already rendered —
  // used by the cold-boot restore so the scroll lands while the table's
  // entrance fade is still transparent.
  const scrollToTrackWhenReady = useCallback(
    (trackId: string, options: { immediate?: boolean } = {}) => {
      // Album heights are known without rendering, so there's no settling
      // to wait for beyond any render that's already on its way.
      if (albumViewRef.current) {
        requestAnimationFrame(() => scrollToTrack(trackId));
        return;
      }

      if (options.immediate && tableRef.current?.getRowModel().rows.length) {
        scrollToTrack(trackId);
        return;
      }

      const maxWaitMs = 2000;
      const startTime = Date.now();
      const pollInterval = 50;
      const minWaitMs = 150;

      const attemptScroll = () => {
        // The user has moved on to Albums, which has its own position.
        if (albumViewRef.current) return;

        const elapsedMs = Date.now() - startTime;

        const isReady =
          tableReadyRef.current &&
          tableRef.current &&
          tableRef.current.getRowModel().rows.length > 0;

        if (isReady && elapsedMs >= minWaitMs) {
          scrollToTrack(trackId);
          return;
        }

        if (elapsedMs >= maxWaitMs) {
          scrollToTrack(trackId);
          return;
        }

        setTimeout(attemptScroll, pollInterval);
      };

      attemptScroll();
    },
    [scrollToTrack],
  );

  // Writes filter to the store (which fan-outs internally) and snaps
  // scroll to the playing track when clearing a non-empty filter. Reads
  // store state fresh per call so the callback's identity stays stable —
  // SearchBar's debounce subscription won't re-fire.
  const handleDebouncedSearchChange = useCallback(
    (value: string) => {
      const libState = useLibraryStore.getState();
      const prev = libState.searchFilters.library ?? '';
      setSearchFilter('library', value);

      if (!prev || value) return;

      const playState = useSettingsAndPlaybackStore.getState();
      if (!playState.currentTrack || playState.playbackSource !== 'library')
        return;

      const af = libState.browserFilters.library?.artist ?? null;
      const alf = libState.browserFilters.library?.album ?? null;
      const visibleTrackIds = getFilteredAndSortedTrackIds('library', af, alf);
      if (!visibleTrackIds.includes(playState.currentTrack.id)) return;

      // Defer one frame so the table re-renders without the filter
      // before we ask the virtualizer to scroll.
      setTimeout(() => {
        const ct = useSettingsAndPlaybackStore.getState().currentTrack;
        if (ct) scrollToTrack(ct.id);
      }, 100);
    },
    [setSearchFilter, scrollToTrack],
  );

  // Resolve Tanstack's updater-or-value to a plain value, persist via
  // saveSettings, and explicitly fan out to libraryViewState so
  // trackSelectionUtils sees the new sort for next/prev track math.
  // The fan-out used to live inside the Zustand setter; with settings
  // in TQ it's the call site's responsibility. No useCallback —
  // VirtualTable isn't memoized.
  const handleSortingChange = (
    updater: SortingState | ((old: SortingState) => SortingState),
  ) => {
    const current = sorting;
    const next = typeof updater === 'function' ? updater(current) : updater;
    if (!next || next.length === 0) return;
    const { filtering } = useLibraryStore.getState().libraryViewState;
    updateLibraryViewState(next, filtering);
    saveSettings({ librarySorting: next });
  };

  // Expose the scrollToTrack function to the window object
  useEffect(() => {
    window.hihatScrollToLibraryTrack = scrollToTrackWhenReady;

    return () => {
      delete window.hihatScrollToLibraryTrack;
    };
  }, [scrollToTrackWhenReady]);

  const handleMultiSelectDeleteTracks = async () => {
    const selectedTrackIds = Object.keys(selectedTracks);
    if (selectedTrackIds.length === 0) return;

    setBulkDeleteConfirmOpen(true);
  };

  const executeMultiSelectDeleteTracks = async () => {
    setBulkDeleteConfirmOpen(false);
    const selectedTrackIds = Object.keys(selectedTracks);
    if (selectedTrackIds.length === 0) return;

    try {
      const currentTrackIds = getFilteredAndSortedTrackIds(
        'library',
        artistFilter,
        albumFilter,
      );

      const deletedIndices = selectedTrackIds
        .map((trackId) => currentTrackIds.indexOf(trackId))
        .filter((index) => index !== -1)
        .sort((a, b) => a - b);

      let targetTrackId: string | null = null;
      if (deletedIndices.length > 0) {
        const highestDeletedIndex = deletedIndices[deletedIndices.length - 1];

        for (
          let i = highestDeletedIndex + 1;
          i < currentTrackIds.length;
          i += 1
        ) {
          const candidateTrackId = currentTrackIds[i];
          if (!selectedTrackIds.includes(candidateTrackId)) {
            targetTrackId = candidateTrackId;
            break;
          }
        }

        if (!targetTrackId && deletedIndices[0] > 0) {
          for (let i = deletedIndices[0] - 1; i >= 0; i -= 1) {
            const candidateTrackId = currentTrackIds[i];
            if (!selectedTrackIds.includes(candidateTrackId)) {
              targetTrackId = candidateTrackId;
              break;
            }
          }
        }
      }

      // Use the cached playlists snapshot — the playlists query is
      // already in the cache from MainLayout / Sidebar mounts.
      const allPlaylists = getPlaylistsSnapshot() ?? [];

      // eslint-disable-next-line no-restricted-syntax
      for (const trackId of selectedTrackIds) {
        const track = getTrackById(trackId);
        // eslint-disable-next-line no-continue
        if (!track) continue;

        const playlistsToUpdate = allPlaylists.filter(
          (playlist) =>
            !playlist.isSmart && playlist.trackIds.includes(trackId),
        );

        // eslint-disable-next-line no-await-in-loop
        await Promise.all(
          playlistsToUpdate.map((playlist) =>
            updatePlaylistMutation.mutateAsync({
              ...playlist,
              trackIds: playlist.trackIds.filter((id) => id !== trackId),
            }),
          ),
        );

        try {
          // eslint-disable-next-line no-await-in-loop
          await deleteTrackMutation.mutateAsync(trackId);
        } catch {
          showNotification(`Failed to delete track: ${track.title}`, 'error');
          // eslint-disable-next-line no-continue
          continue;
        }

        if (track.filePath) {
          // eslint-disable-next-line no-await-in-loop
          const fileDeleteResult = await deleteFileMutation.mutateAsync(
            track.filePath,
          );

          if (!fileDeleteResult.success) {
            showNotification(
              `Failed to delete file for: ${track.title}`,
              'warning',
            );
          }
        }
      }

      // Mutation hooks invalidate tracks/playlists on success above

      // Account for when the currently-loaded (or next-up) song was deleted
      useSettingsAndPlaybackStore
        .getState()
        .handleDeletedTracks(selectedTrackIds);

      // From both views: either may have had these songs selected.
      const withoutDeleted = (selection: Selection): Selection => ({
        ...selection,
        selectedTracks: Object.fromEntries(
          Object.entries(selection.selectedTracks).filter(
            ([id]) => !selectedTrackIds.includes(id),
          ),
        ),
      });
      setSelections((prev) => ({
        table: withoutDeleted(prev.table),
        albums: withoutDeleted(prev.albums),
      }));

      if (targetTrackId) {
        setTimeout(() => {
          // Only if the user is still in the view they deleted from.
          if (Boolean(albumViewRef.current) === isAlbumView) {
            scrollToTrack(targetTrackId);
          }
        }, 300);
      }

      showNotification(
        `Successfully deleted ${selectedTrackIds.length} track${selectedTrackIds.length > 1 ? 's' : ''}`,
        'success',
      );
    } catch (error) {
      console.error('Error deleting tracks:', error);
      showNotification('Failed to delete tracks', 'error');
    }
  };

  // Remember the middle visible song when the table goes away, whether for
  // a playlist or for Albums (which keeps its own position). The table's
  // own rows are what the virtualizer's range indexes into.
  useEffect(() => {
    if (isAlbumView) return undefined;
    return () => {
      // Left before the last position was restored: it still stands.
      if (restorePendingRef.current) return;
      // eslint-disable-next-line react-hooks/exhaustive-deps
      const range = rowVirtualizerRef.current?.range;
      if (!range) return;
      if (range.startIndex === 0) {
        useLibraryStore.getState().setLastViewedTrackId('table', null);
        return;
      }
      const middleIndex = Math.floor((range.startIndex + range.endIndex) / 2);
      // eslint-disable-next-line react-hooks/exhaustive-deps
      const row = tableRef.current?.getRowModel().rows[middleIndex];
      if (row) {
        useLibraryStore
          .getState()
          .setLastViewedTrackId('table', row.original.id);
      }
    };
  }, [isAlbumView]);

  // Restore scroll once per mount and once per switch between Songs and
  // Albums, each to its own position. Without the guard this re-fires on
  // track reloads and yanks the user back.
  const scrollRestoredForRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (scrollRestoredForRef.current === isAlbumView) return;
    if (tracks.length === 0) return;
    scrollRestoredForRef.current = isAlbumView;
    const trackId = useLibraryStore.getState().lastViewedTrackIds[viewMode];
    restorePendingRef.current = !isAlbumView && trackId !== null;
    if (trackId) scrollToTrackWhenReady(trackId);
  }, [isAlbumView, viewMode, tracks.length, scrollToTrackWhenReady]);

  // useMemo: stable identity for tanstack's internal row-model memoization
  // and avoids re-allocating column defs each render. The Artist column's
  // comparator depends on `sortArtistByAlbumArtist`; the matching sort
  // re-trigger lives at the `sorting` memo above, since changing column
  // metadata alone does not invalidate the sort row-model memo.
  const columns = useMemo(
    () => getCommonColumnDefs({ sortArtistByAlbumArtist }),
    [sortArtistByAlbumArtist],
  );

  // useMemo: O(n) filter + map over potentially thousands of tracks.
  const data = useMemo<TableData[]>(() => {
    return filterTracks(tracks, {
      artist: artistFilter,
      album: albumFilter,
    }).map((track) => {
      return {
        id: track.id || '',
        title: track.title || 'Unknown Title',
        artist: track.artist || 'Unknown Artist',
        album: track.album || 'Unknown Album',
        genre: track.genre || 'Unknown Genre',
        duration: track.duration || 0,
        playCount: typeof track.playCount === 'number' ? track.playCount : 0,
        dateAdded: track.dateAdded,
        lastPlayed: track.lastPlayed || undefined,
        albumArtist: track.albumArtist || 'Unknown Album Artist',
        trackNumber: track.trackNumber || null,
        discNumber: track.discNumber || null,
      };
    });
  }, [tracks, artistFilter, albumFilter]);

  // useMemo: O(n) reduce over track durations.
  const totalHours = useMemo(() => calculateTotalHours(data), [data]);

  // Closing routes through handleDebouncedSearchChange so persistence
  // + scroll-on-clear both fire. Side effect lives outside setShowSearch
  // — StrictMode double-invokes state updaters and would discard it.
  const handleSearchToggle = useCallback(() => {
    if (showSearch) handleDebouncedSearchChange('');
    setShowSearch((prev) => !prev);
  }, [showSearch, handleDebouncedSearchChange]);

  // Mark table as ready after the next frame so the virtualizer has
  // measured rows for the new sorting/filter/data.
  useEffect(() => {
    tableReadyRef.current = false;
    const rafId = requestAnimationFrame(() => {
      tableReadyRef.current = true;
    });
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [sorting, globalFilter, data.length]);

  /** Every song in the current view, in the order shown. */
  const getVisibleTrackIds = (): string[] =>
    isAlbumView
      ? albums.flatMap((album) => album.tracks.map((track) => track.id))
      : (tableRef.current?.getRowModel().rows ?? []).map(
          (row) => row.original.id,
        );

  const handleTrackClick = (trackId: string, e: React.MouseEvent) => {
    const isToggle = (e.metaKey || e.ctrlKey) && !e.shiftKey;
    const isRange = e.shiftKey && !e.metaKey && !e.ctrlKey;

    if (isRange && lastClickedId !== null) {
      const visibleIds = getVisibleTrackIds();
      const from = visibleIds.indexOf(lastClickedId);
      const to = visibleIds.indexOf(trackId);
      if (from !== -1) {
        const range = visibleIds.slice(
          Math.min(from, to),
          Math.max(from, to) + 1,
        );
        updateSelection({
          selectedTracks: Object.fromEntries(range.map((id) => [id, true])),
        });
        return;
      }
    }

    const next = isToggle ? { ...selectedTracks } : {};
    if (next[trackId]) delete next[trackId];
    else next[trackId] = true;
    updateSelection({ lastClickedId: trackId, selectedTracks: next });
  };

  const handleTrackDoubleClick = (trackId: string) => {
    handlePlayTrack(trackId);
    updateSelection({ selectedTracks: { [trackId]: true } });
  };

  const handleTrackContextMenu = (trackId: string, e: React.MouseEvent) => {
    if (!selectedTracks[trackId]) {
      updateSelection({ selectedTracks: { [trackId]: true } });
    }
    handleContextMenu(e, trackId);
  };

  const getTrackClassName = (trackId: string, index: number) => {
    return getRowClassName(
      trackId,
      currentTrack?.id || undefined,
      Object.keys(selectedTracks),
      playbackSource || '',
      'library',
      undefined,
      undefined,
      index,
    );
  };

  const handleColumnVisibilityToggle = (columnId: string, visible: boolean) => {
    saveSettings({
      columns: { ...columnVisibility, [columnId]: visible },
    });
  };

  const handleColumnSizingPersist = (sizing: Record<string, number>) => {
    saveSettings({ columnWidths: sizing });
  };

  const handleColumnOrderChange = (newOrder: string[]) => {
    saveSettings({ columnOrder: newOrder });
  };

  const handleRowDragStart = (
    trackId: string,
    selectedIds: string[],
  ): string[] => {
    if (selectedIds.includes(trackId)) {
      return selectedIds;
    }
    return [trackId];
  };

  // useMemo: deep JSX subtree. Stable element reference lets React skip
  // reconciliation of the toolbar when row clicks re-render the parent.
  const toolbarContent = useMemo(
    () => (
      <Box
        sx={{
          display: 'flex',
          gap: 1,
          alignItems: 'center',
          height: '32px',
          pl: '0',
          flexShrink: 0,
          width: '100%',
        }}
      >
        <SidebarToggle isOpen={drawerOpen} onToggle={onDrawerToggle} />
        {!drawerOpen && (
          <Typography
            sx={{
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              userSelect: 'none',
              flexShrink: 0,
            }}
            variant="h2"
          >
            {isAlbumView ? 'Albums' : 'Songs'}
          </Typography>
        )}
        {hasTracks && (
          <Box
            sx={{
              animation: fadeIn('base'),
              display: 'flex',
              flexShrink: 0,
              gap: 1,
            }}
          >
            <Box
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                borderRadius: '8px',
                backgroundColor: (theme) =>
                  theme.palette.mode === 'dark'
                    ? theme.palette.grey[800]
                    : theme.palette.grey[200],
                px: 1.5,
                height: 22,
                justifyContent: 'center',
                userSelect: 'none',
                flexShrink: 0,
              }}
            >
              <Typography
                sx={{
                  color: (theme) => theme.palette.text.secondary,
                  lineHeight: 1,
                  fontSize: '13px',
                }}
                variant="body2"
              >
                {data.length.toLocaleString()}&nbsp;
              </Typography>
              <Box
                component="span"
                sx={{
                  color: (theme) => theme.palette.text.secondary,
                  display: 'inline-flex',
                }}
              >
                <MaterialSymbolIcon
                  fontSize={16}
                  icon="music_note_2"
                  weight={100}
                />
              </Box>
            </Box>
            <Box
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                borderRadius: '8px',
                backgroundColor: (theme) =>
                  theme.palette.mode === 'dark'
                    ? theme.palette.grey[800]
                    : theme.palette.grey[200],
                px: 1.5,
                height: 22,
                justifyContent: 'center',
                userSelect: 'none',
                flexShrink: 0,
              }}
            >
              <Typography
                sx={{
                  color: (theme) => theme.palette.text.secondary,
                  lineHeight: 1,
                  fontSize: '13px',
                }}
                variant="body2"
              >
                {totalHours}&nbsp;
              </Typography>
              <AccessTimeIcon
                sx={{
                  fontSize: 14,
                  color: (theme) => theme.palette.text.secondary,
                }}
              />
            </Box>
          </Box>
        )}
        {showSearch && (
          <Box
            sx={{
              display: 'flex',
              flexGrow: 1,
              minWidth: 0,
              overflow: 'hidden',
              marginLeft: 'auto',
              animation: `${searchExpandAnimation} ${duration.fast} ${easing.out} forwards`,
            }}
          >
            <SearchBar
              initialValue={globalFilter}
              onClose={handleSearchToggle}
              onDebouncedChange={handleDebouncedSearchChange}
            />
          </Box>
        )}
        <Box sx={{ flexGrow: showSearch ? 0 : 1 }} />
        <Box
          sx={{
            display: 'flex',
            gap: '6px',
            alignItems: 'center',
            flexShrink: 0,
          }}
        >
          <Tooltip title={showSearch ? 'Close search' : 'Search'}>
            <IconButton
              aria-label="Show/Hide search"
              onClick={handleSearchToggle}
              size="small"
              sx={{
                color: showSearch ? 'text.primary' : 'text.secondary',
                '&:hover': {
                  color: 'text.primary',
                },
                WebkitAppRegion: 'no-drag',
              }}
            >
              {showSearch ? (
                <SearchOffRoundedIcon sx={{ fontSize: 20 }} />
              ) : (
                <SearchRoundedIcon sx={{ fontSize: 20 }} />
              )}
            </IconButton>
          </Tooltip>
          <Tooltip title={browserOpen ? 'Hide Browser' : 'Show Browser'}>
            <IconButton
              aria-controls="browser-panel"
              aria-expanded={browserOpen}
              aria-label="Show/Hide browser"
              data-testid="browser-toggle"
              onClick={() => setBrowserOpen(!browserOpen)}
              size="small"
              sx={{
                color: browserOpen ? 'text.primary' : 'text.secondary',
                '&:hover': {
                  color: 'text.primary',
                },
                WebkitAppRegion: 'no-drag',
              }}
            >
              <Box
                sx={{
                  display: 'inline-flex',
                  transform: browserOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                  transition: `transform ${duration.fast} ${easing.out}`,
                }}
              >
                <MaterialSymbolIcon fontSize="small" icon="top_panel_open" />
              </Box>
            </IconButton>
          </Tooltip>
          <NotificationButton />
        </Box>
      </Box>
    ),
    [
      drawerOpen,
      onDrawerToggle,
      hasTracks,
      data.length,
      totalHours,
      showSearch,
      handleSearchToggle,
      handleDebouncedSearchChange,
      globalFilter,
      browserOpen,
      setBrowserOpen,
      isAlbumView,
    ],
  );

  // The table body shows one of three placeholders when it has no rows:
  // a skeleton while the tracks query is on its initial fetch, the
  // welcome/setup panel when the library is empty, or a no-results
  // message when a search or browser filter matches nothing.
  let emptyStateContent: React.ReactNode;
  if (tracksLoading) {
    emptyStateContent = <TableSkeleton />;
  } else if (!hasTracks) {
    emptyStateContent = <LibraryWelcome />;
  } else {
    emptyStateContent = (
      <Box
        sx={{
          animation: fadeIn('fast'),
          display: 'flex',
          justifyContent: 'center',
          pt: 6,
        }}
      >
        <Typography color="text.secondary" variant="body2">
          No songs match your search.
        </Typography>
      </Box>
    );
  }

  const handleBrowserClose = useCallback(
    () => setBrowserOpen(false),
    [setBrowserOpen],
  );

  // useMemo: wraps React.memo'd Browser. Stable element reference skips
  // its subtree on parent re-renders where deps haven't changed. Always
  // mounted so open/close can animate.
  const browserPanel = useMemo(() => {
    return (
      <Browser
        height={browserHeight}
        onAlbumSelect={handleAlbumSelect}
        onArtistSelect={handleArtistSelect}
        onClose={handleBrowserClose}
        onHeightChange={setBrowserHeight}
        open={browserOpen}
        selectedAlbum={albumFilter}
        selectedArtist={artistFilter}
        tracks={tracks}
      />
    );
  }, [
    browserOpen,
    browserHeight,
    handleAlbumSelect,
    handleArtistSelect,
    handleBrowserClose,
    albumFilter,
    artistFilter,
    tracks,
  ]);

  return (
    <Box
      sx={{
        height: '100%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        padding: 0,
        margin: 0,
        backgroundColor: (theme) => theme.palette.background.default,
      }}
    >
      {/* Main content area */}
      <Box
        sx={{
          flexGrow: 1,
          height: '100%',
          minHeight: 0,
          width: '100%',
          padding: 0,
          margin: 0,
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: (theme) => theme.palette.background.default,
        }}
      >
        {isAlbumView ? (
          <AlbumView
            ref={albumViewRef}
            albums={albums}
            browserPanel={browserPanel}
            emptyState={emptyStateContent}
            getTrackClassName={getTrackClassName}
            libraryTracks={tracks}
            onPlay={handleTrackDoubleClick}
            onTrackClick={handleTrackClick}
            onTrackContextMenu={handleTrackContextMenu}
            onTrackDragStart={(trackId) =>
              handleRowDragStart(trackId, Object.keys(selectedTracks))
            }
            toolbar={toolbarContent}
          />
        ) : (
          <VirtualTable
            browserPanel={browserPanel}
            columnOrder={columnOrder || undefined}
            columns={columns}
            columnVisibility={
              (columnVisibility as unknown as Record<string, boolean>) || {}
            }
            data={data}
            emptyState={emptyStateContent}
            getRowClassName={(row, index) =>
              getTrackClassName(row.original.id, index)
            }
            globalFilter={globalFilter}
            initialColumnSizing={columnWidths || {}}
            onColumnOrderChange={handleColumnOrderChange}
            onColumnSizingPersist={handleColumnSizingPersist}
            onColumnVisibilityChange={handleColumnVisibilityToggle}
            onRowClick={(row, _index, e) =>
              handleTrackClick(row.original.id, e)
            }
            onRowContextMenu={(row, _index, e) =>
              handleTrackContextMenu(row.original.id, e)
            }
            onRowDoubleClick={(row) => handleTrackDoubleClick(row.original.id)}
            onRowDragStart={handleRowDragStart}
            onSortingChange={handleSortingChange}
            selectedTrackIds={Object.keys(selectedTracks)}
            sorting={sorting}
            tableRef={tableRef}
            toolbar={toolbarContent}
            virtualizerRef={rowVirtualizerRef}
          />
        )}
      </Box>

      {/* Playlist selection dialog */}
      {selectedTrackId && (
        <PlaylistSelectionDialog
          onClose={handleClosePlaylistDialog}
          open={playlistDialogOpen}
          trackId={selectedTrackId}
        />
      )}

      {/* Edit Metadata dialog */}
      <EditMetadataDialog
        onClose={() => setEditMetadataTrackId(null)}
        open={editMetadataTrackId !== null}
        trackId={editMetadataTrackId}
      />

      {/* Context menu - show multi-select menu if multiple tracks selected */}
      {Object.keys(selectedTracks).length > 1 ? (
        <MultiSelectContextMenu
          anchorPosition={
            contextMenu !== null
              ? { top: contextMenu.mouseY, left: contextMenu.mouseX }
              : null
          }
          onAddToPlaylist={handleMultiSelectAddToPlaylist}
          onClose={handleCloseContextMenu}
          onDeleteTracks={handleMultiSelectDeleteTracks}
          open={contextMenu !== null}
          selectedCount={Object.keys(selectedTracks).length}
        />
      ) : (
        <TrackContextMenu
          anchorPosition={
            contextMenu !== null
              ? { top: contextMenu.mouseY, left: contextMenu.mouseX }
              : null
          }
          onAddToPlaylist={handleAddToPlaylist}
          onClose={handleCloseContextMenu}
          onEditMetadata={handleEditMetadata}
          open={contextMenu !== null}
          trackId={selectedTrackId}
        />
      )}

      {/* Multi-select playlist selection dialog */}
      {multiSelectPlaylistDialogOpen && (
        <PlaylistSelectionDialog
          onClose={handleCloseMultiSelectPlaylistDialog}
          open={multiSelectPlaylistDialogOpen}
          trackIds={Object.keys(selectedTracks)}
        />
      )}

      {/* Bulk delete confirmation dialog */}
      <ConfirmationDialog
        cancelText="Cancel"
        confirmButtonColor="error"
        confirmText="Delete"
        message={`Are you sure you want to delete ${Object.keys(selectedTracks).length} track${Object.keys(selectedTracks).length > 1 ? 's' : ''}? This will remove the track from hihat and move the file to your Trash. You can always add it back from there later.`}
        onCancel={() => setBulkDeleteConfirmOpen(false)}
        onConfirm={executeMultiSelectDeleteTracks}
        open={bulkDeleteConfirmOpen}
        title="Delete Tracks"
      />
    </Box>
  );
}
