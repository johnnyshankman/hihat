import type { Track } from '../../types/dbTypes';
import { UNKNOWN_ARTIST } from '../../types/trackDefaults';
import { sortByDiscAndTrack } from './sortingFunctions';

export interface AlbumGroup {
  key: string;
  artist: string;
  album: string;
  tracks: Track[];
  /** Has songs beyond disc 1, so discs need telling apart. */
  isMultiDisc: boolean;
  /** Some track is credited to someone other than the album artist. */
  hasGuestArtists: boolean;
}

// One shared collator: localeCompare with options builds a new one per call,
// which is far too slow for sorting a large library.
const collator = new Intl.Collator(undefined, { sensitivity: 'base' });

/** Ignore a leading "The", as the track table and browser panel do. */
const sortName = (name: string) => name.replace(/^the /i, '');

/**
 * Group tracks into albums, ignoring case and stray spaces in the tags.
 * Albums are ordered by artist then title; tracks as in the Songs view.
 */
export function groupTracksByAlbum(tracks: Track[]): AlbumGroup[] {
  const groups = new Map<string, AlbumGroup>();
  tracks.forEach((track) => {
    const artist =
      track.albumArtist?.trim() || track.artist?.trim() || UNKNOWN_ARTIST;
    const album = track.album?.trim() || 'Unknown Album';
    const key = `${artist}\0${album}`.toLowerCase();
    const group = groups.get(key);
    if (group) group.tracks.push(track);
    else {
      groups.set(key, {
        key,
        artist,
        album,
        tracks: [track],
        isMultiDisc: false,
        hasGuestArtists: false,
      });
    }
  });

  const albums = Array.from(groups.values(), (group) => ({
    ...group,
    tracks: group.tracks.sort((a, b) => sortByDiscAndTrack(a, b, false)),
    isMultiDisc: group.tracks.some((t) => (t.discNumber || 1) > 1),
    hasGuestArtists: group.tracks.some(
      (t) => collator.compare(t.artist.trim(), group.artist) !== 0,
    ),
  }));
  return albums.sort(
    (a, b) =>
      collator.compare(sortName(a.artist), sortName(b.artist)) ||
      collator.compare(a.album, b.album),
  );
}
