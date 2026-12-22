import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { childPrompt, localAgent } from '../harness/agent-cli.ts';
import { expect, test } from 'vite-plus/test';
import { captureFile } from '@devastion/lib';
import { checkpointStore } from '../../extensions/checkpoints/store.ts';
import {
  changedFiles,
  parseChanges,
} from '../../extensions/checkpoints/changes.ts';
import { restorePreview } from '../../extensions/checkpoints/index.ts';

test('distinguishes staged and unstaged with spaces, filters private paths', () => {
  expect(
    parseChanges('MM "a b"\n?? .env\n?? .ssh/file\n?? ../other\n'),
  ).toEqual([
    { kind: 'Staged', path: 'a b', code: 'M' },
    { kind: 'Unstaged', path: 'a b', code: 'M' },
  ]);
  expect(() => parseChanges('[Output truncated]\n')).toThrow();
});

test('lists staged, unstaged and untracked files with literal paths', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'changes-test-'));
  const signal = new AbortController().signal;
  try {
    execFileSync('git', ['init', '-q'], { cwd });
    execFileSync('git', ['config', 'color.status', 'always'], { cwd });
    await writeFile(join(cwd, 'a b'), 'staged\n');
    execFileSync('git', ['add', 'a b'], { cwd });
    const before = await captureFile(cwd, 'a b');
    await writeFile(join(cwd, 'a b'), 'working\n');
    const after = await captureFile(cwd, 'a b');
    expect(restorePreview(after, before)).toContain('+staged');
    await writeFile(join(cwd, "new'file"), 'untracked\n');
    const files = await changedFiles({ cwd }, signal);
    expect(files.map(({ kind, path }) => [kind, path])).toEqual([
      ['Staged', 'a b'],
      ['Unstaged', 'a b'],
      ['Untracked', "new'file"],
    ]);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('captures exact pre-existing changes before parent and delegated writes', async () => {
  let turn = 0;
  await using fixture = await localAgent(() => {
    turn++;
    if (turn === 1) {
      return {
        name: 'write',
        input: { path: 'example.txt', content: 'parent' },
      };
    }
    if (turn === 2) {
      return {
        name: 'subagent',
        input: { tasks: [{ agent: 'implementer', task: childPrompt }] },
      };
    }
    if (turn === 3) {
      return {
        name: 'write',
        input: { path: 'example.txt', content: 'child' },
      };
    }
    return undefined;
  });
  const path = join(fixture.cwd, 'example.txt');
  await writeFile(path, 'user changes');
  const profile = join(fixture.cwd, 'profile');
  await fixture.run();
  const store = await checkpointStore(profile, fixture.cwd);
  const versions = await Promise.all(
    (await store.list()).map(async (id) => {
      const file = await store.load(id);
      return Buffer.from(file.bytes ?? '', 'base64').toString();
    }),
  );
  expect(versions).toEqual(['parent', 'user changes']);
}, 15_000);
