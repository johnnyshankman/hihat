/**
 * Tag Writer Service
 *
 * Writes metadata tags to audio files using node-taglib-sharp, which supports
 * MP3 (ID3), M4A/AAC (MP4 atoms), FLAC (Vorbis Comment), and OGG formats.
 *
 * Format detection uses music-metadata's container field (reads actual file
 * contents) rather than file extensions, which can be unreliable.
 *
 * Album art and other unspecified tags are preserved — only the fields
 * explicitly passed in are modified.
 */

import * as mm from 'music-metadata';
import {
  File as TaglibFile,
  Picture,
  PictureType,
  type IPicture,
  type Tag,
} from 'node-taglib-sharp';
import { MetadataToWrite } from '../../types/dbTypes';

const SUPPORTED_CONTAINERS = ['MPEG', 'FLAC', 'Ogg'];

export function isSupported(container: string, codec?: string): boolean {
  return (
    SUPPORTED_CONTAINERS.includes(container) ||
    container.startsWith('MPEG-4') ||
    container.startsWith('M4A') ||
    container.startsWith('isom') ||
    (codec != null && codec.startsWith('MPEG-4'))
  );
}

/**
 * Open a file's tags, apply `edit` and save. The format is detected from
 * the file's contents, not its extension.
 */
async function editTags(
  filePath: string,
  edit: (tag: Tag) => void,
): Promise<{ success: boolean; message?: string }> {
  let file: TaglibFile | undefined;
  try {
    const { container, codec } = (
      await mm.parseFile(filePath, { duration: false, skipCovers: true })
    ).format;
    if (!container || !isSupported(container, codec)) {
      return {
        success: false,
        message: `File tag writing is not supported for ${container ?? 'unknown'} format`,
      };
    }

    file = TaglibFile.createFromPath(filePath);
    edit(file.tag);
    file.save();
    return { success: true };
  } catch (error) {
    console.error(`Tag write failed for ${filePath}:`, error);
    return {
      success: false,
      message: (error as Error).message || 'Failed to write tags to file',
    };
  } finally {
    file?.dispose();
  }
}

export async function writeMetadataToFile(
  filePath: string,
  metadata: MetadataToWrite,
): Promise<{ success: boolean; message?: string }> {
  /* eslint-disable no-param-reassign -- editing the tag is the point */
  return editTags(filePath, (tag) => {
    tag.title = metadata.title;
    tag.performers = [metadata.artist];
    tag.albumArtists = [metadata.albumArtist];
    tag.album = metadata.album;
    tag.genres = metadata.genre ? [metadata.genre] : [];
    tag.composers = metadata.composer ? [metadata.composer] : [];
    tag.comment = metadata.comment ?? '';
    tag.year = metadata.year ?? 0;
    tag.beatsPerMinute = metadata.bpm ?? 0;
    tag.track = metadata.trackNumber ?? 0;
    tag.trackCount = metadata.totalTracks ?? 0;
    tag.disc = metadata.discNumber ?? 0;
    tag.discCount = metadata.totalDiscs ?? 0;
    // NOTE: Do NOT touch tag.pictures — preserves existing album art
  });
  /* eslint-enable no-param-reassign */
}

/** Load an image file as front cover art. Its MIME type is detected. */
export function readCoverImage(imagePath: string): IPicture {
  const picture = Picture.fromPath(imagePath);
  picture.type = PictureType.FrontCover;
  return picture;
}

/** Replace a file's artwork with `picture`, or remove it when null. */
export async function writeAlbumArtToFile(
  filePath: string,
  picture: IPicture | null,
): Promise<{ success: boolean; message?: string }> {
  return editTags(filePath, (tag) => {
    // eslint-disable-next-line no-param-reassign
    tag.pictures = picture ? [picture] : [];
  });
}
