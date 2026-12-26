import type { Track } from '../../types/dbTypes';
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

/** A song, or the heading above a disc's songs. */
export type AlbumRow =
  | { kind: 'disc'; disc: number; /** Tops the album. */ isFirst: boolean }
  | { kind: 'track'; track: Track; /** Within the album. */ index: number };

/** Space between a disc's heading and the disc before it. */
const DISC_GAP = 6;

export const rowHeight = (row: AlbumRow): number =>
  STATIC_ROW_HEIGHT + (row.kind === 'disc' && !row.isFirst ? DISC_GAP : 0);

function albumRows({ isMultiDisc, tracks }: AlbumGroup): AlbumRow[] {
  const rows: AlbumRow[] = [];
  let lastDisc: number | null = null;
  tracks.forEach((track, index) => {
    const disc = track.discNumber || 1;
    if (isMultiDisc && disc !== lastDisc) {
      rows.push({ kind: 'disc', disc, isFirst: index === 0 });
    }
    lastDisc = disc;
    rows.push({ kind: 'track', track, index });
  });
  return rows;
}

/**
 * A slice of one album, and the unit of virtualization. Most albums are a
 * single segment; long ones (say, every untagged song) are split so they
 * never render all at once.
 */
export interface AlbumSegment {
  album: AlbumGroup;
  rows: AlbumRow[];
  /** Position within the album: 0 for the segment with the header. */
  part: number;
  isLast: boolean;
}

// Enough that a full first segment is always taller than the artwork, so
// the rows of the next one follow on without a gap.
const ROWS_PER_SEGMENT = 20;

export function buildAlbumSegments(albums: AlbumGroup[]): AlbumSegment[] {
  const segments: AlbumSegment[] = [];
  albums.forEach((album) => {
    const rows = albumRows(album);
    for (let i = 0; i < rows.length; i += ROWS_PER_SEGMENT) {
      segments.push({
        album,
        rows: rows.slice(i, i + ROWS_PER_SEGMENT),
        part: i / ROWS_PER_SEGMENT,
        isLast: i + ROWS_PER_SEGMENT >= rows.length,
      });
    }
  });
  return segments;
}

/** Distance from the top of a segment to its first row. */
export const segmentRowsTop = (
  { part }: AlbumSegment,
  { headerHeight }: AlbumLayout,
): number => (part === 0 ? ALBUM_PADDING + headerHeight : 0);

export function segmentHeight(
  segment: AlbumSegment,
  layout: AlbumLayout,
): number {
  const { rows, part, isLast } = segment;
  const rowsBottom = rows.reduce(
    (bottom, row) => bottom + rowHeight(row),
    segmentRowsTop(segment, layout),
  );
  const content =
    part === 0
      ? Math.max(ALBUM_PADDING + layout.artSize, rowsBottom)
      : rowsBottom;
  return content + (isLast ? ALBUM_PADDING : 0);
}
