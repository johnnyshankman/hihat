import type { AlbumGroup } from './albumGrouping';
import { STATIC_ROW_HEIGHT } from './tableConfig';

/**
 * Geometry of the Albums view. Every height is known up front, so the
 * virtualizer never measures the DOM and scrolling to a song that hasn't
 * been rendered yet lands exactly. The CSS in albumView.css takes these
 * numbers as inline styles rather than repeating them.
 */
export interface AlbumLayout {
  artSize: number;
  /** Title, artist and details, including the gap before the first track. */
  headerHeight: number;
  /** Tracks sit below the artwork instead of beside it. */
  stacked: boolean;
}

/** Space above and below each album. */
export const ALBUM_PADDING = 20;

const SIDE_BY_SIDE: AlbumLayout = {
  artSize: 200,
  headerHeight: 76,
  stacked: false,
};
const STACKED: AlbumLayout = { artSize: 72, headerHeight: 84, stacked: true };

/** Narrower than this, track titles need the artwork's width. */
const STACK_BELOW_WIDTH = 600;

export const albumLayoutForWidth = (width: number): AlbumLayout =>
  width < STACK_BELOW_WIDTH ? STACKED : SIDE_BY_SIDE;

/**
 * A slice of one album, and the unit of virtualization. Most albums are a
 * single segment; long ones (say, every untagged song) are split so they
 * never render all at once.
 */
export interface AlbumSegment {
  album: AlbumGroup;
  /** Index within the album of this segment's first track. */
  start: number;
  /** Index within the album just past this segment's last track. */
  end: number;
}

// Enough that a full first segment is always taller than the artwork, so
// the rows of the next one follow on without a gap.
const TRACKS_PER_SEGMENT = 20;

export function buildAlbumSegments(albums: AlbumGroup[]): AlbumSegment[] {
  const segments: AlbumSegment[] = [];
  albums.forEach((album) => {
    for (let i = 0; i < album.tracks.length; i += TRACKS_PER_SEGMENT) {
      segments.push({
        album,
        start: i,
        end: Math.min(i + TRACKS_PER_SEGMENT, album.tracks.length),
      });
    }
  });
  return segments;
}

/** Distance from the top of a segment to its first track. */
export const segmentTracksTop = (
  { start }: AlbumSegment,
  { headerHeight }: AlbumLayout,
): number => (start === 0 ? ALBUM_PADDING + headerHeight : 0);

export function segmentHeight(
  segment: AlbumSegment,
  layout: AlbumLayout,
): number {
  const { album, start, end } = segment;
  const tracksBottom =
    segmentTracksTop(segment, layout) + (end - start) * STATIC_ROW_HEIGHT;
  const content =
    start === 0
      ? Math.max(ALBUM_PADDING + layout.artSize, tracksBottom)
      : tracksBottom;
  return content + (end === album.tracks.length ? ALBUM_PADDING : 0);
}
