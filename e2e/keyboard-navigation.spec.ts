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

  await page.keyboard.press('Escape');

  // In Albums, each album's songs come between its buttons and the next album.
  await page.getByTestId('nav-albums').press('Enter');
  const albums = page.getByTestId('album-view').getByRole('group');
  const firstSongs = albums.nth(0).getByRole('grid');
  const secondSongs = albums.nth(1).getByRole('grid');
  await albums.nth(0).getByRole('button', { name: /^More/ }).focus();
  await page.keyboard.press('Tab');
  await expect(firstSongs).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(
    albums.nth(1).getByRole('button', { name: /^Play/ }),
  ).toBeFocused();

  // The arrow keys carry on into the next album.
  await firstSongs.locator('[data-track-id]').last().click();
  await page.keyboard.press('ArrowDown');
  await expect(secondSongs).toBeFocused();
  await expect(secondSongs.locator('.vt-row-active')).toHaveCount(1);

  // F6 reaches the player without passing every album, and goes back again.
  await page.keyboard.press('F6');
  await expect(page.getByTestId('play-pause-button')).toBeFocused();
  await page.keyboard.press('Shift+F6');
  await expect(secondSongs).toBeFocused();

  // The arrow keys resize the sidebar, however quickly they're pressed.
  const divider = page.getByTestId('sidebar-resize-handle');
  const width = Number(await divider.getAttribute('aria-valuenow'));
  await divider.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', String(width + 20));

  await TestHelpers.closeApp(app);
});
