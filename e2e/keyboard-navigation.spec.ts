import { test, expect } from '@playwright/test';
import { TestHelpers } from './helpers/test-helpers';

test('a song can be found, played, paused and acted on without a mouse', async () => {
  const { app, page } = await TestHelpers.launchApp();
  const grid = page.getByRole('grid', { name: 'Songs' });
  const activeRow = () =>
    grid.evaluate((element) => {
      const id = element.getAttribute('aria-activedescendant');
      return id ? document.getElementById(id)?.dataset.trackId : undefined;
    });
  const selected = grid.locator('tr[aria-selected="true"]');

  // The arrow keys select, and Shift extends the selection.
  await grid.focus();
  await page.keyboard.press('ArrowDown');
  const first = await activeRow();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(selected).toHaveCount(2);
  await page.keyboard.press('ArrowDown');
  await expect(selected).toHaveCount(1);
  expect(await activeRow()).not.toBe(first);

  // The last song isn't rendered until the list scrolls there.
  await page.keyboard.press('End');
  await expect(grid.locator('tr.vt-row-active')).toBeInViewport();
  await page.keyboard.press('Home');
  await expect.poll(activeRow).toBe(first);

  // Return plays, and Space pauses.
  await page.keyboard.press('Enter');
  await TestHelpers.waitForPlaying(page);
  await expect(grid.locator('tr[aria-current="true"]')).toHaveAttribute(
    'data-track-id',
    first!,
  );
  await page.keyboard.press('Space');
  await TestHelpers.waitForPaused(page);

  // The song menu opens from the keyboard and gives the focus back.
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(grid).toBeFocused();

  // In a text field, Space types a space.
  await page.getByTestId('search-toggle').press('Enter');
  const search = page.getByTestId('search-input');
  await expect(search).toBeFocused();
  await page.keyboard.type('a b');
  await expect(search).toHaveValue('a b');
  await expect(
    page.getByRole('button', { name: 'Play', exact: true }),
  ).toBeVisible();

  await TestHelpers.closeApp(app);
});
