import { test, expect, Locator } from '@playwright/test';
import { TestHelpers } from './helpers/test-helpers';

/** Opacity of the handle's reveal line (its ::after). */
const lineOpacity = (handle: Locator) =>
  handle.evaluate((el) => getComputedStyle(el, '::after').opacity);

const lineColor = (handle: Locator) =>
  handle.evaluate((el) => getComputedStyle(el, '::after').backgroundColor);

/** Fade duration and timing function of the line. */
const lineFade = (handle: Locator) =>
  handle.evaluate((el) => {
    const s = getComputedStyle(el, '::after');
    return `${s.transitionDuration} ${s.transitionTimingFunction}`;
  });

/** Line offset from the handle's left edge, and the centered offset. */
const lineLeft = (handle: Locator) =>
  handle.evaluate((el) => {
    const line = getComputedStyle(el, '::after');
    return {
      left: line.left,
      centered: `${(el.clientWidth - parseFloat(line.width)) / 2}px`,
    };
  });

/** Hover hold before the line appears. */
const lineDelay = (handle: Locator) =>
  handle.evaluate((el) => getComputedStyle(el, '::after').transitionDelay);

test.describe('Resize handle style', () => {
  test('column and sidebar handles share the hover/drag line', async () => {
    const { app, page } = await TestHelpers.launchApp();

    const sidebarHandle = page.locator('[data-testid="sidebar-resize-handle"]');
    // First column's handle (Title).
    const columnHandle = page.locator('.vt-th-resize-handle').first();
    const titleHeader = page.locator('th.vt-th').first();

    // Hidden at rest, same color on both.
    await expect.poll(() => lineOpacity(columnHandle)).toBe('0');
    await expect.poll(() => lineOpacity(sidebarHandle)).toBe('0');
    expect(await lineColor(columnHandle)).toBe(await lineColor(sidebarHandle));
    // The column line sits over its divider (the handle's 1px left
    // border); the sidebar's is centered in its handle.
    expect((await lineLeft(columnHandle)).left).toBe('-1px');
    const sidebarLine = await lineLeft(sidebarHandle);
    expect(sidebarLine.left).toBe(sidebarLine.centered);
    // Same fade on both.
    expect(await lineFade(sidebarHandle)).toBe(await lineFade(columnHandle));

    // Hover reveals the line after the same short hold on both.
    await columnHandle.hover();
    await expect.poll(() => lineOpacity(columnHandle)).toBe('1');
    const delay = await lineDelay(columnHandle);
    expect(delay).not.toBe('0s');
    await sidebarHandle.hover();
    await expect.poll(() => lineOpacity(sidebarHandle)).toBe('1');
    expect(await lineDelay(sidebarHandle)).toBe(delay);
    await columnHandle.hover();
    await TestHelpers.takeScreenshot(page, 'column-resize-hover');

    // Moving away hides it again.
    await page.locator('[data-track-id]').nth(5).hover();
    await expect.poll(() => lineOpacity(columnHandle)).toBe('0');

    // While dragging, the line stays shown and the column resizes.
    const startWidth = await titleHeader.evaluate(
      (el) => el.getBoundingClientRect().width,
    );
    const box = await columnHandle.boundingBox();
    if (!box) throw new Error('column resize handle not visible');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 80, y + 120, { steps: 10 });
    await expect(columnHandle).toHaveAttribute('data-resizing', '');
    await expect.poll(() => lineOpacity(columnHandle)).toBe('1');
    await TestHelpers.takeScreenshot(page, 'column-resize-dragging');
    await page.mouse.up();

    await expect
      .poll(() =>
        titleHeader.evaluate((el) => el.getBoundingClientRect().width),
      )
      .toBeCloseTo(startWidth + 80, -1);
    await expect.poll(() => lineOpacity(columnHandle)).toBe('0');

    await TestHelpers.closeApp(app);
  });
});
