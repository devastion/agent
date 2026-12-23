import { execFileSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createLocalBashOperations } from '@earendil-works/pi-coding-agent';
import type { BashOperations } from '@earendil-works/pi-coding-agent';
import { expect, test } from 'vite-plus/test';
import {
  alternativeDiff,
  createAlternativeWorkspace,
  resolveAlternativeBase,
} from '../../extensions/subagents/alternatives.ts';

function git(cwd: string, ...args: Array<string>) {
  execFileSync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
    stdio: 'ignore',
  });
}

test('previews committed-base changes and untracked files without private files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'alternative-diff-'));
  const cwd = join(root, 'repo ');
  await mkdir(cwd);
  try {
    git(cwd, 'init', '-q');
    git(cwd, 'config', 'user.name', 'Alternative fixture');
    git(cwd, 'config', 'user.email', 'alternatives@example.invalid');
    await writeFile(join(cwd, 'shared.txt'), 'committed');
    await writeFile(join(cwd, '.env'), 'private-base-value');
    git(cwd, 'add', 'shared.txt');
    git(cwd, 'add', '-f', '.env');
    git(cwd, 'commit', '-qm', 'Fixture baseline');
    const base = await resolveAlternativeBase(
      cwd,
      new AbortController().signal,
    );
    expect(base.root.endsWith('repo ')).toBe(true);
    const alternative = await createAlternativeWorkspace(
      base,
      new AbortController().signal,
    );
    try {
      await writeFile(join(alternative.root, 'shared.txt'), 'candidate');
      await writeFile(join(alternative.root, 'new file.txt'), 'new content');
      await writeFile(join(alternative.root, '.env'), 'private-changed-value');
      await writeFile(
        join(alternative.root, '.env.local'),
        'untracked-private',
      );
      const preview = await alternativeDiff(
        base,
        alternative.root,
        new AbortController().signal,
        createLocalBashOperations(),
      );
      expect(preview.changedPaths).toEqual(['new file.txt', 'shared.txt']);
      expect(preview.diff).toContain('candidate');
      expect(preview.diff).toContain('new content');
      expect(preview.diff).not.toContain('private-base-value');
      expect(preview.diff).not.toContain('private-changed-value');
      expect(preview.diff).not.toContain('untracked-private');
    } finally {
      await alternative.dispose();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('previews large committed trees without buffering their full inventory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'alternative-large-tree-'));
  const cwd = join(root, 'repo');
  await mkdir(cwd);
  try {
    git(cwd, 'init', '-q');
    git(cwd, 'config', 'user.name', 'Alternative fixture');
    git(cwd, 'config', 'user.email', 'alternatives@example.invalid');
    const bulk = join(cwd, 'bulk');
    await mkdir(bulk);
    await writeFile(join(cwd, 'shared.txt'), 'committed');
    await writeFile(join(cwd, '.env'), 'private-base-value');
    await Promise.all(
      Array.from({ length: 2500 }, (_, index) =>
        writeFile(
          join(
            bulk,
            `file-${String(index).padStart(4, '0')}-${'x'.repeat(96)}.txt`,
          ),
          'bulk',
        ),
      ),
    );
    git(cwd, 'add', 'shared.txt', 'bulk');
    git(cwd, 'add', '-f', '.env');
    git(cwd, 'commit', '-qm', 'Large tree baseline');
    const base = await resolveAlternativeBase(
      cwd,
      new AbortController().signal,
    );
    const alternative = await createAlternativeWorkspace(
      base,
      new AbortController().signal,
    );
    try {
      await writeFile(join(alternative.root, 'shared.txt'), 'candidate');
      await writeFile(join(alternative.root, '.env'), 'private-changed-value');
      const preview = await alternativeDiff(
        base,
        alternative.root,
        new AbortController().signal,
        createLocalBashOperations(),
      );
      expect(preview.changedPaths).toEqual(['shared.txt']);
      expect(preview.diff).toContain('candidate');
      expect(preview.diff).not.toContain('private-base-value');
      expect(preview.diff).not.toContain('private-changed-value');
    } finally {
      await alternative.dispose();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('creates independent detached copies of HEAD, not working-tree changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'alternatives-test-'));
  const cwd = join(root, 'repo');
  await mkdir(cwd);
  try {
    git(cwd, 'init', '-q');
    git(cwd, 'config', 'user.name', 'Alternative fixture');
    git(cwd, 'config', 'user.email', 'alternatives@example.invalid');
    await writeFile(join(cwd, 'shared.txt'), 'committed');
    git(cwd, 'add', 'shared.txt');
    git(cwd, 'commit', '-qm', 'Fixture baseline');
    const base = await resolveAlternativeBase(
      cwd,
      new AbortController().signal,
    );
    const unsafeTemporaryRoot = join(cwd, 'temporary');
    await mkdir(unsafeTemporaryRoot);
    await expect(
      createAlternativeWorkspace(
        base,
        new AbortController().signal,
        undefined,
        unsafeTemporaryRoot,
      ),
    ).rejects.toThrow('inside the repository');
    expect(await readdir(unsafeTemporaryRoot)).toEqual([]);
    const controller = new AbortController();
    const abortingShell: BashOperations = {
      async exec() {
        controller.abort();
        return { exitCode: 0 };
      },
    };
    await expect(
      createAlternativeWorkspace(base, controller.signal, abortingShell, root),
    ).rejects.toThrow();
    expect(await readdir(root)).toEqual(['repo']);
    await writeFile(join(cwd, 'shared.txt'), 'unstaged');
    await writeFile(join(cwd, 'staged.txt'), 'staged');
    git(cwd, 'add', 'staged.txt');
    await writeFile(join(cwd, 'untracked.txt'), 'untracked');
    const first = await createAlternativeWorkspace(
      base,
      new AbortController().signal,
    );
    const second = await createAlternativeWorkspace(
      base,
      new AbortController().signal,
    );
    try {
      expect(await readFile(join(first.root, 'shared.txt'), 'utf8')).toBe(
        'committed',
      );
      expect(await readFile(join(second.root, 'shared.txt'), 'utf8')).toBe(
        'committed',
      );
      await expect(
        readFile(join(first.root, 'staged.txt')),
      ).rejects.toMatchObject({
        code: 'ENOENT',
      });
      await expect(
        readFile(join(second.root, 'untracked.txt')),
      ).rejects.toMatchObject({
        code: 'ENOENT',
      });
      expect(first.root).not.toBe(second.root);
      expect(relative(base.root, first.root).startsWith('..')).toBe(true);
      expect(relative(base.root, second.root).startsWith('..')).toBe(true);
      await writeFile(join(first.root, 'shared.txt'), 'first');
      await writeFile(join(second.root, 'shared.txt'), 'second');
      expect(await readFile(join(first.root, 'shared.txt'), 'utf8')).toBe(
        'first',
      );
      expect(await readFile(join(second.root, 'shared.txt'), 'utf8')).toBe(
        'second',
      );
    } finally {
      await first.dispose();
      await second.dispose();
    }
    expect(await readFile(join(cwd, 'shared.txt'), 'utf8')).toBe('unstaged');
    expect(await readFile(join(cwd, 'staged.txt'), 'utf8')).toBe('staged');
    expect(await readFile(join(cwd, 'untracked.txt'), 'utf8')).toBe(
      'untracked',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
