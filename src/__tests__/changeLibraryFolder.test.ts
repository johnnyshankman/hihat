/**
 * @jest-environment node
 */

/**
 * A music folder change either happens completely or leaves the library
 * alone. Runs against a real database and real folders; only the tag
 * reader is faked.
 */

// ESM-only, so Jest can't load it; see tagWriter.test.ts.
jest.mock('music-metadata', () => ({ parseFile: jest.fn() }), {
  virtual: true,
});
jest.mock('electron', () => ({
  app: { getPath: () => '', getName: () => 'hihat', isPackaged: false },
}));
jest.mock('../main/library/libraryTask', () => ({
  holdTracksSnapshot: jest.fn(),
  isStopRequested: () => false,
  recordProgress: jest.fn(),
  releaseTracksSnapshot: jest.fn(),
  sendLibraryEvent: jest.fn(),
  throwIfStopRequested: jest.fn(),
}));

/* eslint-disable import/first -- jest.mock calls are hoisted above imports */
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as mm from 'music-metadata';
import type { Track } from '../types/dbTypes';
/* eslint-enable import/first */

const SONGS = 40;
const parseFile = mm.parseFile as unknown as jest.Mock;

let root: string;
let oldDir: string;
let newDir: string;
let dbPath: string;
let db: typeof import('../main/db');
let changeLibraryFolder: typeof import('../main/library/scanner').changeLibraryFolder;

const songName = (i: number) => `song-${String(i).padStart(2, '0')}.mp3`;

const readTags = async (filePath: string) => {
  // Like the real one: fails if the file can't be read or isn't audio.
  const title = fs.readFileSync(filePath, 'utf-8');
  if (title === 'not audio') throw new Error('Unrecognized file');
  return {
    common: { title, artist: 'Artist', album: 'Album' },
    format: { duration: 100 },
  };
};

const library = () => ({
  libraryPath: db.getSettings().libraryPath,
  tracks: db.getAllTracks(),
  playlist: db.getAllPlaylists().find((p) => p.name === 'Keepers')?.trackIds,
});

beforeAll(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'hihat-change-'));
  dbPath = path.join(root, 'library.db');
  process.env.TEST_MODE = 'true';
  process.env.TEST_DB_PATH = dbPath;
  // Loaded late: the database path is read from the environment on import.
  db = await import('../main/db');
  ({ changeLibraryFolder } = await import('../main/library/scanner'));
  db.initDatabase();
  while (!fs.existsSync(`${dbPath}.bak`)) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  }
});

afterAll(() => {
  delete process.env.TEST_MODE;
  delete process.env.TEST_DB_PATH;
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  parseFile.mockReset().mockImplementation(readTags);
  oldDir = fs.mkdtempSync(path.join(root, 'old-'));
  newDir = fs.mkdtempSync(path.join(root, 'new-'));
  const tracks = Array.from({ length: SONGS }, (_, i): Track => {
    [oldDir, newDir].forEach((dir) =>
      fs.writeFileSync(path.join(dir, songName(i)), `Song ${i}`),
    );
    return {
      id: `id-${i}`,
      filePath: path.join(oldDir, songName(i)),
      title: `Song ${i}`,
      artist: 'Artist',
      album: 'Album',
      albumArtist: 'Artist',
      genre: 'Genre',
      duration: 100,
      playCount: 5,
      dateAdded: '2024-01-01T00:00:00.000Z',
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
  });
  const existing = db.getAllPlaylists().find((p) => p.name === 'Keepers');
  if (existing) db.deletePlaylist(existing.id);
  db.createPlaylist({
    name: 'Keepers',
    isSmart: false,
    ruleSet: null,
    trackIds: tracks.map((t) => t.id),
  } as Parameters<typeof db.createPlaylist>[0]);
  db.replaceLibrary({
    tracks,
    playlists: [],
    settings: { ...db.getSettings(), libraryPath: oldDir },
  });
});

test('moves the whole library over', async () => {
  const before = library();

  await expect(changeLibraryFolder(newDir)).resolves.toEqual({
    tracksAdded: 0,
    tracksRemoved: 0,
    tracksKept: SONGS,
  });

  const after = library();
  expect(after.libraryPath).toBe(newDir);
  expect(after.playlist).toEqual(before.playlist);
  expect(after.tracks.every((t) => t.playCount === 5)).toBe(true);
});

test('leaves the library alone when the drive goes away partway', async () => {
  const before = library();
  let reads = 0;
  parseFile.mockImplementation(async (filePath: string) => {
    reads += 1;
    if (reads === SONGS / 2) fs.renameSync(newDir, `${newDir}-unplugged`);
    return readTags(filePath);
  });

  await expect(changeLibraryFolder(newDir)).rejects.toThrow('left as it was');
  expect(library()).toEqual(before);
});

test('leaves the library alone when the drive goes away after the last song', async () => {
  const before = library();
  let reads = 0;
  parseFile.mockImplementation(async (filePath: string) => {
    const tags = await readTags(filePath);
    reads += 1;
    if (reads === SONGS) fs.renameSync(newDir, `${newDir}-unplugged`);
    return tags;
  });

  await expect(changeLibraryFolder(newDir)).rejects.toThrow('left as it was');
  expect(library()).toEqual(before);
});

describe('a subfolder that cannot be opened', () => {
  const lock = (name: string) => {
    const locked = path.join(newDir, name);
    fs.mkdirSync(locked);
    const { readdir } = fs.promises;
    jest
      .spyOn(fs.promises, 'readdir')
      .mockImplementation(((dir: string, options: never) =>
        dir === locked
          ? Promise.reject(Object.assign(new Error('EPERM'), { code: 'EPERM' }))
          : readdir(dir, options)) as never);
  };

  afterEach(() => {
    (fs.promises.readdir as unknown as jest.SpyInstance).mockRestore();
  });

  test('stops the change', async () => {
    const before = library();
    lock('Locked');
    await expect(changeLibraryFolder(newDir)).rejects.toThrow('“Locked”');
    expect(library()).toEqual(before);
  });

  test('is ignored when hidden, like .Trashes on every drive', async () => {
    lock('.Trashes');
    await changeLibraryFolder(newDir);
    expect(library().libraryPath).toBe(newDir);
  });
});

test('leaves the library alone when a read fails only for a moment', async () => {
  const before = library();
  parseFile.mockImplementationOnce(async () => {
    throw Object.assign(new Error('too many open files'), {
      code: 'EMFILE',
      errno: -24,
    });
  });

  await expect(changeLibraryFolder(newDir)).rejects.toThrow('left as it was');
  expect(library()).toEqual(before);
});

test('skips a file that is not audio, but not a whole folder of them', async () => {
  fs.writeFileSync(path.join(newDir, songName(0)), 'not audio');
  await expect(changeLibraryFolder(newDir)).resolves.toMatchObject({
    tracksKept: SONGS - 1,
    tracksRemoved: 1,
  });

  const before = library();
  const badDir = fs.mkdtempSync(path.join(root, 'bad-'));
  fs.writeFileSync(path.join(badDir, 'bad.mp3'), 'not audio');
  await expect(changeLibraryFolder(badDir)).rejects.toThrow('No songs');
  expect(library()).toEqual(before);
});

test('does not bring back a song deleted while the folder was read', async () => {
  let reads = 0;
  parseFile.mockImplementation(async (filePath: string) => {
    const tags = await readTags(filePath);
    reads += 1;
    if (reads === SONGS) {
      db.deleteTrack('id-0');
      fs.unlinkSync(path.join(oldDir, songName(0)));
    }
    return tags;
  });

  // The parent folder contains the current one, so files are the same.
  fs.rmSync(newDir, { recursive: true });
  const parent = fs.mkdtempSync(path.join(root, 'parent-'));
  const nested = path.join(parent, 'Music');
  fs.renameSync(oldDir, nested);
  db.replaceLibrary({
    tracks: db.getAllTracks().map((t) => ({
      ...t,
      filePath: path.join(nested, path.basename(t.filePath)),
    })),
    playlists: [],
    settings: { ...db.getSettings(), libraryPath: nested },
  });
  oldDir = nested;

  await expect(changeLibraryFolder(parent)).resolves.toEqual({
    tracksAdded: 0,
    tracksRemoved: 0,
    tracksKept: SONGS - 1,
  });
  expect(library().tracks.some((t) => t.title === 'Song 0')).toBe(false);
});

test('puts the old library back when the new one cannot be saved', async () => {
  // One song short, so the playlist changes and has to be put back too.
  fs.unlinkSync(path.join(newDir, songName(0)));
  const before = library();
  const onDisk = fs.readFileSync(dbPath);
  const writeSync = jest.spyOn(fs, 'writeSync').mockImplementation(() => {
    throw new Error('ENOSPC');
  });

  try {
    await expect(changeLibraryFolder(newDir)).rejects.toThrow(
      "couldn't be saved",
    );
  } finally {
    writeSync.mockRestore();
  }
  expect(library()).toEqual(before);
  expect(fs.readFileSync(dbPath).equals(onDisk)).toBe(true);
});
