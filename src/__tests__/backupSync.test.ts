/**
 * Applies real backup plans to temp folders: what ends up in the backup,
 * what goes to the trash, and what is never touched.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { computeBackupPlan } from '../main/library/backupPlan';
import {
  applyBackupPlan,
  confirmMoves,
  ignoresCase,
  listFiles,
  MARKER_NAME,
  readMarker,
  removeLeftoverPartials,
  TRASH_DIR,
  writeMarker,
} from '../main/library/backupSync';

let root: string;
let lib: string;
let bak: string;

const write = (base: string, rel: string, content: string, mtime?: Date) => {
  const p = path.join(base, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  if (mtime) fs.utimesSync(p, mtime, mtime);
};
const read = (base: string, rel: string) =>
  fs.readFileSync(path.join(base, rel), 'utf8');

async function sync(adopt = false, applyRemovals = true) {
  const [l, b] = await Promise.all([
    listFiles(lib),
    listFiles(bak, { skipTopLevel: [MARKER_NAME, TRASH_DIR] }),
  ]);
  const plan = await confirmMoves(
    computeBackupPlan(l.files, b.files, {
      adopt,
      foldCase: await ignoresCase(bak),
    }),
    lib,
    bak,
  );
  await applyBackupPlan(plan, lib, bak, b.dirs, {
    applyRemovals,
    checkpoint: () => undefined,
    onStep: () => undefined,
  });
  return plan;
}

/** Sorted relative paths of real files, ignoring the trash and marker. */
async function tree(base: string) {
  const { files } = await listFiles(base, {
    skipTopLevel: [MARKER_NAME, TRASH_DIR],
  });
  return files.map((f) => f.relPath).sort();
}

const trashFiles = (): string[] => {
  const dir = path.join(bak, TRASH_DIR);
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) =>
    fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(path.relative(dir, p).split(path.sep).slice(1).join('/'));
    });
  walk(dir);
  return out.sort();
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'hihat-backupsync-'));
  lib = path.join(root, 'library');
  bak = path.join(root, 'backup');
  fs.mkdirSync(lib);
  fs.mkdirSync(bak);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

it('first run copies everything and keeps modification times', async () => {
  const t = new Date('2024-01-02T03:04:05Z');
  write(lib, 'A/one.mp3', 'one', t);
  write(lib, 'two.mp3', 'two', t);
  await sync();
  expect(await tree(bak)).toEqual(await tree(lib));
  expect(fs.statSync(path.join(bak, 'A/one.mp3')).mtimeMs).toBe(t.getTime());
  // A second run has nothing to do.
  const again = await sync();
  expect(again.unchanged).toBe(2);
  expect(again.copy.length + again.update.length + again.move.length).toBe(0);
});

it('syncs adds, edits, moves and deletions; old copies go to the trash', async () => {
  const t = new Date('2024-01-02T03:04:05Z');
  write(lib, 'keep.mp3', 'keep', t);
  write(lib, 'edit.mp3', 'v1', t);
  write(lib, 'Feat/Album/moved.mp3', 'moved', t);
  write(lib, 'delete.mp3', 'bye', t);
  await sync();

  write(lib, 'edit.mp3', 'v2-longer', new Date('2024-02-01T00:00:00Z'));
  fs.mkdirSync(path.join(lib, 'Main/Album'), { recursive: true });
  fs.renameSync(
    path.join(lib, 'Feat/Album/moved.mp3'),
    path.join(lib, 'Main/Album/moved.mp3'),
  );
  fs.rmSync(path.join(lib, 'Feat'), { recursive: true });
  fs.unlinkSync(path.join(lib, 'delete.mp3'));
  write(lib, 'new.mp3', 'new', t);
  const movedIno = fs.statSync(path.join(bak, 'Feat/Album/moved.mp3')).ino;

  const plan = await sync();
  expect(plan.move).toHaveLength(1);
  expect(await tree(bak)).toEqual(await tree(lib));
  expect(read(bak, 'edit.mp3')).toBe('v2-longer');
  // The move was a rename, not a copy.
  expect(fs.statSync(path.join(bak, 'Main/Album/moved.mp3')).ino).toBe(
    movedIno,
  );
  // The emptied folders are gone.
  expect(fs.existsSync(path.join(bak, 'Feat'))).toBe(false);
  // The deleted file and the old version are recoverable in the trash.
  expect(trashFiles()).toEqual(['delete.mp3', 'edit.mp3']);
  const [trashRun] = fs.readdirSync(path.join(bak, TRASH_DIR));
  expect(read(path.join(bak, TRASH_DIR, trashRun), 'edit.mp3')).toBe('v1');

  // The next successful run empties the previous trash.
  await sync();
  expect(fs.existsSync(path.join(bak, TRASH_DIR))).toBe(false);
});

it('keeps extra files when removals are skipped', async () => {
  write(lib, 'a.mp3', 'a');
  write(bak, 'extra.txt', 'not mine');
  await sync(true, false);
  expect(read(bak, 'extra.txt')).toBe('not mine');
  expect(trashFiles()).toEqual([]);
});

it('never renames a different file that only shares size and time', async () => {
  const t = new Date('2024-01-02T03:04:05Z');
  write(lib, 'old.mp3', 'AAAA', t);
  await sync();
  fs.unlinkSync(path.join(lib, 'old.mp3'));
  write(lib, 'new.mp3', 'BBBB', t);
  const plan = await sync();
  expect(plan.move).toEqual([]);
  expect(read(bak, 'new.mp3')).toBe('BBBB');
  expect(trashFiles()).toEqual(['old.mp3']);
});

it('confirms a large moved file by sampling its start, middle and end', async () => {
  const t = new Date('2024-01-02T03:04:05Z');
  const big = Buffer.alloc(1024 * 1024, 7);
  const p = path.join(lib, 'a/big.m4a');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, big);
  fs.utimesSync(p, t, t);
  await sync();
  fs.mkdirSync(path.join(lib, 'b'));
  fs.renameSync(p, path.join(lib, 'b/big.m4a'));
  // A same-size file differing only in the middle must not match.
  const other = Buffer.from(big);
  other[512 * 1024] = 8;
  write(lib, 'c/other.m4a', '', t);
  fs.writeFileSync(path.join(lib, 'c/other.m4a'), other);
  fs.utimesSync(path.join(lib, 'c/other.m4a'), t, t);
  const plan = await sync();
  // Two new files share the size/time bucket, so neither is guessed.
  expect(plan.move).toEqual([]);
  expect(await tree(bak)).toEqual(await tree(lib));
  expect(fs.readFileSync(path.join(bak, 'c/other.m4a'))[512 * 1024]).toBe(8);
});

it('rejects a nominated move when only the middle of the file differs', async () => {
  const t = new Date('2024-01-02T03:04:05Z');
  const big = Buffer.alloc(1024 * 1024, 7);
  const put = (rel: string, data: Buffer) => {
    const p = path.join(lib, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, data);
    fs.utimesSync(p, t, t);
  };
  put('a/big.m4a', big);
  await sync();
  fs.rmSync(path.join(lib, 'a'), { recursive: true });
  const other = Buffer.from(big);
  other[512 * 1024] = 8;
  put('b/other.m4a', other);

  const [l, b] = await Promise.all([
    listFiles(lib),
    listFiles(bak, { skipTopLevel: [MARKER_NAME, TRASH_DIR] }),
  ]);
  const nominated = computeBackupPlan(l.files, b.files, { adopt: false });
  expect(nominated.move).toHaveLength(1);
  const confirmed = await confirmMoves(nominated, lib, bak);
  expect(confirmed.move).toEqual([]);
  expect(confirmed.copy.map((e) => e.relPath)).toEqual(['b/other.m4a']);
  expect(confirmed.remove.map((e) => e.relPath)).toEqual(['a/big.m4a']);
});

it('adopting an older backup fixes times without recopying', async () => {
  const t = new Date('2024-01-02T03:04:05Z');
  write(lib, 'a.mp3', 'same', t);
  write(bak, 'a.mp3', 'same', new Date('2025-06-01T00:00:00Z'));
  const { ino } = fs.statSync(path.join(bak, 'a.mp3'));
  const plan = await sync(true);
  expect(plan.touch).toHaveLength(1);
  expect(fs.statSync(path.join(bak, 'a.mp3')).ino).toBe(ino);
  expect(fs.statSync(path.join(bak, 'a.mp3')).mtimeMs).toBe(t.getTime());
});

it('ignores .DS_Store and AppleDouble files and removes folders left with only them', async () => {
  write(lib, 'x/song.mp3', 's');
  await sync();
  write(bak, 'x/.DS_Store', 'junk');
  write(lib, '.DS_Store', 'junk');
  fs.rmSync(path.join(lib, 'x'), { recursive: true });
  await sync();
  expect(fs.existsSync(path.join(bak, 'x'))).toBe(false);
  expect(fs.existsSync(path.join(bak, '.DS_Store'))).toBe(false);
});

it('never touches the backup when a checkpoint stops the run before removals', async () => {
  write(lib, 'new.mp3', 'n');
  write(bak, 'old.mp3', 'o');
  const [l, b] = await Promise.all([listFiles(lib), listFiles(bak)]);
  const plan = await confirmMoves(
    computeBackupPlan(l.files, b.files, { adopt: false }),
    lib,
    bak,
  );
  let calls = 0;
  await expect(
    applyBackupPlan(plan, lib, bak, b.dirs, {
      applyRemovals: true,
      checkpoint: () => {
        calls += 1;
        if (calls > 2) throw new Error('stopped');
      },
      onStep: () => undefined,
    }),
  ).rejects.toThrow('stopped');
  // The copy finished, the removal never ran, and no partial file remains.
  expect(read(bak, 'old.mp3')).toBe('o');
  expect(read(bak, 'new.mp3')).toBe('n');
  expect(fs.readdirSync(bak).some((n) => n.endsWith('.hihat-partial'))).toBe(
    false,
  );
});

it('fails closed when a folder cannot be read', async () => {
  write(lib, 'locked/song.mp3', 's');
  fs.chmodSync(path.join(lib, 'locked'), 0o000);
  try {
    await expect(listFiles(lib)).rejects.toThrow();
  } finally {
    fs.chmodSync(path.join(lib, 'locked'), 0o755);
  }
});

it('finds and removes unfinished copies left by a killed run', async () => {
  write(bak, 'A/song.mp3.hihat-partial', 'half');
  write(bak, 'A/keep.mp3', 'whole');
  const listing = await listFiles(bak);
  expect(listing.partials).toEqual([path.join('A', 'song.mp3.hihat-partial')]);
  expect(listing.files.map((f) => f.relPath)).toEqual([
    path.join('A', 'keep.mp3'),
  ]);
  await removeLeftoverPartials(bak, listing.partials);
  expect(fs.readdirSync(path.join(bak, 'A'))).toEqual(['keep.mp3']);
});

it('applies case-only renames of folders and files in place', async () => {
  if (!(await ignoresCase(bak))) return; // needs a drive that ignores case
  write(lib, 'the beatles/abbey road/come together.mp3', 'ct');
  write(lib, 'the beatles/abbey road/something.mp3', 'sm');
  await sync();
  const { ino } = fs.statSync(
    path.join(bak, 'the beatles/abbey road/come together.mp3'),
  );
  fs.renameSync(path.join(lib, 'the beatles'), path.join(lib, 'The Beatles'));
  fs.renameSync(
    path.join(lib, 'The Beatles/abbey road/come together.mp3'),
    path.join(lib, 'The Beatles/abbey road/Come Together.mp3'),
  );
  // Also changed, so it's updated at its new spelling.
  write(lib, 'The Beatles/abbey road/something.mp3', 'something new');

  const plan = await sync();
  expect(plan.move).toEqual([]);
  expect(fs.readdirSync(bak)).toEqual(['.hihat-trash', 'The Beatles']);
  expect(await tree(bak)).toEqual(await tree(lib));
  expect(
    fs.statSync(path.join(bak, 'The Beatles/abbey road/Come Together.mp3')).ino,
  ).toBe(ino);
  expect(read(bak, 'The Beatles/abbey road/something.mp3')).toBe(
    'something new',
  );
  // The next run has nothing left to do.
  const again = await sync();
  expect(again.recase).toEqual([]);
  expect(again.update).toEqual([]);
});

it('leaves no case probe behind', async () => {
  await ignoresCase(bak);
  expect(fs.readdirSync(bak)).toEqual([]);
});

it('skips drive system folders at the top level, even unreadable ones', async () => {
  write(bak, '.Trashes/501/old.mp3', 'x');
  write(bak, '.fseventsd/0001', 'x');
  write(bak, 'Music/song.mp3', 's');
  fs.chmodSync(path.join(bak, '.Trashes'), 0o000);
  try {
    const { files } = await listFiles(bak);
    expect(files.map((e) => e.relPath)).toEqual([
      path.join('Music', 'song.mp3'),
    ]);
  } finally {
    fs.chmodSync(path.join(bak, '.Trashes'), 0o755);
  }
});

it('lists files in a stable, sorted order', async () => {
  ['c.mp3', 'a/z.mp3', 'b.mp3', 'a/b.mp3'].forEach((rel) =>
    write(lib, rel, rel),
  );
  const { files } = await listFiles(lib);
  expect(files.map((e) => e.relPath)).toEqual(
    ['a/b.mp3', 'a/z.mp3', 'b.mp3', 'c.mp3'].map((p) =>
      p.split('/').join(path.sep),
    ),
  );
});

describe('marker', () => {
  it('is absent on a folder hihat has not synced', async () => {
    expect(await readMarker(bak)).toBeNull();
  });

  it('remembers keeping extra files', async () => {
    await writeMarker(bak, { keepExtraFiles: true });
    expect(await readMarker(bak)).toEqual({ keepExtraFiles: true });
    await writeMarker(bak, { keepExtraFiles: false });
    expect(await readMarker(bak)).toEqual({ keepExtraFiles: false });
  });

  it('reads a marker from before the setting existed as an exact copy', async () => {
    write(bak, MARKER_NAME, JSON.stringify({ version: 1 }));
    expect(await readMarker(bak)).toEqual({ keepExtraFiles: false });
  });

  it('asks before removing when the marker is unreadable', async () => {
    write(bak, MARKER_NAME, 'not json');
    expect(await readMarker(bak)).toEqual({ keepExtraFiles: true });
  });
});
