/**
 * Backup sync: list the library and the backup, then apply a
 * `BackupPlan` (see `backupPlan.ts`) so the backup becomes an exact copy.
 *
 * Safety rules, in the order they matter:
 *   - Listing fails closed. If any folder can't be read, the run stops
 *     before changing anything, so a half-read library can never look
 *     like a library with songs missing.
 *   - Copies write `<name>.hihat-partial` and rename when complete, so a
 *     stopped run never leaves a truncated file under a real name.
 *   - Nothing is deleted. Files leaving the backup (removed from the
 *     library, or replaced by a newer version) are moved to
 *     `.hihat-trash/<run>/` inside the backup, and only the previous
 *     run's trash is emptied, at the end of a successful run.
 *   - Removals run last, after every copy succeeded.
 */

/* eslint-disable no-await-in-loop, no-restricted-syntax -- backup steps run one at a time on purpose: their order is what keeps the backup safe */

import path from 'path';
import { promises as fsp } from 'fs';
import {
  BackupPlan,
  FileEntry,
  isIgnoredName,
  normalizeKey,
} from './backupPlan';

/** Marks a folder as a hihat backup, which hihat may keep in sync. */
export const MARKER_NAME = '.hihat-backup';
/** Inside the backup: files that left it, kept until the next run. */
export const TRASH_DIR = '.hihat-trash';
const PARTIAL_SUFFIX = '.hihat-partial';
const RECASE_SUFFIX = '.hihat-recase';

/**
 * Folders the OS keeps at the root of a drive or card. Never part of a
 * library or a backup, and usually unreadable (`.Trashes`), so listing
 * them would stop a backup to a card's root.
 */
const SYSTEM_TOP_LEVEL_NAMES = [
  '.Trashes',
  '.Spotlight-V100',
  '.fseventsd',
  '.TemporaryItems',
  '.DocumentRevisions-V100',
  '.apdisk',
  'System Volume Information',
  '$RECYCLE.BIN',
];

const isNotFound = (error: unknown) =>
  (error as { code?: string } | null)?.code === 'ENOENT';

export interface Listing {
  files: FileEntry[];
  /** Every folder below the root, relative, as the filesystem spells it. */
  dirs: string[];
  /** Unfinished copies left by a run that was killed mid-file. */
  partials: string[];
}

/**
 * Every regular file below `root`, sorted by path. Symlinks and other
 * special files are skipped, as are `isIgnoredName` files and, at the
 * top level only, drive system folders and `skipTopLevel` names.
 * `onListed` fires after each file is found. Throws if any folder or
 * file can't be read; one deleted while listing is simply left out.
 */
export async function listFiles(
  root: string,
  {
    skipTopLevel = [],
    onListed,
  }: { skipTopLevel?: string[]; onListed?: (count: number) => void } = {},
): Promise<Listing> {
  const listing: Listing = { files: [], dirs: [], partials: [] };

  const skip = new Set([...SYSTEM_TOP_LEVEL_NAMES, ...skipTopLevel]);
  const walk = async (relDir: string): Promise<void> => {
    let names: string[];
    try {
      names = await fsp.readdir(path.join(root, relDir));
    } catch (error) {
      if (relDir !== '' && isNotFound(error)) return;
      throw error;
    }
    await Promise.all(
      names.map(async (name) => {
        if (relDir === '' && skip.has(name)) return;
        const relPath = relDir ? path.join(relDir, name) : name;
        if (name.endsWith(PARTIAL_SUFFIX)) listing.partials.push(relPath);
        if (isIgnoredName(name)) return;
        // lstat, not the readdir file type: some card filesystems don't
        // report one, and symlinks must not be followed.
        let stat;
        try {
          stat = await fsp.lstat(path.join(root, relPath));
        } catch (error) {
          if (isNotFound(error)) return;
          throw error;
        }
        if (stat.isDirectory()) {
          listing.dirs.push(relPath);
          await walk(relPath);
        } else if (stat.isFile()) {
          listing.files.push({
            relPath,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
          });
          onListed?.(listing.files.length);
        }
      }),
    );
  };

  await walk('');
  // Paths in one listing are unique, so a strict order needs no tie case.
  const byPath = (a: string, b: string) => (a < b ? -1 : 1);
  listing.files.sort((a, b) => byPath(a.relPath, b.relPath));
  listing.dirs.sort(byPath);
  return listing;
}

/**
 * True when the folder's drive treats "a" and "A" as the same name (the
 * macOS default, and exFAT/FAT cards). Checked with a short-lived probe
 * file, since it depends on the drive, not on the Mac.
 */
export async function ignoresCase(dir: string): Promise<boolean> {
  const name = `.hihat-case-probe-${process.pid}-${Date.now()}`;
  const probe = path.join(dir, name);
  await fsp.writeFile(probe, '');
  try {
    await fsp.lstat(path.join(dir, name.toUpperCase()));
    return true;
  } catch {
    return false;
  } finally {
    await fsp.unlink(probe).catch(() => undefined);
  }
}

/** Delete unfinished copies a killed run left behind. Only ever hihat's own temp files. */
export async function removeLeftoverPartials(
  root: string,
  partials: string[],
): Promise<void> {
  await Promise.all(
    partials
      .filter((rel) => rel.endsWith(PARTIAL_SUFFIX))
      .map((rel) => fsp.unlink(path.join(root, rel)).catch(() => undefined)),
  );
}

export interface BackupMarker {
  /**
   * The user chose to keep files that aren't in the library. hihat still
   * keeps the rest in sync (it trusts the times it set), but asks again
   * before removing anything.
   */
  keepExtraFiles: boolean;
}

/** The folder's marker, or null when hihat hasn't kept it in sync before. */
export async function readMarker(
  backupPath: string,
): Promise<BackupMarker | null> {
  let text: string;
  try {
    text = await fsp.readFile(path.join(backupPath, MARKER_NAME), 'utf8');
  } catch {
    return null;
  }
  try {
    return { keepExtraFiles: JSON.parse(text).keepExtraFiles === true };
  } catch {
    // Unreadable marker: still hihat's folder, but ask before removing.
    return { keepExtraFiles: true };
  }
}

export async function writeMarker(
  backupPath: string,
  marker: BackupMarker,
): Promise<void> {
  await fsp.writeFile(
    path.join(backupPath, MARKER_NAME),
    `${JSON.stringify(
      {
        note: 'This folder is a hihat library backup. Each backup makes it an exact copy of your music folder.',
        version: 1,
        keepExtraFiles: marker.keepExtraFiles,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`,
  );
}

/**
 * Map library-relative paths to backup paths, reusing the backup's own
 * spelling of any folder that already exists there. Without this, a new
 * song in "Beyoncé/" would create a second, differently-encoded
 * "Beyoncé/" folder on a card that stored the first one decomposed.
 */
function createPathResolver(backupDirs: string[]) {
  const dirByKey = new Map<string, string>();
  backupDirs.forEach((dir) => dirByKey.set(normalizeKey(dir), dir));

  return (libraryRelPath: string): string => {
    const parts = libraryRelPath.split(path.sep);
    const fileName = parts.pop() as string;
    let resolved = '';
    parts.forEach((part) => {
      const candidate = resolved ? path.join(resolved, part) : part;
      const key = normalizeKey(candidate);
      const existing = dirByKey.get(key);
      resolved = existing ?? candidate;
      if (!existing) dirByKey.set(key, candidate);
    });
    return resolved ? path.join(resolved, fileName) : fileName;
  };
}

const SAMPLE_BYTES = 64 * 1024;

/**
 * The first, middle and last 64 KB of a file (the whole file when it's
 * smaller than that). Enough to tell apart two different songs that
 * happen to share a size and time, without reading either in full.
 */
async function readSamples(
  file: string,
  size: number,
): Promise<Buffer[] | null> {
  const handle = await fsp.open(file, 'r');
  try {
    const offsets =
      size <= SAMPLE_BYTES * 3
        ? [0]
        : [0, Math.floor(size / 2 - SAMPLE_BYTES / 2), size - SAMPLE_BYTES];
    const length = size <= SAMPLE_BYTES * 3 ? size : SAMPLE_BYTES;
    const samples = await Promise.all(
      offsets.map(async (position) => {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, position);
        return bytesRead === length ? buffer : null;
      }),
    );
    // A short read means the file shrank since it was listed.
    return samples.every(Boolean) ? (samples as Buffer[]) : null;
  } finally {
    await handle.close();
  }
}

/**
 * Keep only the moves whose two files really hold the same content.
 * Every other nominated pair goes back to copy + remove, which is always
 * correct. Run this before `applyBackupPlan`.
 */
export async function confirmMoves(
  plan: BackupPlan,
  libraryPath: string,
  backupPath: string,
): Promise<BackupPlan> {
  const confirmed: BackupPlan['move'] = [];
  const rejected: BackupPlan['move'] = [];
  for (const move of plan.move) {
    const [a, b] = await Promise.all([
      readSamples(path.join(libraryPath, move.to.relPath), move.to.size),
      readSamples(path.join(backupPath, move.from.relPath), move.from.size),
    ]);
    const same =
      a !== null &&
      b !== null &&
      a.length === b.length &&
      a.every((sample, i) => sample.equals(b[i]));
    (same ? confirmed : rejected).push(move);
  }
  return {
    ...plan,
    move: confirmed,
    copy: [...plan.copy, ...rejected.map((m) => m.to)],
    remove: [...plan.remove, ...rejected.map((m) => m.from)],
  };
}

export interface ApplyOptions {
  /** Move `plan.remove` files to the trash. False keeps them in place. */
  applyRemovals: boolean;
  /** Called before each step; throw to stop (e.g. a quit). */
  checkpoint: () => void;
  /** Called after each step completes. */
  onStep: (done: number, total: number, currentFile: string) => void;
  /** E2E only: wait before each copy so a spec can act mid-backup. */
  holdForTests?: () => Promise<void>;
}

/** Number of steps `applyBackupPlan` reports progress over. */
export function planStepCount(plan: BackupPlan, applyRemovals: boolean) {
  return (
    plan.move.length +
    plan.copy.length +
    plan.update.length +
    plan.touch.length +
    (applyRemovals ? plan.remove.length : 0)
  );
}

/**
 * `rename` silently replaces an existing file. Moves and new copies only
 * ever target paths the plan found empty, so anything there now means
 * the backup changed under us: stop rather than overwrite it.
 */
async function assertAbsent(target: string): Promise<void> {
  const exists = await fsp
    .lstat(target)
    .then(() => true)
    .catch(() => false);
  if (exists) {
    throw new Error(
      `Backup stopped: ${target} appeared while backing up. Nothing was overwritten.`,
    );
  }
}

/** True when `dir` holds nothing but ignorable files like `.DS_Store`. */
async function isEffectivelyEmpty(dir: string): Promise<boolean> {
  const names = await fsp.readdir(dir);
  return names.every(isIgnoredName);
}

export async function applyBackupPlan(
  plan: BackupPlan,
  libraryPath: string,
  backupPath: string,
  backupDirs: string[],
  options: ApplyOptions,
): Promise<void> {
  const { applyRemovals, checkpoint, onStep, holdForTests } = options;
  const total = planStepCount(plan, applyRemovals);
  let done = 0;
  const step = (file: string) => {
    done += 1;
    onStep(done, total, file);
  };

  const resolveTarget = createPathResolver(backupDirs);
  const inBackup = (rel: string) => path.join(backupPath, rel);
  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const trashRoot = path.join(backupPath, TRASH_DIR, runId);
  // Folders that may be left empty once files move out of them.
  const vacated = new Set<string>();

  const toTrash = async (backupRelPath: string) => {
    const target = path.join(trashRoot, backupRelPath);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await assertAbsent(target);
    await fsp.rename(inBackup(backupRelPath), target);
    vacated.add(path.dirname(backupRelPath));
  };

  const copyIn = async (source: FileEntry, targetAbs: string) => {
    const partial = `${targetAbs}${PARTIAL_SUFFIX}`;
    await fsp.mkdir(path.dirname(targetAbs), { recursive: true });
    try {
      await fsp.copyFile(path.join(libraryPath, source.relPath), partial);
      // Match the library's time so the next run sees it as unchanged.
      const time = new Date(source.mtimeMs);
      await fsp.utimes(partial, time, time);
    } catch (error) {
      await fsp.unlink(partial).catch(() => undefined);
      throw error;
    }
    return partial;
  };

  // 0. Case-only renames, shallowest first, through a temporary name
  // (renaming "a" to "A" directly is a no-op on some drives). Paths in
  // the rest of the plan may still use the old case; the drive ignores
  // case, so they resolve either way.
  for (const { from, to } of plan.recase) {
    checkpoint();
    const temp = inBackup(`${from}${RECASE_SUFFIX}`);
    await assertAbsent(temp);
    await fsp.rename(inBackup(from), temp);
    await fsp.rename(temp, inBackup(to));
  }

  // 1. Moves: rename within the backup, no copying.
  for (const { from: fromEntry, to: toEntry } of plan.move) {
    const from = fromEntry.relPath;
    const to = toEntry.relPath;
    checkpoint();
    const target = inBackup(resolveTarget(to));
    await assertAbsent(target);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.rename(inBackup(from), target);
    vacated.add(path.dirname(from));
    step(to);
  }

  // 2. New files.
  for (const source of plan.copy) {
    checkpoint();
    await holdForTests?.();
    checkpoint();
    const target = inBackup(resolveTarget(source.relPath));
    const partial = await copyIn(source, target);
    await assertAbsent(target);
    await fsp.rename(partial, target);
    step(source.relPath);
  }

  // 3. Changed files: the new version is complete before the old one
  // moves to the trash, so the backup always has one whole copy.
  for (const { source, backupRelPath } of plan.update) {
    checkpoint();
    await holdForTests?.();
    checkpoint();
    const target = inBackup(backupRelPath);
    const partial = await copyIn(source, target);
    await toTrash(backupRelPath);
    await assertAbsent(target);
    await fsp.rename(partial, target);
    step(source.relPath);
  }

  // 4. Same file, only the time is off (adopting an older backup).
  for (const { source, backupRelPath } of plan.touch) {
    checkpoint();
    const time = new Date(source.mtimeMs);
    await fsp.utimes(inBackup(backupRelPath), time, time);
    step(source.relPath);
  }

  // 5. Removals, last.
  if (applyRemovals) {
    for (const entry of plan.remove) {
      checkpoint();
      await toTrash(entry.relPath);
      step(entry.relPath);
    }
  }

  // Remove folders the moves and removals emptied, deepest first. Only
  // ones holding nothing but ignorable files, and never the root.
  const candidates = new Set<string>();
  vacated.forEach((dir) => {
    let current = dir;
    while (current && current !== '.') {
      candidates.add(current);
      current = path.dirname(current);
    }
  });
  const deepestFirst = [...candidates].sort(
    (a, b) => b.split(path.sep).length - a.split(path.sep).length,
  );
  for (const rel of deepestFirst) {
    const abs = inBackup(rel);
    const empty = await isEffectivelyEmpty(abs).catch(() => false);
    if (empty) {
      await fsp.rm(abs, { recursive: true });
    }
  }

  // Empty the previous runs' trash; this run's stays until the next one.
  const trashDir = path.join(backupPath, TRASH_DIR);
  const runs = await fsp.readdir(trashDir).catch(() => [] as string[]);
  for (const run of runs) {
    if (run !== runId) {
      await fsp.rm(path.join(trashDir, run), { recursive: true, force: true });
    }
  }
  if (await isEffectivelyEmpty(trashDir).catch(() => false)) {
    await fsp.rm(trashDir, { recursive: true, force: true });
  }
}
