import { test, expect, ElectronApplication, Page } from '@playwright/test';
import { TestHelpers } from './helpers/test-helpers';

/**
 * Resize the Electron window and wait until the renderer has actually laid out
 * at the new size. Comparing `window.innerWidth` against the main process's
 * content size is exact and survives clamping to the window's min size, so
 * there is nothing to sleep for before screenshotting.
 */
async function resizeWindow(
  app: ElectronApplication,
  page: Page,
  width: number,
  height: number,
) {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0].setSize(size.width, size.height);
    },
    { width, height },
  );

  await expect
    .poll(async () => {
      const [contentWidth, contentHeight] = await app.evaluate(
        ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].getContentSize(),
      );
      const inner = await page.evaluate(() => [
        window.innerWidth,
        window.innerHeight,
      ]);
      return inner[0] === contentWidth && inner[1] === contentHeight;
    })
    .toBe(true);
}

const SEARCH_TOGGLE = '[aria-label="Show/Hide search"]';
const SEARCH_INPUT = '[data-testid="search-input"]';

test.describe('UI Visual Verification', () => {
  // Each test reuses one window for several views/sizes so the suite pays for
  // one app launch per scenario rather than one per screenshot.
  test('full size (1280x800) - library, density, search toggle, settings', async () => {
    const { app, page } = await TestHelpers.launchApp();

    await resizeWindow(app, page, 1280, 800);

    // Sidebar is open and the library is visible
    await expect(page.locator('[data-testid="nav-library"]')).toBeVisible();
    await expect(page.locator('[data-track-id]').first()).toBeVisible();
    await TestHelpers.takeScreenshot(page, 'ui-full-1280x800-library');

    // Compact rows (Apple Music-matched 22px rows) fit at least 20 on screen
    await expect
      .poll(() => page.locator('[data-track-id]').count())
      .toBeGreaterThanOrEqual(20);
    await TestHelpers.takeScreenshot(page, 'ui-compact-row-density');

    // Compact sidebar shows its playlist items
    await expect(page.locator('[data-playlist-id]').first()).toBeVisible();
    await TestHelpers.takeScreenshot(page, 'ui-compact-sidebar-density');

    // Search bar: open, type, close
    await TestHelpers.takeScreenshot(page, 'ui-search-1-before-open');
    const searchToggle = page.locator(SEARCH_TOGGLE);
    await expect(searchToggle).toBeVisible();
    await searchToggle.click();
    await expect(page.locator(SEARCH_INPUT)).toBeVisible();
    await TestHelpers.takeScreenshot(page, 'ui-search-2-open-empty');

    const searchInput = page.locator(SEARCH_INPUT);
    await searchInput.fill('Test');
    await expect(searchInput).toHaveValue('Test');
    await TestHelpers.takeScreenshot(page, 'ui-search-3-open-with-text');

    await searchToggle.click();
    await expect(page.locator(SEARCH_INPUT)).toBeHidden();
    // Check for doubling/whitespace after the search bar collapses
    await TestHelpers.takeScreenshot(page, 'ui-search-4-after-close');

    // Settings slide-over panel
    await page.locator('[data-testid="nav-settings"]').click();
    await expect(page.locator('[data-testid="settings-view"]')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await TestHelpers.takeScreenshot(page, 'ui-settings-slideover');

    await TestHelpers.closeApp(app);
  });

  test('medium (900x600) and minimum (640x400) sizes - toolbar, search, sidebar', async () => {
    const { app, page } = await TestHelpers.launchApp();

    // Medium: sidebar open, toolbar visible and not overflowing
    await resizeWindow(app, page, 900, 600);
    await expect(page.locator('[data-testid="nav-library"]')).toBeVisible();
    const toolbar = page.locator('.MuiToolbar-root, [class*="TopToolbar"]');
    if ((await toolbar.count()) > 0) {
      await expect(toolbar.first()).toBeVisible();
    }
    await TestHelpers.takeScreenshot(page, 'ui-medium-900x600-library');

    // Minimum: sidebar open
    await resizeWindow(app, page, 640, 400);
    await TestHelpers.takeScreenshot(page, 'ui-min-640x400-sidebar-open');

    // Minimum: search bar open and close
    await TestHelpers.takeScreenshot(page, 'ui-search-min-1-before');
    const searchToggle = page.locator(SEARCH_TOGGLE);
    await expect(searchToggle).toBeVisible();
    await searchToggle.click();
    await expect(page.locator(SEARCH_INPUT)).toBeVisible();
    await TestHelpers.takeScreenshot(page, 'ui-search-min-2-open');
    await searchToggle.click();
    await expect(page.locator(SEARCH_INPUT)).toBeHidden();
    await TestHelpers.takeScreenshot(page, 'ui-search-min-3-after-close');

    // Minimum: sidebar closed, tracks still visible
    await page.locator('[data-testid="sidebar-toggle-close"]').click();
    await expect(page.locator('[data-testid="nav-library"]')).toBeHidden();
    await TestHelpers.takeScreenshot(page, 'ui-min-640x400-sidebar-closed');
    await expect(page.locator('[data-track-id]').first()).toBeVisible();

    await TestHelpers.closeApp(app);
  });

  test('playlist view with unified toolbar', async () => {
    const { app, page } = await TestHelpers.launchApp();

    // Click on a playlist
    await page.getByText('Test Playlist', { exact: true }).click();
    await TestHelpers.waitForTrackCount(page, 3);

    // Verify sidebar stayed open (Phase 1)
    await expect(page.locator('[data-testid="nav-library"]')).toBeVisible();

    // Title is hidden when sidebar is open (matches SidebarToggle pattern).
    // Close sidebar so the playlist name becomes visible for this assertion.
    await page.locator('[data-testid="sidebar-toggle-close"]').click();

    const playlistHeading = page.locator('h2');
    await expect(playlistHeading).toContainText('Test Playlist');

    await TestHelpers.takeScreenshot(page, 'ui-playlist-unified-toolbar');

    await TestHelpers.closeApp(app);
  });
});
