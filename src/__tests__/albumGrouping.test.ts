import { groupTracksByAlbum } from '../renderer/utils/albumGrouping';
import {
  albumLayoutForWidth,
  buildAlbumSegments,
  segmentHeight,
} from '../renderer/utils/albumLayout';
import type { Track } from '../types/dbTypes';

const track = (overrides: Partial<Track>): Track => ({
  id: 'id',
  filePath: '/music/file.mp3',
  title: 'Track',
  artist: 'Artist',
  album: 'Album',
  albumArtist: 'Artist',
  genre: 'Genre',
  duration: 120,
  playCount: 0,
  dateAdded: '2026-01-01',
  lastPlayed: null,
  lyrics: null,
  trackNumber: 1,
  totalTracks: 1,
  discNumber: 1,
  totalDiscs: 1,
  year: 2026,
  bpm: null,
  composer: null,
  comment: null,
  ...overrides,
});

describe('groupTracksByAlbum', () => {
  it('groups case and whitespace variants by album artist and album', () => {
    const groups = groupTracksByAlbum([
      track({ id: '2', title: 'Second', album: ' Album ' }),
      track({ id: '1', title: 'First', album: 'album' }),
      track({ id: '3', albumArtist: 'Other Artist' }),
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0].tracks.map((item) => item.title)).toEqual([
      'First',
      'Second',
    ]);
  });

  it('uses artist and fallback labels when shared metadata is missing', () => {
    const groups = groupTracksByAlbum([
      track({ id: '1', albumArtist: '', artist: '', album: '' }),
    ]);

    expect(groups[0]).toMatchObject({
      artist: 'Unknown Artist',
      album: 'Unknown Album',
    });
  });

  it('sorts multi-disc tracks before track number and title', () => {
    const groups = groupTracksByAlbum([
      track({ id: '2', title: 'Second disc', discNumber: 2, trackNumber: 1 }),
      track({ id: '1', title: 'First disc', discNumber: 1, trackNumber: 2 }),
      track({ id: '3', title: 'First track', discNumber: 1, trackNumber: 1 }),
    ]);

    expect(groups[0].tracks.map((item) => item.title)).toEqual([
      'First track',
      'First disc',
      'Second disc',
    ]);
  });

  it('files songs without a disc number under disc 1', () => {
    const [album] = groupTracksByAlbum([
      track({ id: 'd2', discNumber: 2, trackNumber: 1 }),
      track({ id: 'none', discNumber: null, trackNumber: 2 }),
      track({ id: 'd1', discNumber: 1, trackNumber: 1 }),
    ]);

    expect(album.tracks.map((item) => item.id)).toEqual(['d1', 'none', 'd2']);
    expect(album.isMultiDisc).toBe(true);
  });
});

describe('buildAlbumSegments', () => {
  it('splits a long album without losing or resizing any songs', () => {
    const tracks = Array.from({ length: 95 }, (_, i) =>
      track({ id: String(i), trackNumber: i + 1 }),
    );
    const segments = buildAlbumSegments(groupTracksByAlbum(tracks));

    expect(segments.map(({ start, end }) => [start, end])).toEqual([
      [0, 20],
      [20, 40],
      [40, 60],
      [60, 80],
      [80, 95],
    ]);
    const layout = albumLayoutForWidth(1000);
    const height = segments.reduce((h, s) => h + segmentHeight(s, layout), 0);
    expect(height).toBe(20 + layout.headerHeight + 95 * 22 + 20);
  });
});
