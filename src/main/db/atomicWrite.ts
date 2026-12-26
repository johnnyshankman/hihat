import fs from 'fs';

/**
 * Replace `filePath` with `data` so that a crash, force quit or power
 * loss at any point leaves either the previous complete file or the new
 * complete file on disk, never a truncated one.
 *
 * Writes to a sibling `.tmp` file, fsyncs it, then renames it over the
 * target. `rename` within one directory is atomic on APFS/HFS+ and ext4.
 */
export default function writeFileAtomic(
  filePath: string,
  data: Uint8Array | string,
): void {
  const tmpPath = `${filePath}.tmp`;
  const fd = fs.openSync(tmpPath, 'w');
  try {
    const bytes = typeof data === 'string' ? Buffer.from(data) : data;
    // One call can write less than asked, e.g. as the disk fills up.
    // Renaming that over the target would replace it with a cut-off file.
    let written = 0;
    while (written < bytes.length) {
      written += fs.writeSync(fd, bytes, written, bytes.length - written);
    }
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, filePath);
}
