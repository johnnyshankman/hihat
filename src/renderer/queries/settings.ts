import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Settings } from '../../types/dbTypes';
import useUIStore from '../stores/uiStore';
import { queryClient } from './client';
import { queryKeys } from './keys';

/**
 * Stable default `columns` visibility map for components that render
 * before the settings query resolves. Matches the in-memory initial
 * state the Zustand `settingsAndPlaybackStore` used to ship with so
 * cold-render visibility looks identical pre/post-refactor.
 */
export const DEFAULT_COLUMNS: Settings['columns'] = {
  title: true,
  artist: true,
  album: true,
  albumArtist: true,
  genre: true,
  duration: true,
  playCount: true,
  dateAdded: true,
  lastPlayed: false,
  discNumber: true,
};

/**
 * Non-hook snapshot of the settings cache. Use only from non-React
 * code paths (utility modules, callbacks fired from outside the React
 * tree, store actions) — components should call `useSettings()` so
 * they re-render when the cache changes.
 *
 * Returns `undefined` (rather than a default Settings object) on
 * purpose so callers can later differentiate "cache hasn't loaded
 * yet" from "loaded, here's the data" if a use case ever needs that
 * distinction. Today every consumer falls back to a stable default
 * when the cache hasn't warmed.
 */
export function getSettingsSnapshot(): Settings | undefined {
  return queryClient.getQueryData<Settings>(queryKeys.settings);
}

/** Read the application settings. */
export function useSettings() {
  return useQuery<Settings>({
    queryKey: queryKeys.settings,
    queryFn: () => window.electron.settings.get(),
  });
}

// Longer than the switch, checkbox and hover animations.
const SAVE_DELAY_MS = 250;
let saveTimer: number | undefined;
/** Changes on screen but not on disk yet, and what they replaced. */
let unsaved: {
  changes: Partial<Settings>;
  previous: Partial<Settings>;
} | null = null;

function mergeIntoCache(partial: Partial<Settings>): void {
  queryClient.setQueryData<Settings>(queryKeys.settings, (old) =>
    old ? { ...old, ...partial } : old,
  );
}

function flushSettings(): void {
  window.clearTimeout(saveTimer);
  if (!unsaved) return;
  const { changes, previous } = unsaved;
  unsaved = null;
  window.electron.settings.update(changes).catch((err: unknown) => {
    // Newer unsaved changes to the same settings win over the rollback.
    mergeIntoCache({ ...previous, ...unsaved?.changes });
    console.error('Failed to update settings:', err);
    useUIStore
      .getState()
      .showNotification('Failed to update settings', 'error');
  });
}

/**
 * Change settings: on screen before this returns, on disk once things settle.
 *
 * Every save rewrites the whole database file and blocks the main process,
 * which also delivers mouse input. Waiting keeps that out of the animation
 * the change set off, and turns a burst of changes into one save.
 */
export function saveSettings(partial: Partial<Settings>): void {
  const current = getSettingsSnapshot();
  const replaced = current
    ? Object.fromEntries(
        Object.keys(partial).map((key) => [
          key,
          current[key as keyof Settings],
        ]),
      )
    : {};
  unsaved = {
    changes: { ...unsaved?.changes, ...partial },
    previous: { ...replaced, ...unsaved?.previous },
  };
  mergeIntoCache(partial);
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushSettings, SAVE_DELAY_MS);
}

// Don't lose a change made just before quitting or reloading.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushSettings);
}

/**
 * Update settings and wait for the save, for the rare caller that needs it on
 * disk before going on. Everything else uses `saveSettings`.
 *
 * The IPC contract accepts `Partial<Settings>` and merges on the main side
 * (see settings:update handler), so concurrent writes to different fields
 * no longer race. Optimistic update mirrors the merge in the cache; if the
 * persist fails, we restore the previous state.
 */
export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (partial: Partial<Settings>) =>
      window.electron.settings.update(partial),
    onMutate: async (partial) => {
      await qc.cancelQueries({ queryKey: queryKeys.settings });
      const prev = qc.getQueryData<Settings>(queryKeys.settings);
      qc.setQueryData<Settings>(queryKeys.settings, (old) =>
        old ? { ...old, ...partial } : old,
      );
      return { prev };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(queryKeys.settings, ctx.prev);
      console.error('Failed to update settings:', err);
      useUIStore
        .getState()
        .showNotification('Failed to update settings', 'error');
    },
    // No invalidate: the optimistic merge is what we just wrote.
  });
}

/** Switch the library between Songs and Albums. */
export function setLibraryViewMode(
  libraryViewMode: Settings['libraryViewMode'],
): void {
  const previous = getSettingsSnapshot()?.libraryViewMode;
  if (!previous || previous === libraryViewMode) return;
  saveSettings({ libraryViewMode });
}
