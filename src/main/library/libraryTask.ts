/**
 * Library task coordinator
 *
 * Rescans, imports and backups are long-running and touch the music
 * folder, so only one may run at a time. This module owns that lock and
 * the bookkeeping that keeps a task's outcome well defined when the app
 * quits, is force quit or crashes partway through:
 *
 *   - A marker file is written atomically when a task starts and removed
 *     when it finishes (successfully or with an error). If the marker is
 *     still there at the next launch, the previous run was interrupted;
 *     the renderer offers to run it again.
 *   - The latest progress is kept so a reloaded renderer can rehydrate
 *     its progress panel mid-task.
 *   - While a scan or import writes to the database, `tracks:getAll`
 *     serves the track list as it was when the task started, so any
 *     renderer (including one reloaded mid-task, with an empty cache)
 *     sees the library change once, when the task completes.
 *   - A cooperative stop flag lets a graceful quit end the task at its
 *     next checkpoint.
 *
 * Every transition is pushed to the renderer as `library:taskStarted` /
 * `library:taskEnded`, so the UI follows the main process rather than
 * guessing from the IPC call that kicked a task off.
 */

import fs from 'fs';
import path from 'path';
import type { BrowserWindow } from 'electron';
import writeFileAtomic from '../db/atomicWrite';
import { getDatabaseDir } from '../db';
import { sendIpcEvent } from '../ipc/register';
import type { Track } from '../../types/dbTypes';
import type {
  ActiveLibraryTask,
  InterruptedLibraryTask,
  IPCEventPayloads,
  IPCEvents,
  LibraryTaskEnded,
  LibraryTaskProgress,
  LibraryTaskRequest,
  LibraryTaskResult,
} from '../../types/ipc';

const MARKER_FILE = 'library-task.json';

/** Shown when a task is refused because another one holds the lock. */
export const BUSY_MESSAGE =
  'Another library task is running. Try again when it finishes.';

/** Thrown at a checkpoint once a stop has been requested. */
export class LibraryTaskStoppedError extends Error {
  constructor() {
    super('Library task stopped');
    this.name = 'LibraryTaskStoppedError';
  }
}

let mainWindow: BrowserWindow | null = null;
let active: ActiveLibraryTask | null = null;
let interrupted: InterruptedLibraryTask | null = null;
let stopRequested = false;
let settle: (() => void) | null = null;
let settled: Promise<void> = Promise.resolve();
let tracksSnapshot: Track[] | null = null;
let fileEdit: Promise<unknown> | null = null;

function markerPath(): string {
  return path.join(getDatabaseDir(), MARKER_FILE);
}

function removeMarker(): void {
  try {
    if (fs.existsSync(markerPath())) fs.unlinkSync(markerPath());
  } catch (error) {
    console.error('Error removing library task marker:', error);
  }
}

export function setMainWindow(window: BrowserWindow): void {
  mainWindow = window;
}

/** Push a library event (progress, completion) to the main window. */
export function sendLibraryEvent<E extends IPCEvents>(
  channel: E,
  ...payload: IPCEventPayloads[E] extends void ? [] : [IPCEventPayloads[E]]
): void {
  sendIpcEvent(mainWindow, channel, ...payload);
}

/** The task a marker describes, or null if it can't be run again. */
function parseRequest(
  marker: Record<string, unknown> | null,
): LibraryTaskRequest | null {
  switch (marker?.kind) {
    case 'scan':
    case 'import':
      return { kind: marker.kind };
    case 'folderChange':
      return typeof marker.newLibraryPath === 'string'
        ? { kind: 'folderChange', newLibraryPath: marker.newLibraryPath }
        : null;
    case 'backup':
      return typeof marker.backupPath === 'string'
        ? { kind: 'backup', backupPath: marker.backupPath }
        : null;
    default:
      return null;
  }
}

/**
 * Read the marker left by a task that never finished. Call once at
 * launch, before any new task can overwrite it.
 */
export function loadInterruptedTask(): void {
  try {
    if (!fs.existsSync(markerPath())) return;
    const parsed = JSON.parse(fs.readFileSync(markerPath(), 'utf-8'));
    const request = parseRequest(parsed);
    if (request) {
      interrupted = { ...request, startedAt: Number(parsed.startedAt) || 0 };
    } else {
      removeMarker();
    }
  } catch (error) {
    // An unreadable marker still means something was interrupted, but
    // we can't say what. Drop it rather than show a misleading card.
    console.error('Error reading library task marker:', error);
    removeMarker();
  }
}

export function getInterruptedTask(): InterruptedLibraryTask | null {
  return interrupted;
}

export function dismissInterruptedTask(): void {
  interrupted = null;
  if (!active) removeMarker();
}

export function getActiveTask(): ActiveLibraryTask | null {
  return active;
}

/**
 * Take the lock for `request`. Returns false when another task holds it.
 * The caller must pair a successful begin with `endTask`.
 */
function beginTask(request: LibraryTaskRequest): boolean {
  if (active || fileEdit) return false;
  const startedAt = Date.now();
  active = { ...request, startedAt, progress: null };
  stopRequested = false;
  interrupted = null;
  settled = new Promise((resolve) => {
    settle = resolve;
  });
  try {
    writeFileAtomic(
      markerPath(),
      // Everything an interrupted run needs to be run again.
      JSON.stringify({ ...request, startedAt }),
    );
  } catch (error) {
    // The task still runs; we only lose interrupted-run detection.
    console.error('Error writing library task marker:', error);
  }
  sendLibraryEvent('library:taskStarted', active);
  return true;
}

/**
 * Freeze the track list readers see until `releaseTracksSnapshot`.
 * Call before the task's first write.
 */
export function holdTracksSnapshot(tracks: Track[]): void {
  tracksSnapshot = tracks;
}

/**
 * Let readers see the live database again. Call right before announcing
 * completion, so the refresh that announcement triggers reads the
 * finished library.
 */
export function releaseTracksSnapshot(): void {
  tracksSnapshot = null;
}

/** The frozen track list while a scan or import runs, else null. */
export function getTracksSnapshot(): Track[] | null {
  return tracksSnapshot;
}

/** Record the latest progress so a reloaded renderer can rehydrate. */
export function recordProgress(progress: LibraryTaskProgress): void {
  if (active) active.progress = progress;
}

/**
 * Release the lock. A stopped task keeps its marker so the next launch
 * reports it as interrupted; any other outcome clears it.
 */
function endTask(result: LibraryTaskEnded): void {
  if (!active) return;
  if (result.outcome !== 'stopped') removeMarker();
  active = null;
  tracksSnapshot = null;
  sendLibraryEvent('library:taskEnded', result);
  settle?.();
  settle = null;
}

/** Outcome of `runExclusive`: whether it ran, and the value if it did. */
export type ExclusiveResult<T> = { ran: false } | { ran: true; value: T };

/**
 * Run `fn` under the lock; what it resolves to is reported with
 * `library:taskEnded`. Resolves to `{ ran: false }` without running it
 * when another task is in progress. Throwing `LibraryTaskStoppedError`
 * from `fn` ends the task as stopped (marker kept); any other error ends
 * it as failed. Errors are rethrown for the caller to report.
 */
export async function runExclusive<T extends LibraryTaskResult>(
  request: Extract<LibraryTaskRequest, { kind: T['kind'] }>,
  fn: () => Promise<T>,
): Promise<ExclusiveResult<T>> {
  if (!beginTask(request)) return { ran: false };
  const { kind } = request;
  try {
    const value = await fn();
    endTask({ outcome: 'success', ...value });
    return { ran: true, value };
  } catch (error) {
    if (error instanceof LibraryTaskStoppedError) {
      endTask({ outcome: 'stopped', kind });
    } else {
      endTask({
        outcome: 'error',
        kind,
        message: (error as Error)?.message || 'Unknown error',
      });
    }
    throw error;
  }
}

/**
 * Run an edit that rewrites several music files. It's too short to be a
 * task with progress, but it can't overlap one: a backup could copy a
 * half-written file, and a folder change would overwrite the edit.
 */
export async function runFileEdit<T>(fn: () => Promise<T>): Promise<T> {
  if (active || fileEdit) throw new Error(BUSY_MESSAGE);
  const edit = fn();
  fileEdit = edit;
  try {
    return await edit;
  } finally {
    fileEdit = null;
  }
}

export function isFileEditRunning(): boolean {
  return fileEdit !== null;
}

/** Resolves once the running file edit, if any, has finished or failed. */
export async function waitForFileEdit(): Promise<void> {
  await fileEdit?.catch(() => undefined);
}

/** Checkpoint for long loops: throws once a stop has been requested. */
export function throwIfStopRequested(): void {
  if (stopRequested) throw new LibraryTaskStoppedError();
}

export function isStopRequested(): boolean {
  return stopRequested;
}

/**
 * Ask the active task to stop and wait up to `timeoutMs` for it to reach
 * a checkpoint. Resolves either way; callers persist and exit after.
 */
export async function stopActiveTask(timeoutMs: number): Promise<void> {
  if (!active) return;
  stopRequested = true;
  await Promise.race([
    settled,
    new Promise<void>((resolve) => {
      setTimeout(resolve, timeoutMs);
    }),
  ]);
}
