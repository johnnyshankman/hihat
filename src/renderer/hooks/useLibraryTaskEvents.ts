import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../queries/keys';
import useUIStore from '../stores/uiStore';
import useLibraryTaskStore from '../stores/libraryTaskStore';
import useSettingsAndPlaybackStore from '../stores/settingsAndPlaybackStore';
import type {
  BackupSummary,
  DatabaseRecovery,
  LibraryTaskResult,
} from '../../types/ipc';

function plural(count: number, noun: string): string {
  return `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;
}

function backupDoneMessage(b: BackupSummary): string {
  const parts: string[] = [];
  if (b.copied > 0) parts.push(`${b.copied.toLocaleString()} new`);
  if (b.updated > 0) parts.push(`${b.updated.toLocaleString()} updated`);
  if (b.moved > 0) parts.push(`${b.moved.toLocaleString()} moved`);
  if (b.removed > 0) parts.push(`${b.removed.toLocaleString()} removed`);
  let message =
    parts.length > 0
      ? `Your backup is up to date: ${parts.join(', ')}.`
      : 'Your backup was already up to date.';
  if (b.keptExtra > 0) {
    message += ` Kept ${plural(b.keptExtra, 'file')} that aren't in your music folder.`;
  }
  return message;
}

/** How much history followed the library to its new folder. */
function folderChangeMessage({
  tracksAdded: added,
  tracksRemoved: removed,
  tracksKept: kept,
}: Extract<LibraryTaskResult, { kind: 'folderChange' }>): string {
  const parts: string[] = [];
  if (kept > 0) {
    parts.push(
      removed > 0
        ? `${kept.toLocaleString()} of ${plural(kept + removed, 'song')} kept their play counts and playlists.`
        : `${plural(kept, 'song')} kept ${kept === 1 ? 'its' : 'their'} play counts and playlists.`,
    );
  }
  if (removed > 0) {
    parts.push(
      `${plural(removed, 'song')} ${removed === 1 ? "wasn't" : "weren't"} in the new folder.`,
    );
  }
  if (added > 0) parts.push(`${plural(added, 'new song')} added.`);
  return parts.join(' ') || 'No songs found.';
}

function scanMessage(added: number, removed: number): string {
  const parts: string[] = [];
  if (added > 0) parts.push(`${plural(added, 'song')} added`);
  if (removed > 0) parts.push(`${plural(removed, 'song')} removed`);
  return parts.length > 0 ? `${parts.join(', ')}.` : 'No changes.';
}

/** One-line summary for the progress panel's done state. */
function doneMessage(result: LibraryTaskResult): string {
  switch (result.kind) {
    case 'backup':
      return backupDoneMessage(result.backup);
    case 'folderChange':
      return folderChangeMessage(result);
    case 'import':
      return result.tracksAdded > 0
        ? `Added ${plural(result.tracksAdded, 'song')}.`
        : 'No new songs.';
    case 'scan':
    default:
      return scanMessage(result.tracksAdded, result.tracksRemoved);
  }
}

function notifyDatabaseRecovery(recovery: DatabaseRecovery): void {
  const { showNotification } = useUIStore.getState();
  if (recovery.outcome === 'restoredFromBackup') {
    showNotification(
      "hihat couldn't read its library database and restored the copy saved when it last opened. Changes made since then may be missing.",
      'warning',
    );
  } else {
    showNotification(
      `hihat couldn't read its library database and started a fresh one. The unreadable file was kept at ${recovery.corruptCopyPath}.`,
      'error',
    );
  }
}

/**
 * Mirror the main process's library task (rescan, import, backup) into
 * `libraryTaskStore`. Mount once at App level. On mount it also asks the
 * main process for the current state, so a reloaded or crashed-and-
 * reloaded renderer picks a running task back up, and learns about a
 * task the previous run never finished or a database recovery.
 */
export default function useLibraryTaskEvents(): void {
  const qc = useQueryClient();

  useEffect(() => {
    const tasks = useLibraryTaskStore.getState;
    const { showNotification } = useUIStore.getState();

    const unsubscribers = [
      window.electron.library.onTaskStarted((task) => {
        tasks().taskStarted(task);
      }),

      window.electron.library.onScanProgress((data) => {
        tasks().progress({ processed: data.processed, total: data.total });
      }),

      window.electron.backup.onProgress((data) => {
        if (data.phase === 'transferring') {
          tasks().progress({
            processed: data.currentTransfer ?? 0,
            total: data.total ?? 0,
            currentFile: data.currentFile || undefined,
            status: data.status,
          });
        } else {
          tasks().progress({ processed: 0, total: 0, status: data.status });
        }
      }),

      window.electron.library.onTaskEnded(async (result) => {
        // Before any await: the scan call's own failure reply lands right
        // after this event, and stays quiet once the panel shows the error.
        tasks().taskEnded(
          result,
          result.outcome === 'success' ? doneMessage(result) : undefined,
        );
        // A scan or import that failed partway never sent scanComplete,
        // but it may have added songs before failing. Catch the library
        // up once, the same way completion does.
        if (result.kind !== 'backup' && result.outcome === 'error') {
          await Promise.all([
            qc.invalidateQueries({ queryKey: queryKeys.tracks }),
            qc.invalidateQueries({ queryKey: queryKeys.playlists }),
          ]);
          useSettingsAndPlaybackStore.getState().reconcileWithLibrary();
        }
      }),

      window.electron.backup.onError((message) => {
        // A backup that started and failed is shown in the panel; this
        // only covers one refused before it began.
        if (tasks().task?.phase === 'error') return;
        showNotification(`Backup failed: ${message}`, 'error');
      }),
    ];

    window.electron.library
      .getTaskState()
      .then((state) => {
        if (state.active) tasks().taskStarted(state.active);
        tasks().setInterrupted(state.interrupted);
        if (state.databaseRecovery) {
          notifyDatabaseRecovery(state.databaseRecovery);
        }
        return undefined;
      })
      .catch((error: unknown) => {
        console.error('Error reading library task state:', error);
      });

    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [qc]);
}
