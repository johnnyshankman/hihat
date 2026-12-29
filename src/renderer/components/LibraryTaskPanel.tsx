import { useRef } from 'react';
import {
  Box,
  Button,
  CircularProgress,
  Fade,
  IconButton,
  LinearProgress,
  Paper,
  Typography,
} from '@mui/material';
import BackupRoundedIcon from '@mui/icons-material/BackupRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import LibraryAddRoundedIcon from '@mui/icons-material/LibraryAddRounded';
import RemoveRoundedIcon from '@mui/icons-material/RemoveRounded';
import SyncRoundedIcon from '@mui/icons-material/SyncRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import type { InterruptedLibraryTask, LibraryTaskKind } from '../../types/ipc';
import { useSettings, useTracks } from '../queries';
import useLibraryTaskStore, {
  asFolderScan,
  LibraryTaskView,
} from '../stores/libraryTaskStore';
import { duration, easing } from '../styles/motion';
import visuallyHidden from '../styles/visuallyHidden';
import focusByTestId from '../utils/focusByTestId';
import { formatEta } from '../utils/formatters';
import {
  startBackup,
  startFolderChange,
  startRescan,
} from '../utils/libraryTasks';

// Sits just above the 100px player bar (MainLayout's PlayerWrapper).
const PLAYER_HEIGHT = 100;
const GUTTER = 12;

const COPY: Record<
  LibraryTaskKind,
  { running: string; done: string; failed: string; interrupted: string }
> = {
  scan: {
    running: 'Rescanning library',
    done: 'Rescan complete',
    failed: 'Rescan failed',
    interrupted: "Last rescan didn't finish",
  },
  folderChange: {
    running: 'Changing music folder',
    done: 'Music folder changed',
    failed: "Music folder wasn't changed",
    interrupted: "Music folder change didn't finish",
  },
  import: {
    running: 'Importing songs',
    done: 'Import complete',
    failed: 'Import failed',
    interrupted: "Last import didn't finish",
  },
  backup: {
    running: 'Backing up library',
    done: 'Backup complete',
    failed: 'Backup failed',
    interrupted: "Last backup didn't finish",
  },
};

const KIND_ICONS: Record<LibraryTaskKind, typeof SyncRoundedIcon> = {
  scan: SyncRoundedIcon,
  folderChange: SyncRoundedIcon,
  import: LibraryAddRoundedIcon,
  backup: BackupRoundedIcon,
};

function fileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? filePath;
}

function percent(task: LibraryTaskView): number {
  return task.total > 0 ? (task.processed / task.total) * 100 : 0;
}

function progressLine(task: LibraryTaskView): string {
  if (task.total === 0) return task.status ?? 'Getting ready…';
  const counts = `${task.processed.toLocaleString()} of ${task.total.toLocaleString()} files`;
  const eta =
    task.progressStartedAt > 0
      ? formatEta(
          Date.now() - task.progressStartedAt,
          task.processed,
          task.total,
        )
      : '';
  return eta ? `${counts} · about ${eta} left` : counts;
}

/**
 * What screen readers hear about a task: its start, each quarter and how it
 * ended. The panel itself changes far too often to be read out.
 */
function announcement(
  task: LibraryTaskView | null,
  interrupted: InterruptedLibraryTask | null,
): string {
  if (!task) return interrupted ? COPY[interrupted.kind].interrupted : '';
  const { done, failed, running } = COPY[task.kind];
  if (task.phase === 'running') {
    const quarters = Math.floor(percent(task) / 25);
    return quarters === 0 ? running : `${running}, ${quarters * 25}%`;
  }
  return [task.phase === 'done' ? done : failed, task.message]
    .filter(Boolean)
    .join('. ');
}

function RunningBody({ task }: { task: LibraryTaskView }) {
  const determinate = task.total > 0;
  return (
    <>
      <LinearProgress
        aria-label={COPY[task.kind].running}
        data-testid="library-task-progress"
        sx={{ borderRadius: 2, height: 4, my: 1.25 }}
        value={percent(task)}
        variant={determinate ? 'determinate' : 'indeterminate'}
      />
      <Typography color="text.secondary" variant="body2">
        {progressLine(task)}
      </Typography>
      {task.kind === 'backup' && task.currentFile && (
        <Typography
          color="text.secondary"
          noWrap
          // Caption renders a <span>; inline boxes ignore the ellipsis,
          // so long names would run past the panel edge.
          sx={{ display: 'block', mt: 0.5 }}
          title={task.currentFile}
          variant="caption"
        >
          {fileName(task.currentFile)}
        </Typography>
      )}
    </>
  );
}

/** What to say about an unfinished task, and how to run it again. */
function interruptedCopy(
  interrupted: InterruptedLibraryTask,
  libraryPath: string | undefined,
): { message: string; retryLabel: string; retry?: () => void } {
  switch (interrupted.kind) {
    case 'backup':
      return {
        message:
          'Files already copied are safe in your backup. Run it again to copy the rest.',
        retryLabel: 'Back up again',
        retry: () => startBackup(interrupted.backupPath),
      };
    case 'folderChange':
      return {
        message: `Your library is unchanged. Try again to switch to “${fileName(interrupted.newLibraryPath)}”.`,
        retryLabel: 'Try again',
        retry: () => startFolderChange(interrupted.newLibraryPath),
      };
    case 'scan':
    case 'import':
    default:
      return {
        message:
          'Songs found so far were kept. Rescan to finish updating your library.',
        retryLabel: 'Rescan now',
        retry: libraryPath ? () => startRescan(libraryPath) : undefined,
      };
  }
}

function InterruptedBody({
  interrupted,
}: {
  interrupted: InterruptedLibraryTask;
}) {
  const setInterrupted = useLibraryTaskStore((state) => state.setInterrupted);
  const libraryPath = useSettings().data?.libraryPath;
  const dismiss = () => {
    setInterrupted(null);
    focusByTestId('output-device-toggle');
    window.electron.library.dismissInterruptedTask().catch((error) => {
      console.error('Error dismissing interrupted task:', error);
    });
  };
  const { message, retry, retryLabel } = interruptedCopy(
    interrupted,
    libraryPath,
  );

  return (
    <>
      <Typography color="text.secondary" sx={{ mt: 0.75 }} variant="body2">
        {message}
      </Typography>
      <Box
        sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', mt: 1.5 }}
      >
        <Button
          color="inherit"
          data-testid="library-task-dismiss"
          onClick={dismiss}
          size="small"
          sx={{ color: 'text.secondary' }}
        >
          Dismiss
        </Button>
        {retry && (
          <Button
            data-testid="library-task-retry"
            disableElevation
            onClick={retry}
            size="small"
            variant="contained"
          >
            {retryLabel}
          </Button>
        )}
      </Box>
    </>
  );
}

/**
 * Progress for the running library task, pinned above the player in the
 * bottom-right corner. Replaces the modal dialogs that used to lock the
 * app during rescans, imports and backups. Also reports a task the
 * previous run never finished, with a one-click way to finish it.
 */
export default function LibraryTaskPanel() {
  const task = useLibraryTaskStore((state) => state.task);
  const interrupted = useLibraryTaskStore((state) => state.interrupted);
  const minimized = useLibraryTaskStore((state) => state.minimized);
  const setMinimized = useLibraryTaskStore((state) => state.setMinimized);
  const dismiss = useLibraryTaskStore((state) => state.dismiss);
  const libraryIsEmpty = useTracks().data?.tracks.length === 0;

  // The welcome screen shows the first scan's progress and errors
  // inline; don't repeat them here. The done state still shows here,
  // since the panel is the only place a task's outcome is reported.
  const welcomeShowsTask =
    libraryIsEmpty && !!asFolderScan(task) && task?.phase !== 'done';
  const content = task && !welcomeShowsTask ? task : null;
  const visible = !!content || (!task && !!interrupted);

  // Keep the last content mounted while the panel fades out.
  const lastRendered = useRef<{
    task: LibraryTaskView | null;
    interrupted: InterruptedLibraryTask | null;
  }>({ task: null, interrupted: null });
  if (visible) lastRendered.current = { task: content, interrupted };
  const shown = lastRendered.current;
  const shownTask = shown.task;
  const shownKind = shownTask?.kind ?? shown.interrupted?.kind ?? 'scan';
  const KindIcon = KIND_ICONS[shownKind];
  const copy = COPY[shownKind];

  let title = '';
  let icon = <KindIcon fontSize="small" />;
  if (shownTask?.phase === 'running') {
    title = `${copy.running}…`;
  } else if (shownTask?.phase === 'done') {
    title = copy.done;
    icon = <CheckCircleRoundedIcon color="success" fontSize="small" />;
  } else if (shownTask?.phase === 'error') {
    title = copy.failed;
    icon = <ErrorOutlineRoundedIcon color="error" fontSize="small" />;
  } else if (shown.interrupted) {
    title = copy.interrupted;
    icon = <WarningAmberRoundedIcon color="warning" fontSize="small" />;
  }

  const running = shownTask?.phase === 'running';
  const collapsed = running && minimized;

  return (
    <>
      <div
        data-testid="library-task-status"
        role="status"
        style={visuallyHidden}
      >
        {announcement(task, interrupted)}
      </div>
      <Fade in={visible} timeout={220} unmountOnExit>
        <Paper
          aria-label={title}
          data-phase={shownTask?.phase ?? 'interrupted'}
          data-testid="library-task-panel"
          elevation={8}
          role="group"
          sx={{
            animation: `hihat-task-panel-in ${duration.base} ${easing.out} both`,
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: '10px',
            bottom: PLAYER_HEIGHT + GUTTER,
            position: 'fixed',
            px: 1.75,
            py: collapsed ? 1 : 1.5,
            right: GUTTER,
            WebkitAppRegion: 'no-drag',
            width: collapsed ? 'auto' : 320,
            // Above the Settings drawer (1200) so progress stays in view
            // while it's open; below modals (1300).
            zIndex: 1250,
            // Fade owns opacity (in and out); this only adds the rise.
            '@keyframes hihat-task-panel-in': {
              from: { transform: 'translateY(8px)' },
              to: { transform: 'translateY(0)' },
            },
          }}
        >
          {collapsed && shownTask ? (
            <Box
              aria-label="Show progress"
              component="button"
              data-testid="library-task-expand"
              onClick={() => setMinimized(false)}
              sx={{
                alignItems: 'center',
                background: 'none',
                border: 0,
                color: 'text.primary',
                cursor: 'pointer',
                display: 'flex',
                font: 'inherit',
                gap: 1,
                p: 0,
              }}
            >
              <CircularProgress
                aria-hidden
                size={16}
                thickness={5}
                value={percent(shownTask)}
                variant={shownTask.total > 0 ? 'determinate' : 'indeterminate'}
              />
              <Typography variant="body2">
                {copy.running}
                {shownTask.total > 0
                  ? ` · ${Math.floor(percent(shownTask))}%`
                  : '…'}
              </Typography>
            </Box>
          ) : (
            <>
              <Box sx={{ alignItems: 'center', display: 'flex', gap: 1 }}>
                <Box sx={{ color: 'text.secondary', display: 'flex' }}>
                  {icon}
                </Box>
                <Typography
                  data-testid="library-task-title"
                  sx={{ flex: 1, fontWeight: 600 }}
                  variant="body2"
                >
                  {title}
                </Typography>
                {running && (
                  <IconButton
                    aria-label="Minimize progress"
                    data-testid="library-task-minimize"
                    onClick={() => setMinimized(true)}
                    size="small"
                    sx={{ mr: -0.75 }}
                  >
                    <RemoveRoundedIcon fontSize="small" />
                  </IconButton>
                )}
                {(shownTask?.phase === 'error' ||
                  shownTask?.phase === 'done') && (
                  <IconButton
                    aria-label="Dismiss"
                    data-testid="library-task-close"
                    onClick={() => {
                      dismiss();
                      focusByTestId('output-device-toggle');
                    }}
                    size="small"
                    sx={{ mr: -0.75 }}
                  >
                    <CloseRoundedIcon fontSize="small" />
                  </IconButton>
                )}
              </Box>
              {running && shownTask && <RunningBody task={shownTask} />}
              {(shownTask?.phase === 'done' ||
                shownTask?.phase === 'error') && (
                <Typography
                  color="text.secondary"
                  sx={{ mt: 0.75 }}
                  variant="body2"
                >
                  {shownTask.message}
                </Typography>
              )}
              {!shownTask && shown.interrupted && (
                <InterruptedBody interrupted={shown.interrupted} />
              )}
            </>
          )}
        </Paper>
      </Fade>
    </>
  );
}
