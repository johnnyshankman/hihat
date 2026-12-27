import { test, expect, type Locator, type Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { TestHelpers } from './helpers/test-helpers';

const albumView = (page: Page) => page.getByTestId('album-view');

test.describe('Albums view', () => {
  test('browses and plays the library by album at any window size', async () => {
    const { app, page } = await TestHelpers.launchApp();

    // Sort Songs by title, so following that order would be a visible bug.
    await page.locator('th').filter({ hasText: 'Title' }).first().click();
    await page.getByTestId('nav-albums').click();
    await expect(albumView(page)).toBeVisible();

    // Virtualized: only a screenful of the 200+ songs is mounted.
    const tracks = albumView(page).locator('[data-track-id]');
    await expect(tracks.first()).toBeVisible();
    expect(await tracks.count()).toBeLessThan(60);

    // Next plays the next song on screen.
    const lastOfAlbum = tracks.nth(2);
    const following = tracks.nth(3);
    await TestHelpers.startPlayback(page, lastOfAlbum);
    await page.getByTestId('skip-next-button').click();
    await expect(following).toHaveClass(/vt-row-playing/);

    // The smallest window stacks the layout instead of overflowing.
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(640, 400),
    );
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(640);
    const title = tracks.first().locator('.album-track-title');
    await expect
      .poll(async () => (await title.boundingBox())?.width ?? 0)
      .toBeGreaterThan(200);
    expect(
      await albumView(page).evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBe(0);
    await TestHelpers.takeScreenshot(page, 'album-view-small-window');

    // The song title in the player still finds the song after scrolling off.
    await albumView(page).evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(page.locator('.vt-row-playing')).toHaveCount(0);
    await page.getByTestId('now-playing-title').click();
    await expect(page.locator('.vt-row-playing')).toBeInViewport();

    // Playlists stay tables.
    await page.locator('[data-playlist-id="playlist-1"]').click();
    await TestHelpers.waitForTrackCount(page, 3);
    await expect(albumView(page)).toHaveCount(0);

    await TestHelpers.closeApp(app);
  });

  test('Songs and Albums keep separate positions and selections', async () => {
    const { app, page } = await TestHelpers.launchApp();
    const songs = page.getByTestId('vt-container');
    const scrollTop = (view: Locator) => view.evaluate((el) => el.scrollTop);
    const scrollTo = (view: Locator, top: number) =>
      view.evaluate((el, value) => {
        el.scrollTop = value;
      }, top);
    // Positions are kept to the nearest song, so allow a couple of rows.
    const expectNear = async (view: Locator, top: number) => {
      await expect
        .poll(async () => Math.abs((await scrollTop(view)) - top))
        .toBeLessThan(50);
    };

    await scrollTo(songs, 2000);
    await songs.locator('[data-track-id]').nth(20).click();
    await expect(page.locator('.vt-row-selected')).toHaveCount(1);
    // The click may have scrolled its row into view.
    const songsTop = await scrollTop(songs);
    expect(songsTop).toBeGreaterThan(500);
    await page.getByTestId('nav-albums').click();
    await expect(albumView(page)).toBeVisible();
    // Long enough for a stray scroll meant for Songs to land here.
    await page.waitForTimeout(500);
    expect(await scrollTop(albumView(page))).toBe(0);
    await expect(page.locator('.vt-row-selected')).toHaveCount(0);

    await scrollTo(albumView(page), 7000);
    await page.locator('[data-playlist-id="playlist-1"]').click();
    await TestHelpers.waitForTrackCount(page, 3);
    await page.getByTestId('nav-library').click();
    await expectNear(songs, songsTop);
    await page.getByTestId('nav-albums').click();
    await expectNear(albumView(page), 7000);

    await TestHelpers.closeApp(app);
  });

  test('edits a whole album and its artwork, and remembers the view', async () => {
    // Album edits write to music files, so work on copies.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hihat-albums-'));
    const library = path.join(dir, 'library');
    const dbPath = path.join(dir, 'test.sqlite');
    TestHelpers.copyFixtureSongs(library, 65);
    let { app, page } = await TestHelpers.launchWithDatabase({
      dbPath,
      seedLibraryPath: library,
    });
    try {
      await page.waitForSelector('[data-testid="library-welcome"]');
      await page.evaluate(
        (folder) => (window as any).electron.library.scan(folder),
        library,
      );
      await TestHelpers.waitForTracks(page);
      await page.getByTestId('nav-albums').click();

      // Hide one of the album's two songs, then rename the album.
      await page.locator('[aria-label="Show/Hide search"]').click();
      await page.getByTestId('search-input').fill('Dream of Love');
      const albumTitle = (name: string) => page.getByRole('heading', { name });
      await expect(albumTitle('Digital Dreams')).toBeVisible();
      await expect(
        page.locator('[data-track-id]').filter({ hasText: 'The Love' }),
      ).toHaveCount(0);
      await page
        .getByRole('button', { name: 'More options for Digital Dreams' })
        .click();
      await page.getByRole('menuitem', { name: 'Edit Album' }).click();
      await page.getByTestId('album-album-input').fill('Renamed Album');
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByTestId('album-metadata-dialog')).toHaveCount(0);
      await page.getByTestId('search-input').fill('Renamed Album');
      await expect(page.locator('[data-track-id]')).toHaveCount(2);

      // Artwork is read back from the file, in the image's own format.
      const cover = page.getByRole('img', { name: 'Renamed Album cover' });
      await TestHelpers.stubOpenDialog(app, [
        path.join(__dirname, '../icon.png'),
      ]);
      await albumTitle('Renamed Album').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Change Artwork' }).click();
      await expect(cover).toHaveAttribute('src', /^data:image\/png/);
      await TestHelpers.takeScreenshot(page, 'album-view-artwork');
      await albumTitle('Renamed Album').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Remove Artwork' }).click();
      await page.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(cover).toHaveCount(0);

      await TestHelpers.closeApp(app);
      ({ app, page } = await TestHelpers.launchWithDatabase({ dbPath }));
      await expect(albumView(page)).toBeVisible();
      await TestHelpers.waitForTracks(page);
    } finally {
      await TestHelpers.closeApp(app);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
