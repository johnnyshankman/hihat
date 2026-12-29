import fs from 'fs';
import type axe from 'axe-core';
import { test, expect, Page } from '@playwright/test';
import { TestHelpers } from './helpers/test-helpers';

/**
 * Checks every main screen against the axe rules for WCAG 2.2 levels A and AA,
 * in both themes. This is what backs the accessibility claim in the README, so
 * fix what it finds rather than turning rules off. Add new screens here.
 */
const LEVELS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const axeSource = fs.readFileSync(
  require.resolve('axe-core/axe.min.js'),
  'utf8',
);

async function expectAccessible(page: Page, screen: string): Promise<void> {
  // Half-faded text would fail the contrast rule.
  await TestHelpers.settleAnimations(page);
  await page.evaluate(axeSource);
  const { passes, violations } = await page.evaluate(
    (levels) =>
      (window as unknown as { axe: typeof axe }).axe.run(document, {
        // Full details for problems only, which is faster.
        resultTypes: ['violations'],
        runOnly: levels,
      }),
    LEVELS,
  );

  expect(passes.length, `${screen}: axe checked nothing`).toBeGreaterThan(0);
  const problems = violations.flatMap(({ help, id, nodes }) =>
    nodes.map(
      ({ failureSummary, html }) =>
        `${id}: ${help}\n${html}\n${failureSummary ?? ''}`,
    ),
  );
  // Soft, so that one run lists the problems on every screen.
  expect.soft(problems, `${screen} has accessibility problems`).toEqual([]);
}

(['dark', 'light'] as const).forEach((theme) => {
  test(`every screen meets WCAG 2.2 A and AA in the ${theme} theme`, async () => {
    // Some 20 screens, on CI machines that are slower than most.
    test.setTimeout(120000);
    const { app, page } = await TestHelpers.launchApp();
    const check = (screen: string) => expectAccessible(page, screen);

    await page.getByTestId('nav-settings').click();
    const darkMode = page.getByTestId('theme-toggle');
    await darkMode.setChecked(theme === 'dark');
    await expect(darkMode).toBeChecked({ checked: theme === 'dark' });
    await check('Settings');
    await TestHelpers.closeSettings(page);

    // Songs, with one playing and selected.
    const firstSong = page.locator('[data-track-id]').first();
    await TestHelpers.startPlayback(page, firstSong);
    await check('Songs');

    await firstSong.click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await check('Song menu');
    await page.getByTestId('edit-metadata-menu-item').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await check('Song details');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    await firstSong.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Remove from Library' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await check('Remove from Library');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    await page.getByRole('columnheader').first().click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await check('Column menu');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();

    await page.getByTestId('search-toggle').click();
    await page.getByTestId('search-input').fill('no song has this name');
    await expect(page.locator('[data-track-id]')).toHaveCount(0);
    await check('Search without results');
    await page.keyboard.press('Escape');
    await TestHelpers.waitForTracks(page);

    await page.getByTestId('browser-toggle').click();
    await expect(page.getByTestId('browser-panel')).toBeVisible();
    await check('Browser');
    await page.getByTestId('browser-toggle').click();

    await page.getByTestId('output-device-toggle').click();
    await expect(page.getByTestId('output-device-list')).toBeVisible();
    await check('Audio output');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('output-device-list')).toBeHidden();

    // Adding a song to a playlist opens the notification panel.
    await firstSong.click({ button: 'right' });
    await page.getByTestId('add-to-playlist-menu-item').click();
    await expect(page.getByTestId('playlist-option-playlist-1')).toBeVisible();
    await check('Add to playlist');
    await page.getByTestId('playlist-option-playlist-1').click();
    await expect(page.getByTestId('notification-item').first()).toBeVisible();
    await check('Notifications');
    await page.getByTestId('notification-close').click();

    const playlist = page.locator('[data-playlist-id="playlist-1"]');
    await playlist.click();
    await TestHelpers.waitForTracks(page);
    await check('Playlist');
    await playlist.click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await check('Playlist menu');
    await page.getByTestId('rename-playlist-menu-item').click();
    await expect(page.getByTestId('rename-playlist-dialog')).toBeVisible();
    await check('Rename playlist');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('rename-playlist-dialog')).toBeHidden();

    await page.getByTestId('nav-albums').click();
    const albums = page.getByTestId('album-view');
    await expect(albums.locator('[data-track-id]').first()).toBeVisible();
    await check('Albums');
    await albums
      .getByRole('button', { name: /^More options/ })
      .first()
      .click();
    await expect(page.getByRole('menu')).toBeVisible();
    await check('Album menu');
    await page.getByRole('menuitem', { name: 'Edit Album' }).click();
    await expect(page.getByTestId('album-metadata-dialog')).toBeVisible();
    await check('Album details');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('album-metadata-dialog')).toBeHidden();

    await page.getByTestId('sidebar-toggle-close').click();
    await expect(page.getByTestId('sidebar-toggle')).toBeVisible();
    await check('Closed sidebar');

    const opened = app.waitForEvent('window');
    await page.getByTestId('open-mini-player').click();
    const miniPlayer = await opened;
    await expect(miniPlayer.locator('.MuiTypography-h6')).not.toHaveText(
      '---',
      { timeout: 20000 },
    );
    await expectAccessible(miniPlayer, 'Mini player');
    // The app doesn't quit cleanly in tests while the mini player is open.
    await page.evaluate(() =>
      (
        window as unknown as {
          electron: { miniPlayer: { close: () => Promise<unknown> } };
        }
      ).electron.miniPlayer.close(),
    );
    await expect.poll(() => app.windows().length).toBe(1);

    await TestHelpers.closeApp(app);
  });
});

test('the welcome screen meets WCAG 2.2 A and AA', async () => {
  const { app, page } = await TestHelpers.launchAppAsBrandNewUser();
  await expect(page.getByTestId('library-welcome')).toBeVisible();
  await expectAccessible(page, 'Welcome');
  await TestHelpers.closeApp(app);
});
