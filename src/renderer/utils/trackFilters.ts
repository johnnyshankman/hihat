import type { Track } from '../../types/dbTypes';
import { UNKNOWN_ARTIST } from '../../types/trackDefaults';

export interface TrackFilters {
  /** Browser panel selection; null shows everything. */
  artist?: string | null;
  album?: string | null;
  search?: string;
}

/** Whether a song matches a search, ignoring case. */
export function matchesSearch(
  track: Pick<Track, 'title' | 'artist' | 'album' | 'albumArtist' | 'genre'>,
  search: string,
): boolean {
  const term = search.toLowerCase();
  return [
    track.title,
    track.artist,
    track.album,
    track.albumArtist,
    track.genre,
  ].some((value) => value?.toLowerCase().includes(term));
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
  return tracks.filter(
    (track) =>
      (!artist ||
        (track.albumArtist || track.artist || UNKNOWN_ARTIST) === artist) &&
      (!album || (track.album || 'Unknown Album') === album) &&
      (!search || matchesSearch(track, search)),
  );
}
