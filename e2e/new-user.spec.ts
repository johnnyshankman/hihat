import { test, expect } from '@playwright/test';
import { TestHelpers } from './helpers/test-helpers';

test.describe('New User Experience', () => {
  // Every assertion here reads the same freshly launched, untouched state, so
  // one launch covers them all.
  test('brand new user sees the welcome panel, default playlists and app chrome', async () => {
    const { app, page } = await TestHelpers.launchAppAsBrandNewUser();

    // The welcome panel replaces the table and offers to scan the
    // already-configured music folder.
    await expect(page.getByText('Welcome to hihat')).toBeVisible();
    await expect(page.getByTestId('welcome-scan')).toBeVisible();
    await expect(page.getByTestId('welcome-library-path')).toHaveText(
      TestHelpers.testSongsPath(),
    );
    await TestHelpers.takeScreenshot(page, 'new-user-empty-library');

    // No tracks are loaded
    await expect(page.locator('[data-track-id]')).toHaveCount(0);
    await expect(page.getByTestId('library-welcome')).toBeVisible();

    // The three smart playlists are created automatically by the app's
    // self-healing mechanism, and are the only playlists.
    await expect(page.getByText('Recently Added')).toBeVisible();
    await expect(page.getByText('Recently Played')).toBeVisible();
    await expect(page.getByText('Most Played')).toBeVisible();
    await expect(page.locator('[data-playlist-id]')).toHaveCount(3);

    // Basic app chrome renders even with an empty library
    await expect(page.locator('.MuiDrawer-root')).toBeVisible();
    expect(
      await page.getByText('Library', { exact: false }).count(),
    ).toBeGreaterThan(0);
    await expect(page.locator('[data-view="library"]')).toBeVisible();
    expect(
      await page.getByText('Playlists', { exact: false }).count(),
    ).toBeGreaterThan(0);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.locator('main')).toBeVisible();
    await expect(page.locator('.MuiBox-root').last()).toBeVisible();

    await TestHelpers.closeApp(app);
  });
});
