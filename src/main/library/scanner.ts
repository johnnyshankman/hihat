/**
 * Library Scanner
 *
 * This module provides functionality for scanning music files in a directory
 * and importing them into the database.
 */

import fs from 'fs';
import path from 'path';
import * as mm from 'music-metadata';
import { cpus } from 'os';
import { promisify } from 'util';
import { v4 as uuidv4 } from 'uuid';
import * as db from '../db';
import { Track } from '../../types/dbTypes';
import { UNKNOWN_ARTIST } from '../../types/trackDefaults';
import { carryHistoryOver, getTrackKey, remapPlaylists } from './folderChange';
import {
  holdTracksSnapshot,
  isStopRequested,
  recordProgress,
  releaseTracksSnapshot,
  sendLibraryEvent,
  throwIfStopRequested,
} from './libraryTask';

function debugLog(message: string, data?: any): void {
  const timestamp = new Date().toISOString();
  const formattedMessage = `[DEBUG ${timestamp}] ${message}`;

  if (data) {
    console.warn(formattedMessage, data);
  } else {
    console.warn(formattedMessage);
  }
}

// Use promisified versions of filesystem functions for better async handling
const copyFile = promisify(fs.copyFile);
const exists = promisify(fs.exists);
const stat = promisify(fs.stat);
const mkdir = promisify(fs.mkdir);
const unlink = promisify(fs.unlink);
const rename = promisify(fs.rename);

// Imports copy to `<target>.hihat-partial` and rename on completion, so
// an interrupted copy never leaves a truncated file under a real name.
// Scans delete any leftovers they find.
const PARTIAL_SUFFIX = '.hihat-partial';

// Progress events at most this often; the per-file stream is too chatty.
const PROGRESS_INTERVAL_MS = 150;

// E2E only: hold each batch open so specs can interact mid-scan. Read
// per batch so a spec can slow down just the scan it's observing.
const testBatchDelayMs = (): number =>
  process.env.TEST_MODE === 'true'
    ? Number(process.env.TEST_SCAN_BATCH_DELAY_MS) || 0
    : 0;

// Supported file extensions
export const SUPPORTED_EXTENSIONS = [
  '.mp3',
  '.m4a',
  '.flac',
  '.wav',
  '.ogg',
  '.aac',
];

// Number of parallel processes to use (75% of available CPUs)
const PARALLEL_PROCESSES = Math.max(1, Math.floor(cpus().length * 0.75));

// Batch size for database operations
const DB_BATCH_SIZE = 100;

// Cache for directory existence checks to avoid repeated fs.existsSync calls
const directoryExistsCache = new Map<string, boolean>();

/**
 * Throttled per-file progress for the running scan or import. Also
 * records the latest numbers so a reloaded renderer can rehydrate.
 */
function createProgressReporter(total: number) {
  let processed = 0;
  let lastSentAt = 0;
  const send = (force: boolean) => {
    const now = Date.now();
    if (!force && now - lastSentAt < PROGRESS_INTERVAL_MS) return;
    lastSentAt = now;
    recordProgress({ processed, total });
    sendLibraryEvent('library:scanProgress', {
      total,
      processed,
      current: `Processed ${processed} of ${total} files`,
    });
  };
  return {
    advance: () => {
      processed += 1;
      send(processed === total);
    },
    flush: () => send(true),
  };
}

/** Let queued IPC (audio protocol, play counts) run between DB chunks. */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

async function holdBatchForTests(): Promise<void> {
  const delayMs = testBatchDelayMs();
  if (delayMs <= 0 || isStopRequested()) return;
  await new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

/** Copy via a partial file so the target name only ever holds a whole file. */
async function copyFileAtomic(
  sourcePath: string,
  targetPath: string,
): Promise<void> {
  const partialPath = `${targetPath}${PARTIAL_SUFFIX}`;
  try {
    await copyFile(sourcePath, partialPath);
    await rename(partialPath, targetPath);
  } catch (error) {
    await unlink(partialPath).catch(() => undefined);
    throw error;
  }
}

/**
 * Check if a file is a supported music file
 * @param filePath - Path to the file
 * @returns True if the file is supported
 */
function isSupportedFile(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return SUPPORTED_EXTENSIONS.includes(ext);
}

/**
 * Ensure a directory exists, creating it if necessary
 * Uses a cache to avoid repeated filesystem checks
 * @param dirPath - Path to the directory
 */
async function ensureDirectoryExists(dirPath: string): Promise<void> {
  // Check cache first
  if (directoryExistsCache.has(dirPath)) {
    if (directoryExistsCache.get(dirPath)) {
      return;
    }
  }

  // Check if directory exists
  const dirExists = await exists(dirPath);
  if (!dirExists) {
    await mkdir(dirPath, { recursive: true });
  }

  // Update cache
  directoryExistsCache.set(dirPath, true);
}

/**
 * Calculate audio quality score based on format, bitrate, and sample rate
 * Higher score indicates better quality
 * @param format - Music metadata format info
 * @param extension - File extension
 * @returns Quality score (higher is better)
 */
function calculateAudioQuality(format: mm.IFormat, extension: string): number {
  // Base score based on file format (lossless formats get higher scores)
  let score = 0;

  const losslessFormats = ['.flac', '.wav', '.alac'];
  const highQualityLossyFormats = ['.m4a', '.aac', '.ogg', '.opus'];
  const standardLossyFormats = ['.mp3'];

  if (losslessFormats.includes(extension)) {
    score += 1000; // Lossless formats are preferred
  } else if (highQualityLossyFormats.includes(extension)) {
    score += 500;
  } else if (standardLossyFormats.includes(extension)) {
    score += 250;
  }

  // Add points for bitrate (if available)
  if (format.bitrate) {
    // Normalize to kbps
    const kbps = format.bitrate / 1000;

    // Higher bitrate means better quality
    if (kbps >= 320) {
      score += 300;
    } else if (kbps >= 256) {
      score += 250;
    } else if (kbps >= 192) {
      score += 200;
    } else if (kbps >= 128) {
      score += 150;
    } else {
      score += 100;
    }
  }

  // Add points for sample rate (if available)
  if (format.sampleRate) {
    if (format.sampleRate >= 96000) {
      score += 300;
    } else if (format.sampleRate >= 48000) {
      score += 200;
    } else if (format.sampleRate >= 44100) {
      score += 150;
    } else {
      score += 100;
    }
  }

  // Add points for bit depth (if available)
  if (format.bitsPerSample) {
    if (format.bitsPerSample >= 24) {
      score += 300;
    } else if (format.bitsPerSample >= 16) {
      score += 200;
    } else {
      score += 100;
    }
  }

  // Add points for number of channels
  if (format.numberOfChannels) {
    if (format.numberOfChannels > 2) {
      score += 200; // Surround
    } else if (format.numberOfChannels === 2) {
      score += 150; // Stereo
    } else {
      score += 100; // Mono
    }
  }

  return score;
}

/**
 * Find duplicate tracks based on metadata
 * This is optimized to use a Map for O(1) lookups instead of O(n) search
 * @param trackData - New track metadata
 * @param trackMap - Map of existing tracks for efficient lookup
 * @returns Duplicate track if found, null otherwise
 */
function findDuplicateTrack(
  trackData: Omit<Track, 'id'>,
  trackMap: Map<string, Track>,
): Track | null {
  try {
    // Direct lookup in the map
    return trackMap.get(getTrackKey(trackData)) || null;
  } catch (error) {
    console.error('Error finding duplicate track:', error);
    return null;
  }
}

/**
 * Copy a file to the library path, preserving the directory structure
 * Optimized with caching and async file operations
 * @param sourcePath - Source file path
 * @param libraryPath - Target library path
 * @param metadata - Already parsed metadata to avoid re-parsing
 * @param folderRoot - Optional root folder path to preserve relative structure
 * @param isImport - Whether this is an import operation (true) or scan operation (false)
 * @returns New file path in the library
 */
async function copyFileToLibrary(
  sourcePath: string,
  libraryPath: string,
  metadata: mm.IAudioMetadata,
  folderRoot?: string,
  isImport: boolean = false,
): Promise<string> {
  try {
    // CRITICAL FIX: If this is a scan operation (not import) and the file
    // is already within the library path, don't copy or move it - just return
    // the original path to avoid creating duplicates
    if (!isImport && sourcePath.startsWith(libraryPath)) {
      debugLog(
        `Scan operation: File already in library, using original path: ${sourcePath}`,
      );
      return sourcePath;
    }

    await ensureDirectoryExists(libraryPath);

    // Get file name and extension
    const fileName = path.basename(sourcePath);

    // If folderRoot is provided, preserve the relative path structure
    if (folderRoot && sourcePath.startsWith(folderRoot)) {
      // Get the relative path from the parent of the folder root
      // This includes the folder root name itself in the structure
      const folderRootName = path.basename(folderRoot);
      const relativePath = path.relative(folderRoot, path.dirname(sourcePath));

      // Create the target directory preserving the relative structure
      // Include the folder root name to maintain the complete structure
      const targetDir = path.join(libraryPath, folderRootName, relativePath);
      await ensureDirectoryExists(targetDir);

      // Create the target file path
      const targetPath = path.join(targetDir, fileName);

      // Check if the source file is already in the library path
      if (sourcePath.startsWith(libraryPath)) {
        // If the file is already in the library path and at the exact target path,
        // we don't need to copy it
        if (sourcePath === targetPath) {
          return targetPath;
        }
      }

      // Check if the file already exists at the target location
      const targetExists = await exists(targetPath);
      if (targetExists) {
        // If the file exists and has the same size, assume it's the same file
        const [sourceStats, targetStats] = await Promise.all([
          stat(sourcePath),
          stat(targetPath),
        ]);

        if (sourceStats.size === targetStats.size) {
          return targetPath;
        }

        // If sizes differ, create a unique filename by adding a timestamp
        const fileNameWithoutExt = path.basename(
          fileName,
          path.extname(fileName),
        );
        const fileExt = path.extname(fileName);
        const timestamp = Date.now();
        const newFileName = `${fileNameWithoutExt}_${timestamp}${fileExt}`;
        const newTargetPath = path.join(targetDir, newFileName);

        await copyFileAtomic(sourcePath, newTargetPath);
        return newTargetPath;
      }

      await copyFileAtomic(sourcePath, targetPath);
      return targetPath;
    }

    // Default behavior: use metadata to create artist/album folder structure.
    // Prefer the album artist so tracks with featured artists (e.g. artist
    // "50 Cent, Eminem") land in the same folder as the rest of their album.
    const { common } = metadata;
    const artist = common.albumartist || common.artist || UNKNOWN_ARTIST;
    const album = common.album || 'Unknown Album';

    // Create sanitized folder names
    const sanitizedArtist = artist.replace(/[\\/:*?"<>|]/g, '_');
    const sanitizedAlbum = album.replace(/[\\/:*?"<>|]/g, '_');
    // Create the target directory structure
    const targetDir = path.join(libraryPath, sanitizedArtist, sanitizedAlbum);

    await ensureDirectoryExists(targetDir);

    // Create the target file path
    const targetPath = path.join(targetDir, fileName);

    // Check if the source file is already in the library path
    if (sourcePath.startsWith(libraryPath)) {
      // If the file is already in the library path and at the exact target path,
      // we don't need to copy it
      if (sourcePath === targetPath) {
        return targetPath;
      }
    }

    // Check if the file already exists at the target location
    const targetExists = await exists(targetPath);
    if (targetExists) {
      // If the file exists and has the same size, assume it's the same file
      const [sourceStats, targetStats] = await Promise.all([
        stat(sourcePath),
        stat(targetPath),
      ]);

      if (sourceStats.size === targetStats.size) {
        return targetPath;
      }

      // If sizes differ, create a unique filename by adding a timestamp
      const fileNameWithoutExt = path.basename(
        fileName,
        path.extname(fileName),
      );
      const fileExt = path.extname(fileName);
      const timestamp = Date.now();
      const newFileName = `${fileNameWithoutExt}_${timestamp}${fileExt}`;
      const newTargetPath = path.join(targetDir, newFileName);

      await copyFileAtomic(sourcePath, newTargetPath);
      return newTargetPath;
    }

    await copyFileAtomic(sourcePath, targetPath);
    return targetPath;
  } catch (error) {
    console.error(`Error copying file ${sourcePath} to library:`, error);

    throw error;
  }
}

/**
 * Get all music files in a directory recursively. Async so a large tree
 * doesn't block the main process (and the audio protocol) while walking.
 * @param dirPath - Path to the directory
 * @param removePartials - Delete leftover partial copies found on the way
 * @param onUnreadable - Called for each folder that couldn't be listed.
 *   Hidden ones don't count: every macOS drive has some that apps may not
 *   open, such as `.Trashes`, and no music lives there.
 * @returns Array of file paths
 */
async function getMusicFiles(
  dirPath: string,
  removePartials = false,
  onUnreadable: (dirPath: string) => void = () => undefined,
): Promise<string[]> {
  const files: string[] = [];
  const partials: string[] = [];
  const dirsToScan: string[] = [dirPath];

  debugLog(`Starting to scan directory: ${dirPath}`);

  while (dirsToScan.length > 0) {
    const currentPath = dirsToScan.shift() as string;

    try {
      // Breadth-first walk; each level depends on the previous one.
      // eslint-disable-next-line no-await-in-loop
      const entries = await fs.promises.readdir(currentPath, {
        withFileTypes: true,
      });

      entries.forEach((entry) => {
        const entryPath = path.join(currentPath, entry.name);

        if (entry.isDirectory()) {
          dirsToScan.push(entryPath);
        } else if (entry.isFile() && entry.name.endsWith(PARTIAL_SUFFIX)) {
          partials.push(entryPath);
        } else if (entry.isFile() && isSupportedFile(entryPath)) {
          files.push(entryPath);
        }
      });
    } catch (error) {
      debugLog(`Error reading directory ${currentPath}:`, error);
      const isHidden =
        currentPath !== dirPath && path.basename(currentPath).startsWith('.');
      if (!isHidden) onUnreadable(currentPath);
    }
  }

  if (removePartials && partials.length > 0) {
    debugLog(`Removing ${partials.length} interrupted partial copies`);
    await Promise.all(
      partials.map((partial) => unlink(partial).catch(() => undefined)),
    );
  }

  // Log summary of files found
  debugLog(`Total music files found: ${files.length}`);

  return files;
}

/**
 * Parse metadata from a music file
 * Simplified for performance
 * @param filePath - Path to the music file
 * @param metadata - Already parsed metadata to avoid re-parsing
 * @returns Track object with metadata
 */
function parseFileMetadata(
  filePath: string,
  metadata: mm.IAudioMetadata,
): Omit<Track, 'id'> {
  try {
    const { common, format } = metadata;

    // Extract track number if available
    let trackNumber: number | null = null;
    if (common.track && common.track.no) {
      trackNumber =
        typeof common.track.no === 'number'
          ? common.track.no
          : parseInt(common.track.no, 10);

      // If parsing failed or resulted in NaN, set to null
      if (Number.isNaN(trackNumber)) {
        trackNumber = null;
      }
    }

    // Extract additional metadata fields
    let totalTracks: number | null = null;
    if (common.track && common.track.of) {
      totalTracks =
        typeof common.track.of === 'number'
          ? common.track.of
          : parseInt(String(common.track.of), 10);
      if (Number.isNaN(totalTracks)) totalTracks = null;
    }

    let discNumber: number | null = null;
    if (common.disk && common.disk.no) {
      discNumber =
        typeof common.disk.no === 'number'
          ? common.disk.no
          : parseInt(String(common.disk.no), 10);
      if (Number.isNaN(discNumber)) discNumber = null;
    }

    let totalDiscs: number | null = null;
    if (common.disk && common.disk.of) {
      totalDiscs =
        typeof common.disk.of === 'number'
          ? common.disk.of
          : parseInt(String(common.disk.of), 10);
      if (Number.isNaN(totalDiscs)) totalDiscs = null;
    }

    const year = common.year ?? null;
    const bpm = common.bpm ?? null;
    const composer = common.composer?.[0] ?? null;

    let comment: string | null = null;
    if (common.comment && common.comment.length > 0) {
      const rawComment = common.comment[0];
      comment =
        typeof rawComment === 'object' &&
        rawComment !== null &&
        'text' in rawComment
          ? (rawComment as { text: string }).text
          : String(rawComment);
    }

    return {
      filePath,
      title: common.title || path.basename(filePath, path.extname(filePath)),
      artist: common.artist || UNKNOWN_ARTIST,
      album: common.album || 'Unknown Album',
      albumArtist: common.albumartist || common.artist || UNKNOWN_ARTIST,
      genre: common.genre?.[0] || 'Unknown Genre',
      duration: format.duration || 0,
      playCount: 0,
      dateAdded: new Date().toISOString(),
      lastPlayed: null,
      lyrics:
        common.lyrics && common.lyrics.length > 0
          ? String(common.lyrics[0])
          : null,
      trackNumber,
      totalTracks,
      discNumber,
      totalDiscs,
      year,
      bpm,
      composer,
      comment,
    };
  } catch (error) {
    console.error(`Error parsing metadata for ${filePath}:`, error);

    // Return basic metadata if parsing fails
    return {
      filePath,
      title: path.basename(filePath, path.extname(filePath)),
      artist: UNKNOWN_ARTIST,
      album: 'Unknown Album',
      albumArtist: UNKNOWN_ARTIST,
      genre: 'Unknown Genre',
      duration: 0,
      playCount: 0,
      dateAdded: new Date().toISOString(),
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
    };
  }
}

/**
 * True when the system failed to read a file, as opposed to its contents
 * not being valid audio. A missing file isn't counted: it may simply have
 * been deleted, which `getFileState` can tell.
 */
function isReadError(error: unknown): boolean {
  const { code, errno } = (error ?? {}) as { code?: string; errno?: number };
  return typeof errno === 'number' && code !== 'ENOENT';
}

type FileState = 'readable' | 'gone' | 'unreadable';

/**
 * Tell a file that was deleted apart from one we can't get at right now,
 * e.g. because its drive was unplugged and took the folder along.
 */
async function getFileState(filePath: string): Promise<FileState> {
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(filePath, 'r');
    await handle.read(Buffer.alloc(1), 0, 1, 0);
    return 'readable';
  } catch (error) {
    const deleted =
      (error as { code?: string }).code === 'ENOENT' &&
      (await exists(path.dirname(filePath)));
    return deleted ? 'gone' : 'unreadable';
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * Process a single file for the library
 * @param filePath - Path to the file
 * @param existingFilePaths - Set of existing file paths
 * @param trackMap - Map of existing tracks for efficient lookup
 * @param libraryPath - Path to the library directory
 * @param folderRoot - Optional root folder path to preserve relative structure
 * @param isImport - Whether this is an import operation (true) or scan operation (false)
 * @param onFailed - Called if the file couldn't be processed
 * @returns Track data if added, null if skipped
 */
async function processFile(
  filePath: string,
  existingFilePaths: Set<string>,
  trackMap: Map<string, Track>,
  libraryPath: string,
  folderRoot: string | undefined,
  isImport: boolean,
  onFailed?: (filePath: string, error: unknown) => void,
): Promise<(Omit<Track, 'id'> & { qualityScore?: number }) | null> {
  // Skip if the file is already in the database
  if (existingFilePaths.has(filePath)) {
    return null;
  }

  try {
    // Parse metadata only once and reuse
    const metadata = await mm.parseFile(filePath, {
      duration: true,
      skipCovers: true,
    });

    // Create track data
    let trackData = parseFileMetadata(filePath, metadata);

    // Check for duplicate track
    const duplicate = findDuplicateTrack(trackData, trackMap);

    if (duplicate) {
      // Compare quality of the files to determine which one to keep
      const newFileExt = path.extname(filePath).toLowerCase();
      const existingFileExt = path.extname(duplicate.filePath).toLowerCase();

      // Get metadata for the existing file
      let existingMetadata;
      try {
        const existingFileExists = await exists(duplicate.filePath);
        if (!existingFileExists) {
          // If the existing file doesn't exist, prefer the new one
          existingMetadata = { format: {} } as mm.IAudioMetadata;
        } else {
          existingMetadata = await mm.parseFile(duplicate.filePath);
        }
      } catch (_error) {
        // If we can't read the existing file, prefer the new one
        existingMetadata = { format: {} } as mm.IAudioMetadata;
      }

      // Calculate quality scores
      const newQuality = calculateAudioQuality(metadata.format, newFileExt);
      const existingQuality = calculateAudioQuality(
        existingMetadata.format,
        existingFileExt,
      );

      // If the existing file has equal or higher quality, skip the new one
      if (existingQuality >= newQuality) {
        return null;
      }

      // If the new file has higher quality, mark the existing one for deletion

      return {
        ...trackData,
        replaceId: duplicate.id,
        oldPath: duplicate.filePath,
        qualityScore: newQuality,
      } as Omit<Track, 'id'> & {
        replaceId: string;
        oldPath: string;
        qualityScore: number;
      };
    }

    // Copy the file to the library path (only if importing, not scanning)
    const targetFilePath = await copyFileToLibrary(
      filePath,
      libraryPath,
      metadata,
      folderRoot,
      isImport,
    );

    // Update the file path to the target path in the library
    const ext = path.extname(targetFilePath).toLowerCase();
    trackData = {
      ...trackData,
      filePath: targetFilePath,
    };

    return {
      ...trackData,
      qualityScore: calculateAudioQuality(metadata.format, ext),
    };
  } catch (error) {
    console.error(`Error processing file ${filePath}:`, error);
    onFailed?.(filePath, error);

    return null;
  }
}

/**
 * Process a batch of files in parallel
 * @param fileBatch - Array of file paths to process
 * @param existingFilePaths - Set of existing file paths
 * @param trackMap - Map of existing tracks for efficient lookup
 * @param libraryPath - Path to the library directory
 * @param folderRoot - Optional root folder path to preserve relative structure
 * @param isImport - Whether this is an import operation (true) or scan operation (false)
 * @param onFileDone - Called as each file finishes, for progress
 * @param onFailed - Called for each file that couldn't be processed
 * @returns Array of processed track data
 */
async function processBatch(
  fileBatch: string[],
  existingFilePaths: Set<string>,
  trackMap: Map<string, Track>,
  libraryPath: string,
  folderRoot: string | undefined,
  isImport: boolean,
  onFileDone: () => void,
  onFailed?: (filePath: string, error: unknown) => void,
): Promise<
  (Omit<Track, 'id'> & {
    replaceId?: string;
    oldPath?: string;
    qualityScore?: number;
  })[]
> {
  // Process files in parallel
  const results = await Promise.all(
    fileBatch.map(async (filePath) => {
      const result = await processFile(
        filePath,
        existingFilePaths,
        trackMap,
        libraryPath,
        folderRoot,
        isImport,
        onFailed,
      );
      onFileDone();
      return result;
    }),
  );

  // Filter out null results (skipped files)
  return results.filter((result) => result !== null) as (Omit<Track, 'id'> & {
    replaceId?: string;
    oldPath?: string;
    qualityScore?: number;
  })[];
}

/**
 * Deduplicate tracks within a single batch result.
 * Groups by metadata key and keeps the highest quality version.
 * Strips qualityScore from all results before returning.
 * @param tracks - Batch results that may contain intra-batch duplicates
 * @returns Deduplicated tracks without qualityScore
 */
function deduplicateBatchResults(
  tracks: (Omit<Track, 'id'> & {
    replaceId?: string;
    oldPath?: string;
    qualityScore?: number;
  })[],
): (Omit<Track, 'id'> & { replaceId?: string; oldPath?: string })[] {
  const groups = new Map<
    string,
    Omit<Track, 'id'> & {
      replaceId?: string;
      oldPath?: string;
      qualityScore?: number;
    }
  >();

  tracks.forEach((track) => {
    const key = getTrackKey(
      track as Pick<Track, 'title' | 'artist' | 'albumArtist' | 'album'>,
    );
    const existing = groups.get(key);

    if (!existing) {
      groups.set(key, track);
    } else {
      // Keep the one with the higher quality score
      const existingScore = existing.qualityScore ?? 0;
      const newScore = track.qualityScore ?? 0;
      if (newScore > existingScore) {
        groups.set(key, track);
      }
    }
  });

  // Strip qualityScore from results
  return Array.from(groups.values()).map((track) => {
    const result = { ...track };
    delete (result as any).qualityScore;
    return result;
  });
}

/**
 * Create a Map of existing tracks for efficient duplicate lookup
 * @param existingTracks - Array of existing tracks
 * @returns Map of tracks with composite keys
 */
function createTrackMap(existingTracks: Track[]): Map<string, Track> {
  const trackMap = new Map<string, Track>();

  existingTracks.forEach((track) => {
    trackMap.set(getTrackKey(track), track);
  });

  // Log summary of existing tracks
  debugLog(`Total existing tracks: ${existingTracks.length}`);

  return trackMap;
}

/**
 * Add processed tracks to the database in chunks, persisting once per
 * chunk. Between chunks the event loop gets a turn so the rest of the
 * app stays responsive, and a requested stop takes effect: every row
 * already written points at a complete file, so stopping here leaves a
 * consistent library that the next rescan simply continues.
 */
async function addTracksInChunks(
  processedTracks: Omit<Track, 'id'>[],
  existingFilePaths: Set<string>,
  trackMap: Map<string, Track>,
): Promise<void> {
  for (let j = 0; j < processedTracks.length; j += DB_BATCH_SIZE) {
    const trackBatch = processedTracks.slice(j, j + DB_BATCH_SIZE);

    // Use addTrack for each track and update tracking structures
    trackBatch.forEach((track) => {
      try {
        const addedTrack = db.addTrack(track);
        existingFilePaths.add(addedTrack.filePath);
        trackMap.set(getTrackKey(addedTrack), addedTrack);
      } catch (error) {
        console.error(`Error adding track to database: ${track.title}`, error);
      }
    });

    // Persist once per sub-batch instead of once per track
    db.persistNow();
    // Chunks are sequential by design: each one persists before the next.
    // eslint-disable-next-line no-await-in-loop
    await yieldToEventLoop();
    throwIfStopRequested();
  }
}

/**
 * Scan a directory for music files and import them into the database
 * Optimized with parallel processing and batch operations
 * @param dirPath - Path to the directory
 * @returns Object with the number of tracks added
 */
export async function scanLibrary(
  dirPath: string,
): Promise<{ tracksAdded: number; tracksRemoved: number }> {
  debugLog(`Beginning library scan of directory: ${dirPath}`);

  try {
    // Verify the scan directory is accessible before proceeding
    if (!fs.existsSync(dirPath)) {
      const errMsg = `Library path is not accessible: ${dirPath}`;
      debugLog(errMsg);
      sendLibraryEvent('library:scanComplete', {
        kind: 'scan',
        tracksAdded: 0,
        tracksRemoved: 0,
        error: errMsg,
      });
      throw new Error(errMsg);
    }

    // Readers keep seeing the current library until this scan finishes.
    holdTracksSnapshot(db.getAllTracks());

    // Get all music files in the directory, clearing out partial copies
    // left behind by an import that was interrupted.
    const files = await getMusicFiles(dirPath, true);
    const totalFiles = files.length;
    const progress = createProgressReporter(totalFiles);
    progress.flush();

    debugLog(`Found ${totalFiles} total music files to process`);

    // Get existing tracks to avoid duplicates
    const existingTracks = db.getAllTracks();
    const existingFilePaths = new Set(
      existingTracks.map((track) => track.filePath),
    );

    debugLog(
      `Retrieved ${existingTracks.length} existing tracks from database`,
    );

    // Create an efficient lookup map for duplicate detection
    const trackMap = createTrackMap(existingTracks);

    // Get the library path from settings
    const settings = db.getSettings();
    const { libraryPath } = settings;

    // If library path is not set, we can't proceed
    if (!libraryPath) {
      debugLog('Library path not set in settings, cannot proceed');
      throw new Error('Library path is not set in settings');
    }

    debugLog(`Using library path: ${libraryPath}`);

    // Ensure the library path exists
    await ensureDirectoryExists(libraryPath);

    // Divide files into batches for parallel processing
    const batchSize = Math.ceil(files.length / PARALLEL_PROCESSES);
    const batches: string[][] = [];

    for (let i = 0; i < files.length; i += batchSize) {
      batches.push(files.slice(i, i + batchSize));
    }

    debugLog(
      `Created ${batches.length} batches with size ~${batchSize} for processing`,
    );

    let tracksAdded = 0;

    // Files to delete after processing (higher-quality replacements)
    const filesToDelete: string[] = [];
    const tracksToDelete: string[] = [];

    // Process batches in sequence to avoid overwhelming resources
    const processBatches = async (): Promise<void> => {
      db.beginBatchMode();
      try {
        for (let i = 0; i < batches.length; i += 1) {
          throwIfStopRequested();
          const batch = batches[i];

          // Process the batch (this is a scan, not an import)
          // eslint-disable-next-line no-await-in-loop
          const rawTracks = await processBatch(
            batch,
            existingFilePaths,
            trackMap,
            libraryPath,
            undefined, // folderRoot
            false, // isImport=false for scan operations
            progress.advance,
          );

          // Deduplicate within the batch (parallel processing can produce dupes)
          const processedTracks = deduplicateBatchResults(rawTracks);

          // Collect files and tracks to delete
          processedTracks.forEach((track) => {
            if (track.replaceId && track.oldPath) {
              tracksToDelete.push(track.replaceId);
              filesToDelete.push(track.oldPath);
              existingFilePaths.delete(track.oldPath);

              // Remove these properties before adding to database
              delete track.replaceId;
              delete track.oldPath;
            }
          });

          // Add tracks to database in batches
          if (processedTracks.length > 0) {
            // eslint-disable-next-line no-await-in-loop
            await addTracksInChunks(
              processedTracks,
              existingFilePaths,
              trackMap,
            );
            tracksAdded += processedTracks.length;
          }

          // eslint-disable-next-line no-await-in-loop
          await holdBatchForTests();
        }
      } finally {
        db.endBatchMode();
      }
    };

    // Process batches
    await processBatches();
    throwIfStopRequested();

    // Delete replaced tracks from database
    if (tracksToDelete.length > 0) {
      db.beginBatchMode();
      try {
        tracksToDelete.forEach((id) => {
          db.deleteTrack(id);
        });
      } finally {
        db.endBatchMode();
      }
    }

    // Delete replaced files - process file deletions in parallel
    const fileDeletionPromises = filesToDelete.map(async (filePath) => {
      try {
        const fileExists = await exists(filePath);
        if (fileExists) {
          await unlink(filePath);
        }
      } catch (error) {
        console.error(`Error deleting file ${filePath}:`, error);
      }
    });

    await Promise.all(fileDeletionPromises);

    // Remove stale tracks whose files no longer exist on disk
    let tracksRemoved = 0;
    const currentTracks = db.getAllTracks();

    const staleCheckResults = await Promise.all(
      currentTracks.map(async (track) => {
        const fileExists = await exists(track.filePath);
        return fileExists ? null : track.id;
      }),
    );
    const staleTrackIds = staleCheckResults.filter(
      (id): id is string => id !== null,
    );

    if (staleTrackIds.length > 0) {
      debugLog(`Found ${staleTrackIds.length} stale tracks to remove`);

      // Remove stale track IDs from playlists
      const allPlaylists = db.getAllPlaylists();
      const staleIdSet = new Set(staleTrackIds);

      db.beginBatchMode();
      try {
        allPlaylists.forEach((playlist) => {
          if (playlist.isSmart) return;
          const filtered = playlist.trackIds.filter(
            (id) => !staleIdSet.has(id),
          );
          if (filtered.length !== playlist.trackIds.length) {
            db.updatePlaylist({ ...playlist, trackIds: filtered });
          }
        });

        staleTrackIds.forEach((id) => {
          db.deleteTrack(id);
        });
      } finally {
        db.endBatchMode();
      }

      tracksRemoved = staleTrackIds.length;
    }

    debugLog(
      `Final database contains ${currentTracks.length - tracksRemoved} total tracks`,
    );

    // Send completion event
    releaseTracksSnapshot();
    sendLibraryEvent('library:scanComplete', {
      kind: 'scan',
      tracksAdded,
      tracksRemoved,
    });

    return { tracksAdded, tracksRemoved };
  } catch (error) {
    debugLog(`ERROR: Library scan failed:`, error);
    console.error(`Error scanning library at ${dirPath}:`, error);
    throw error;
  }
}

/**
 * Refuse a folder change that couldn't see everything in the new folder.
 * A song we failed to read looks the same as one that isn't there, and
 * would lose its play counts and playlists.
 */
function throwIfUnreadable(unreadable: string[]): void {
  if (unreadable.length === 0) return;
  console.error('Folder change stopped, could not read:', unreadable);
  throw new Error(
    `Part of that folder couldn't be read, so your library was left as it was. Check that its drive is connected and that hihat can open “${path.basename(unreadable[0])}”, then try again.`,
  );
}

/** Split paths into those deleted and those we can't get at. */
async function findMissing(
  filePaths: string[],
): Promise<{ gone: Set<string>; unreadable: string[] }> {
  const gone = new Set<string>();
  const unreadable: string[] = [];
  // In chunks, so a large library doesn't open every file at once.
  for (let i = 0; i < filePaths.length; i += DB_BATCH_SIZE) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(
      filePaths.slice(i, i + DB_BATCH_SIZE).map(async (filePath) => {
        const state = await getFileState(filePath);
        if (state === 'gone') gone.add(filePath);
        if (state === 'unreadable') unreadable.push(filePath);
      }),
    );
  }
  return { gone, unreadable };
}

/**
 * Switch the library to a different music folder.
 *
 * The new folder is read into memory first and nothing is written until
 * every file has been looked at. The songs, playlists and folder setting
 * then change together in one write, so a crash, a quit or an unreadable
 * folder leaves the current library exactly as it was. That includes a
 * drive that goes away partway through: any file or folder that can't be
 * read stops the change. Files that open fine but aren't valid audio are
 * skipped, like in any scan. No music files are touched in either folder.
 *
 * Songs found in both folders keep their id, play counts and playlists.
 * @param dirPath - The new music folder
 * @returns Songs added, removed, and carried over from the old library
 */
export async function changeLibraryFolder(dirPath: string): Promise<{
  tracksAdded: number;
  tracksRemoved: number;
  tracksKept: number;
}> {
  if (!fs.existsSync(dirPath)) {
    throw new Error(`Library path is not accessible: ${dirPath}`);
  }

  const unreadableDirs: string[] = [];
  const files = await getMusicFiles(dirPath, true, (dir) =>
    unreadableDirs.push(dir),
  );
  throwIfUnreadable(unreadableDirs);
  const throwIfNoSongs = (count: number) => {
    if (count > 0 || db.getAllTracks().length === 0) return;
    throw new Error(
      'No songs were found in that folder, so your library was left as it was.',
    );
  };
  throwIfNoSongs(files.length);
  const progress = createProgressReporter(files.length);
  progress.flush();

  // Songs found so far by metadata key, so duplicates inside the folder
  // are resolved the same way a normal scan does. They have no id yet.
  const found = new Map<string, Track>();
  const batchSize = Math.ceil(files.length / PARALLEL_PROCESSES);
  for (let i = 0; i < files.length; i += batchSize) {
    throwIfStopRequested();
    const failed: string[] = [];
    const unreadableFiles: string[] = [];
    // Batches are sequential so each one sees the songs before it.
    // eslint-disable-next-line no-await-in-loop
    const batch = await processBatch(
      files.slice(i, i + batchSize),
      new Set(),
      found,
      dirPath,
      undefined, // folderRoot
      false, // isImport=false for scan operations
      progress.advance,
      (filePath, error) =>
        (isReadError(error) ? unreadableFiles : failed).push(filePath),
    );
    throwIfUnreadable(unreadableFiles);
    // eslint-disable-next-line no-await-in-loop
    throwIfUnreadable((await findMissing(failed)).unreadable);
    deduplicateBatchResults(batch).forEach((result) => {
      const track = { ...result };
      // A better-quality duplicate takes over the entry; its file stays.
      delete track.replaceId;
      delete track.oldPath;
      found.set(getTrackKey(track), { ...track, id: '' });
    });
    // eslint-disable-next-line no-await-in-loop
    await holdBatchForTests();
  }

  // Songs can be deleted, or the drive unplugged, after they were read.
  const { gone, unreadable } = await findMissing(
    [...found.values()].map((track) => track.filePath),
  );
  throwIfUnreadable(unreadable);
  const songs = [...found.values()].filter(
    ({ filePath }) => !gone.has(filePath),
  );
  throwIfNoSongs(songs.length);
  throwIfStopRequested();

  // Read the current library only now: songs played or playlists edited
  // while the folder was being read must count. No awaits from here on, so
  // nothing can change between this read and the write.
  const settings = db.getSettings();
  const current = db.getAllTracks();
  const { tracks, idMap } = carryHistoryOver({
    current,
    currentRoot: settings.libraryPath,
    found: songs,
    newRoot: dirPath,
    createId: uuidv4,
  });
  db.replaceLibrary({
    tracks,
    playlists: remapPlaylists(db.getAllPlaylists(), idMap),
    settings: {
      ...settings,
      libraryPath: dirPath,
      lastPlayedSongId: idMap.get(settings.lastPlayedSongId ?? '') ?? null,
    },
  });

  const keptIds = new Set(idMap.values());
  const result = {
    tracksAdded: tracks.length - keptIds.size,
    tracksRemoved: current.length - idMap.size,
    tracksKept: idMap.size,
  };
  sendLibraryEvent('library:scanComplete', {
    kind: 'scan',
    tracksAdded: result.tracksAdded,
    tracksRemoved: result.tracksRemoved,
    folderChanged: true,
  });
  return result;
}

/**
 * Import specific music files into the database
 * @param filePaths - Array of file paths (can include folders)
 * @returns Object with the number of tracks added
 */
export async function importFiles(
  filePaths: string[],
): Promise<{ tracksAdded: number }> {
  debugLog(`Beginning import of ${filePaths.length} paths`);

  try {
    // Get existing tracks to avoid duplicates
    const existingTracks = db.getAllTracks();
    // Readers keep seeing the current library until this import finishes.
    holdTracksSnapshot(existingTracks);
    const existingFilePaths = new Set(
      existingTracks.map((track) => track.filePath),
    );

    // Create an efficient lookup map for duplicate detection
    const trackMap = createTrackMap(existingTracks);

    // Get the library path from settings
    const settings = db.getSettings();
    const { libraryPath } = settings;

    if (!libraryPath) {
      debugLog('Library path not set in settings, cannot proceed');
      throw new Error('Library path is not set in settings');
    }

    debugLog(`Using library path: ${libraryPath}`);

    // Ensure the library path exists
    await ensureDirectoryExists(libraryPath);

    // Separate files and folders
    const filesToProcess: string[] = [];
    const foldersToProcess: { folderPath: string; folderRoot: string }[] = [];

    // Check each path to determine if it's a file or folder
    const pathCheckPromises = filePaths.map(async (itemPath) => {
      try {
        const itemStat = await stat(itemPath);
        if (itemStat.isDirectory()) {
          // It's a folder - we'll scan it recursively and preserve structure
          return {
            type: 'folder' as const,
            folderPath: itemPath,
            folderRoot: itemPath,
          };
        }
        if (itemStat.isFile() && isSupportedFile(itemPath)) {
          // It's a supported file
          return { type: 'file' as const, filePath: itemPath };
        }
      } catch (error) {
        debugLog(`Error checking path ${itemPath}:`, error);
      }
      return null;
    });

    const pathCheckResults = await Promise.all(pathCheckPromises);

    // Organize into files and folders
    pathCheckResults.forEach((result) => {
      if (result?.type === 'folder') {
        foldersToProcess.push({
          folderPath: result.folderPath,
          folderRoot: result.folderRoot,
        });
      } else if (result?.type === 'file') {
        filesToProcess.push(result.filePath);
      }
    });

    debugLog(
      `Found ${filesToProcess.length} individual files and ${foldersToProcess.length} folders to process`,
    );

    // Collect all files from folders, remembering which folder root each
    // came from so the relative structure is preserved on copy.
    const fileToFolderRoot = new Map<string, string>();
    // eslint-disable-next-line no-restricted-syntax
    for (const { folderPath, folderRoot } of foldersToProcess) {
      // eslint-disable-next-line no-await-in-loop
      const folderFiles = await getMusicFiles(folderPath);
      folderFiles.forEach((file) => {
        filesToProcess.push(file);
        fileToFolderRoot.set(file, folderRoot);
      });
      debugLog(
        `Found ${folderFiles.length} music files in folder ${folderPath}`,
      );
    }

    // Filter out unsupported files (in case getMusicFiles returned any)
    const supportedFiles = filesToProcess.filter((filePath) =>
      isSupportedFile(filePath),
    );

    const totalFiles = supportedFiles.length;
    const progress = createProgressReporter(totalFiles);
    progress.flush();
    debugLog(`Total files to import: ${totalFiles}`);

    // Divide files into batches for parallel processing
    const batchSize = Math.ceil(supportedFiles.length / PARALLEL_PROCESSES);
    const batches: { files: string[]; folderRoot?: string }[] = [];

    // Create batches
    Array.from({
      length: Math.ceil(supportedFiles.length / batchSize),
    }).forEach((_, i) => {
      const batchFiles = supportedFiles.slice(
        i * batchSize,
        (i + 1) * batchSize,
      );
      // Determine if all files in this batch share the same folder root
      const folderRoots = new Set(
        batchFiles.map((f) => fileToFolderRoot.get(f)).filter(Boolean),
      );
      const folderRoot =
        folderRoots.size === 1 ? Array.from(folderRoots)[0] : undefined;
      batches.push({ files: batchFiles, folderRoot });
    });

    debugLog(
      `Created ${batches.length} batches with size ~${batchSize} for processing`,
    );

    let tracksAdded = 0;

    // Files to delete after processing (higher-quality replacements)
    const filesToDelete: string[] = [];
    const tracksToDelete: string[] = [];

    // Process batches in sequence to avoid overwhelming resources
    const processBatches = async (): Promise<void> => {
      db.beginBatchMode();
      try {
        for (let i = 0; i < batches.length; i += 1) {
          throwIfStopRequested();
          const { files: batch } = batches[i];

          // Determine folder root for this batch
          // If batch has mixed sources, process each file individually with its own root
          const batchFolderRoots = batch.map((f) => fileToFolderRoot.get(f));
          const allSameRoot = batchFolderRoots.every(
            (root) => root === batchFolderRoots[0],
          );

          // Process the batch (this is an import operation)
          // eslint-disable-next-line no-await-in-loop
          const rawTracks = await processBatch(
            batch,
            existingFilePaths,
            trackMap,
            libraryPath,
            allSameRoot ? batchFolderRoots[0] : undefined,
            true, // isImport=true for import operations
            progress.advance,
          );

          // Deduplicate within the batch (parallel processing can produce dupes)
          const processedTracks = deduplicateBatchResults(rawTracks);

          // Collect files and tracks to delete
          processedTracks.forEach((track) => {
            if (track.replaceId && track.oldPath) {
              tracksToDelete.push(track.replaceId);
              filesToDelete.push(track.oldPath);
              existingFilePaths.delete(track.oldPath);

              // Remove these properties before adding to database
              delete track.replaceId;
              delete track.oldPath;
            }
          });

          // Add tracks to database in batches
          if (processedTracks.length > 0) {
            // eslint-disable-next-line no-await-in-loop
            await addTracksInChunks(
              processedTracks,
              existingFilePaths,
              trackMap,
            );
            tracksAdded += processedTracks.length;
          }

          // eslint-disable-next-line no-await-in-loop
          await holdBatchForTests();
        }
      } finally {
        db.endBatchMode();
      }
    };

    // Process batches
    await processBatches();
    throwIfStopRequested();

    // Delete replaced tracks from database
    if (tracksToDelete.length > 0) {
      db.beginBatchMode();
      try {
        tracksToDelete.forEach((id) => {
          db.deleteTrack(id);
        });
      } finally {
        db.endBatchMode();
      }
    }

    // Delete replaced files - process file deletions in parallel
    const fileDeletionPromises = filesToDelete.map(async (filePath) => {
      try {
        const fileExists = await exists(filePath);
        if (fileExists) {
          await unlink(filePath);
        }
      } catch (error) {
        console.error(`Error deleting file ${filePath}:`, error);
      }
    });

    await Promise.all(fileDeletionPromises);

    // Count tracks in final database
    const finalTracks = db.getAllTracks();

    debugLog(`Final database contains ${finalTracks.length} total tracks`);

    // Send completion event
    releaseTracksSnapshot();
    sendLibraryEvent('library:scanComplete', {
      kind: 'import',
      tracksAdded,
      tracksRemoved: 0,
    });

    return { tracksAdded };
  } catch (error) {
    debugLog(`ERROR: File import failed:`, error);
    console.error(`Error importing files:`, error);
    throw error;
  }
}
