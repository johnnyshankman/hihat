import { test, expect, Locator, Page } from '@playwright/test';
import { TestHelpers } from './helpers/test-helpers';

/** Ids of every row the virtualizer currently has mounted. */
const renderedTrackIds = (page: Page) =>
  page
    .locator('[data-track-id]')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-track-id')));

/** Scroll the container to the bottom and wait a frame for the re-range. */
async function scrollToBottom(container: Locator) {
  await container.evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        el.scrollTop = el.scrollHeight;
        requestAnimationFrame(() => resolve());
      }),
  );
}

test.describe('Large Library (200+ tracks)', () => {
  test('should scroll through large library and reach the last track', async () => {
    const { app, page } = await TestHelpers.launchApp();

    // Get the scrollable table container
    const tableContainer = page.locator('[data-testid="vt-container"]').first();
    await expect(tableContainer).toBeVisible();

    // Click a row first so the table has focus, as a user would
    const firstRow = page.locator('[data-track-id]').first();
    await firstRow.click();
    await expect(firstRow).toHaveClass(/vt-row-selected/);

    // Scroll to the bottom. The virtualizer re-ranges asynchronously, so poll
    // the rendered ids until rows from the end of the list appear rather than
    // scrolling-then-sleeping repeatedly.
    await scrollToBottom(tableContainer);
    await expect
      .poll(
        async () => {
          await scrollToBottom(tableContainer);
          const ids = await renderedTrackIds(page);
          return ids.some(
            (id) =>
              id === 'test-large-200' ||
              !!id?.includes('test-large-19') ||
              !!id?.includes('test-large-20'),
          );
        },
        { timeout: 15000 },
      )
      .toBe(true);

    await TestHelpers.takeScreenshot(page, 'large-library-scrolled-to-bottom');

    await TestHelpers.closeApp(app);
  });

  test('should search within large library', async () => {
    const { app, page } = await TestHelpers.launchApp();

    // Get initial track count (visible in viewport)
    const initialCount = await page.locator('[data-track-id]').count();

    // Click the search toggle button
    await page.locator('[aria-label="Show/Hide search"]').click();
    const searchInput = page.locator('[data-testid="search-input"]');
    await expect(searchInput).toBeVisible();

    // Every rendered row matching the term is the signal that the debounced
    // filter has applied — the unfiltered library renders many other artists,
    // so this can't pass before the search lands.
    await searchInput.fill('Aurora Synth');
    await expect(
      page.locator('[data-track-id]').filter({ hasNotText: 'Aurora Synth' }),
    ).toHaveCount(0);

    const filteredCount = await page.locator('[data-track-id]').count();
    expect(filteredCount).toBeGreaterThan(0);
    expect(filteredCount).toBeLessThan(initialCount);

    // Clear search and verify all tracks return
    await searchInput.clear();
    await expect
      .poll(() => page.locator('[data-track-id]').count())
      .toBeGreaterThanOrEqual(initialCount);

    await TestHelpers.takeScreenshot(page, 'large-library-search-results');

    await TestHelpers.closeApp(app);
  });
});
