/**
 * @jest-environment node
 */

/**
 * What a rescan and an import add, keep and trash. Both trash files when a
 * better copy of a song turns up, so this runs against a real database
 * and real folders; only the tag reader is faked.
 */

// ESM-only, so Jest can't load it; see tagWriter.test.ts.
jest.mock('music-metadata', () => ({ parseFile: jest.fn() }), {
  virtual: true,
});
jest.mock('electron', () => ({
  app: { getPath: () => '', getName: () => 'hihat', isPackaged: false },
  shell: { trashItem: jest.fn() },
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
import { shell } from 'electron';
import * as mm from 'music-metadata';
import { throwIfStopRequested } from '../main/library/libraryTask';
/* eslint-enable import/first */

let root: string;
let lib: string;
let outside: string;
let db: typeof import('../main/db');
let scanner: typeof import('../main/library/scanner');

/** Files hold "title|bitrate". */
const write = (dir: string, rel: string, title: string, kbps = 128) => {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${title}|${kbps}`);
  return file;
};

const filesIn = (dir: string) =>
  (fs.readdirSync(dir, { recursive: true }) as string[])
    .filter((rel) => fs.statSync(path.join(dir, rel)).isFile())
    .sort();

const library = () =>
  db
    .getAllTracks()
    .map((t) => `${t.title}: ${path.relative(lib, t.filePath)}`)
    .sort();

beforeAll(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'hihat-scan-'));
  process.env.TEST_MODE = 'true';
  process.env.TEST_DB_PATH = path.join(root, 'library.db');
  // Loaded late: the database path is read from the environment on import.
  db = await import('../main/db');
  scanner = await import('../main/library/scanner');
  db.initDatabase();
  while (!fs.existsSync(path.join(root, 'library.db.bak'))) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  (mm.parseFile as unknown as jest.Mock).mockImplementation(
    async (file: string) => {
      const [title, kbps] = fs.readFileSync(file, 'utf-8').split('|');
      return {
        common: { title, artist: 'Artist', album: 'Album' },
        format: { duration: 100, bitrate: Number(kbps) * 1000 },
      };
    },
  );
});

afterAll(() => {
  delete process.env.TEST_MODE;
  delete process.env.TEST_DB_PATH;
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

beforeEach(async () => {
  (shell.trashItem as jest.Mock)
    .mockReset()
    .mockImplementation(async (file: string) => fs.unlinkSync(file));
  (throwIfStopRequested as jest.Mock).mockReset();
  lib = fs.mkdtempSync(path.join(root, 'lib-'));
  outside = fs.mkdtempSync(path.join(root, 'outside-'));
  await db.resetTracks();
  db.updateSettings({ ...db.getSettings(), libraryPath: lib });
  for (let i = 0; i < 20; i += 1) write(lib, `s${i}.mp3`, `Song ${i}`);
  await scanner.scanLibrary(lib);
});

test('a rescan adds new songs and removes missing ones', async () => {
  write(lib, 'new.mp3', 'New');
  fs.unlinkSync(path.join(lib, 's0.mp3'));

  await expect(scanner.scanLibrary(lib)).resolves.toEqual({
    tracksAdded: 1,
    tracksRemoved: 1,
  });
  expect(library()).toHaveLength(20);
  expect(library()).toContain('New: new.mp3');
  expect(library()).not.toContain('Song 0: s0.mp3');
});

test('a rescan replaces a song with a better copy, and only then trashes the old one', async () => {
  write(lib, 'better.mp3', 'Song 1', 320);
  write(lib, 'worse.mp3', 'Song 2', 64);

  await scanner.scanLibrary(lib);

  expect(library()).toHaveLength(20);
  expect(library()).toContain('Song 1: better.mp3');
  expect(library()).toContain('Song 2: s2.mp3');
  expect(filesIn(lib)).toHaveLength(21);
  expect(filesIn(lib)).not.toContain('s1.mp3');
  expect(filesIn(lib)).toContain('worse.mp3');
});

test('stopping partway trashes no files', async () => {
  write(lib, 'better.mp3', 'Song 1', 320);
  (throwIfStopRequested as jest.Mock)
    .mockImplementationOnce(() => undefined)
    .mockImplementation(() => {
      throw new Error('stopped');
    });

  await expect(scanner.scanLibrary(lib)).rejects.toThrow('stopped');
  expect(filesIn(lib)).toHaveLength(21);
  // Leaving batch mode behind would keep later changes off the disk.
  const size = () => fs.statSync(path.join(root, 'library.db')).mtimeMs;
  const before = size();
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
  db.updateSettings(db.getSettings());
  expect(size()).toBeGreaterThan(before);
});

test('an import copies folders with their structure and skips duplicates', async () => {
  const folder = path.join(outside, 'Mix');
  write(folder, 'a/one.mp3', 'One');
  write(folder, 'b/two.mp3', 'Two');
  write(folder, 'dupe.mp3', 'Song 3');
  const originals = filesIn(outside);

  await expect(scanner.importFiles([folder])).resolves.toEqual({
    tracksAdded: 2,
  });

  expect(library()).toHaveLength(22);
  expect(library()).toContain(`One: ${path.join('Mix', 'a', 'one.mp3')}`);
  expect(library()).toContain(`Two: ${path.join('Mix', 'b', 'two.mp3')}`);
  expect(filesIn(lib)).toHaveLength(22);
  expect(filesIn(outside)).toEqual(originals);
});

test('an import of a better copy keeps the song, its history and playlists', async () => {
  const before = db.getAllTracks().find((t) => t.title === 'Song 1')!;
  db.updatePlayCount(before.id, '2026-01-02T03:04:05.000Z');
  const played = db.getTrackById(before.id)!;
  const playlist = db.createPlaylist({
    name: 'Keepers',
    isSmart: false,
    ruleSet: null,
    trackIds: [before.id],
  } as Parameters<typeof db.createPlaylist>[0]);
  const file = write(outside, 'better.mp3', 'Song 1', 320);

  await scanner.importFiles([file]);

  const target = path.join('Artist', 'Album', 'better.mp3');
  expect(library()).toHaveLength(20);
  expect(db.getTrackById(before.id)).toEqual({
    ...played,
    filePath: path.join(lib, target),
  });
  expect(db.getPlaylistById(playlist.id)?.trackIds).toEqual([before.id]);
  expect(filesIn(lib)).toContain(target);
  expect(filesIn(lib)).not.toContain('s1.mp3');
  expect(filesIn(outside)).toEqual(['better.mp3']);
});

test('a better copy never trashes a file outside the music folder', async () => {
  const song = db.getAllTracks().find((t) => t.title === 'Song 1')!;
  const original = write(outside, 'original.mp3', 'Song 1');
  db.replaceTrackFile(song.id, { ...song, filePath: original });
  const file = write(outside, 'better.mp3', 'Song 1', 320);

  await scanner.importFiles([file]);

  expect(library()).toContain(
    `Song 1: ${path.join('Artist', 'Album', 'better.mp3')}`,
  );
  expect(shell.trashItem).not.toHaveBeenCalled();
  expect(filesIn(outside)).toEqual(['better.mp3', 'original.mp3']);
});

test('an import files single songs by artist and album', async () => {
  const file = write(outside, 'single.mp3', 'Single');

  await scanner.importFiles([file]);

  expect(library()).toContain(
    `Single: ${path.join('Artist', 'Album', 'single.mp3')}`,
  );
});
