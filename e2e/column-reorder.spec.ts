import {
  test,
  expect,
  _electron as electron,
  ElectronApplication,
} from '@playwright/test';
import path from 'path';
import fs from 'fs';
import sqlite3 from 'sqlite3';
import { TestHelpers } from './helpers/test-helpers';

/**
 * Helper to update the columnOrder value in the test database
 * after it has been initialized by TestHelpers.
 */
function updateColumnOrderInDb(
  dbPath: string,
  columnOrder: string[],
): Promise<void> {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        reject(err);
        return;
      }

      db.run(
        `UPDATE settings SET columnOrder = ? WHERE id = 'app-settings'`,
        [JSON.stringify(columnOrder)],
        (runErr) => {
          db.close();
          if (runErr) {
            reject(runErr);
          } else {
            resolve();
          }
        },
      );
    });
  });
}

/**
 * Helper to read column header labels from left to right (excluding filler).
 */
async function getColumnOrder(
  page: Awaited<ReturnType<ElectronApplication['firstWindow']>>,
): Promise<string[]> {
  return page.evaluate(() => {
    const headers = document.querySelectorAll(
      '.vt-thead th:not(.vt-th-filler)',
    );
    return Array.from(headers).map((th) => th.textContent?.trim() || '');
  });
}

test.describe('Column Reorder', () => {
  test('drag column header to reorder', async () => {
    const { app, page } = await TestHelpers.launchApp();

    // Wait for the library table to render
    await page.waitForSelector('.vt-table', { timeout: 10000 });

    // Get initial column order
    const initialOrder = await getColumnOrder(page);
    expect(initialOrder.length).toBeGreaterThan(2);

    // Dispatch synthetic HTML5 drag events from browser context with
    // async pauses so React processes state updates between events.
    const dragResult = await page.evaluate(async () => {
      const headers = document.querySelectorAll(
        '.vt-thead th:not(.vt-th-filler)',
      );
      const arr = Array.from(headers);
      const srcTh = arr.find((h) => h.textContent?.trim() === 'Artist');
      const dstTh = arr.find((h) => h.textContent?.trim() === 'Album');
      if (!srcTh || !dstTh) return false;

      const wait = () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 100);
        });

      const dt = new DataTransfer();
      dt.effectAllowed = 'move';

      srcTh.dispatchEvent(
        new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }),
      );
      await wait(); // let React update dragColumnId state

      dstTh.dispatchEvent(
        new DragEvent('dragover', {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
      dstTh.dispatchEvent(
        new DragEvent('drop', {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
      srcTh.dispatchEvent(
        new DragEvent('dragend', { bubbles: true, dataTransfer: dt }),
      );
      return true;
    });

    expect(dragResult).toBe(true);

    // Artist should have moved — its position should differ from original
    // (the exact result depends on drag direction, but it should change).
    // Polling the header order waits for React to commit the new order.
    await expect.poll(() => getColumnOrder(page)).not.toEqual(initialOrder);

    await TestHelpers.closeApp(app);
  });

  test('pre-seeded column order is respected on boot', async () => {
    const testDbPath = path.join(__dirname, 'fixtures/test-db.sqlite');
    const songsPath = path.join(__dirname, 'fixtures/test-songs-large');

    // Clean test database for fresh start
    if (fs.existsSync(testDbPath)) {
      fs.unlinkSync(testDbPath);
    }

    // Initialize the test database with seed data
    await TestHelpers.initializeTestDatabase(testDbPath, songsPath);

    // Set a custom column order where Album comes before Artist
    const customOrder = [
      'title',
      'album',
      'artist',
      'albumArtist',
      'genre',
      'duration',
      'playCount',
      'lastPlayed',
      'dateAdded',
      'trackNumber',
    ];
    await updateColumnOrderInDb(testDbPath, customOrder);

    // Launch the app with the pre-seeded database
    const appPath = path.join(__dirname, '../release/app');
    const mainJsPath = path.join(appPath, 'dist/main/main.js');

    if (!fs.existsSync(mainJsPath)) {
      throw new Error(
        'Application not built. Please run "npm run build" first.',
      );
    }

    const app: ElectronApplication = await electron.launch({
      args: [appPath],
      env: {
        ...process.env,
        NODE_ENV: 'test',
        TEST_MODE: 'true',
        TEST_DB_PATH: testDbPath,
        TEST_SONGS_PATH: songsPath,
      },
      timeout: 30000,
    });

    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');

    // Wait for the library table to render
    await page.waitForSelector('.vt-table', { timeout: 20000 });

    // Read the column header order
    const headerOrder = await getColumnOrder(page);

    // Album should come before Artist in the rendered order
    const albumIdx = headerOrder.indexOf('Album');
    const artistIdx = headerOrder.indexOf('Artist');
    expect(albumIdx).toBeLessThan(artistIdx);

    // This order was saved before the Disc column existed: it goes last, and
    // can still be dragged.
    expect(headerOrder.at(-1)).toBe('Disc');
    await page
      .locator('th', { hasText: /^Disc$/ })
      .dragTo(page.locator('th', { hasText: /^Genre$/ }));
    await expect
      .poll(async () => {
        const order = await getColumnOrder(page);
        return order.indexOf('Genre') - order.indexOf('Disc');
      })
      .toBe(1);

    await TestHelpers.closeApp(app);
  });

  test('column resize still works after reorder', async () => {
    const { app, page } = await TestHelpers.launchApp();

    // Wait for the library table to render
    await page.waitForSelector('.vt-table', { timeout: 10000 });

    // Get the Artist header width and resize handle position
    const artistHeader = await page.evaluate(() => {
      const headers = document.querySelectorAll('th');
      const arr = Array.from(headers);
      const artistTh = arr.find(
        (header) => header.textContent?.trim() === 'Artist',
      );
      if (!artistTh) return null;
      const rect = artistTh.getBoundingClientRect();
      return {
        width: rect.width,
        right: rect.right,
        top: rect.top,
        height: rect.height,
      };
    });

    expect(artistHeader).not.toBeNull();
    const initialWidth = artistHeader!.width;

    // Drag the resize handle 100px to the right
    const handleX = artistHeader!.right - 2;
    const handleY = artistHeader!.top + artistHeader!.height / 2;

    await page.mouse.move(handleX, handleY);
    await page.mouse.down();
    await page.mouse.move(handleX + 100, handleY, { steps: 10 });
    await page.mouse.up();

    // Get the new width
    const readArtistWidth = () =>
      page.evaluate(() => {
        const headers = document.querySelectorAll('th');
        const arr = Array.from(headers);
        const artistTh = arr.find(
          (header) => header.textContent?.trim() === 'Artist',
        );
        return artistTh ? (artistTh as HTMLElement).offsetWidth : null;
      });

    // Poll the measured width: the resize commits on the next paint, so this
    // settles immediately instead of after a guessed delay.
    await expect.poll(readArtistWidth).toBeGreaterThan(initialWidth + 50);
    const newArtistWidth = await readArtistWidth();
    expect(newArtistWidth).not.toBeNull();
    expect(newArtistWidth!).toBeGreaterThan(initialWidth + 50);

    await TestHelpers.closeApp(app);
  });
});
