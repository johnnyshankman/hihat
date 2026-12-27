import { groupTracksByAlbum } from '../renderer/utils/albumGrouping';
import {
  albumLayoutForWidth,
  buildAlbumSegments,
  rowHeight,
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
      track({ id: '2', title: 'Second', album: ' Album ', trackNumber: 2 }),
      track({ id: '1', title: 'First', album: 'album', trackNumber: 1 }),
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

  it('orders tracks by disc then number, with no disc meaning disc 1', () => {
    const [album] = groupTracksByAlbum([
      track({ id: 'd6n2', discNumber: 6, trackNumber: 2 }),
      track({ id: 'd2n3', discNumber: 2, trackNumber: 3 }),
      track({ id: 'none', discNumber: null, trackNumber: 4 }),
      track({ id: 'd1n3', discNumber: 1, trackNumber: 3 }),
    ]);

    expect(album.tracks.map(({ id }) => id)).toEqual([
      'd1n3',
      'none',
      'd2n3',
      'd6n2',
    ]);
    expect(album.isMultiDisc).toBe(true);
  });
});

describe('buildAlbumSegments', () => {
  it('splits a long album without losing or resizing any songs', () => {
    const tracks = Array.from({ length: 95 }, (_, i) =>
      track({ id: String(i), trackNumber: i + 1 }),
    );
    const segments = buildAlbumSegments(groupTracksByAlbum(tracks));

    expect(segments.map(({ rows }) => rows.length)).toEqual([
      20, 20, 20, 20, 15,
    ]);
    const layout = albumLayoutForWidth(1000);
    const height = segments.reduce((h, s) => h + segmentHeight(s, layout), 0);
    expect(height).toBe(20 + layout.headerHeight + 95 * 22 + 20);
  });

  it('puts a heading above each disc of a multi-disc album', () => {
    const [segment] = buildAlbumSegments(
      groupTracksByAlbum([
        track({ id: 'a', discNumber: null, trackNumber: 1 }),
        track({ id: 'b', discNumber: 1, trackNumber: 2 }),
        track({ id: 'c', discNumber: 2, trackNumber: 1 }),
      ]),
    );

    expect(
      segment.rows.map((r) => (r.kind === 'disc' ? r.disc : r.track.id)),
    ).toEqual([1, 'a', 'b', 2, 'c']);
    // Only a heading with a disc above it needs space to set it apart.
    expect(segment.rows.map(rowHeight)).toEqual([22, 22, 22, 28, 22]);
  });
});
