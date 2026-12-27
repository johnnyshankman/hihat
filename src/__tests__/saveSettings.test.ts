import type { Settings } from '../types/dbTypes';
import { queryClient } from '../renderer/queries/client';
import { queryKeys } from '../renderer/queries/keys';
import {
  getSettingsSnapshot,
  saveSettings,
} from '../renderer/queries/settings';

const update = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  update.mockReset().mockResolvedValue(true);
  Object.assign(window, { electron: { settings: { update } } });
  queryClient.setQueryData(queryKeys.settings, {
    theme: 'dark',
    volume: 1,
  } as Settings);
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('saveSettings', () => {
  it('shows changes at once and saves a burst of them together', () => {
    saveSettings({ theme: 'light' });
    saveSettings({ volume: 0.5 });
    saveSettings({ volume: 0.4 });
    expect(getSettingsSnapshot()).toMatchObject({
      theme: 'light',
      volume: 0.4,
    });
    expect(update).not.toHaveBeenCalled();

    jest.runAllTimers();
    expect(update.mock.calls).toEqual([[{ theme: 'light', volume: 0.4 }]]);
  });

  it('saves right away when the window goes away', () => {
    saveSettings({ theme: 'light' });
    window.dispatchEvent(new Event('pagehide'));
    jest.runAllTimers();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('puts back what a failed save replaced, but keeps newer changes', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation();
    update.mockRejectedValueOnce(new Error('disk full'));
    saveSettings({ theme: 'light', volume: 0.5 });
    jest.advanceTimersByTime(300);
    saveSettings({ volume: 0.2 });
    await Promise.resolve();
    await Promise.resolve();
    expect(getSettingsSnapshot()).toMatchObject({ theme: 'dark', volume: 0.2 });
    consoleError.mockRestore();
  });
});
