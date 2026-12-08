import {
  MAIN_CONTENT_MIN_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  sidebarMaxWidth,
} from '../renderer/utils/sidebarWidth';

describe('sidebarWidth', () => {
  it('caps at the absolute max on wide windows', () => {
    expect(sidebarMaxWidth(2000)).toBe(SIDEBAR_MAX_WIDTH);
    expect(clampSidebarWidth(1000, 2000)).toBe(SIDEBAR_MAX_WIDTH);
  });

  it('keeps room for the table on narrow windows', () => {
    expect(sidebarMaxWidth(720)).toBe(720 - MAIN_CONTENT_MIN_WIDTH);
    expect(clampSidebarWidth(SIDEBAR_MAX_WIDTH, 720)).toBe(280);
  });

  it('allows the default at the smallest supported window', () => {
    expect(clampSidebarWidth(SIDEBAR_DEFAULT_WIDTH, 640)).toBe(
      SIDEBAR_DEFAULT_WIDTH,
    );
  });

  it('never goes below the min, even if the window is tiny', () => {
    expect(clampSidebarWidth(10, 1024)).toBe(SIDEBAR_MIN_WIDTH);
    expect(clampSidebarWidth(300, 300)).toBe(SIDEBAR_MIN_WIDTH);
  });

  it('falls back to the default for non-finite input', () => {
    expect(clampSidebarWidth(Number.NaN, 1024)).toBe(SIDEBAR_DEFAULT_WIDTH);
  });

  it('rounds fractional widths', () => {
    expect(clampSidebarWidth(212.6, 1024)).toBe(213);
  });
});
