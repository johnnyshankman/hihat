import { test, expect, ElectronApplication, Page } from '@playwright/test';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { TestHelpers } from './helpers/test-helpers';

/**
 * Changing the music folder keeps the play counts and playlists of songs
 * found in both folders, and leaves the current library alone until the
 * new one is ready.
 */

const DB_PATH = path.join(__dirname, 'fixtures/change-folder-db.sqlite');
const SONGS = 8;

const panel = (page: Page) => page.getByTestId('library-task-panel');

interface Snapshot {
  libraryPath: string;
  tracks: { id: string; filePath: string; playCount: number }[];
  playlist: string[];
}

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(async () => {
    const { electron } = window as any;
    const [settings, tracks, playlists] = await Promise.all([
      electron.settings.get(),
      electron.tracks.getAll(),
      electron.playlists.getAll(),
    ]);
    return {
      libraryPath: settings.libraryPath,
      tracks: tracks
        .map((t: any) => ({
          id: t.id,
          filePath: t.filePath,
          playCount: t.playCount,
        }))
        .sort((a: any, b: any) => a.filePath.localeCompare(b.filePath)),
      playlist: playlists.find((p: any) => p.name === 'Keepers').trackIds,
    };
  });
}

test.describe('Change music folder', () => {
  let app: ElectronApplication;
  let page: Page;
  let root: string;
  let oldDir: string;
  let newDir: string;
  let names: string[];

  /** A scanned library where every song has plays and a playlist spot. */
  test.beforeEach(async () => {
    root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'hihat-folder-')),
    );
    oldDir = path.join(root, 'Music');
    newDir = path.join(root, 'Music Backup');
    names = TestHelpers.copyFixtureSongs(oldDir, SONGS);
    fs.mkdirSync(newDir);
    ({ app, page } = await TestHelpers.launchWithDatabase({
      dbPath: DB_PATH,
      seedLibraryPath: oldDir,
    }));
    await page.getByTestId('welcome-scan').click();
    await TestHelpers.waitForTrackCount(page, SONGS, 30000);
    await page.evaluate(async () => {
      const { electron } = window as any;
      const tracks = await electron.tracks.getAll();
      await Promise.all(
        tracks.map((t: any) =>
          electron.tracks.updatePlayCount(t.id, new Date().toISOString()),
        ),
      );
      await electron.playlists.create({
        name: 'Keepers',
        isSmart: false,
        trackIds: tracks.map((t: any) => t.id),
      });
    });
    await page.reload();
    await TestHelpers.waitForTracks(page);
  });

  test.afterEach(async () => {
    await TestHelpers.closeApp(app);
    fs.rmSync(root, { recursive: true, force: true });
    fs.readdirSync(path.dirname(DB_PATH))
      .filter(
        (name) =>
          name.startsWith(path.basename(DB_PATH)) ||
          name === 'library-task.json',
      )
      .forEach((name) => fs.unlinkSync(path.join(path.dirname(DB_PATH), name)));
  });

  const pickNewFolder = async () => {
    await TestHelpers.stubDirectoryDialog(app, newDir);
    await TestHelpers.navigateToView(page, 'settings');
    await page.getByRole('button', { name: 'Change Music Folder' }).click();
    const confirm = page.getByRole('dialog', { name: 'Change Music Folder' });
    await expect(confirm).toContainText(newDir);
    await TestHelpers.settleAnimations(page);
    await TestHelpers.takeScreenshot(page, 'change-folder-confirm');
    await confirm.getByRole('button', { name: 'Replace Library' }).click();
  };

  test('songs in both folders keep plays, playlists and playback', async () => {
    // All but the last song, somewhere else in the new folder, plus one
    // song the library has never seen.
    names
      .slice(0, -1)
      .forEach((name, i) =>
        fs.copyFileSync(
          path.join(oldDir, name),
          path.join(newDir, `renamed-${i}.mp3`),
        ),
      );
    TestHelpers.copyFixtureSongs(newDir, 1, 100);

    const before = await snapshot(page);
    const kept = before.tracks.slice(0, -1);
    const playingId = kept[0].id;
    await TestHelpers.startPlayback(
      page,
      page.locator(`[data-track-id="${playingId}"]`),
    );
    const title = await TestHelpers.nowPlayingTitle(page);

    await pickNewFolder();
    await expect(panel(page)).toHaveAttribute('data-phase', 'done', {
      timeout: 30000,
    });
    await expect(panel(page)).toContainText(
      `${SONGS - 1} of ${SONGS} songs kept their play counts and playlists. 1 song wasn't in the new folder. 1 new song added.`,
    );
    await TestHelpers.settleAnimations(page);
    await TestHelpers.takeScreenshot(page, 'change-folder-done');

    const after = await snapshot(page);
    expect(after.libraryPath).toBe(newDir);
    expect(after.tracks).toHaveLength(SONGS);
    after.tracks.forEach((t) =>
      expect(t.filePath.startsWith(newDir + path.sep)).toBe(true),
    );
    kept.forEach((old) =>
      expect(after.tracks.find((t) => t.id === old.id)?.playCount).toBe(1),
    );
    const lostId = before.tracks[SONGS - 1].id;
    expect(after.playlist).toEqual(before.playlist.filter((x) => x !== lostId));
    // Neither folder's files were touched.
    expect(fs.readdirSync(oldDir).sort()).toEqual([...names].sort());
    expect(fs.readdirSync(newDir)).toHaveLength(SONGS);

    // The song kept playing, and skipping loads from the new folder.
    await TestHelpers.waitForPlaying(page);
    expect(await TestHelpers.nowPlayingTitle(page)).toBe(title);
    await page.getByTestId('library-task-close').click();
    await TestHelpers.closeSettings(page);
    await page.getByTestId('skip-next-button').click();
    await TestHelpers.waitForNowPlayingChange(page, title);
    const elapsed = await TestHelpers.elapsedSeconds(page);
    await TestHelpers.waitForElapsedAtLeast(page, elapsed + 1);
  });

  test('an empty or unfinished change leaves the library as it was', async () => {
    const before = await snapshot(page);

    await pickNewFolder();
    await expect(panel(page)).toHaveAttribute('data-phase', 'error', {
      timeout: 30000,
    });
    await expect(panel(page)).toContainText('your library was left as it was');
    // Said once, in the panel and to screen readers, not again as a
    // notification.
    await expect(page.getByText('left as it was')).toHaveCount(2);
    expect(await snapshot(page)).toEqual(before);
    await page.getByTestId('library-task-close').click();
    await TestHelpers.closeSettings(page);

    // Die partway through reading a folder that does have the songs.
    TestHelpers.copyFixtureSongs(newDir, SONGS);
    await TestHelpers.setScanBatchDelay(app, 5000);
    await pickNewFolder();
    await expect(panel(page)).toHaveAttribute('data-phase', 'running');
    const exited = new Promise((resolve) => {
      app.process().once('exit', resolve);
    });
    app.process().kill('SIGKILL');
    await exited;

    ({ app, page } = await TestHelpers.launchWithDatabase({ dbPath: DB_PATH }));
    await TestHelpers.waitForTracks(page, 30000);
    expect(await snapshot(page)).toEqual(before);
    await expect(panel(page)).toContainText('Your library is unchanged');
    await TestHelpers.settleAnimations(page);
    await TestHelpers.takeScreenshot(page, 'change-folder-interrupted');

    await page.getByTestId('library-task-retry').click();
    await expect(panel(page)).toHaveAttribute('data-phase', 'done', {
      timeout: 30000,
    });
    const after = await snapshot(page);
    expect(after.libraryPath).toBe(newDir);
    expect(after.playlist).toEqual(before.playlist);
    expect(after.tracks.map((t) => t.playCount)).toEqual(Array(SONGS).fill(1));
  });
});
