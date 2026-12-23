import {
  chmod,
  link,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import {
  fileVersion,
  replaceFile,
} from '../../extensions/sandbox/worker/replace-file.ts';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'agent-replace-'));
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

describe.skipIf(process.platform === 'win32')('replaceFile', () => {
  it('replaces content, keeps the mode and removes the temporary file', async () => {
    await writeFile(file('notes.md'), 'before');
    await chmod(file('notes.md'), 0o640);
    let commits = 0;

    await replaceFile(file('notes.md'), 'after', async () => {
      commits++;
    });

    expect(await readFile(file('notes.md'), 'utf8')).toBe('after');
    expect((await stat(file('notes.md'))).mode & 0o777).toBe(0o640);
    expect(commits).toBe(1);
    expect(await leftovers()).toEqual([]);
  });

  it('accepts the version that was reviewed', async () => {
    await writeFile(file('notes.md'), 'before');
    const version = await fileVersion(file('notes.md'));

    await replaceFile(file('notes.md'), 'after', noCommit, version);

    expect(await readFile(file('notes.md'), 'utf8')).toBe('after');
  });

  it('refuses a stale version without committing', async () => {
    await writeFile(file('notes.md'), 'before');
    const version = await fileVersion(file('notes.md'));
    await writeFile(file('notes.md'), 'changed elsewhere');
    let commits = 0;

    await expect(
      replaceFile(
        file('notes.md'),
        'after',
        async () => {
          commits++;
        },
        version,
      ),
    ).rejects.toThrow(
      'The destination changed during approval. Read the file again.',
    );

    expect(commits).toBe(0);
    expect(await readFile(file('notes.md'), 'utf8')).toBe('changed elsewhere');
    expect(await leftovers()).toEqual([]);
  });

  it('keeps bytes written while the replacement was being committed', async () => {
    await writeFile(file('notes.md'), 'before');

    await expect(
      replaceFile(file('notes.md'), 'after', async () => {
        await writeFile(file('notes.md'), 'concurrent bytes');
      }),
    ).rejects.toThrow(
      'The destination changed before the write. Read the file again.',
    );

    expect(await readFile(file('notes.md'), 'utf8')).toBe('concurrent bytes');
    expect(await leftovers()).toEqual([]);
  });

  it('detects a same-sized file swapped in during commit', async () => {
    await writeFile(file('notes.md'), 'before');
    await writeFile(file('other.md'), 'BEFORE');

    await expect(
      replaceFile(file('notes.md'), 'after', async () => {
        await rename(file('other.md'), file('notes.md'));
      }),
    ).rejects.toThrow('The destination changed before the write.');

    expect(await readFile(file('notes.md'), 'utf8')).toBe('BEFORE');
  });

  it('detects a symlink retargeted during commit', async () => {
    await writeFile(file('a.md'), 'a');
    await writeFile(file('b.md'), 'b');
    await symlink('a.md', file('link.md'));

    await expect(
      replaceFile(file('link.md'), 'after', async () => {
        await rm(file('link.md'));
        await symlink('b.md', file('link.md'));
      }),
    ).rejects.toThrow('The destination changed before the write.');

    expect(await readFile(file('a.md'), 'utf8')).toBe('a');
    expect(await readFile(file('b.md'), 'utf8')).toBe('b');
  });

  it('leaves the file alone when the commit fails', async () => {
    await writeFile(file('notes.md'), 'before');

    await expect(
      replaceFile(file('notes.md'), 'after', async () => {
        throw new Error('cancelled');
      }),
    ).rejects.toThrow('cancelled');

    expect(await readFile(file('notes.md'), 'utf8')).toBe('before');
    expect(await leftovers()).toEqual([]);
  });

  it('refuses a file with multiple hard links', async () => {
    await writeFile(file('notes.md'), 'before');
    await link(file('notes.md'), file('alias.md'));

    await expect(
      replaceFile(file('notes.md'), 'after', noCommit),
    ).rejects.toThrow('Cannot replace a file with multiple hard links.');

    expect(await readFile(file('alias.md'), 'utf8')).toBe('before');
  });
});
