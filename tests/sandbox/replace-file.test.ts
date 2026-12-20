import {
  link,
  mkdtempDisposable,
  readFile,
  readdir,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vite-plus/test';
import { replaceFile } from '../../extensions/sandbox/replace-file.ts';

test('preserves the original and cleans up when commit fails', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'agent-write-'));
  const path = join(dir.path, 'draft');
  await writeFile(path, 'original');
  await expect(
    replaceFile(path, 'replacement', async () => {
      expect(await readFile(path, 'utf8')).toBe('original');
      throw new Error('cancelled');
    }),
  ).rejects.toThrow('cancelled');
  expect(await readFile(path, 'utf8')).toBe('original');
  expect(await readdir(dir.path)).toEqual(['draft']);
});

test('replaces a symlink target atomically and preserves executable permissions', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'agent-write-'));
  const path = join(dir.path, 'script');
  const alias = join(dir.path, 'alias');
  await writeFile(path, 'original', { mode: 0o700 });
  await symlink(path, alias);
  const before = await stat(path);
  await replaceFile(alias, 'replacement', async () => {});
  expect(await readFile(path, 'utf8')).toBe('replacement');
  const after = await stat(alias);
  expect(after.ino).not.toBe(before.ino);
  expect(after.mode).toBe(before.mode);
});

test('refuses to break hard links or overwrite a concurrent change', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'agent-write-'));
  const path = join(dir.path, 'draft');
  await writeFile(path, 'original');
  await expect(
    replaceFile(path, 'replacement', () => writeFile(path, 'edited by user')),
  ).rejects.toThrow('changed');
  await link(path, join(dir.path, 'other'));
  const commit = vi.fn();
  await expect(replaceFile(path, 'replacement', commit)).rejects.toThrow(
    'hard links',
  );
  expect(commit).not.toHaveBeenCalled();
  expect(await readFile(path, 'utf8')).toBe('edited by user');
});
