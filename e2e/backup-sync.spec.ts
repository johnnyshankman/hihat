import { test, expect, ElectronApplication, Page } from '@playwright/test';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { TestHelpers } from './helpers/test-helpers';

/**
 * Backup keeps the backup folder an exact copy of the music folder:
 * new and edited songs are copied, moved songs are renamed in place,
 * and songs no longer in the library leave the backup (via a trash
 * folder that's emptied on the next run). Guards stop it from
 * cleaning up a folder hihat didn't make, from acting on a music
 * folder that looks disconnected, and from large surprise removals.
 *
 * Every spec runs against temp folders, never a real library.
 */

const DB_PATH = path.join(__dirname, 'fixtures/backup-sync-db.sqlite');
const MARKER = '.hihat-backup';
const TRASH = '.hihat-trash';
const SLOW_FILE_MS = 2500;

// Prompt buttons: index 0 is always Cancel.
const CANCEL = 0;
const KEEP = 1;
const REMOVE = 2;

const panel = (page: Page) => page.getByTestId('library-task-panel');

/** relative path -> sha256 of every real file, skipping hihat's own. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    fs.readdirSync(path.join(root, rel), { withFileTypes: true }).forEach(
      (entry) => {
        const { name } = entry;
        if (name === '.DS_Store' || name.startsWith('._')) return;
        if (rel === '' && (name === MARKER || name === TRASH)) return;
        const child = rel ? path.join(rel, name) : name;
        if (entry.isDirectory()) walk(child);
        else {
          out[child.normalize('NFC')] = crypto
            .createHash('sha256')
            .update(fs.readFileSync(path.join(root, child)))
            .digest('hex');
        }
      },
    );
  };
  walk('');
  return out;
}

/** Files in the backup's trash, relative to their run folder. */
function trashFiles(backupDir: string): string[] {
  const dir = path.join(backupDir, TRASH);
  if (!fs.existsSync(dir)) return [];
  return Object.keys(snapshot(dir))
    .map((rel) => rel.split(path.sep).slice(1).join(path.sep))
    .sort();
}

const partialsIn = (root: string): string[] =>
  (fs.readdirSync(root, { recursive: true }) as string[]).filter((name) =>
    name.endsWith('.hihat-partial'),
  );

/**
 * A music folder with songs at the top level and in nested artist
 * folders (one accented, one named like a featured-artist split),
 * scanned once so hihat knows the library.
 */
async function launchWithLibrary(): Promise<{
  app: ElectronApplication;
  page: Page;
  libraryDir: string;
}> {
  const libraryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hihat-sync-lib-'));
  TestHelpers.copyFixtureSongs(libraryDir, 8);
  TestHelpers.copyFixtureSongs(
    path.join(libraryDir, 'Beyoncé', 'Lemonade'),
    2,
    8,
  );
  TestHelpers.copyFixtureSongs(
    path.join(libraryDir, 'Artist, Featured', 'Album'),
    2,
    10,
  );
  const { app, page } = await TestHelpers.launchWithDatabase({
    dbPath: DB_PATH,
    seedLibraryPath: libraryDir,
  });
  await page.getByTestId('welcome-scan').click();
  await TestHelpers.waitForTrackCount(page, 12, 30000);
  await page.getByTestId('library-task-close').click();
  await expect(panel(page)).toHaveCount(0);
  return { app, page, libraryDir };
}

/** Run a backup to `backupDir` from Settings and wait for it to finish. */
async function backUp(
  app: ElectronApplication,
  page: Page,
  backupDir: string,
  {
    expectPhase = 'done',
    screenshot,
  }: { expectPhase?: 'done' | 'error'; screenshot?: string } = {},
): Promise<string> {
  await TestHelpers.stubOpenDialog(app, [backupDir]);
  await TestHelpers.navigateToView(page, 'settings');
  await page.getByRole('button', { name: 'Back Up Library' }).click();
  await expect(panel(page)).toHaveAttribute('data-phase', expectPhase, {
    timeout: 30000,
  });
  const text = (await panel(page).textContent()) ?? '';
  if (screenshot) await TestHelpers.takeScreenshot(page, screenshot);
  await page.getByTestId('library-task-close').click();
  await TestHelpers.closeSettings(page);
  return text;
}

async function cleanup(app: ElectronApplication, ...dirs: string[]) {
  await TestHelpers.closeApp(app);
  dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
}

const newBackupDir = () =>
  fs.mkdtempSync(path.join(os.tmpdir(), 'hihat-sync-bak-'));

test.describe('Backup sync', () => {
  test('first backup makes an exact copy and marks the folder', async () => {
    const { app, page, libraryDir } = await launchWithLibrary();
    const backupDir = newBackupDir();
    try {
      const text = await backUp(app, page, backupDir);
      expect(text).toContain('Your backup is up to date: 12 new.');
      expect(snapshot(backupDir)).toEqual(snapshot(libraryDir));
      expect(fs.existsSync(path.join(backupDir, MARKER))).toBe(true);
      expect(fs.existsSync(path.join(backupDir, TRASH))).toBe(false);

      // Nothing changed, so nothing to do.
      expect(await backUp(app, page, backupDir)).toContain(
        'Your backup was already up to date.',
      );
    } finally {
      await cleanup(app, libraryDir, backupDir);
    }
  });

  test('keeps the backup in sync with adds, edits, moves and deletions', async () => {
    const { app, page, libraryDir } = await launchWithLibrary();
    const backupDir = newBackupDir();
    try {
      await backUp(app, page, backupDir);

      const songs = fs
        .readdirSync(libraryDir)
        .filter((name) => name.endsWith('.mp3'))
        .sort();
      // Added: two new songs.
      TestHelpers.copyFixtureSongs(libraryDir, 2, 20);
      // Deleted: one song.
      fs.unlinkSync(path.join(libraryDir, songs[0]));
      // Edited, size changed.
      fs.appendFileSync(path.join(libraryDir, songs[1]), Buffer.alloc(64, 1));
      // Edited, same size (like a tag edit that fits existing padding).
      const sameSize = path.join(libraryDir, songs[2]);
      const bytes = fs.readFileSync(sameSize);
      bytes[200] = (bytes[200] + 1) % 256;
      fs.writeFileSync(sameSize, bytes);
      const later = new Date(Date.now() + 60_000);
      fs.utimesSync(sameSize, later, later);
      // Moved: out of the featured-artist folder into the main one.
      const featured = path.join(libraryDir, 'Artist, Featured', 'Album');
      const [movedName] = fs.readdirSync(featured).sort();
      const mainAlbum = path.join(libraryDir, 'Artist', 'Album');
      fs.mkdirSync(mainAlbum, { recursive: true });
      fs.readdirSync(featured).forEach((name) =>
        fs.renameSync(path.join(featured, name), path.join(mainAlbum, name)),
      );
      fs.rmSync(path.join(libraryDir, 'Artist, Featured'), { recursive: true });
      const backupInode = fs.statSync(
        path.join(backupDir, 'Artist, Featured', 'Album', movedName),
      ).ino;

      const text = await backUp(app, page, backupDir, {
        screenshot: 'backup-sync-summary',
      });
      expect(text).toContain(
        'Your backup is up to date: 2 new, 2 updated, 2 moved, 1 removed.',
      );
      expect(snapshot(backupDir)).toEqual(snapshot(libraryDir));
      // Moves are renames: same file on disk, nothing recopied.
      expect(
        fs.statSync(path.join(backupDir, 'Artist', 'Album', movedName)).ino,
      ).toBe(backupInode);
      // The emptied featured-artist folder is gone from the backup.
      expect(fs.existsSync(path.join(backupDir, 'Artist, Featured'))).toBe(
        false,
      );
      // The deleted song and both old versions are recoverable.
      expect(trashFiles(backupDir)).toEqual(
        [songs[0], songs[1], songs[2]].sort(),
      );

      // The next successful run empties the trash.
      expect(await backUp(app, page, backupDir)).toContain(
        'Your backup was already up to date.',
      );
      expect(fs.existsSync(path.join(backupDir, TRASH))).toBe(false);
    } finally {
      await cleanup(app, libraryDir, backupDir);
    }
  });

  test('takes over a backup made by an older version only when asked', async () => {
    const { app, page, libraryDir } = await launchWithLibrary();
    const backupDir = newBackupDir();
    try {
      // What the old rsync backup left: every song (with copy-time
      // modification times, not the library's), plus two orphans, and
      // no marker file.
      fs.cpSync(libraryDir, backupDir, { recursive: true });
      const old = new Date('2025-01-01T00:00:00Z');
      Object.keys(snapshot(backupDir)).forEach((rel) =>
        fs.utimesSync(path.join(backupDir, rel), old, old),
      );
      fs.writeFileSync(path.join(backupDir, 'removed-song.mp3'), 'gone');
      fs.writeFileSync(path.join(backupDir, 'notes.txt'), 'mine');
      const before = snapshot(backupDir);
      const sampleRel = Object.keys(before).find((rel) =>
        rel.startsWith('Beyoncé'),
      ) as string;
      const sampleInode = fs.statSync(path.join(backupDir, sampleRel)).ino;

      // Cancel: nothing changes.
      await TestHelpers.stubMessageBox(app, CANCEL);
      expect(
        await backUp(app, page, backupDir, { expectPhase: 'error' }),
      ).toContain('Backup cancelled. Nothing in your backup was changed.');
      const [prompt] = await TestHelpers.messageBoxCalls(app);
      expect(prompt.message).toBe(
        "This folder has 2 files that aren't in your music folder.",
      );
      expect(prompt.buttons).toEqual([
        'Cancel',
        'Keep Extra Files',
        'Make Exact Copy',
      ]);
      expect(snapshot(backupDir)).toEqual(before);
      expect(
        fs.statSync(path.join(backupDir, sampleRel)).mtime.toISOString(),
      ).toBe(old.toISOString());

      // Keep Extra Files: songs adopted without recopying, extras stay,
      // and the marker records the choice so the next run asks again.
      await TestHelpers.stubMessageBox(app, KEEP);
      expect(await backUp(app, page, backupDir)).toContain(
        "Kept 2 files that aren't in your music folder.",
      );
      expect(snapshot(backupDir)).toEqual(before);
      expect(fs.statSync(path.join(backupDir, sampleRel)).ino).toBe(
        sampleInode,
      );
      // Times now match the library's (to the millisecond; JS dates
      // can't carry the sub-millisecond part).
      expect(
        Math.abs(
          fs.statSync(path.join(backupDir, sampleRel)).mtimeMs -
            fs.statSync(path.join(libraryDir, sampleRel)).mtimeMs,
        ),
      ).toBeLessThan(1);
      expect(
        JSON.parse(fs.readFileSync(path.join(backupDir, MARKER), 'utf8'))
          .keepExtraFiles,
      ).toBe(true);

      // Keeping extras again still backs up a same-size edit (times are
      // trusted after adoption; it isn't treated as a time-only fix).
      const edited = path.join(libraryDir, sampleRel);
      const bytes = fs.readFileSync(edited);
      bytes[200] = (bytes[200] + 1) % 256;
      fs.writeFileSync(edited, bytes);
      const later = new Date(Date.now() + 60_000);
      fs.utimesSync(edited, later, later);
      await TestHelpers.stubMessageBox(app, KEEP);
      const keptAgain = await backUp(app, page, backupDir);
      expect(keptAgain).toContain('Your backup is up to date: 1 updated.');
      expect(keptAgain).toContain(
        "Kept 2 files that aren't in your music folder.",
      );
      expect(snapshot(backupDir)[sampleRel]).toBe(
        snapshot(libraryDir)[sampleRel],
      );
      expect((await TestHelpers.messageBoxCalls(app))[0].message).toBe(
        "This folder has 2 files that aren't in your music folder.",
      );

      // Make Exact Copy: extras go to the trash and the folder is marked.
      await TestHelpers.stubMessageBox(app, REMOVE);
      expect(await backUp(app, page, backupDir)).toContain(
        'Your backup is up to date: 2 removed.',
      );
      expect(snapshot(backupDir)).toEqual(snapshot(libraryDir));
      expect(trashFiles(backupDir)).toEqual(['notes.txt', 'removed-song.mp3']);
      expect(
        JSON.parse(fs.readFileSync(path.join(backupDir, MARKER), 'utf8'))
          .keepExtraFiles,
      ).toBe(false);
    } finally {
      await cleanup(app, libraryDir, backupDir);
    }
  });

  test('asks before removing an unusually large number of songs', async () => {
    const { app, page, libraryDir } = await launchWithLibrary();
    const backupDir = newBackupDir();
    try {
      await backUp(app, page, backupDir);
      const songs = fs
        .readdirSync(libraryDir)
        .filter((name) => name.endsWith('.mp3'))
        .sort()
        .slice(0, 6);
      songs.forEach((name) => fs.unlinkSync(path.join(libraryDir, name)));
      const before = snapshot(backupDir);

      await TestHelpers.stubMessageBox(app, CANCEL);
      await backUp(app, page, backupDir, { expectPhase: 'error' });
      const [prompt] = await TestHelpers.messageBoxCalls(app);
      expect(prompt.message).toBe(
        '6 files in your backup are no longer in your music folder.',
      );
      expect(snapshot(backupDir)).toEqual(before);

      await TestHelpers.stubMessageBox(app, KEEP);
      expect(await backUp(app, page, backupDir)).toContain(
        "Kept 6 files that aren't in your music folder.",
      );
      expect(snapshot(backupDir)).toEqual(before);

      await TestHelpers.stubMessageBox(app, REMOVE);
      expect(await backUp(app, page, backupDir)).toContain(
        'Your backup is up to date: 6 removed.',
      );
      expect(snapshot(backupDir)).toEqual(snapshot(libraryDir));
      expect(trashFiles(backupDir)).toEqual(songs);
    } finally {
      await cleanup(app, libraryDir, backupDir);
    }
  });

  test('removes a few deleted songs without asking', async () => {
    const { app, page, libraryDir } = await launchWithLibrary();
    const backupDir = newBackupDir();
    try {
      await backUp(app, page, backupDir);
      const [song] = fs
        .readdirSync(libraryDir)
        .filter((name) => name.endsWith('.mp3'));
      fs.unlinkSync(path.join(libraryDir, song));
      await TestHelpers.stubMessageBox(app, CANCEL);
      expect(await backUp(app, page, backupDir)).toContain('1 removed.');
      expect(await TestHelpers.messageBoxCalls(app)).toEqual([]);
      expect(snapshot(backupDir)).toEqual(snapshot(libraryDir));
    } finally {
      await cleanup(app, libraryDir, backupDir);
    }
  });

  test('applies a rename that only changes capitalization', async () => {
    const { app, page, libraryDir } = await launchWithLibrary();
    const backupDir = newBackupDir();
    try {
      // The macOS default (and exFAT cards) ignore case, where this
      // used to stop every later backup with "appeared while backing up".
      const probe = path.join(backupDir, 'case-probe');
      fs.writeFileSync(probe, '');
      const ignoresCase = fs.existsSync(path.join(backupDir, 'CASE-PROBE'));
      fs.unlinkSync(probe);
      test.skip(!ignoresCase, 'needs a drive that ignores case');

      await backUp(app, page, backupDir);
      fs.renameSync(
        path.join(libraryDir, 'Artist, Featured'),
        path.join(libraryDir, 'ARTIST, FEATURED'),
      );
      const [song] = fs
        .readdirSync(libraryDir)
        .filter((name) => name.endsWith('.mp3'))
        .sort();
      fs.renameSync(
        path.join(libraryDir, song),
        path.join(libraryDir, song.toUpperCase()),
      );
      const inode = fs.statSync(path.join(backupDir, song)).ino;

      expect(await backUp(app, page, backupDir)).toContain(
        'Your backup was already up to date.',
      );
      // Same keys, same case: the backup's names now match exactly.
      expect(snapshot(backupDir)).toEqual(snapshot(libraryDir));
      expect(fs.readdirSync(backupDir)).toContain('ARTIST, FEATURED');
      // Renamed in place, not recopied, and nothing went to the trash.
      expect(fs.statSync(path.join(backupDir, song.toUpperCase())).ino).toBe(
        inode,
      );
      expect(trashFiles(backupDir)).toEqual([]);
      expect(await backUp(app, page, backupDir)).toContain(
        'Your backup was already up to date.',
      );
    } finally {
      await cleanup(app, libraryDir, backupDir);
    }
  });

  test('refuses to touch the backup when the music folder looks disconnected', async () => {
    const { app, page, libraryDir } = await launchWithLibrary();
    const backupDir = newBackupDir();
    const parked = `${libraryDir}-parked`;
    try {
      await backUp(app, page, backupDir);
      const before = snapshot(backupDir);
      await TestHelpers.stubMessageBox(app, REMOVE);

      // The folder exists but its songs are gone (an unmounted drive's
      // empty mount point looks like this).
      fs.renameSync(libraryDir, parked);
      fs.mkdirSync(libraryDir);
      expect(
        await backUp(app, page, backupDir, { expectPhase: 'error' }),
      ).toContain(
        'Only 0 songs of the 12 in your library were found in your music folder.',
      );
      expect(snapshot(backupDir)).toEqual(before);

      // The folder doesn't exist at all.
      fs.rmdirSync(libraryDir);
      expect(
        await backUp(app, page, backupDir, { expectPhase: 'error' }),
      ).toContain("can't be found");
      expect(snapshot(backupDir)).toEqual(before);
      expect(await TestHelpers.messageBoxCalls(app)).toEqual([]);

      // Reconnected: back to normal.
      fs.renameSync(parked, libraryDir);
      expect(await backUp(app, page, backupDir)).toContain(
        'Your backup was already up to date.',
      );
    } finally {
      await cleanup(app, libraryDir, backupDir, parked);
    }
  });

  test('refuses a backup folder that contains the music folder', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'hihat-sync-parent-'));
    const libraryDir = path.join(parent, 'Music');
    TestHelpers.copyFixtureSongs(libraryDir, 3);
    const { app, page } = await TestHelpers.launchWithDatabase({
      dbPath: DB_PATH,
      seedLibraryPath: libraryDir,
    });
    try {
      await page.getByTestId('welcome-scan').click();
      await TestHelpers.waitForTrackCount(page, 3, 30000);
      await page.getByTestId('library-task-close').click();
      await expect(panel(page)).toHaveCount(0);

      expect(
        await backUp(app, page, parent, { expectPhase: 'error' }),
      ).toContain('can’t be inside one another');
      expect(fs.readdirSync(parent)).toEqual(['Music']);
      expect(fs.readdirSync(libraryDir)).toHaveLength(3);
    } finally {
      await cleanup(app, parent);
    }
  });

  test('a backup stopped by quitting removes nothing and can be finished later', async () => {
    const launched = await launchWithLibrary();
    let { app, page } = launched;
    const { libraryDir } = launched;
    const backupDir = newBackupDir();
    try {
      await backUp(app, page, backupDir);
      const songs = fs
        .readdirSync(libraryDir)
        .filter((name) => name.endsWith('.mp3'))
        .sort();
      fs.unlinkSync(path.join(libraryDir, songs[0]));
      TestHelpers.copyFixtureSongs(libraryDir, 4, 30);

      // Copies wait before each file, so the quit lands mid-backup.
      await TestHelpers.setScanBatchDelay(app, SLOW_FILE_MS);
      await TestHelpers.stubOpenDialog(app, [backupDir]);
      await TestHelpers.navigateToView(page, 'settings');
      await page.getByRole('button', { name: 'Back Up Library' }).click();
      await expect(panel(page)).toHaveAttribute('data-phase', 'running');
      await expect(page.getByTestId('library-task-progress')).toHaveAttribute(
        'aria-valuenow',
        /^(?!0$)\d+/,
        { timeout: 15000 },
      );
      await TestHelpers.closeApp(app);

      // Removals run last, so the deleted song is still in the backup,
      // and every file there is whole.
      expect(fs.existsSync(path.join(backupDir, songs[0]))).toBe(true);
      const lib = snapshot(libraryDir);
      const bak = snapshot(backupDir);
      Object.entries(bak).forEach(([rel, hash]) => {
        if (rel !== songs[0]) expect(hash).toBe(lib[rel]);
      });
      // It stopped partway: not every new song made it.
      expect(
        Object.keys(lib).filter((rel) => !(rel in bak)).length,
      ).toBeGreaterThan(0);

      // Relaunch: the panel offers to finish, and finishing syncs fully.
      ({ app, page } = await TestHelpers.launchWithDatabase({
        dbPath: DB_PATH,
      }));
      await TestHelpers.waitForTrackCount(page, 12, 30000);
      await expect(panel(page)).toHaveAttribute('data-phase', 'interrupted', {
        timeout: 15000,
      });
      await page.getByTestId('library-task-retry').click();
      await expect(panel(page)).toHaveAttribute('data-phase', 'done', {
        timeout: 30000,
      });
      expect(snapshot(backupDir)).toEqual(snapshot(libraryDir));
      expect(partialsIn(backupDir)).toEqual([]);
      expect(trashFiles(backupDir)).toEqual([songs[0]]);
    } finally {
      await cleanup(app, libraryDir, backupDir);
    }
  });
});
