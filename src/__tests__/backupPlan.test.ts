import {
  computeBackupPlan,
  FileEntry,
  isIgnoredName,
  sameMtime,
} from '../main/library/backupPlan';

const T = 1_700_000_000_000;
const f = (relPath: string, size = 100, mtimeMs = T): FileEntry => ({
  relPath,
  size,
  mtimeMs,
});

describe('computeBackupPlan', () => {
  it('leaves identical files alone', () => {
    const plan = computeBackupPlan([f('a.mp3')], [f('a.mp3')], {
      adopt: false,
    });
    expect(plan.unchanged).toBe(1);
    expect(plan.copy).toEqual([]);
    expect(plan.update).toEqual([]);
    expect(plan.remove).toEqual([]);
  });

  it('copies files missing from the backup', () => {
    const plan = computeBackupPlan(
      [f('a.mp3'), f('b.mp3', 200)],
      [f('a.mp3')],
      {
        adopt: false,
      },
    );
    expect(plan.copy.map((e) => e.relPath)).toEqual(['b.mp3']);
  });

  it('updates a file whose size changed', () => {
    const plan = computeBackupPlan([f('a.mp3', 101)], [f('a.mp3', 100)], {
      adopt: false,
    });
    expect(plan.update).toHaveLength(1);
    expect(plan.update[0].backupRelPath).toBe('a.mp3');
  });

  it('updates a same-size file whose modification time changed (a tag edit)', () => {
    const plan = computeBackupPlan(
      [f('a.mp3', 100, T + 60_000)],
      [f('a.mp3', 100, T)],
      { adopt: false },
    );
    expect(plan.update).toHaveLength(1);
  });

  it('treats times within 2 seconds as equal (FAT card precision)', () => {
    const plan = computeBackupPlan(
      [f('a.mp3', 100, T + 1999)],
      [f('a.mp3', 100, T)],
      { adopt: false },
    );
    expect(plan.unchanged).toBe(1);
  });

  it('treats a time exactly one hour off as equal (FAT daylight saving)', () => {
    expect(sameMtime(T, T + 3_600_000)).toBe(true);
    expect(sameMtime(T, T + 3_600_000 + 5000)).toBe(false);
  });

  it('removes backup files that are no longer in the library', () => {
    const plan = computeBackupPlan(
      [f('a.mp3')],
      [f('a.mp3'), f('gone.mp3', 7)],
      {
        adopt: false,
      },
    );
    expect(plan.remove.map((e) => e.relPath)).toEqual(['gone.mp3']);
  });

  it('turns a unique disappear + appear pair into a move', () => {
    const plan = computeBackupPlan(
      [f('Artist/Album/song.m4a', 555, T)],
      [f('Artist, Feat/Album/song.m4a', 555, T)],
      { adopt: false },
    );
    expect(plan.move.map((m) => [m.from.relPath, m.to.relPath])).toEqual([
      ['Artist, Feat/Album/song.m4a', 'Artist/Album/song.m4a'],
    ]);
    expect(plan.copy).toEqual([]);
    expect(plan.remove).toEqual([]);
  });

  it('falls back to copy + remove when a move is ambiguous', () => {
    const plan = computeBackupPlan(
      [f('new1.mp3', 5), f('new2.mp3', 5)],
      [f('old1.mp3', 5)],
      { adopt: false },
    );
    expect(plan.move).toEqual([]);
    expect(plan.copy).toHaveLength(2);
    expect(plan.remove).toHaveLength(1);
  });

  it('does not move when sizes match but times differ', () => {
    const plan = computeBackupPlan(
      [f('new.mp3', 5, T)],
      [f('old.mp3', 5, T + 600_000)],
      { adopt: false },
    );
    expect(plan.move).toEqual([]);
  });

  it('matches names that differ only in Unicode normalization', () => {
    const nfc = 'Beyoncé/Lemonade/01.m4a';
    const nfd = 'Beyoncé/Lemonade/01.m4a';
    expect(nfc).not.toBe(nfd);
    const plan = computeBackupPlan([f(nfc)], [f(nfd)], { adopt: false });
    expect(plan.unchanged).toBe(1);
    expect(plan.copy).toEqual([]);
    expect(plan.remove).toEqual([]);
  });

  it('keeps the backup spelling when updating a differently-normalized file', () => {
    const nfc = 'Sérgio/song.m4a';
    const nfd = 'Sérgio/song.m4a';
    const plan = computeBackupPlan([f(nfc, 2)], [f(nfd, 1)], { adopt: false });
    expect(plan.update[0].backupRelPath).toBe(nfd);
  });

  describe('on a drive that ignores case', () => {
    it('matches names that differ only in case, and recases them', () => {
      const plan = computeBackupPlan(
        [f('The Beatles/Abbey Road/Come Together.mp3')],
        [f('the beatles/Abbey Road/come together.mp3')],
        { adopt: false, foldCase: true },
      );
      expect(plan.unchanged).toBe(1);
      expect(plan.move).toEqual([]);
      expect(plan.copy).toEqual([]);
      expect(plan.remove).toEqual([]);
      // Parent first; the child's path already uses the new parent case.
      expect(plan.recase).toEqual([
        { from: 'the beatles', to: 'The Beatles' },
        {
          from: 'The Beatles/Abbey Road/come together.mp3',
          to: 'The Beatles/Abbey Road/Come Together.mp3',
        },
      ]);
    });

    it('lists each recased folder once', () => {
      const plan = computeBackupPlan(
        [f('ABC/1.mp3', 1), f('ABC/2.mp3', 2)],
        [f('abc/1.mp3', 1), f('abc/2.mp3', 2)],
        { adopt: false, foldCase: true },
      );
      expect(plan.recase).toEqual([{ from: 'abc', to: 'ABC' }]);
    });

    it('updates a changed file at its recased path', () => {
      const plan = computeBackupPlan([f('Song.mp3', 2)], [f('song.mp3', 1)], {
        adopt: false,
        foldCase: true,
      });
      expect(plan.update[0].backupRelPath).toBe('Song.mp3');
    });

    it('keeps the backup spelling of a part that differs only in Unicode form', () => {
      const nfd = 'beyoncé/x.mp3'.normalize('NFD');
      const plan = computeBackupPlan([f('Beyoncé/x.mp3')], [f(nfd)], {
        adopt: false,
        foldCase: true,
      });
      expect(plan.recase).toEqual([
        { from: 'beyoncé'.normalize('NFD'), to: 'Beyoncé' },
      ]);
      const same = computeBackupPlan(
        [f('Beyoncé/x.mp3')],
        [f('Beyoncé/x.mp3'.normalize('NFD'))],
        {
          adopt: false,
          foldCase: true,
        },
      );
      expect(same.recase).toEqual([]);
    });

    it('refuses library names the drive cannot tell apart', () => {
      expect(() =>
        computeBackupPlan([f('a.mp3'), f('A.mp3')], [], {
          adopt: false,
          foldCase: true,
        }),
      ).toThrow('differ only in capitalization');
    });

    it('treats case as significant when the drive does', () => {
      const plan = computeBackupPlan([f('Song.mp3')], [f('song.mp3')], {
        adopt: false,
      });
      expect(plan.recase).toEqual([]);
      expect(plan.move).toHaveLength(1);
    });
  });

  describe('adopting a backup hihat did not make', () => {
    it('only fixes the time of same-size files instead of recopying', () => {
      const plan = computeBackupPlan(
        [f('a.mp3', 100, T)],
        [f('a.mp3', 100, T + 86_400_000)],
        { adopt: true },
      );
      expect(plan.touch).toHaveLength(1);
      expect(plan.update).toEqual([]);
    });

    it('still recopies files whose size differs', () => {
      const plan = computeBackupPlan([f('a.mp3', 101)], [f('a.mp3', 100)], {
        adopt: true,
      });
      expect(plan.update).toHaveLength(1);
    });

    it('does not guess moves, since the backup times are not the library’s', () => {
      const plan = computeBackupPlan([f('new.mp3', 5)], [f('old.mp3', 5)], {
        adopt: true,
      });
      expect(plan.move).toEqual([]);
      expect(plan.copy).toHaveLength(1);
      expect(plan.remove).toHaveLength(1);
    });
  });
});

describe('isIgnoredName', () => {
  it.each(['.DS_Store', '._song.m4a', 'song.m4a.hihat-partial'])(
    'ignores %s',
    (name) => expect(isIgnoredName(name)).toBe(true),
  );
  it.each(['song.m4a', 'cover.jpg', '.hidden-but-real'])('keeps %s', (name) =>
    expect(isIgnoredName(name)).toBe(false),
  );
});
