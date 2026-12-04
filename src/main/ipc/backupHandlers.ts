/**
 * Backup Handlers
 *
 * Keeps a backup folder an exact copy of the music folder. Lives in its
 * own file (separate from `handlers.ts`) because the IPC shape is
 * different:
 *   - registers via `ipcMain.on('menu-backup-library', …)`, not
 *     `ipcMain.handle`
 *   - streams progress to the renderer via `event.reply()` repeatedly
 *     (planning → transferring), then reports the outcome through the
 *     library task's `library:taskEnded`
 *
 * Phases:
 *   1. List both folders and compare them (`backupPlan.ts`): new,
 *      changed, moved, removed and unchanged files.
 *   2. Safety checks, which may stop the run or ask first:
 *      - the backup and music folders can't contain each other
 *      - the music folder must be readable and not look disconnected
 *        (far fewer songs on disk than the library expects)
 *      - a folder without hihat's marker file is never cleaned up
 *        without asking, since it may hold someone's other files. If
 *        the user keeps them, the marker records that, so later runs
 *        still trust file times but ask again before removing anything
 *      - an unusually large number of removals asks first
 *   3. Apply the plan (`backupSync.ts`). Moves are renames, removed and
 *      replaced files go to `.hihat-trash` in the backup rather than
 *      being deleted, and removals run only after every copy succeeded.
 *
 * Anything else that needs the same long-running, progress-streaming
 * shape belongs in its own similar file/module — not in `handlers.ts`.
 */

import path from 'path';
import { promises as fsp } from 'fs';
import { BrowserWindow, dialog, type IpcMainEvent } from 'electron';
import * as db from '../db';
import {
  BUSY_MESSAGE,
  LibraryTaskStoppedError,
  recordProgress,
  runExclusive,
  throwIfStopRequested,
} from '../library/libraryTask';
import { computeBackupPlan } from '../library/backupPlan';
import {
  applyBackupPlan,
  confirmMoves,
  ignoresCase,
  listFiles,
  MARKER_NAME,
  planStepCount,
  readMarker,
  removeLeftoverPartials,
  TRASH_DIR,
  writeMarker,
} from '../library/backupSync';
import { SUPPORTED_EXTENSIONS } from '../library/scanner';
import type { BackupSummary } from '../../types/ipc';

const PLANNING_EMIT_EVERY_N_FILES = 250;
const TRANSFER_EMIT_INTERVAL_MS = 250;

/** Below this share of the library's songs on disk, assume a missing drive. */
const MIN_SONGS_ON_DISK_RATIO = 0.5;

/** Removals above either limit ask before running. */
const LARGE_REMOVAL_COUNT = 500;
const LARGE_REMOVAL_RATIO = 0.1;
const LARGE_REMOVAL_MIN = 5;

// E2E only: wait before each copy so a spec can act mid-backup. Read per
// file so a spec can slow down just the backup it's observing.
const holdForTests = async (): Promise<void> => {
  if (process.env.TEST_MODE !== 'true') return;
  const ms = Number(process.env.TEST_SCAN_BATCH_DELAY_MS) || 0;
  if (ms <= 0) return;
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
};

/** Thrown when the user cancels at a prompt; nothing has been changed. */
class BackupCancelledError extends Error {
  constructor() {
    super('Backup cancelled. Nothing in your backup was changed.');
    this.name = 'BackupCancelledError';
  }
}

const isInside = (child: string, parent: string) =>
  child === parent || child.startsWith(parent + path.sep);

const plural = (count: number, noun: string) =>
  `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;

/**
 * Ask a question about the backup. Returns the index of the button
 * clicked; index 0 is always Cancel and the default.
 */
async function ask(
  event: IpcMainEvent,
  message: string,
  detail: string,
  buttons: string[],
): Promise<number> {
  const window = BrowserWindow.fromWebContents(event.sender);
  const options = {
    type: 'warning' as const,
    buttons,
    defaultId: 0,
    cancelId: 0,
    message,
    detail,
  };
  const { response } = window
    ? await dialog.showMessageBox(window, options)
    : await dialog.showMessageBox(options);
  return response;
}

/**
 * Plan and apply the backup. Resolves with what changed once the backup
 * matches the library; rejects with a user-facing message otherwise.
 */
const runBackup = async (
  requestedBackupPath: string,
  event: IpcMainEvent,
): Promise<BackupSummary> => {
  const { libraryPath: settingsLibraryPath } = db.getSettings();
  if (!settingsLibraryPath) {
    throw new Error('Library path is not set');
  }

  let libraryPath: string;
  let backupPath: string;
  try {
    libraryPath = await fsp.realpath(settingsLibraryPath);
  } catch {
    throw new Error(
      `Your music folder (${settingsLibraryPath}) can't be found. If it's on a drive, connect it and try again.`,
    );
  }
  try {
    backupPath = await fsp.realpath(requestedBackupPath);
  } catch {
    throw new Error(
      `The backup folder (${requestedBackupPath}) can't be found. If it's on a drive or card, connect it and try again.`,
    );
  }
  if (isInside(backupPath, libraryPath) || isInside(libraryPath, backupPath)) {
    throw new Error(
      'The backup folder and your music folder can’t be inside one another. Choose a different backup folder.',
    );
  }

  const reportPlanning = (status: string) => {
    recordProgress({ processed: 0, total: 0, status });
    event.reply('backup-library-progress', { phase: 'planning', status });
  };

  // Phase 1: list and compare.
  reportPlanning('Checking files...');
  let listed = 0;
  const onListed = () => {
    listed += 1;
    if (listed % PLANNING_EMIT_EVERY_N_FILES === 0) {
      reportPlanning(`Checking ${listed.toLocaleString()} files...`);
    }
  };
  const [library, backup] = await Promise.all([
    listFiles(libraryPath, { onListed }),
    listFiles(backupPath, { skipTopLevel: [MARKER_NAME, TRASH_DIR], onListed }),
  ]);
  throwIfStopRequested();

  // Phase 2: safety checks.
  const songsOnDisk = library.files.filter((f) =>
    SUPPORTED_EXTENSIONS.includes(path.extname(f.relPath).toLowerCase()),
  ).length;
  // Normalized both sides, so a trailing slash or a different Unicode
  // spelling in the setting can't make the count 0 and skip this check.
  const comparable = (p: string) => path.resolve(p).normalize('NFC');
  const libraryRoot = comparable(settingsLibraryPath);
  const songsInLibrary = db
    .getAllTracks()
    .filter((t) => isInside(comparable(t.filePath), libraryRoot)).length;
  if (
    (library.files.length === 0 && backup.files.length > 0) ||
    songsOnDisk < songsInLibrary * MIN_SONGS_ON_DISK_RATIO
  ) {
    throw new Error(
      `Only ${plural(songsOnDisk, 'song')} of the ${songsInLibrary.toLocaleString()} in your library were found in your music folder. If it's on a drive, connect it and try again. Your backup wasn't changed.`,
    );
  }

  const marker = await readMarker(backupPath);
  const plan = await confirmMoves(
    computeBackupPlan(library.files, backup.files, {
      adopt: !marker,
      foldCase: await ignoresCase(backupPath),
    }),
    libraryPath,
    backupPath,
  );
  const removals = plan.remove.length;
  let applyRemovals = true;
  let keepExtraFiles = marker?.keepExtraFiles ?? false;

  if (
    removals > 0 &&
    ((!marker && backup.files.length > 0) || marker?.keepExtraFiles)
  ) {
    // A folder hihat hasn't kept in sync before, or one where the user
    // kept extra files: it may hold files that were never part of the
    // library. Never clean it up unasked.
    const choice = await ask(
      event,
      `This folder has ${plural(removals, 'file')} that aren't in your music folder.`,
      `hihat can make this folder an exact copy of your music folder. The extra files would be moved to a "${TRASH_DIR}" folder inside it, which is emptied after your next backup. Or keep them, and hihat will only add and update files.`,
      ['Cancel', 'Keep Extra Files', 'Make Exact Copy'],
    );
    if (choice === 0) throw new BackupCancelledError();
    applyRemovals = choice === 2;
    keepExtraFiles = choice === 1;
  } else if (
    marker &&
    (removals >= LARGE_REMOVAL_COUNT ||
      (removals >= LARGE_REMOVAL_MIN &&
        removals > backup.files.length * LARGE_REMOVAL_RATIO))
  ) {
    const choice = await ask(
      event,
      `${plural(removals, 'file')} in your backup ${removals === 1 ? 'is' : 'are'} no longer in your music folder.`,
      `That's more than usual. If part of your music folder is on a drive that isn't connected, cancel and try again once it is. Removed files are moved to a "${TRASH_DIR}" folder in your backup and kept until your next backup.`,
      ['Cancel', 'Keep Them', 'Remove Them'],
    );
    if (choice === 0) throw new BackupCancelledError();
    if (choice === 1) applyRemovals = false;
  }
  throwIfStopRequested();

  const total = planStepCount(plan, applyRemovals);
  if (total > 0) {
    reportPlanning(`Found ${plural(total, 'change')} to back up`);
  }

  // Phase 3: apply.
  await removeLeftoverPartials(backupPath, backup.partials);
  let lastEmit = 0;
  await applyBackupPlan(plan, libraryPath, backupPath, backup.dirs, {
    applyRemovals,
    checkpoint: throwIfStopRequested,
    holdForTests,
    onStep: (done, stepTotal, currentFile) => {
      const now = Date.now();
      if (
        done !== 1 &&
        done !== stepTotal &&
        now - lastEmit < TRANSFER_EMIT_INTERVAL_MS
      ) {
        return;
      }
      lastEmit = now;
      recordProgress({ processed: done, total: stepTotal, currentFile });
      event.reply('backup-library-progress', {
        phase: 'transferring',
        progress: Math.round((done / stepTotal) * 100),
        currentFile,
        currentTransfer: done,
        total: stepTotal,
        remaining: stepTotal - done,
        status: `Backing up: ${path.basename(currentFile)}`,
      });
    },
  });

  await writeMarker(backupPath, { keepExtraFiles });

  return {
    copied: plan.copy.length,
    updated: plan.update.length,
    moved: plan.move.length,
    removed: applyRemovals ? removals : 0,
    keptExtra: applyRemovals ? 0 : removals,
  };
};

/**
 * Back up the user's library to the specified folder. Runs as the single
 * active library task; refuses to start when another task holds the lock.
 *
 * @param backupPath - Folder to keep as a copy of the library
 * @param event - IPC event to reply with progress or errors
 */
const backupLibrary = async (backupPath: string, event: IpcMainEvent) => {
  try {
    const result = await runExclusive(
      'backup',
      () => runBackup(backupPath, event),
      {
        details: { backupPath },
        describe: (backupSummary) => ({ backup: backupSummary }),
      },
    );
    if (!result.ran) event.reply('backup-library-error', BUSY_MESSAGE);
  } catch (error: unknown) {
    // A stopped backup keeps its marker so the next launch offers to
    // finish it; there's nothing to report now.
    if (error instanceof LibraryTaskStoppedError) return;
    if (!(error instanceof BackupCancelledError)) {
      console.error('Error in backupLibrary:', error);
    }
    event.reply(
      'backup-library-error',
      (error as Error).message || 'Unknown error occurred during backup',
    );
  }
};

export default backupLibrary;
