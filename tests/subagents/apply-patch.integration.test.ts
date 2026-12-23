import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { applyPatch } from '../../extensions/subagents/writers/clone-and-patch.ts';
import type { WriterPatch } from '../../extensions/subagents/writers/clone-and-patch.ts';

const hasGit = spawnSync('git', ['--version']).status === 0;
const hasBash = spawnSync('bash', ['-c', 'true']).status === 0;

let root: string;

function git(...args: Array<string>) {
  execFileSync(
    'git',
    ['-c', 'user.name=test', '-c', 'user.email=test@localhost', ...args],
    { cwd: root, stdio: 'ignore' },
  );
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'agent-apply-')));
  git('init', '--quiet');
  await writeFile(join(root, 'a.txt'), 'one\ntwo\n');
  git('add', 'a.txt');
  git('commit', '--quiet', '--no-verify', '-m', 'Start');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function patch(text: string): WriterPatch {
  return { paths: [], tree: '', bytes: Buffer.from(text), text };
}

const edit = patch(
  [
    'diff --git a/a.txt b/a.txt',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -1,2 +1,2 @@',
    ' one',
    '-two',
    '+TWO',
    '',
  ].join('\n'),
);

const create = patch(
  [
    'diff --git a/b.txt b/b.txt',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/b.txt',
    '@@ -0,0 +1 @@',
    '+created',
    '',
  ].join('\n'),
);

function confirmer(answer: boolean) {
  const calls = { count: 0 };
  return {
    calls,
    confirm: async () => {
      calls.count++;
      return answer;
    },
  };
}

const read = (path: string) => readFile(join(root, path), 'utf8');
const signal = () => new AbortController().signal;

describe.skipIf(!hasGit || !hasBash)('applyPatch', () => {
  it('applies a confirmed patch', async () => {
    const { calls, confirm } = confirmer(true);

    const result = await applyPatch(root, edit, { signal: signal(), confirm });

    expect(result).toEqual({ kind: 'applied' });
    expect(calls.count).toBe(1);
    expect(await read('a.txt')).toBe('one\nTWO\n');
  });

  it('leaves files unchanged when the patch is declined', async () => {
    const { calls, confirm } = confirmer(false);

    expect(await applyPatch(root, edit, { signal: signal(), confirm })).toEqual(
      {
        kind: 'declined',
      },
    );
    expect(
      await applyPatch(root, create, { signal: signal(), confirm }),
    ).toEqual({ kind: 'declined' });

    expect(calls.count).toBe(2);
    expect(await read('a.txt')).toBe('one\ntwo\n');
    await expect(read('b.txt')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('reports a conflict without asking for confirmation', async () => {
    await writeFile(join(root, 'a.txt'), 'one\nchanged in parent\n');
    const { calls, confirm } = confirmer(true);

    const result = await applyPatch(root, edit, { signal: signal(), confirm });

    expect(result).toEqual({ kind: 'conflict', reason: expect.any(String) });
    expect(calls.count).toBe(0);
    expect(await read('a.txt')).toBe('one\nchanged in parent\n');
  });

  it('reports a conflict when a created file already exists', async () => {
    await writeFile(join(root, 'b.txt'), 'already here\n');
    const { calls, confirm } = confirmer(true);

    const result = await applyPatch(root, create, {
      signal: signal(),
      confirm,
    });

    expect(result).toMatchObject({ kind: 'conflict' });
    expect(calls.count).toBe(0);
    expect(await read('b.txt')).toBe('already here\n');
  });
});
