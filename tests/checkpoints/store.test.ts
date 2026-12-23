import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureFile } from '@devastion/lib';
import { expect, test } from 'vite-plus/test';
import {
  checkpointMetadata,
  checkpointStore,
} from '../../extensions/checkpoints/store.ts';

test('parses checkpoint metadata without exposing filename parsing to callers', () => {
  expect(
    checkpointMetadata('123-auto-12345678-1234-1234-1234-123456789abc.json'),
  ).toEqual({
    createdAt: 123,
    automatic: true,
  });
  expect(
    checkpointMetadata('123-manual-12345678-1234-1234-1234-123456789abc.json'),
  ).toEqual({
    createdAt: 123,
    automatic: false,
  });
  expect(checkpointMetadata('invalid.json')).toBeUndefined();
});

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'checkpoints-test-'));
  const cwd = join(root, 'cwd');
  await mkdir(cwd);
  return {
    cwd,
    profile: join(root, 'profile'),
    [Symbol.asyncDispose]: () => rm(root, { recursive: true, force: true }),
  };
}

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
