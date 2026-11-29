import { test, expect } from '@playwright/test';
import { TestHelpers } from './helpers/test-helpers';

test.describe('Library Management', () => {
  test('should verify test songs are loaded', async () => {
    const { app, page } = await TestHelpers.launchApp();

    // Verify we have songs loaded — virtualization renders only visible rows,
    // so check that a reasonable number are in the DOM (overscan covers ~56 rows)
    const songElements = await page.locator('[data-track-id]').count();
    expect(songElements).toBeGreaterThan(20);

    // Collect unique artists by scrolling through the entire virtualized table.
    // This avoids relying on page.content() which only sees the DOM slice.
    const allArtists = await page.evaluate(async () => {
      const artists = new Set<string>();
      const container = document.querySelector(
        '[data-testid="vt-container"]',
      ) as HTMLElement;
      if (!container) return Array.from(artists);

      // Scroll through the table in steps to capture all virtualized rows
      const { scrollHeight } = container;
      const step = 400;
      for (let pos = 0; pos <= scrollHeight; pos += step) {
        container.scrollTop = pos;
        // Allow React to re-render the virtualized rows
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => {
          requestAnimationFrame(resolve);
        });
        const rows = document.querySelectorAll('[data-track-id]');
        rows.forEach((row) => {
          // Artist is the second td cell (index 1)
          const artistCell = row.querySelectorAll('td')[1];
          if (artistCell?.textContent) {
            artists.add(artistCell.textContent.trim());
          }
        });
      }

      // Scroll back to top
      container.scrollTop = 0;
      return Array.from(artists);
    });

    // Verify specific test artists are present in the library
    expect(allArtists).toContain('Aurora Synth');
    expect(allArtists).toContain('The Jazz Collective');
    expect(allArtists).toContain('Rock Titans');
    expect(allArtists).toContain('Hip Hop Legends');
    expect(allArtists).toContain('Classical Masters');

    await TestHelpers.closeApp(app);
  });

  test('should sort songs by different columns', async () => {
    const { app, page } = await TestHelpers.launchApp();

    // Helper function to get song titles from the visible table rows
    const getSongTitles = async () => {
      // Get all table rows with track data
      const rows = await page.locator('[data-track-id]').all();

      // Get all title cells in parallel (first 10 for performance)
      const titles = await Promise.all(
        rows.slice(0, 10).map(async (row) => {
          const titleCell = row.locator('td').first();
          const title = await titleCell.textContent();
          return title ? title.trim() : '';
        }),
      );

      return titles;
    };

    // Helper function to get song artists from the visible table rows
    const getSongArtists = async () => {
      const rows = await page.locator('[data-track-id]').all();

      // Get all artist cells in parallel (first 10 for performance)
      const artists = await Promise.all(
        rows.slice(0, 10).map(async (row) => {
          const artistCell = row.locator('td').nth(1);
          const artist = await artistCell.textContent();
          return artist ? artist.trim() : '';
        }),
      );

      return artists;
    };

    // Check initial sort order (should be by artist ascending based on Library.tsx)
    let artists = await getSongArtists();

    // Verify initial sort is by Artist ascending
    // First artist alphabetically should be "Acoustic Sessions" or "Ambient Collective"
    expect(artists[0]).toMatch(/^A/); // First artist starts with A

    // Test sorting by Title column - ascending
    // Click the Title column header directly to sort ascending
    // The header's aria-sort attribute flips as soon as the table commits the
    // new sort, so it replaces every "click then sleep" pair below.
    const titleHeader = page.locator('th').filter({ hasText: 'Title' }).first();
    await titleHeader.click();
    await expect(titleHeader).toHaveAttribute('aria-sort', 'ascending');

    // Get titles after sorting by Title ascending
    let titles = await getSongTitles();
    // Titles should be sorted alphabetically
    const sortedTitles = [...titles].sort();
    expect(titles).toEqual(sortedTitles);

    // Test sorting by Title column - descending
    // Click the Title header again to toggle to descending
    await titleHeader.click();
    await expect(titleHeader).toHaveAttribute('aria-sort', 'descending');

    titles = await getSongTitles();
    // Titles should be sorted in reverse alphabetical order
    const reverseSortedTitles = [...titles].sort().reverse();
    expect(titles).toEqual(reverseSortedTitles);

    // Test sorting by Artist column - descending
    // Click Artist header once for ascending, then again for descending
    const artistHeader = page
      .locator('th')
      .filter({ hasText: 'Artist' })
      .first();
    await artistHeader.click();
    await expect(artistHeader).toHaveAttribute('aria-sort', 'ascending');
    await artistHeader.click();
    await expect(artistHeader).toHaveAttribute('aria-sort', 'descending');

    artists = await getSongArtists();
    // Artists should be sorted in reverse alphabetical order
    const reverseSortedArtists = [...artists].sort().reverse();
    expect(artists).toEqual(reverseSortedArtists);

    await TestHelpers.takeScreenshot(page, 'library-sorted-by-artist-desc');

    await TestHelpers.closeApp(app);
  });
});
