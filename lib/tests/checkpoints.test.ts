import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureFile, checkpointStore, restoreFile } from '@devastion/lib';
import { expect, test } from 'vite-plus/test';

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'checkpoints-test-'));
  const cwd = join(root, 'cwd');
  await mkdir(cwd);
  const target = join(cwd, 'a');
  return {
    cwd,
    target,
    profile: join(root, 'profile'),
    [Symbol.asyncDispose]: () => rm(root, { recursive: true, force: true }),
  };
}
const commit = () => Promise.resolve();
test('restores binary bytes and permissions and records absence separately', async () => {
  await using w = await workspace();
  const absent = await captureFile(w.cwd, 'a');
  const bytes = Buffer.from([0, 2, 255, 1, 128]);
  await writeFile(w.target, bytes);
  await chmod(w.target, 0o751);
  const original = await captureFile(w.cwd, 'a');
  await writeFile(w.target, 'replacement');
  await chmod(w.target, 0o600);
  const replacement = await captureFile(w.cwd, 'a');
  await restoreFile(w.cwd, original, replacement.digest, commit);
  expect(await readFile(w.target)).toEqual(bytes);
  expect((await stat(w.target)).mode & 0o777).toBe(0o751);
  await restoreFile(w.cwd, absent, original.digest, commit);
  expect(await captureFile(w.cwd, 'a')).toEqual(absent);
  await restoreFile(w.cwd, original, absent.digest, commit);
  expect(await readFile(w.target)).toEqual(bytes);
});
test('refuses private paths, traversal, links, damaged snapshots and changes during confirmation', async () => {
  await using w = await workspace();
  await writeFile(w.target, 'first');
  const original = await captureFile(w.cwd, 'a');
  await writeFile(w.target, 'second');
  const current = await captureFile(w.cwd, 'a');
  await expect(
    restoreFile(w.cwd, original, current.digest, () =>
      writeFile(w.target, 'third'),
    ),
  ).rejects.toThrow('changed');
  expect(await readFile(w.target, 'utf8')).toBe('third');
  await expect(
    restoreFile(w.cwd, { ...original, mode: 0o777 }, current.digest, commit),
  ).rejects.toThrow('Damaged');
  await symlink(w.target, join(w.cwd, 'linked'));
  await link(w.target, join(w.cwd, 'hard'));
  for (const path of ['linked', 'hard', '../escape', '.env', '.git/config']) {
    await expect(captureFile(w.cwd, path)).rejects.toThrow();
  }
});
test('retains the original and latest automatic snapshots and all manual snapshots per workspace', async () => {
  await using w = await workspace();
  const store = await checkpointStore(w.profile, w.cwd);
  const content = await captureFile(w.cwd, 'a');
  const manual = await store.save(content, false, 1);
  const original = await store.save(content, true, 1);
  const older = await store.save(content, true, 1);
  const newer = await store.save(content, true, 1);
  expect(new Set(await store.list())).toEqual(
    new Set([manual, original, newer]),
  );
  expect(await store.load(manual)).toEqual(content);
  await expect(store.load(older)).rejects.toThrow();
  await expect(store.load('../a')).rejects.toThrow();
  await using other = await workspace();
  expect(await (await checkpointStore(w.profile, other.cwd)).list()).toEqual(
    [],
  );
});

test('restores deleted parent directories without following replacement links', async () => {
  await using w = await workspace();
  const path = 'a/feature/file.ts';
  await mkdir(join(w.target, 'feature'), { recursive: true });
  await writeFile(join(w.cwd, path), 'saved');
  const original = await captureFile(w.cwd, path);
  await rm(w.target, { recursive: true });
  const absent = await captureFile(w.cwd, path);
  await restoreFile(w.cwd, original, absent.digest, commit);
  expect(await captureFile(w.cwd, path)).toEqual(original);
  await rm(w.target, { recursive: true });
  await mkdir(w.profile);
  await symlink(w.profile, w.target);
  await expect(
    restoreFile(w.cwd, original, absent.digest, commit),
  ).rejects.toThrow('links');
  await expect(stat(join(w.profile, 'feature'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
});

test('concurrent stores retain the same automatic snapshots', async () => {
  await using w = await workspace();
  const first = await checkpointStore(w.profile, w.cwd);
  const second = await checkpointStore(w.profile, w.cwd);
  const content = await captureFile(w.cwd, 'a');
  const original = await first.save(content, true, 1);
  const ids = await Promise.all([
    first.save(content, true, 1),
    second.save(content, true, 1),
  ]);
  const latest = ids[0] > ids[1] ? ids[0] : ids[1];
  expect(await first.list()).toEqual([latest, original]);
  expect(await second.load(latest)).toEqual(content);
});
