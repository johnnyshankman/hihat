import {
  carryHistoryOver,
  FoundTrack,
  remapPlaylists,
} from '../main/library/folderChange';
import type { Playlist, Track } from '../types/dbTypes';

const found = (
  filePath: string,
  title: string,
  extra: Partial<FoundTrack> = {},
): FoundTrack => ({
  filePath,
  title,
  artist: 'Artist',
  album: 'Album',
  albumArtist: 'Artist',
  genre: 'Genre',
  duration: 100,
  playCount: 0,
  dateAdded: '2026-01-01T00:00:00.000Z',
  lastPlayed: null,
  lyrics: null,
  trackNumber: null,
  totalTracks: null,
  discNumber: null,
  totalDiscs: null,
  year: null,
  bpm: null,
  composer: null,
  comment: null,
  ...extra,
});

const owned = (
  id: string,
  filePath: string,
  title: string,
  extra: Partial<Track> = {},
): Track => ({
  ...found(filePath, title, {
    playCount: 5,
    dateAdded: '2024-01-01T00:00:00.000Z',
    lastPlayed: '2025-06-01T00:00:00.000Z',
  }),
  id,
  ...extra,
});

const change = (current: Track[], songs: FoundTrack[]) => {
  let next = 0;
  return carryHistoryOver({
    current,
    currentRoot: '/old',
    found: songs,
    newRoot: '/new',
    createId: () => {
      next += 1;
      return `new-${next}`;
    },
  });
};

describe('carryHistoryOver', () => {
  test('matches by tags wherever the file sits, keeping id and history', () => {
    const { tracks } = change(
      [owned('a', '/old/x.mp3', 'Song')],
      [found('/new/deep/y.flac', 'SONG', { duration: 140 })],
    );
    expect(tracks).toEqual([
      expect.objectContaining({
        id: 'a',
        filePath: '/new/deep/y.flac',
        title: 'SONG',
        playCount: 5,
        dateAdded: '2024-01-01T00:00:00.000Z',
        lastPlayed: '2025-06-01T00:00:00.000Z',
      }),
    ]);
  });

  test('gives new songs a new id and leaves missing songs out', () => {
    const { tracks, idMap } = change(
      [owned('a', '/old/a.mp3', 'Gone')],
      [found('/new/b.mp3', 'Fresh')],
    );
    expect(tracks).toEqual([
      expect.objectContaining({ id: 'new-1', playCount: 0, lastPlayed: null }),
    ]);
    expect(idMap.size).toBe(0);
  });

  test('matches a retagged copy in the same place with the same length', () => {
    const current = [owned('a', '/old/Al/1.mp3', 'Before')];
    expect(
      change(current, [found('/new/Al/1.mp3', 'After', { duration: 101 })])
        .tracks[0].id,
    ).toBe('a');
    // Same file name, clearly a different recording.
    expect(
      change(current, [found('/new/Al/1.mp3', 'Other', { duration: 200 })])
        .tracks[0].id,
    ).toBe('new-1');
  });

  test('needs a similar length when there is no artist tag to go on', () => {
    const untagged = {
      artist: 'Unknown Artist',
      albumArtist: 'Unknown Artist',
    };
    const current = [owned('a', '/old/r/Track 01.mp3', 'Track 01', untagged)];
    const at = (duration: number) =>
      change(current, [
        found('/new/s/Track 01.mp3', 'Track 01', { ...untagged, duration }),
      ]).tracks[0].id;
    expect(at(100.5)).toBe('a');
    expect(at(250)).toBe('new-1');
  });

  test('matches the same file when one folder contains the other', () => {
    const { tracks } = change(
      [owned('a', '/new/sub/a.mp3', 'Old tags', { duration: 1 })],
      [found('/new/sub/a.mp3', 'New tags')],
    );
    expect(tracks[0].id).toBe('a');
  });

  test('keeps the current tags of the very same file', () => {
    const { tracks } = change(
      [owned('a', '/new/sub/a.mp3', 'Edited during the scan')],
      [found('/new/sub/a.mp3', 'Read before the edit')],
    );
    expect(tracks).toEqual([
      expect.objectContaining({
        id: 'a',
        title: 'Edited during the scan',
        playCount: 5,
      }),
    ]);
  });

  test.each([false, true])(
    'never merges a song into a different one at its old place (reversed: %s)',
    (reversed) => {
      const current = [
        owned('a', '/old/Al/01.mp3', 'Song A', { playCount: 50 }),
        owned('b', '/old/Al/02.mp3', 'Song B', { playCount: 3 }),
      ];
      const { tracks, idMap } = change(
        reversed ? current.reverse() : current,
        // Song A is gone and Song B moved up to its file name.
        [found('/new/Al/01.mp3', 'Song B')],
      );
      expect(tracks).toEqual([
        expect.objectContaining({ id: 'b', title: 'Song B', playCount: 3 }),
      ]);
      expect([...idMap]).toEqual([['b', 'b']]);
    },
  );

  test('treats composed and decomposed names as equal', () => {
    const { tracks } = change(
      [owned('a', '/old/x.mp3', 'Caf\u00e9')],
      [found('/new/y.mp3', 'Cafe\u0301')],
    );
    expect(tracks[0].id).toBe('a');
  });

  test('combines the history of duplicates that become one song', () => {
    const { tracks, idMap } = change(
      [
        owned('a', '/old/1.mp3', 'Song', { lastPlayed: null }),
        owned('b', '/old/2.mp3', 'Song', {
          playCount: 3,
          dateAdded: '2023-01-01T00:00:00.000Z',
        }),
      ],
      [found('/new/1.mp3', 'Song')],
    );
    expect(tracks).toEqual([
      expect.objectContaining({
        id: 'a',
        playCount: 8,
        dateAdded: '2023-01-01T00:00:00.000Z',
        lastPlayed: '2025-06-01T00:00:00.000Z',
      }),
    ]);
    expect(idMap.get('b')).toBe('a');
  });
});

describe('remapPlaylists', () => {
  const playlist = (id: string, trackIds: string[], isSmart = false) =>
    ({ id, name: id, isSmart, trackIds }) as Playlist;

  test('keeps order, drops missing songs, and returns only what changed', () => {
    const idMap = new Map([
      ['a', 'a'],
      ['b', 'a'],
      ['c', 'c'],
    ]);
    expect(
      remapPlaylists(
        [
          playlist('same', ['c', 'a']),
          playlist('changed', ['c', 'gone', 'b', 'a']),
          playlist('smart', ['gone'], true),
        ],
        idMap,
      ),
    ).toEqual([playlist('changed', ['c', 'a'])]);
  });
});
