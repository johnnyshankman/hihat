/**
 * Backup planning: decide what a backup run has to do by comparing two
 * file listings. Pure (no disk access) so every rule is unit-testable;
 * `backupSync.ts` does the walking and applies the plan.
 *
 * Files are matched by their path relative to the library/backup root,
 * normalized to Unicode NFC. macOS hands back decomposed names (NFD) for
 * some volumes and composed names (NFC) for others, so "Beyoncé" on the
 * Mac and "Beyoncé" on an exFAT card can be the same file spelled with
 * different bytes. Comparing raw names would delete and recopy every
 * accented file on every run.
 *
 * On a backup drive that ignores case (the macOS default, and exFAT
 * cards), names are also compared case-insensitively. Otherwise renaming
 * "the beatles" to "The Beatles" would look like a move onto a path the
 * drive says is already taken. Such case-only renames are applied to the
 * backup as renames of their own (`recase`).
 */

import path from 'path';

export interface FileEntry {
  /** Path relative to the root, exactly as the filesystem spells it. */
  relPath: string;
  size: number;
  /** Modification time, milliseconds since the epoch. */
  mtimeMs: number;
}

export interface BackupMove {
  /** Existing backup file (backup spelling). */
  from: FileEntry;
  /** Library file it matches; the backup copy is renamed to this path. */
  to: FileEntry;
}

/** A file or folder in the backup whose name differs only in case. */
export interface BackupRecase {
  /** Current backup path; any parent folders already recased. */
  from: string;
  /** Same path with the library's capitalization of its last part. */
  to: string;
}

export interface BackupPlan {
  /** Case-only renames, shallowest first. Applied before anything else. */
  recase: BackupRecase[];
  /** In the library, not in the backup. Library spelling. */
  copy: FileEntry[];
  /** In both, but the library file changed. Backup spelling after `recase`. */
  update: { source: FileEntry; backupRelPath: string }[];
  /**
   * Disappeared from one path and appeared at another: rename instead of
   * recopying. Size and time only nominate a pair; `confirmMoves` in
   * backupSync.ts must check contents before any is applied.
   */
  move: BackupMove[];
  /** In both and the same size, but only the modification time differs (adopting an older backup). */
  touch: { source: FileEntry; backupRelPath: string }[];
  /** In the backup, not in the library. Backup spelling. */
  remove: FileEntry[];
  unchanged: number;
}

/**
 * Modification times within this many ms count as equal. FAT-formatted
 * cards store times to the nearest 2 seconds.
 */
export const MTIME_TOLERANCE_MS = 2000;

const HOUR_MS = 60 * 60 * 1000;

/** Names that are never copied, compared, or removed. */
export function isIgnoredName(name: string): boolean {
  return (
    name === '.DS_Store' ||
    name.startsWith('._') ||
    name.startsWith('.hihat-case-probe-') ||
    name.endsWith('.hihat-partial')
  );
}

export const normalizeKey = (relPath: string, foldCase = false): string => {
  const nfc = relPath.normalize('NFC');
  return foldCase ? nfc.toLowerCase() : nfc;
};

/**
 * The backup path `backupRelPath` will have once its case matches the
 * library's `libraryRelPath` (the two are equal ignoring case and Unicode
 * form). Records each part that needs renaming in `recase`. A part that
 * differs only in Unicode form keeps the backup's spelling.
 */
function respell(
  backupRelPath: string,
  libraryRelPath: string,
  recase: Map<string, string>,
): string {
  const backupParts = backupRelPath.split(path.sep);
  const libraryParts = libraryRelPath.split(path.sep);
  const done: string[] = [];
  backupParts.forEach((part, i) => {
    const wanted =
      part.normalize('NFC') === libraryParts[i].normalize('NFC')
        ? part
        : libraryParts[i];
    if (wanted !== part) {
      const from = path.join(...done, part);
      if (!recase.has(from)) recase.set(from, path.join(...done, wanted));
    }
    done.push(wanted);
  });
  return path.join(...done);
}

/**
 * True when two modification times describe the same file. FAT32 stores
 * local time, so a card written before a daylight-saving change reads
 * back exactly one hour off; that alone shouldn't recopy the library.
 */
export function sameMtime(a: number, b: number): boolean {
  const diff = Math.abs(a - b);
  return (
    diff <= MTIME_TOLERANCE_MS || Math.abs(diff - HOUR_MS) <= MTIME_TOLERANCE_MS
  );
}

/** Bucket by size and 2-second time, to nominate move candidates. */
const moveKey = (entry: FileEntry) =>
  `${entry.size}:${Math.round(entry.mtimeMs / MTIME_TOLERANCE_MS)}`;

/**
 * @param adopt - The backup wasn't made by this planner (no marker), so
 *   modification times can't be trusted: same path and size counts as
 *   the same file, and only its time is corrected.
 * @param foldCase - The backup drive ignores case, so names that differ
 *   only in case are the same file. Throws if two library files would
 *   collide that way, since the drive can't hold both.
 */
export function computeBackupPlan(
  source: FileEntry[],
  backup: FileEntry[],
  { adopt, foldCase = false }: { adopt: boolean; foldCase?: boolean },
): BackupPlan {
  const keyOf = (entry: FileEntry) => normalizeKey(entry.relPath, foldCase);
  const backupByKey = new Map<string, FileEntry>();
  backup.forEach((entry) => backupByKey.set(keyOf(entry), entry));

  if (foldCase) {
    const sourceByKey = new Map<string, FileEntry>();
    source.forEach((entry) => {
      const clash = sourceByKey.get(keyOf(entry));
      if (clash) {
        throw new Error(
          `"${clash.relPath}" and "${entry.relPath}" in your music folder differ only in capitalization, and the backup drive treats them as the same name. Rename one and try again.`,
        );
      }
      sourceByKey.set(keyOf(entry), entry);
    });
  }

  const recase = new Map<string, string>();
  const plan: BackupPlan = {
    recase: [],
    copy: [],
    update: [],
    move: [],
    touch: [],
    remove: [],
    unchanged: 0,
  };
  const seen = new Set<string>();

  source.forEach((entry) => {
    const key = keyOf(entry);
    seen.add(key);
    const existing = backupByKey.get(key);
    if (!existing) {
      plan.copy.push(entry);
      return;
    }
    const backupRelPath = foldCase
      ? respell(existing.relPath, entry.relPath, recase)
      : existing.relPath;
    if (existing.size !== entry.size) {
      plan.update.push({ source: entry, backupRelPath });
    } else if (sameMtime(existing.mtimeMs, entry.mtimeMs)) {
      plan.unchanged += 1;
    } else if (adopt) {
      plan.touch.push({ source: entry, backupRelPath });
    } else {
      plan.update.push({ source: entry, backupRelPath });
    }
  });
  plan.recase = [...recase]
    .map(([from, to]) => ({ from, to }))
    .sort(
      (a, b) => a.from.split(path.sep).length - b.from.split(path.sep).length,
    );

  const orphans = backup.filter((entry) => !seen.has(keyOf(entry)));

  // Moves: an orphan and a new file with the same size and modification
  // time, where that pair is the only one with those values on both
  // sides. Anything ambiguous falls back to copy + remove, which is
  // always correct, just slower. Not attempted when adopting, because
  // those backup times aren't the library's.
  if (!adopt) {
    const group = (entries: FileEntry[]) => {
      const byKey = new Map<string, FileEntry[]>();
      entries.forEach((entry) => {
        const k = moveKey(entry);
        byKey.set(k, [...(byKey.get(k) ?? []), entry]);
      });
      return byKey;
    };
    const newByKey = group(plan.copy);
    const orphanByKey = group(orphans);
    const movedNew = new Set<FileEntry>();
    const movedOrphan = new Set<FileEntry>();
    newByKey.forEach((news, k) => {
      const olds = orphanByKey.get(k);
      if (news.length !== 1 || olds?.length !== 1) return;
      const [to] = news;
      const [from] = olds;
      // moveKey buckets can straddle the tolerance; confirm exactly.
      if (to.size !== from.size || !sameMtime(to.mtimeMs, from.mtimeMs)) {
        return;
      }
      plan.move.push({ from, to });
      movedNew.add(to);
      movedOrphan.add(from);
    });
    plan.copy = plan.copy.filter((entry) => !movedNew.has(entry));
    plan.remove = orphans.filter((entry) => !movedOrphan.has(entry));
  } else {
    plan.remove = orphans;
  }

  return plan;
}
