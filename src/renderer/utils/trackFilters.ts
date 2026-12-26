import type { Track } from '../../types/dbTypes';

export interface TrackFilters {
  /** Browser panel selection; null shows everything. */
  artist?: string | null;
  album?: string | null;
  search?: string;
}

/**
 * Apply the browser panel and search filters. What's on screen and what
 * Next plays both go through here, so they can't disagree.
 */
export function filterTracks(
  tracks: Track[],
  { artist, album, search }: TrackFilters,
): Track[] {
  if (!artist && !album && !search) return tracks;
  const term = search?.toLowerCase();
  return tracks.filter(
    (track) =>
      (!artist ||
        (track.albumArtist || track.artist || 'Unknown Artist') === artist) &&
      (!album || (track.album || 'Unknown Album') === album) &&
      (!term ||
        [
          track.title,
          track.artist,
          track.album,
          track.albumArtist,
          track.genre,
        ].some((value) => value?.toLowerCase().includes(term))),
  );
}
