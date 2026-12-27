import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Track } from '../../types/dbTypes';
import useUIStore from '../stores/uiStore';
import { queryKeys } from './keys';

/**
 * Read album art for a file path.
 *
 * Result is keyed on `filePath` and never goes stale by itself: only
 * `useSetAlbumArt` changes art, and it invalidates every entry. Several
 * components mounting `useAlbumArt(samePath)` share one IPC.
 *
 * Entries are full-size images, so unlike the rest of the cache they are
 * dropped soon after the last component using them unmounts. Keeping them
 * would hold a whole library's artwork in memory after one long scroll.
 */
export function useAlbumArt(
  filePath: string | null | undefined,
  options: { enabled?: boolean } = {},
) {
  return useQuery<string | null>({
    queryKey: queryKeys.albumArt(filePath ?? ''),
    queryFn: () => window.electron.albumArt.get(filePath as string),
    enabled: options.enabled !== false && Boolean(filePath),
    staleTime: Infinity,
    gcTime: 30_000,
  });
}

/** Replace (with an image the user picks) or remove several tracks' art. */
export function useSetAlbumArt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      trackIds,
      action,
    }: {
      trackIds: string[];
      action: 'choose' | 'remove';
    }) => window.electron.albumArt.setForTracks(trackIds, action),
    onSuccess: (result) =>
      result.canceled
        ? undefined
        : qc.invalidateQueries({ queryKey: queryKeys.allAlbumArt }),
    onError: (err) => {
      console.error('Failed to update album artwork:', err);
      useUIStore
        .getState()
        .showNotification('Failed to update album artwork', 'error');
    },
  });
}

/** Download album art for a track to the user's Downloads folder. */
export function useDownloadAlbumArt() {
  return useMutation({
    mutationFn: (track: Track) =>
      window.electron.fileSystem.downloadAlbumArt(track),
    onSuccess: (result) => {
      if (!result.success) {
        useUIStore
          .getState()
          .showNotification(
            result.message ?? 'Failed to download album art',
            'error',
          );
      }
    },
    onError: (err) => {
      console.error('Failed to download album art:', err);
      useUIStore
        .getState()
        .showNotification('Failed to download album art', 'error');
    },
  });
}
