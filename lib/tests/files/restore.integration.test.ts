import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { captureFile, restoreFile } from '../../files/file-snapshots.ts';
import type { FileSnapshot } from '../../files/file-snapshots.ts';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'agent-restore-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const file = (path: string) => join(root, path);
const noCommit = async () => {};

async function leftovers() {
  return (await readdir(root)).filter((name) =>
    name.startsWith('.agent-write-'),
  );
}

describe.skipIf(process.platform === 'win32')('restoreFile', () => {
  it('restores earlier content and mode over the reviewed version', async () => {
    await writeFile(file('notes.md'), 'original');
    await chmod(file('notes.md'), 0o640);
    const original = await captureFile(root, 'notes.md');
    await writeFile(file('notes.md'), 'edited');
    await chmod(file('notes.md'), 0o600);
    const reviewed = await captureFile(root, 'notes.md');

    let commits = 0;
    await restoreFile(root, original, reviewed.digest, async () => {
      commits++;
    });

    expect(await readFile(file('notes.md'), 'utf8')).toBe('original');
    expect((await stat(file('notes.md'))).mode & 0o777).toBe(0o640);
    expect(commits).toBe(1);
    expect(await leftovers()).toEqual([]);
  });

  it('recreates a deleted file in a missing directory', async () => {
    await mkdir(file('docs'));
    await writeFile(file('docs/notes.md'), 'original');
    const original = await captureFile(root, 'docs/notes.md');
    await rm(file('docs'), { recursive: true });
    const reviewed = await captureFile(root, 'docs/notes.md');

    await restoreFile(root, original, reviewed.digest, noCommit);

    expect(await readFile(file('docs/notes.md'), 'utf8')).toBe('original');
  });

  it('deletes a file that did not exist at the checkpoint', async () => {
    const original = await captureFile(root, 'new.md');
    await writeFile(file('new.md'), 'created later');
    const reviewed = await captureFile(root, 'new.md');

    await restoreFile(root, original, reviewed.digest, noCommit);

    await expect(stat(file('new.md'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('does nothing when the file already matches the checkpoint', async () => {
    await writeFile(file('notes.md'), 'original');
    const original = await captureFile(root, 'notes.md');
    let commits = 0;

    await restoreFile(root, original, original.digest, async () => {
      commits++;
    });

    expect(commits).toBe(0);
    expect(await readFile(file('notes.md'), 'utf8')).toBe('original');
  });

  it('refuses when the file changed after review', async () => {
    await writeFile(file('notes.md'), 'original');
    const original = await captureFile(root, 'notes.md');
    await writeFile(file('notes.md'), 'edited');
    const reviewed = await captureFile(root, 'notes.md');
    await writeFile(file('notes.md'), 'newer');
    let commits = 0;

    await expect(
      restoreFile(root, original, reviewed.digest, async () => {
        commits++;
      }),
    ).rejects.toThrow('File changed since review. Review again.');

    expect(commits).toBe(0);
    expect(await readFile(file('notes.md'), 'utf8')).toBe('newer');
  });

  it('keeps newer content written while the restore was being committed', async () => {
    await writeFile(file('notes.md'), 'original');
    const original = await captureFile(root, 'notes.md');
    await writeFile(file('notes.md'), 'edited');
    const reviewed = await captureFile(root, 'notes.md');

    await expect(
      restoreFile(root, original, reviewed.digest, async () => {
        await writeFile(file('notes.md'), 'concurrent');
      }),
    ).rejects.toThrow('File changed since review. Review again.');

    expect(await readFile(file('notes.md'), 'utf8')).toBe('concurrent');
    expect(await leftovers()).toEqual([]);
  });

  it('does not delete a file rewritten while the deletion was being committed', async () => {
    const original = await captureFile(root, 'new.md');
    await writeFile(file('new.md'), 'created later');
    const reviewed = await captureFile(root, 'new.md');

    await expect(
      restoreFile(root, original, reviewed.digest, async () => {
        await writeFile(file('new.md'), 'concurrent');
      }),
    ).rejects.toThrow('File changed since review. Review again.');

    expect(await readFile(file('new.md'), 'utf8')).toBe('concurrent');
  });

  it.each<[string, (snapshot: FileSnapshot) => FileSnapshot]>([
    [
      'altered bytes',
      (snapshot) => ({
        ...snapshot,
        bytes: Buffer.from('tampered').toString('base64'),
      }),
    ],
    ['altered path', (snapshot) => ({ ...snapshot, path: 'other.md' })],
    ['altered mode', (snapshot) => ({ ...snapshot, mode: 0o777 })],
    ['altered digest', (snapshot) => ({ ...snapshot, digest: '0'.repeat(64) })],
  ])('rejects a damaged checkpoint with %s', async (_label, damage) => {
    await writeFile(file('notes.md'), 'original');
    const original = await captureFile(root, 'notes.md');
    await writeFile(file('notes.md'), 'edited');
    const reviewed = await captureFile(root, 'notes.md');

    await expect(
      restoreFile(root, damage(original), reviewed.digest, noCommit),
    ).rejects.toThrow('Damaged checkpoint.');

    expect(await readFile(file('notes.md'), 'utf8')).toBe('edited');
  });
});
