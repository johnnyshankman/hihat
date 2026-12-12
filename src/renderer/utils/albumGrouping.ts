import type { Track } from '../../types/dbTypes';

export interface AlbumGroup {
  key: string;
  artist: string;
  album: string;
  tracks: Track[];
}

export function normalizeAlbumValue(value: string | null | undefined): string {
  return (value ?? '').trim().toLocaleLowerCase();
}

export function getAlbumArtist(track: Track): string {
  return track.albumArtist?.trim() || track.artist?.trim() || 'Unknown Artist';
}

export function getAlbumTitle(track: Track): string {
  return track.album?.trim() || 'Unknown Album';
}

function compareNullableNumbers(a: number | null, b: number | null): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

export function sortAlbumTracks(a: Track, b: Track): number {
  return (
    compareNullableNumbers(a.discNumber, b.discNumber) ||
    compareNullableNumbers(a.trackNumber, b.trackNumber) ||
    a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) ||
    a.filePath.localeCompare(b.filePath, undefined, { sensitivity: 'base' })
  );
}

export function groupTracksByAlbum(tracks: Track[]): AlbumGroup[] {
  const groups = new Map<string, AlbumGroup>();
  tracks.forEach((track) => {
    const artist = getAlbumArtist(track);
    const album = getAlbumTitle(track);
    const key = `${normalizeAlbumValue(artist)}\0${normalizeAlbumValue(album)}`;
    const group = groups.get(key);
    if (group) group.tracks.push(track);
    else groups.set(key, { key, artist, album, tracks: [track] });
  });

  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      tracks: group.tracks.slice().sort(sortAlbumTracks),
    }))
    .sort(
      (a, b) =>
        a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base' }) ||
        a.album.localeCompare(b.album, undefined, { sensitivity: 'base' }),
    );
}
