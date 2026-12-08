import path from 'path';
import { test, expect, ElectronApplication, Page } from '@playwright/test';
import { TestHelpers } from './helpers/test-helpers';

// Mirrors src/renderer/utils/sidebarWidth.ts.
const DEFAULT_WIDTH = 200;
const MIN_WIDTH = 160;
const MAX_WIDTH = 360;
const MAIN_MIN_WIDTH = 440;

// The smallest window the app allows (BrowserWindow minWidth/minHeight).
const SMALLEST_WINDOW = { width: 640, height: 400 };
const DEFAULT_WINDOW = { width: 1024, height: 728 };

const LONG_PLAYLIST_NAME =
  'Late Night Drives Through The City With The Windows Down';

const handle = (page: Page) =>
  page.locator('[data-testid="sidebar-resize-handle"]');

/** Outer width of the sidebar's drawer panel, including its border. */
const sidebarWidth = (page: Page) =>
  page
    .locator('[data-testid="sidebar"]')
    .evaluate((el) =>
      Math.round(el.closest('.MuiDrawer-paper')!.getBoundingClientRect().width),
    );

/** Left edge and width of the track table, which sits right of the sidebar. */
const tableBox = (page: Page) =>
  page.locator('[data-testid="vt-container"]').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), width: Math.round(r.width) };
  });

const savedWidth = (page: Page) =>
  page.evaluate(
    async () => (await window.electron.settings.get()).sidebarWidth,
  );

async function setWindowSize(
  app: ElectronApplication,
  page: Page,
  size: { width: number; height: number },
) {
  const win = await app.browserWindow(page);
  await win.evaluate((w, s) => w.setSize(s.width, s.height), size);
  await expect
    .poll(() => page.evaluate(() => window.innerWidth))
    .toBe(size.width);
}

/** Drag the handle horizontally by `dx` pixels, in small steps like a user. */
async function dragHandle(page: Page, dx: number, release = true) {
  const box = await handle(page).boundingBox();
  if (!box) throw new Error('resize handle not visible');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 12 });
  if (release) await page.mouse.up();
}

/** Sidebar and table settle to the given width with nothing overlapping. */
async function expectSidebarWidth(page: Page, width: number) {
  await expect.poll(() => sidebarWidth(page)).toBe(width);
  await expect(handle(page)).toHaveAttribute('aria-valuenow', String(width));
  // The table slides along with the sidebar when it opens, so let it land.
  await expect.poll(async () => (await tableBox(page)).left).toBe(width);
  const table = await tableBox(page);
  const windowWidth = await page.evaluate(() => window.innerWidth);
  expect(table.width).toBeGreaterThanOrEqual(
    Math.min(MAIN_MIN_WIDTH, windowWidth - width) - 1,
  );
}

test.describe('Resizable sidebar', () => {
  let app: ElectronApplication;
  let page: Page;

  test.beforeEach(async () => {
    ({ app, page } = await TestHelpers.launchApp());
  });

  test.afterEach(async () => {
    await TestHelpers.closeApp(app);
  });

  test('drags between the limits and saves only on release', async () => {
    await expectSidebarWidth(page, DEFAULT_WIDTH);
    expect(await savedWidth(page)).toBeNull();

    // Mid-drag the sidebar follows the pointer but nothing is saved yet.
    await dragHandle(page, 80, false);
    await expect.poll(() => sidebarWidth(page)).toBe(DEFAULT_WIDTH + 80);
    const row = page.locator('[data-track-id]').first();
    await expect(row).toBeVisible();
    expect(await savedWidth(page)).toBeNull();
    await page.mouse.up();
    await expectSidebarWidth(page, DEFAULT_WIDTH + 80);
    await expect.poll(() => savedWidth(page)).toBe(DEFAULT_WIDTH + 80);

    // Far past either end stops at the limits.
    await dragHandle(page, 2000);
    await expectSidebarWidth(page, MAX_WIDTH);
    await dragHandle(page, -2000);
    await expectSidebarWidth(page, MIN_WIDTH);
    await expect.poll(() => savedWidth(page)).toBe(MIN_WIDTH);

    // The track table still works at both extremes.
    await expect(row).toBeVisible();
  });

  test('double-click restores the default width', async () => {
    await dragHandle(page, 100);
    await expectSidebarWidth(page, DEFAULT_WIDTH + 100);
    await handle(page).dblclick();
    await expectSidebarWidth(page, DEFAULT_WIDTH);
    await expect.poll(() => savedWidth(page)).toBeNull();
  });

  test('keyboard resizes the focused handle', async () => {
    await handle(page).focus();
    await page.keyboard.press('ArrowRight');
    await expectSidebarWidth(page, DEFAULT_WIDTH + 10);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expectSidebarWidth(page, DEFAULT_WIDTH - 10);
    await page.keyboard.press('End');
    await expectSidebarWidth(page, MAX_WIDTH);
    await page.keyboard.press('Home');
    await expectSidebarWidth(page, MIN_WIDTH);
    await expect.poll(() => savedWidth(page)).toBe(MIN_WIDTH);
  });

  test('closing and reopening the sidebar keeps its width', async () => {
    await dragHandle(page, 60);
    await expectSidebarWidth(page, DEFAULT_WIDTH + 60);

    await page.locator('[data-testid="sidebar-toggle-close"]').click();
    await expect(handle(page)).toHaveCount(0);
    // The table takes the whole window while the sidebar is hidden.
    await expect.poll(async () => (await tableBox(page)).left).toBe(0);

    await page.locator('[data-testid="sidebar-toggle"]').click();
    await expectSidebarWidth(page, DEFAULT_WIDTH + 60);
  });

  test('smallest window caps the sidebar and keeps room for the table', async () => {
    await setWindowSize(app, page, SMALLEST_WINDOW);
    // At 640px the cap equals the default, so the default still fits.
    const cap = SMALLEST_WINDOW.width - MAIN_MIN_WIDTH;
    expect(cap).toBe(DEFAULT_WIDTH);
    await expectSidebarWidth(page, DEFAULT_WIDTH);
    await expect(handle(page)).toHaveAttribute('aria-valuemax', String(cap));

    await dragHandle(page, 300);
    await expectSidebarWidth(page, cap);
    await dragHandle(page, -300);
    await expectSidebarWidth(page, MIN_WIDTH);
    await TestHelpers.takeScreenshot(page, 'sidebar-resize-smallest-min');
  });

  test('preferred width shrinks with the window and comes back', async () => {
    await dragHandle(page, 2000);
    await expectSidebarWidth(page, MAX_WIDTH);

    await setWindowSize(app, page, SMALLEST_WINDOW);
    await expectSidebarWidth(page, SMALLEST_WINDOW.width - MAIN_MIN_WIDTH);
    // Intermediate size: capped by the table's minimum, not the max.
    await setWindowSize(app, page, { width: 720, height: 500 });
    await expectSidebarWidth(page, 720 - MAIN_MIN_WIDTH);

    await setWindowSize(app, page, DEFAULT_WINDOW);
    await expectSidebarWidth(page, MAX_WIDTH);
    // Resizing the window never rewrites the saved preference.
    expect(await savedWidth(page)).toBe(MAX_WIDTH);
  });

  test('width survives a relaunch', async () => {
    await dragHandle(page, 90);
    await expectSidebarWidth(page, DEFAULT_WIDTH + 90);
    await expect.poll(() => savedWidth(page)).toBe(DEFAULT_WIDTH + 90);
    await TestHelpers.closeApp(app);

    ({ app, page } = await TestHelpers.launchWithDatabase({
      dbPath: path.join(__dirname, 'fixtures/test-db.sqlite'),
    }));
    await TestHelpers.waitForTracks(page);
    await expectSidebarWidth(page, DEFAULT_WIDTH + 90);
  });

  test('screenshots across widths with a long playlist name', async () => {
    await page.locator('[data-testid="add-playlist-button"]').click();
    await page
      .locator('[data-testid="playlist-name-input"]')
      .fill(LONG_PLAYLIST_NAME);
    await page.locator('[data-testid="create-playlist-button"]').click();
    const playlistRow = page
      .locator('[data-playlist-id]')
      .filter({ hasText: LONG_PLAYLIST_NAME });
    await expect(playlistRow).toBeVisible();

    await TestHelpers.settleAnimations(page);
    await TestHelpers.takeScreenshot(page, 'sidebar-resize-default');

    await dragHandle(page, -2000);
    await expectSidebarWidth(page, MIN_WIDTH);
    await TestHelpers.takeScreenshot(page, 'sidebar-resize-min');

    await dragHandle(page, 2000);
    await expectSidebarWidth(page, MAX_WIDTH);
    await TestHelpers.takeScreenshot(page, 'sidebar-resize-max');

    await handle(page).hover();
    await page.waitForTimeout(400); // hover reveal has a short delay
    await TestHelpers.takeScreenshot(page, 'sidebar-resize-hover');

    await setWindowSize(app, page, { width: 1600, height: 900 });
    await expectSidebarWidth(page, MAX_WIDTH);
    await TestHelpers.takeScreenshot(page, 'sidebar-resize-wide-window');

    await setWindowSize(app, page, SMALLEST_WINDOW);
    await TestHelpers.settleAnimations(page);
    await TestHelpers.takeScreenshot(page, 'sidebar-resize-smallest-capped');
  });
});
