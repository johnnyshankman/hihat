import React, { useId, useState } from 'react';
import {
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  IconButton,
  Switch,
  Tooltip,
  Typography,
} from '@mui/material';
import { alpha, type Theme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import { useUIStore } from '../stores';
import useLibraryTaskStore, {
  selectTaskRunning,
} from '../stores/libraryTaskStore';
import {
  usePlaylists,
  useResetDatabase,
  useSettings,
  useTracks,
  saveSettings,
  getSettingsSnapshot,
  DEFAULT_COLUMNS,
} from '../queries';
import {
  startBackup,
  startFolderChange,
  startImport,
  startRescan,
} from '../utils/libraryTasks';
import type { LibraryTaskKind } from '../../types/ipc';
import { mutedIconButtonSx } from '../styles/iconButtonStyles';
import { duration, hoverTransition } from '../styles/motion';
import ConfirmationDialog from './ConfirmationDialog';

const TASK_LABELS: Record<LibraryTaskKind, string> = {
  scan: 'rescan',
  folderChange: 'folder change',
  import: 'import',
  backup: 'backup',
};

const COLUMN_OPTIONS: {
  key: keyof typeof DEFAULT_COLUMNS;
  label: string;
}[] = [
  { key: 'title', label: 'Title' },
  { key: 'artist', label: 'Artist' },
  { key: 'album', label: 'Album' },
  { key: 'albumArtist', label: 'Album Artist' },
  { key: 'genre', label: 'Genre' },
  { key: 'duration', label: 'Time' },
  { key: 'playCount', label: 'Play Count' },
  { key: 'dateAdded', label: 'Date Added' },
  { key: 'lastPlayed', label: 'Last Played' },
  { key: 'discNumber', label: 'Disc' },
];

const captionSx = {
  color: 'text.secondary',
  display: 'block',
  fontSize: '12px',
  lineHeight: '16px',
} as const;

const focusRing = {
  outline: '2px solid',
  outlineColor: (t: Theme) => t.palette.primary.main,
  outlineOffset: '1px',
};

interface SectionProps {
  children: React.ReactNode;
  title: string;
}

/**
 * A heading and one raised surface holding everything that belongs to it.
 * The surface groups related settings; individual settings never get their own.
 */
function Section({ children, title }: SectionProps) {
  const titleId = useId();
  return (
    <Box
      aria-labelledby={titleId}
      component="section"
      sx={{ '& + &': { mt: 2.5 } }}
    >
      <Typography
        component="h3"
        id={titleId}
        sx={{
          color: 'text.secondary',
          fontSize: '13px',
          fontWeight: 600,
          lineHeight: '16px',
          mb: 0.75,
          px: 1.5,
        }}
      >
        {title}
      </Typography>
      <Box
        sx={{
          backgroundColor: 'sheetGroup',
          borderRadius: '10px',
          // Row highlights run to the edges and take on the corners.
          overflow: 'hidden',
          px: 1.5,
          py: 0.25,
        }}
      >
        {children}
      </Box>
    </Box>
  );
}

interface SettingRowProps {
  caption?: React.ReactNode;
  captionId: string;
  children: React.ReactNode;
  /** Space between the text and the control. */
  gap?: number;
  /** Render as a label so clicking anywhere on the row flips its switch. */
  isLabel?: boolean;
  label: string;
  labelId: string;
}

/**
 * Highlights a row that is one big click target. Fills the row's whole share
 * of the group, padding included, and hides the divider it touches.
 */
const rowHoverSx = {
  cursor: 'pointer',
  isolation: 'isolate',
  position: 'relative',
  transition: hoverTransition.leave('border-color'),
  '&::before': {
    content: '""',
    // The group's side padding, and the divider's height above the row.
    inset: '-1px -12px 0',
    position: 'absolute',
    transition: hoverTransition.leave('background-color'),
    zIndex: -1,
  },
  // The group's own padding above its first row and below its last.
  '&:first-of-type::before': { top: '-2px' },
  '&:last-of-type::before': { bottom: '-2px' },
  '& + &:hover, &:hover + &': {
    borderColor: 'transparent',
    transition: hoverTransition.enter('border-color'),
  },
  '&:hover::before': {
    backgroundColor: 'rowHover',
    transition: hoverTransition.enter('background-color'),
  },
} as const;

/** One line per setting: label on the left, its control on the right. */
function SettingRow({
  caption,
  captionId,
  children,
  gap = 3,
  isLabel = false,
  label,
  labelId,
}: SettingRowProps) {
  return (
    <Box
      component={isLabel ? 'label' : 'div'}
      sx={{
        alignItems: 'center',
        display: 'flex',
        gap,
        minHeight: 38,
        py: 0.75,
        '& + &': {
          borderTop: '1px solid',
          borderColor: (t) => alpha(t.palette.text.primary, 0.08),
        },
        ...(isLabel && rowHoverSx),
      }}
    >
      <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
        <Typography
          component="span"
          id={labelId}
          sx={{ display: 'block', fontSize: '13px', lineHeight: '18px' }}
        >
          {label}
        </Typography>
        {caption && (
          <Box component="span" id={captionId} sx={captionSx}>
            {caption}
          </Box>
        )}
      </Box>
      {children}
    </Box>
  );
}

interface ButtonRowProps {
  /** Button text. Read together with the label, e.g. "Add" + "Songs". */
  action: string;
  caption?: React.ReactNode;
  destructive?: boolean;
  /** Longer explanation, shown on hover and focus. */
  details?: string;
  /** Why the button can't be used right now. Disables it when set. */
  disabledReason?: string;
  label: string;
  onClick: () => void;
  /** What the user stands to lose, set apart below the details. */
  warning?: string;
}

function ButtonRow({
  action,
  caption,
  destructive = false,
  details = '',
  disabledReason,
  label,
  onClick,
  warning,
}: ButtonRowProps) {
  const id = useId();
  const describedBy = [
    caption && `${id}-caption`,
    (details || disabledReason) && `${id}-details`,
  ].filter(Boolean);
  const disabled = Boolean(disabledReason);
  const explanation = disabledReason ? (
    <span>{disabledReason}</span>
  ) : (
    details && (
      <>
        {details}
        {warning && (
          <Box component="span" sx={{ display: 'block', mt: 1 }}>
            <strong>Warning:</strong> {warning}
          </Box>
        )}
      </>
    )
  );
  const button = (
    <Button
      aria-describedby={describedBy.join(' ') || undefined}
      aria-labelledby={`${id}-action ${id}-label`}
      disabled={disabled}
      disableRipple
      onClick={onClick}
      size="small"
      sx={{
        backgroundColor: (t) => alpha(t.palette.text.primary, 0.08),
        borderRadius: '6px',
        color: (t) => {
          if (!destructive) return t.palette.text.primary;
          // error.main is too low-contrast at this size on the button.
          return t.palette.mode === 'dark'
            ? t.palette.error.light
            : t.palette.error.dark;
        },
        fontSize: '12px',
        fontWeight: 500,
        lineHeight: '16px',
        minWidth: 72,
        px: 1.25,
        py: 0.5,
        '&:hover': {
          backgroundColor: (t) => alpha(t.palette.text.primary, 0.16),
        },
        '&.Mui-focusVisible': focusRing,
      }}
    >
      <span id={`${id}-action`}>{action}</span>
    </Button>
  );
  return (
    <SettingRow
      caption={caption}
      captionId={`${id}-caption`}
      // The long reset caption needs the width to stay on two lines.
      gap={destructive ? 1.5 : undefined}
      label={label}
      labelId={`${id}-label`}
    >
      {/* Always present, so screen readers get it without the tooltip open. */}
      {explanation && (
        <span hidden id={`${id}-details`}>
          {explanation}
        </span>
      )}
      {/* Disabled buttons ignore the pointer, so the wrapper handles it. */}
      <Tooltip describeChild placement="right" title={explanation}>
        <Box
          component="span"
          sx={{
            cursor: disabled ? 'not-allowed' : undefined,
            display: 'inline-flex',
            flexShrink: 0,
          }}
        >
          {button}
        </Box>
      </Tooltip>
    </SettingRow>
  );
}

interface SwitchRowProps {
  caption?: React.ReactNode;
  checked: boolean;
  label: string;
  onChange: () => void;
  testId: string;
}

function SwitchRow({
  caption,
  checked,
  label,
  onChange,
  testId,
}: SwitchRowProps) {
  const id = useId();
  return (
    <SettingRow
      caption={caption}
      captionId={`${id}-caption`}
      isLabel
      label={label}
      labelId={`${id}-label`}
    >
      <Switch
        checked={checked}
        data-testid={testId}
        onChange={onChange}
        size="small"
        slotProps={{
          input: {
            'aria-describedby': caption ? `${id}-caption` : undefined,
            'aria-labelledby': `${id}-label`,
          },
        }}
        sx={{
          borderRadius: '12px',
          flexShrink: 0,
          mr: -0.5,
          '&:has(:focus-visible)': focusRing,
        }}
      />
    </SettingRow>
  );
}

/**
 * The music folder's path, on one line. Opens it in Finder.
 *
 * The start gives way first, so the last few folders stay readable: right-to-left
 * puts the ellipsis on the left, and the inner `bdi` keeps the path itself in
 * its normal order.
 */
function FolderLink({ onClick, path }: { onClick: () => void; path: string }) {
  return (
    <Box
      component="button"
      data-testid="music-folder-link"
      onClick={onClick}
      sx={{
        background: 'none',
        border: 0,
        borderRadius: '2px',
        color: 'inherit',
        cursor: 'pointer',
        direction: 'rtl',
        display: 'block',
        font: 'inherit',
        maxWidth: '100%',
        overflow: 'hidden',
        fontStyle: 'italic',
        p: 0,
        textAlign: 'left',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        '&:hover': { textDecoration: 'underline' },
        '&:focus-visible': focusRing,
      }}
      title={`Open ${path} in Finder`}
      type="button"
    >
      <bdi dir="ltr">{path}</bdi>
    </Box>
  );
}

interface FolderChangeSummaryProps {
  from: string;
  playlistCount: number;
  plays: number;
  to: string;
}

/** What switching folders does, in this library's own numbers. */
function FolderChangeSummary({
  from,
  playlistCount,
  plays,
  to,
}: FolderChangeSummaryProps) {
  const history = [
    plays > 0 && `${plays.toLocaleString()} ${plays === 1 ? 'play' : 'plays'}`,
    playlistCount > 0 &&
      `${playlistCount.toLocaleString()} ${playlistCount === 1 ? 'playlist' : 'playlists'}`,
  ].filter(Boolean);
  return (
    <>
      Songs found in both folders keep their play counts and their places in
      your playlists.
      <Box
        component="dl"
        sx={{
          columnGap: 1.5,
          display: 'grid',
          gridTemplateColumns: 'auto 1fr',
          my: 2,
          rowGap: 0.5,
          '& dd': { color: 'text.primary', m: 0, overflowWrap: 'anywhere' },
        }}
      >
        {from && (
          <>
            <dt>From</dt>
            <dd>{from}</dd>
          </>
        )}
        <dt>To</dt>
        <dd>{to}</dd>
      </Box>
      <Box component="span" sx={{ color: 'text.primary', fontWeight: 600 }}>
        Songs that aren’t in the new folder leave your library
        {history.length > 0 &&
          `, along with their share of your ${history.join(' and ')}`}
        .
      </Box>{' '}
      Your music files won’t be touched.
    </>
  );
}

// Define the props for the Settings component
interface SettingsProps {
  onClose: () => void;
}

export default function Settings({ onClose }: SettingsProps) {
  // Settings come from TanStack Query. Module-level fallbacks keep
  // first-render UI consistent before the cache resolves.
  const settings = useSettings().data;
  const libraryPath = settings?.libraryPath ?? '';
  const theme = settings?.theme ?? 'dark';
  const columns = settings?.columns ?? DEFAULT_COLUMNS;
  const sortArtistByAlbumArtist = settings?.sortArtistByAlbumArtist ?? true;
  const tracks = useTracks().data?.tracks;
  const plays = tracks?.reduce((sum, track) => sum + track.playCount, 0) ?? 0;
  const playlistCount =
    usePlaylists().data?.filter(
      (playlist) => !playlist.isSmart && playlist.trackIds.length > 0,
    ).length ?? 0;
  const resetDatabaseMutation = useResetDatabase();

  // Rescans, imports and backups run in the background with progress in
  // LibraryTaskPanel. One runs at a time, and the music folder and reset
  // controls are locked while it does: changing either mid-task would
  // pull the library out from under it.
  const taskRunning = useLibraryTaskStore(selectTaskRunning);
  const runningKind = useLibraryTaskStore((state) =>
    selectTaskRunning(state) ? state.task?.kind : undefined,
  );

  // ui store stuff
  const showNotification = useUIStore((state) => state.showNotification);

  // The header only separates itself from the list once rows pass under it.
  const [scrolled, setScrolled] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [pathDialogOpen, setPathDialogOpen] = useState(false);
  // Folder waiting to be confirmed. Nothing is saved until it is.
  const [newLibraryPath, setNewLibraryPath] = useState('');

  const handleThemeChange = () => {
    const newTheme = theme === 'light' ? 'dark' : 'light';
    saveSettings({ theme: newTheme });
  };

  const handleSortArtistByAlbumArtistChange = () => {
    saveSettings({
      sortArtistByAlbumArtist: !sortArtistByAlbumArtist,
    });
  };

  const handleColumnVisibilityChange = (column: keyof typeof columns) => {
    // Read current columns at click time from the cache (post-onMutate
    // optimistic merge) so rapid checkbox clicks see the previous
    // optimistic state instead of stale closure data.
    const current = getSettingsSnapshot()?.columns ?? columns;
    saveSettings({
      columns: { ...current, [column]: !current[column] },
    });
  };

  const handleOpenFolder = async () => {
    if (!(await window.electron.library.openFolder())) {
      showNotification('Could not find your music folder', 'error');
    }
  };

  const handleRescanLibrary = () => {
    if (!libraryPath) {
      showNotification('Please set a library path first', 'warning');
      return;
    }
    startRescan(libraryPath);
  };

  const handleAddSongs = async () => {
    if (!libraryPath) {
      showNotification('Please set a library path first', 'warning');
      return;
    }

    try {
      const result = await window.electron.dialog.selectFiles();
      if (
        result.canceled ||
        !result.filePaths ||
        result.filePaths.length === 0
      ) {
        return;
      }
      startImport(result.filePaths);
    } catch (error) {
      console.error('Error importing files:', error);
      showNotification('Failed to import files', 'error');
    }
  };

  const handleBackupLibrary = async () => {
    if (!libraryPath) {
      showNotification('Please set a library path first', 'warning');
      return;
    }

    try {
      const result = await window.electron.dialog.selectDirectory();
      if (
        result.canceled ||
        !result.filePaths ||
        result.filePaths.length === 0
      ) {
        return;
      }

      const backupPath = result.filePaths[0];

      if (backupPath === libraryPath || backupPath.startsWith(libraryPath)) {
        showNotification(
          'Cannot backup to the same folder or its subfolder',
          'warning',
        );
        return;
      }

      startBackup(backupPath);
    } catch (error) {
      console.error('Error backing up library:', error);
      showNotification(
        error instanceof Error ? error.message : 'Error backing up library',
        'error',
      );
    }
  };

  const handleSelectLibraryPath = async () => {
    if (taskRunning) return;
    try {
      const result = await window.electron.dialog.selectDirectory();
      if ('error' in result) {
        showNotification(result.error, 'error');
        return;
      }

      // Confirming a change rebuilds the library from scratch, so never ask
      // unless a different folder was actually picked.
      const picked = result.canceled ? undefined : result.filePaths[0];
      if (!picked || picked === libraryPath) return;

      if (!(await window.electron.fileSystem.fileExists(picked))) {
        showNotification('That folder no longer exists', 'error');
        return;
      }

      // With no songs yet there is nothing to lose, so nothing to confirm.
      if (tracks?.length === 0) {
        startFolderChange(picked);
        return;
      }

      setNewLibraryPath(picked);
      setPathDialogOpen(true);
    } catch (error) {
      console.error('Error choosing music folder:', error);
      showNotification('Could not open that folder', 'error');
    }
  };

  const handleConfirmPathChange = () => {
    setPathDialogOpen(false);
    // The folder setting, songs and playlists all change together when the
    // task finishes. Until then the current library stays as it is.
    startFolderChange(newLibraryPath);
  };

  const handleResetDatabase = async () => {
    setResetDialogOpen(true);
  };

  const handleConfirmReset = async () => {
    try {
      setResetDialogOpen(false);
      const result = await resetDatabaseMutation.mutateAsync();

      if (result.success) {
        showNotification(
          'Database reset successfully. Restarting app...',
          'success',
        );

        // Wait a moment to show the success message before restarting
        setTimeout(async () => {
          await window.electron.app.restart();
        }, 1500);
      } else {
        showNotification(
          `Failed to reset database: ${result.message}`,
          'error',
        );
      }
    } catch (error) {
      console.error('Error resetting database:', error);
      showNotification('Error resetting database', 'error');
    }
  };

  const handleCancelReset = () => {
    setResetDialogOpen(false);
  };

  const taskReason = taskRunning
    ? `Available when the current ${runningKind ? TASK_LABELS[runningKind] : 'task'} finishes.`
    : undefined;
  const libraryReason =
    taskReason ?? (libraryPath ? undefined : 'Choose a music folder first.');

  return (
    <Box
      data-testid="settings-view"
      onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
      sx={{ height: '100%', width: '100%', overflow: 'auto' }}
    >
      <Box
        sx={{
          alignItems: 'center',
          backgroundColor: 'sheet',
          borderBottom: '1px solid',
          borderColor: scrolled ? 'divider' : 'transparent',
          display: 'flex',
          justifyContent: 'space-between',
          minHeight: 56,
          // Title and close button frame the groups' outer edges; section
          // headings indent to line up with the rows inside them.
          pl: 2,
          position: 'sticky',
          pr: 0.875,
          top: 0,
          transition: `border-color ${duration.fast}`,
          WebkitAppRegion: 'drag',
          zIndex: 1,
        }}
      >
        <Typography
          id="settings-title"
          sx={{
            fontSize: '22px',
            fontWeight: 700,
            letterSpacing: '-0.015em',
            userSelect: 'none',
          }}
          variant="h2"
        >
          Settings
        </Typography>
        <IconButton
          aria-label="Close settings"
          data-testid="settings-close"
          onClick={onClose}
          size="small"
          sx={{ ...mutedIconButtonSx, WebkitAppRegion: 'no-drag' }}
        >
          <CloseIcon sx={{ fontSize: 20 }} />
        </IconButton>
      </Box>

      <Box sx={{ pb: 2, pt: 1.5, px: 2, WebkitAppRegion: 'no-drag' }}>
        <Section title="Library">
          <ButtonRow
            action={libraryPath ? 'Change' : 'Choose'}
            caption={
              libraryPath ? (
                <FolderLink onClick={handleOpenFolder} path={libraryPath} />
              ) : (
                'Where your music files live'
              )
            }
            details="The folder on your computer where your music files live. hihat scans this folder and all its subfolders."
            disabledReason={taskReason}
            label="Music Folder"
            onClick={handleSelectLibraryPath}
            warning={
              libraryPath
                ? 'Changing this replaces your library with the songs in the new folder. Songs found in both keep their play counts and playlists. The rest are removed from hihat. Your music files aren’t touched.'
                : undefined
            }
          />
          <ButtonRow
            action={runningKind === 'import' ? 'Importing…' : 'Add'}
            caption="Copies new music to your library"
            details="Copies songs or folders into your music folder. The originals stay where they are, and duplicates are skipped."
            disabledReason={libraryReason}
            label="Add Songs"
            onClick={handleAddSongs}
          />
          <ButtonRow
            action={runningKind === 'scan' ? 'Scanning…' : 'Rescan'}
            caption="Checks your music folder for changes"
            details="Checks your music folder for new, changed, and removed files."
            disabledReason={libraryReason}
            label="Rescan Library"
            onClick={handleRescanLibrary}
          />
          <ButtonRow
            action={runningKind === 'backup' ? 'Backing Up…' : 'Back Up'}
            caption="Mirrors your library, including removals"
            details="Copies new and changed songs to the folder or drive you pick. Songs you’ve removed from your library move to a .hihat-trash folder there until your next backup."
            disabledReason={libraryReason}
            label="Backup Library"
            onClick={handleBackupLibrary}
          />
        </Section>

        <Section title="Display">
          <SwitchRow
            caption="Easier on the eyes"
            checked={theme === 'dark'}
            label="Dark Theme"
            onChange={handleThemeChange}
            testId="theme-toggle"
          />
          <SwitchRow
            caption="Keeps multi-artist albums in order"
            checked={sortArtistByAlbumArtist}
            label="Sort Artist Column by Album Artist"
            onChange={handleSortArtistByAlbumArtistChange}
            testId="sort-artist-by-album-artist-toggle"
          />
        </Section>

        <Section title="Columns">
          <Box
            sx={{
              columnGap: 1,
              display: 'grid',
              gridTemplateColumns: 'repeat(3, auto)',
              justifyContent: 'space-between',
              // The checkbox glyph has built-in padding; line up its edge.
              ml: '-2px',
              py: 0.5,
            }}
          >
            {COLUMN_OPTIONS.map(({ key, label }) => (
              <FormControlLabel
                key={key}
                control={
                  <Checkbox
                    checked={columns[key]}
                    disableRipple
                    onChange={() => handleColumnVisibilityChange(key)}
                    size="small"
                    sx={{
                      borderRadius: '4px',
                      p: 0,
                      '& .MuiSvgIcon-root': { fontSize: 18 },
                      '&.Mui-focusVisible': focusRing,
                    }}
                  />
                }
                label={label}
                slotProps={{ typography: { sx: { fontSize: '13px' } } }}
                sx={{ gap: 0.75, height: 28, m: 0 }}
              />
            ))}
          </Box>
        </Section>

        <Section title="Advanced">
          <ButtonRow
            action="Reset"
            caption="Clears play counts, playlists, and settings. Your music files are never touched."
            destructive
            disabledReason={taskReason}
            label="Reset Database"
            onClick={handleResetDatabase}
          />
        </Section>
      </Box>

      {/* Music folder change confirmation dialog */}
      <ConfirmationDialog
        cancelText="Cancel"
        confirmButtonColor="error"
        confirmText="Replace Library"
        focusCancel
        message={
          <FolderChangeSummary
            from={libraryPath}
            playlistCount={playlistCount}
            plays={plays}
            to={newLibraryPath}
          />
        }
        onCancel={() => setPathDialogOpen(false)}
        onConfirm={handleConfirmPathChange}
        open={pathDialogOpen}
        title="Change Music Folder"
      />

      {/* Reset database confirmation dialog */}
      <ConfirmationDialog
        cancelText="Cancel"
        confirmButtonColor="error"
        confirmText="Reset Database"
        message="This will clear your play counts, playlists, and settings, and restart hihat with a clean slate. Your music files will not be deleted."
        onCancel={handleCancelReset}
        onConfirm={handleConfirmReset}
        open={resetDialogOpen}
        title="Reset hihat"
      />
    </Box>
  );
}
