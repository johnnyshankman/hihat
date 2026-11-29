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
 */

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

export interface BackupPlan {
  /** In the library, not in the backup. Library spelling. */
  copy: FileEntry[];
  /** In both, but the library file changed. Library spelling. */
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
    name.endsWith('.hihat-partial')
  );
}

export const normalizeKey = (relPath: string): string =>
  relPath.normalize('NFC');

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
 */
export function computeBackupPlan(
  source: FileEntry[],
  backup: FileEntry[],
  { adopt }: { adopt: boolean },
): BackupPlan {
  const backupByKey = new Map<string, FileEntry>();
  backup.forEach((entry) =>
    backupByKey.set(normalizeKey(entry.relPath), entry),
  );

  const plan: BackupPlan = {
    copy: [],
    update: [],
    move: [],
    touch: [],
    remove: [],
    unchanged: 0,
  };
  const seen = new Set<string>();

  source.forEach((entry) => {
    const key = normalizeKey(entry.relPath);
    seen.add(key);
    const existing = backupByKey.get(key);
    if (!existing) {
      plan.copy.push(entry);
    } else if (existing.size !== entry.size) {
      plan.update.push({ source: entry, backupRelPath: existing.relPath });
    } else if (sameMtime(existing.mtimeMs, entry.mtimeMs)) {
      plan.unchanged += 1;
    } else if (adopt) {
      plan.touch.push({ source: entry, backupRelPath: existing.relPath });
    } else {
      plan.update.push({ source: entry, backupRelPath: existing.relPath });
    }
  });

  const orphans = backup.filter(
    (entry) => !seen.has(normalizeKey(entry.relPath)),
  );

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
