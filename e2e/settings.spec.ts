/* eslint-disable radix */
/* eslint-disable @typescript-eslint/no-shadow */
import { test, expect, type Page } from '@playwright/test';
import { TestHelpers } from './helpers/test-helpers';

/** A setting as saved on disk. Changes are saved shortly after they show. */
const savedSetting = (page: Page, key: string) =>
  page.evaluate(
    async (name) => (await (window as any).electron.settings.get())[name],
    key,
  );

test.describe('Settings', () => {
  test('should navigate to settings', async () => {
    const { app, page } = await TestHelpers.launchApp();

    // Navigate to settings view
    await TestHelpers.navigateToView(page, 'settings');

    // Verify settings view is visible
    const settingsView = page.locator('[data-testid="settings-view"]');
    await expect(settingsView).toBeVisible();

    // Verify settings header is present (use getByRole to be specific)
    const settingsHeader = page.getByRole('heading', { name: 'Settings' });
    await expect(settingsHeader).toBeVisible();

    // Verify key settings sections are visible (use getByRole for headings)
    await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Display' })).toBeVisible();

    await TestHelpers.takeScreenshot(page, 'settings-view');

    await TestHelpers.closeApp(app);
  });

  test('should render Sort Artist Column by Album Artist toggle', async () => {
    const { app, page } = await TestHelpers.launchApp();

    await TestHelpers.navigateToView(page, 'settings');

    // Helper text
    await expect(
      page.getByText('Keeps multi-artist albums in order'),
    ).toBeVisible();

    // Toggle + label
    const toggle = page.locator(
      '[data-testid="sort-artist-by-album-artist-toggle"]',
    );
    await expect(toggle).toBeVisible();
    await expect(
      page.getByLabel('Sort Artist Column by Album Artist'),
    ).toBeVisible();

    // Default is ON for fresh installs / migrated rows.
    expect(await toggle.isChecked()).toBe(true);

    // Flip OFF and verify it persists in settings IPC.
    await toggle.click();
    await expect(toggle).not.toBeChecked();

    await expect
      .poll(() => savedSetting(page, 'sortArtistByAlbumArtist'))
      .toBe(false);

    // Flip back ON.
    await toggle.click();
    await expect(toggle).toBeChecked();

    await expect
      .poll(() => savedSetting(page, 'sortArtistByAlbumArtist'))
      .toBe(true);

    await TestHelpers.takeScreenshot(page, 'settings-sorting-section');

    await TestHelpers.closeApp(app);
  });

  test('should toggle dark mode theme', async () => {
    const { app, page } = await TestHelpers.launchApp();

    // Navigate to settings
    await TestHelpers.navigateToView(page, 'settings');

    // Get the theme toggle switch
    const themeToggle = page.locator('[data-testid="theme-toggle"]');
    await expect(themeToggle).toBeVisible();

    // Get initial theme state from the switch's checked state
    const initialThemeIsDark = await themeToggle.isChecked();

    // Click the theme toggle
    await themeToggle.click();

    // Verify the theme has changed
    if (initialThemeIsDark) {
      await expect(themeToggle).not.toBeChecked();
    } else {
      await expect(themeToggle).toBeChecked();
    }
    const newThemeIsDark = await themeToggle.isChecked();

    // Verify the theme was saved
    await expect
      .poll(() => savedSetting(page, 'theme'))
      .toBe(newThemeIsDark ? 'dark' : 'light');

    await TestHelpers.takeScreenshot(page, 'theme-changed');

    await TestHelpers.closeApp(app);
  });
});
