import React, { useState, useEffect, useRef } from 'react';
import {
  Box,
  Drawer,
  Typography,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  IconButton,
  Menu,
  MenuItem,
  Tooltip,
  Paper,
} from '@mui/material';
import { alpha, type Theme } from '@mui/material/styles';
import AlbumIcon from '@mui/icons-material/Album';
import LibraryMusicIcon from '@mui/icons-material/LibraryMusic';
import QueueMusicIcon from '@mui/icons-material/QueueMusic';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import SettingsIcon from '@mui/icons-material/Settings';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import ViewSidebarRoundedIcon from '@mui/icons-material/ViewSidebarRounded';
import type { Settings } from '../../types/dbTypes';
import { useLibraryStore, useUIStore } from '../stores';
import {
  usePlaylists,
  useAddTrackToPlaylist,
  useDeletePlaylist,
  useUpdatePlaylist,
  useSettings,
  setLibraryViewMode,
} from '../queries';
import WindowControls from './WindowControls';
import RenamePlaylistDialog from './RenamePlaylistDialog';
import CreatePlaylistDialog from './CreatePlaylistDialog';
import { hitAreaSx, mutedIconButtonSx } from '../styles/iconButtonStyles';
import { fadeIn, hoverTransition } from '../styles/motion';
import focusByTestId from '../utils/focusByTestId';
import { SIDEBAR_WIDTH_CSS } from '../utils/sidebarWidth';
import { ABOVE_PLAYER_HEIGHT } from '../styles/layout';

/**
 * The two ways to browse the library. They live here, not in a toolbar or
 * in Settings, because they only apply to the library: a playlist has an
 * order of its own that grouping by album would throw away.
 */
const LIBRARY_VIEWS = [
  {
    Icon: LibraryMusicIcon,
    label: 'Songs',
    mode: 'table',
    testId: 'nav-library',
    view: 'library',
  },
  {
    Icon: AlbumIcon,
    label: 'Albums',
    mode: 'albums',
    testId: 'nav-albums',
    view: 'albums',
  },
] as const;

/** A translucent overlay that reads on either theme's background. */
const overlay = (opacity: number) => (t: Theme) =>
  alpha(t.palette.mode === 'dark' ? '#fff' : '#000', opacity);

const navItemSx = {
  py: 0.25,
  px: 1.5,
  WebkitAppRegion: 'no-drag',
  borderRadius: 1,
  mb: 0,
  '&.Mui-selected': {
    backgroundColor: overlay(0.08),
    '& .MuiListItemText-primary': { fontWeight: 600 },
    '&:hover': { backgroundColor: overlay(0.1) },
  },
  '&:hover': { backgroundColor: 'rowHover' },
} as const;

export default function Sidebar() {
  // Server state via TanStack Query; we explicitly ignore the loading
  // state here because the Sidebar should still render its window
  // chrome / Library link while playlists are still in flight. The
  // playlist list just shows empty in the meantime.
  const { data: playlistsData } = usePlaylists();
  const playlists = playlistsData ?? [];

  // Mutation hooks for playlist CUD. Each owns its optimistic update +
  // rollback + invalidation; surface isPending to the user via toasts
  // (handled inside the hooks).
  const addTrackToPlaylistMutation = useAddTrackToPlaylist();
  const deletePlaylistMutation = useDeletePlaylist();
  const updatePlaylistMutation = useUpdatePlaylist();

  const selectedPlaylistId = useLibraryStore(
    (state) => state.selectedPlaylistId,
  );
  const selectPlaylist = useLibraryStore((state) => state.selectPlaylist);

  const settings = useSettings().data;
  const theme = settings?.theme ?? 'dark';
  const libraryViewMode = settings?.libraryViewMode ?? 'table';

  const currentView = useUIStore((state) => state.currentView);
  const setCurrentView = useUIStore((state) => state.setCurrentView);
  const settingsOpen = useUIStore((state) => state.settingsOpen);
  const setSettingsOpen = useUIStore((state) => state.setSettingsOpen);
  const sidebarOpen = useUIStore((state) => state.sidebarOpen);
  const toggleSidebar = useUIStore((state) => state.toggleSidebar);
  const showNotification = useUIStore((state) => state.showNotification);

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [dragOverPlaylistId, setDragOverPlaylistId] = useState<string | null>(
    null,
  );
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [renamePlaylistId, setRenamePlaylistId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    mouseX: number;
    mouseY: number;
    playlistId: string;
    isSmart?: boolean;
  } | null>(null);

  const handleLibrarySelect = (mode: Settings['libraryViewMode']) => {
    setLibraryViewMode(mode);
    setCurrentView('library');
  };

  const handlePlaylistSelect = (playlistId: string) => {
    selectPlaylist(playlistId);
    setCurrentView('playlists');
  };

  const handlePlaylistContextMenu = (
    event: React.MouseEvent,
    playlistId: string,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const playlist = playlists.find((p) => p.id === playlistId);
    // A click on the "More options" button opens the menu under it: from the
    // keyboard there's no pointer position.
    const { bottom, left } = event.currentTarget.getBoundingClientRect();
    const isClick = event.type === 'click';
    setContextMenu({
      mouseX: isClick ? left : event.clientX,
      mouseY: isClick ? bottom : event.clientY,
      playlistId,
      isSmart: playlist?.isSmart || false,
    });
  };

  const handleContextMenuClose = () => {
    setContextMenu(null);
  };

  const handleDeletePlaylist = async () => {
    if (!contextMenu) return;
    if (contextMenu.isSmart) {
      showNotification('Smart playlists cannot be deleted', 'warning');
      setContextMenu(null);
      return;
    }
    try {
      await deletePlaylistMutation.mutateAsync(contextMenu.playlistId);
      if (selectedPlaylistId === contextMenu.playlistId) {
        selectPlaylist(null);
      }
    } catch {
      // Mutation hook already toasts via uiStore on failure.
    }
    setContextMenu(null);
  };

  const handleRenamePlaylist = () => {
    if (!contextMenu) return;
    setRenamePlaylistId(contextMenu.playlistId);
    setRenameDialogOpen(true);
    setContextMenu(null);
  };

  const closeRenameDialog = () => {
    setRenameDialogOpen(false);
    setRenamePlaylistId(null);
  };

  const handleAddPlaylistClick = (event: React.MouseEvent) => {
    event.stopPropagation();
    setCreateDialogOpen(true);
  };

  const closeCreateDialog = () => {
    setCreateDialogOpen(false);
  };

  const handlePlaylistDragOver = (
    e: React.DragEvent,
    playlistId: string,
    isSmart: boolean,
  ) => {
    if (
      isSmart ||
      !e.dataTransfer.types.includes('application/x-hihat-tracks')
    ) {
      e.dataTransfer.dropEffect = 'none';
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDragOverPlaylistId(playlistId);
  };

  const handlePlaylistDragLeave = (e: React.DragEvent) => {
    const related = e.relatedTarget as Node | null;
    if (related && (e.currentTarget as Node).contains(related)) {
      return;
    }
    setDragOverPlaylistId(null);
  };

  const handlePlaylistDrop = async (
    e: React.DragEvent,
    playlistId: string,
    isSmart: boolean,
  ) => {
    setDragOverPlaylistId(null);
    if (isSmart) return;

    const raw = e.dataTransfer.getData('application/x-hihat-tracks');
    if (!raw) return;
    e.preventDefault();

    let trackIds: string[];
    try {
      trackIds = JSON.parse(raw);
    } catch {
      return;
    }

    if (!Array.isArray(trackIds) || trackIds.length === 0) return;

    if (trackIds.length === 1) {
      try {
        await addTrackToPlaylistMutation.mutateAsync({
          trackId: trackIds[0],
          playlistId,
        });
      } catch {
        // Hook already toasts on error / "already in playlist".
      }
      return;
    }

    // Bulk add: use the cached snapshot to compute the new trackIds set
    // and route the persist + cache update through the updatePlaylist
    // mutation so optimistic + rollback semantics are consistent with
    // single-track adds.
    const playlist = playlists.find((p) => p.id === playlistId);
    if (!playlist) return;

    const existingSet = new Set(playlist.trackIds);
    const newTrackIds = trackIds.filter((id) => !existingSet.has(id));
    const dupeCount = trackIds.length - newTrackIds.length;

    if (newTrackIds.length === 0) {
      showNotification(
        `All ${trackIds.length} tracks are already in "${playlist.name}"`,
        'info',
      );
      return;
    }

    try {
      await updatePlaylistMutation.mutateAsync({
        ...playlist,
        trackIds: [...playlist.trackIds, ...newTrackIds],
      });
      const dupeMsg =
        dupeCount > 0 ? ` (${dupeCount} already in playlist)` : '';
      showNotification(
        `Added ${newTrackIds.length} track${newTrackIds.length > 1 ? 's' : ''} to "${playlist.name}"${dupeMsg}`,
        'success',
      );
    } catch {
      // Mutation hook already toasts on failure.
    }
  };

  // Focus would be lost with the sidebar: hand it to the button that brings
  // the sidebar back.
  const sidebarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sidebarOpen && sidebarRef.current?.contains(document.activeElement)) {
      focusByTestId('sidebar-toggle');
    }
  }, [sidebarOpen]);

  useEffect(() => {
    const handleDragEnd = () => setDragOverPlaylistId(null);
    document.addEventListener('dragend', handleDragEnd);
    return () => document.removeEventListener('dragend', handleDragEnd);
  }, []);

  return (
    <>
      <Drawer
        anchor="left"
        open={sidebarOpen}
        sx={{
          width: SIDEBAR_WIDTH_CSS,
          flexShrink: 0,
          '& .MuiDrawer-paper': {
            width: SIDEBAR_WIDTH_CSS,
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            height: ABOVE_PLAYER_HEIGHT,
            WebkitAppRegion: 'drag',
            '& .MuiListItemButton-root, & .MuiIconButton-root, & .MuiListItemIcon-root, & .MuiListItemText-root':
              {
                WebkitAppRegion: 'no-drag',
              },
          },
        }}
        variant="persistent"
      >
        <Paper
          ref={sidebarRef}
          aria-label="Sidebar"
          component="nav"
          data-testid="sidebar"
          elevation={0}
          sx={{
            borderRadius: '0px',
            height: '100%',
            backgroundColor: theme === 'dark' ? '#000000' : '#FFFFFF',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {/*
            Window chrome row: traffic lights + settings/sidebar toggle.
            20px on both sides. On the left that matches the headers and
            row icons below (list 8px + row 12px). On the right, the
            add-playlist and "More options" icons are centered under the
            hide sidebar icon.
          */}
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              px: 2.5,
              py: 0.5,
              WebkitAppRegion: 'drag',
              height: '44px',
            }}
          >
            <WindowControls />
            <Box sx={{ display: 'flex', gap: 1.5, WebkitAppRegion: 'no-drag' }}>
              <Tooltip title="Settings">
                <IconButton
                  data-testid="nav-settings"
                  onClick={() => setSettingsOpen(!settingsOpen)}
                  size="small"
                  sx={{
                    ...hitAreaSx,
                    ...mutedIconButtonSx,
                    padding: 0,
                  }}
                >
                  <SettingsIcon sx={{ fontSize: 20 }} />
                </IconButton>
              </Tooltip>
              <Tooltip title={sidebarOpen ? 'Hide Sidebar' : 'Show Sidebar'}>
                <IconButton
                  data-testid="sidebar-toggle-close"
                  onClick={toggleSidebar}
                  size="small"
                  sx={{
                    ...hitAreaSx,
                    ...mutedIconButtonSx,
                    // Cancels the icon's built-in margin, so its visible
                    // edge is 20px in.
                    mr: '-2px',
                    padding: 0,
                  }}
                >
                  <ViewSidebarRoundedIcon sx={{ fontSize: 20 }} />
                </IconButton>
              </Tooltip>
            </Box>
          </Box>

          <List
            component="div"
            sx={{
              flexGrow: 1,
              paddingTop: 0,
              px: 1,
              overflow: 'auto',
              minHeight: 0,
            }}
          >
            {/* Library section */}
            <Box sx={{ mb: 0.5 }}>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  px: 1.5,
                  py: 0.5,
                  WebkitAppRegion: 'no-drag',
                }}
              >
                <Typography
                  component="h2"
                  sx={{
                    flexGrow: 1,
                    fontSize: '11px',
                    fontWeight: 600,
                    letterSpacing: '0.5px',
                    textTransform: 'uppercase',
                    color: 'text.secondary',
                    userSelect: 'none',
                  }}
                  variant="caption"
                >
                  Library
                </Typography>
              </Box>
              {LIBRARY_VIEWS.map(({ Icon, label, mode, testId, view }) => {
                const selected =
                  currentView === 'library' && libraryViewMode === mode;
                return (
                  <ListItemButton
                    key={mode}
                    aria-current={selected ? 'page' : undefined}
                    data-testid={testId}
                    data-view={view}
                    onClick={() => handleLibrarySelect(mode)}
                    selected={selected}
                    sx={navItemSx}
                  >
                    <ListItemIcon sx={{ minWidth: '24px', opacity: 0.7 }}>
                      <Icon sx={{ fontSize: 16 }} />
                    </ListItemIcon>
                    <ListItemText
                      primary={label}
                      slotProps={{
                        primary: {
                          sx: {
                            fontSize: '13px',
                            fontWeight: selected ? 600 : 400,
                          },
                        },
                      }}
                    />
                  </ListItemButton>
                );
              })}
            </Box>

            {/* Playlists section */}
            <Box sx={{ mt: 0.5, mb: 0.5 }}>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  px: 1.5,
                  py: 0.5,
                  WebkitAppRegion: 'no-drag',
                }}
              >
                <Typography
                  component="h2"
                  sx={{
                    flexGrow: 1,
                    fontSize: '11px',
                    fontWeight: 600,
                    letterSpacing: '0.5px',
                    textTransform: 'uppercase',
                    color: 'text.secondary',
                    userSelect: 'none',
                  }}
                  variant="caption"
                >
                  Playlists
                </Typography>
                <Tooltip title="Create Playlist">
                  <IconButton
                    data-testid="add-playlist-button"
                    onClick={handleAddPlaylistClick}
                    size="small"
                    sx={{
                      ...hitAreaSx,
                      ...mutedIconButtonSx,
                      p: 0,
                      // No margin: centers the icon under the wider hide
                      // sidebar icon, rather than lining up their edges.
                      WebkitAppRegion: 'no-drag',
                    }}
                  >
                    <AddIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                </Tooltip>
              </Box>

              <List
                // Remount once playlists arrive so the list fades in
                // instead of popping in under the header.
                key={playlistsData ? 'loaded' : 'loading'}
                component="div"
                disablePadding
                sx={{ animation: fadeIn('base') }}
              >
                {playlists.map((playlist) => {
                  const selected =
                    currentView === 'playlists' &&
                    selectedPlaylistId === playlist.id;
                  return (
                    <Box
                      key={playlist.id}
                      onContextMenu={(e) =>
                        handlePlaylistContextMenu(e, playlist.id)
                      }
                      onDragLeave={handlePlaylistDragLeave}
                      onDragOver={(e) =>
                        handlePlaylistDragOver(
                          e,
                          playlist.id,
                          !!playlist.isSmart,
                        )
                      }
                      onDrop={(e) =>
                        handlePlaylistDrop(e, playlist.id, !!playlist.isSmart)
                      }
                      sx={{
                        position: 'relative',
                        // The name makes room for the button while it shows.
                        ...(!playlist.isSmart && {
                          '&:hover .MuiListItemButton-root, &:focus-within .MuiListItemButton-root':
                            { pr: 4 },
                          '&:not(:hover, :focus-within) .playlist-more': {
                            opacity: 0,
                          },
                        }),
                      }}
                    >
                      <ListItemButton
                        aria-current={selected ? 'page' : undefined}
                        data-playlist-id={playlist.id}
                        onClick={() => handlePlaylistSelect(playlist.id)}
                        selected={selected}
                        sx={{
                          ...navItemSx,
                          transition: hoverTransition.leave(
                            'background-color',
                            'outline',
                          ),
                          ...(dragOverPlaylistId === playlist.id &&
                            !playlist.isSmart && {
                              backgroundColor: (t) =>
                                t.palette.mode === 'dark'
                                  ? 'rgba(66, 165, 245, 0.15)'
                                  : 'rgba(33, 150, 243, 0.12)',
                              outline: (t) =>
                                `1px solid ${t.palette.mode === 'dark' ? 'rgba(66, 165, 245, 0.5)' : 'rgba(33, 150, 243, 0.5)'}`,
                            }),
                        }}
                      >
                        <ListItemIcon
                          sx={{
                            minWidth: '24px',
                            opacity: 0.7,
                          }}
                        >
                          {playlist.isSmart ? (
                            <AutoAwesomeIcon sx={{ fontSize: 16 }} />
                          ) : (
                            <QueueMusicIcon sx={{ fontSize: 16 }} />
                          )}
                        </ListItemIcon>
                        <ListItemText
                          primary={playlist.name}
                          slotProps={{
                            primary: {
                              noWrap: true,
                              title: playlist.name,
                              sx: {
                                fontSize: '13px',
                                fontWeight: selected ? 600 : 400,
                              },
                            },
                          }}
                        />
                      </ListItemButton>
                      {!playlist.isSmart && (
                        <IconButton
                          aria-haspopup="menu"
                          aria-label={`More options for ${playlist.name}`}
                          className="playlist-more"
                          onClick={(e) =>
                            handlePlaylistContextMenu(e, playlist.id)
                          }
                          size="small"
                          sx={{
                            ...mutedIconButtonSx,
                            p: '4px',
                            position: 'absolute',
                            // Centers the dots under the add-playlist icon.
                            right: '8px',
                            top: '50%',
                            transform: 'translateY(-50%)',
                          }}
                        >
                          <MoreHorizIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      )}
                    </Box>
                  );
                })}
              </List>
            </Box>
          </List>
        </Paper>
      </Drawer>

      <Menu
        anchorPosition={
          contextMenu !== null
            ? { top: contextMenu.mouseY, left: contextMenu.mouseX }
            : undefined
        }
        anchorReference="anchorPosition"
        onClose={handleContextMenuClose}
        open={contextMenu !== null}
      >
        {contextMenu && !contextMenu.isSmart ? (
          <>
            <MenuItem
              data-testid="rename-playlist-menu-item"
              onClick={handleRenamePlaylist}
            >
              <ListItemIcon>
                <EditIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>Rename</ListItemText>
            </MenuItem>
            <MenuItem
              data-testid="delete-playlist-menu-item"
              onClick={handleDeletePlaylist}
            >
              <ListItemIcon>
                <DeleteIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>Delete Playlist</ListItemText>
            </MenuItem>
          </>
        ) : (
          <MenuItem onClick={() => {}}>
            <ListItemText>No options available</ListItemText>
          </MenuItem>
        )}
      </Menu>

      <CreatePlaylistDialog
        onClose={closeCreateDialog}
        open={createDialogOpen}
      />

      <RenamePlaylistDialog
        initialName={
          playlists.find((p) => p.id === renamePlaylistId)?.name || ''
        }
        onClose={closeRenameDialog}
        open={renameDialogOpen}
        playlistId={renamePlaylistId}
      />
    </>
  );
}
