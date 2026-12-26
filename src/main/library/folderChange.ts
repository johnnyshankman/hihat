/**
 * Carrying a library's history over to a new music folder.
 *
 * Pure logic, no database or file access: given the songs in the current
 * library and the songs found in the new folder, work out which are the
 * same song, so play counts and playlists can follow them.
 */

import path from 'path';
import type { Playlist, Track } from '../../types/dbTypes';
import { UNKNOWN_ARTIST } from '../../types/trackDefaults';

export type FoundTrack = Omit<Track, 'id'>;

/**
 * Two files count as the same recording by length when they're this
 * close. Encoders pad the same song by slightly different amounts.
 */
const DURATION_TOLERANCE_SECONDS = 2;

/**
 * Generate a composite key for track deduplication
 * @param track - Track or partial track with metadata fields
 * @returns Lowercase composite key string
 */
export function getTrackKey(
  track: Pick<Track, 'title' | 'artist' | 'albumArtist' | 'album'>,
): string {
  return `${track.title.toLowerCase()}|${track.artist.toLowerCase()}|${track.albumArtist.toLowerCase()}|${track.album.toLowerCase()}`;
}

function similarDuration(a: FoundTrack, b: FoundTrack): boolean {
  return Math.abs(a.duration - b.duration) <= DURATION_TOLERANCE_SECONDS;
}

export interface FolderChange {
  /** The new library. Matched songs keep their id and history. */
  tracks: Track[];
  /** Current track id -> id in the new library, for every matched song. */
  idMap: Map<string, string>;
}

/**
 * Match current songs to the ones found in the new folder. In order:
 *
 *   1. The very same file (the folders overlap).
 *   2. The same title, artist, album artist and album, which is what
 *      hihat already treats as the same song when it scans. Songs with
 *      no artist tag say too little on their own ("Track 01"), so those
 *      must also be about the same length.
 *   3. The same place inside the folder and about the same length, for
 *      songs whose tags were edited in only one of the two copies. Only
 *      for new songs nothing matched by 1 or 2: a file name like
 *      "01.mp3" must not hand a song's history to a different song.
 *
 * The very same file also keeps its current tags. They were read into
 * the library before, and may have been edited since the scan read them.
 *
 * Several current songs can match one new song, because a scan keeps a
 * single copy of duplicates. Their history is combined.
 */
export function carryHistoryOver({
  current,
  currentRoot,
  found,
  newRoot,
  createId,
}: {
  current: Track[];
  currentRoot: string;
  found: FoundTrack[];
  newRoot: string;
  createId: () => string;
}): FolderChange {
  // macOS can hand back the same name composed or decomposed.
  const nfc = (value: string) => value.normalize('NFC');
  const byFile = new Map<string, FoundTrack>();
  const byKey = new Map<string, FoundTrack>();
  const byPlace = new Map<string, FoundTrack>();
  found.forEach((track) => {
    byFile.set(nfc(track.filePath), track);
    byKey.set(nfc(getTrackKey(track)), track);
    byPlace.set(nfc(path.relative(newRoot, track.filePath)), track);
  });

  const findByFileOrTags = (track: Track): FoundTrack | undefined => {
    const sameFile = byFile.get(nfc(track.filePath));
    if (sameFile) return sameFile;

    const sameTags = byKey.get(nfc(getTrackKey(track)));
    const hasArtist =
      track.artist.toLowerCase() !== UNKNOWN_ARTIST.toLowerCase();
    return sameTags && (hasArtist || similarDuration(track, sameTags))
      ? sameTags
      : undefined;
  };

  const matches = new Map<FoundTrack, Track[]>();
  const unmatched: Track[] = [];
  current.forEach((track) => {
    const match = findByFileOrTags(track);
    if (match) matches.set(match, [...(matches.get(match) ?? []), track]);
    else unmatched.push(track);
  });

  if (currentRoot) {
    unmatched.forEach((track) => {
      const samePlace = byPlace.get(
        nfc(path.relative(currentRoot, track.filePath)),
      );
      if (
        samePlace &&
        !matches.has(samePlace) &&
        similarDuration(track, samePlace)
      ) {
        matches.set(samePlace, [track]);
      }
    });
  }

  const idMap = new Map<string, string>();
  const tracks = found.map((track): Track => {
    const previous = matches.get(track);
    if (!previous) return { ...track, id: createId() };

    const { id } = previous[0];
    previous.forEach((old) => idMap.set(old.id, id));
    const played = previous
      .map((old) => old.lastPlayed)
      .filter((date): date is string => !!date)
      .sort();
    const sameFile = previous.find(
      (old) => nfc(old.filePath) === nfc(track.filePath),
    );
    return {
      ...(sameFile ?? track),
      filePath: track.filePath,
      id,
      playCount: previous.reduce((sum, old) => sum + old.playCount, 0),
      lastPlayed: played[played.length - 1] ?? null,
      dateAdded: previous.map((old) => old.dateAdded).sort()[0],
    };
  });

  return { tracks, idMap };
}

/**
 * Point playlists at the new library: matched songs keep their place,
 * songs that didn't carry over drop out. Returns only the playlists that
 * changed.
 */
export function remapPlaylists(
  playlists: Playlist[],
  idMap: Map<string, string>,
): Playlist[] {
  return playlists.flatMap((playlist) => {
    if (playlist.isSmart) return [];
    const trackIds = [
      ...new Set(
        playlist.trackIds
          .map((id) => idMap.get(id))
          .filter((id): id is string => id !== undefined),
      ),
    ];
    const unchanged =
      trackIds.length === playlist.trackIds.length &&
      trackIds.every((id, i) => id === playlist.trackIds[i]);
    return unchanged ? [] : [{ ...playlist, trackIds }];
  });
}
