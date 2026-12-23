import { execFileSync } from 'node:child_process';
import {
  chmod,
  mkdtemp,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import {
  headCommit,
  headVersion,
} from '../../extensions/checkpoints/head-version.ts';

describe.skipIf(process.platform === 'win32')('headVersion', () => {
  let repo: string;
  const signal = new AbortController().signal;
  const git = (...args: Array<string>) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd: repo, stdio: 'ignore' },
    );

  beforeEach(async () => {
    repo = await realpath(await mkdtemp(join(tmpdir(), 'head-version-')));
    git('init', '-q');
    await writeFile(join(repo, 'a.txt'), 'committed\n');
    await writeFile(join(repo, 'run.sh'), '#!/bin/sh\n');
    await chmod(join(repo, 'run.sh'), 0o755);
    git('add', '.');
    git('commit', '-qm', 'init');
    await writeFile(join(repo, 'a.txt'), 'changed\n');
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('returns the committed content', async () => {
    const file = await headVersion(repo, 'a.txt', signal);
    expect(file.path).toBe('a.txt');
    expect(file.mode).toBe(0o644);
    expect(Buffer.from(file.bytes ?? '', 'base64').toString()).toBe(
      'committed\n',
    );
  });

  it('keeps the executable bit', async () => {
    expect((await headVersion(repo, 'run.sh', signal)).mode).toBe(0o755);
  });

  it('reads from a given commit', async () => {
    const first = await headCommit(repo, signal);
    await writeFile(join(repo, 'a.txt'), 'second\n');
    git('commit', '-qam', 'second');
    const file = await headVersion(repo, 'a.txt', signal, first);
    expect(Buffer.from(file.bytes ?? '', 'base64').toString()).toBe(
      'committed\n',
    );
  });

  it('refuses files that a filter converts, without running it', async () => {
    const marker = join(repo, 'filter-ran');
    await writeFile(join(repo, '.gitattributes'), 'a.txt filter=probe\n');
    git('config', 'filter.probe.smudge', `touch ${marker}; cat`);
    await expect(headVersion(repo, 'a.txt', signal)).rejects.toThrow(
      'Git converts this file on checkout.',
    );
    await expect(stat(marker)).rejects.toThrow();
  });

  it('refuses files with CRLF line endings on checkout', async () => {
    await writeFile(join(repo, '.gitattributes'), 'a.txt eol=crlf\n');
    await expect(headVersion(repo, 'a.txt', signal)).rejects.toThrow();
  });

  it('reports a path missing from HEAD as absent', async () => {
    expect((await headVersion(repo, 'new.txt', signal)).bytes).toBeNull();
  });
});
