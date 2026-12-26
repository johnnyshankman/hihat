import type { Track } from '../../types/dbTypes';
import { UNKNOWN_ARTIST } from '../../types/trackDefaults';

export interface AlbumGroup {
  key: string;
  artist: string;
  album: string;
  tracks: Track[];
  isMultiDisc: boolean;
  /** Some track is credited to someone other than the album artist. */
  hasGuestArtists: boolean;
}

// One shared collator: localeCompare with options builds a new one per call,
// which is far too slow for sorting a large library.
const collator = new Intl.Collator(undefined, { sensitivity: 'base' });

/** Ignore a leading "The", as the track table and browser panel do. */
const sortName = (name: string) => name.replace(/^the /i, '');

/** Lower numbers first, missing numbers last. */
function compareNumbers(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

function compareAlbumTracks(a: Track, b: Track): number {
  return (
    // Files without a disc number belong to the first disc.
    (a.discNumber || 1) - (b.discNumber || 1) ||
    compareNumbers(a.trackNumber, b.trackNumber) ||
    collator.compare(a.title, b.title) ||
    collator.compare(a.filePath, b.filePath)
  );
}

/**
 * Group tracks into albums, ignoring case and stray spaces in the tags.
 * Albums are ordered by artist then title; tracks by disc then number.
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
    tracks: group.tracks.sort(compareAlbumTracks),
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
