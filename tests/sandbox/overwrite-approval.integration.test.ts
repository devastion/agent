import { execFileSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { needsOverwriteApproval } from '../../extensions/sandbox/overwrite-approval.ts';

describe.skipIf(process.platform === 'win32')('needsOverwriteApproval', () => {
  let repo: string;
  const git = (...args: Array<string>) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd: repo, stdio: 'ignore' },
    );

  beforeEach(async () => {
    repo = await realpath(await mkdtemp(join(tmpdir(), 'overwrite-')));
    git('init', '-q');
    await writeFile(join(repo, 'a.txt'), 'a\n');
    git('add', 'a.txt');
    git('commit', '-qm', 'init');
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('allows overwriting a clean tracked file', async () => {
    expect(await needsOverwriteApproval('echo x > a.txt', repo)).toBe(false);
  });

  it('asks before overwriting a modified file', async () => {
    await writeFile(join(repo, 'a.txt'), 'changed\n');
    expect(await needsOverwriteApproval('echo x > a.txt', repo)).toBe(true);
  });

  it('allows creating a new file', async () => {
    expect(await needsOverwriteApproval('echo x > new.txt', repo)).toBe(false);
  });

  it('asks before overwriting an untracked file', async () => {
    await writeFile(join(repo, 'b.txt'), 'b\n');
    expect(await needsOverwriteApproval('echo x > b.txt', repo)).toBe(true);
  });

  it('asks when the target is not known', async () => {
    expect(await needsOverwriteApproval('echo x > $F', repo)).toBe(true);
  });

  it('allows discarding output', async () => {
    expect(await needsOverwriteApproval('ls > /dev/null 2>&1', repo)).toBe(
      false,
    );
  });

  it('asks when another command may replace the target first', async () => {
    await writeFile(join(repo, 'b.txt'), 'untracked\n');
    expect(
      await needsOverwriteApproval('mv b.txt a.txt && : > a.txt', repo),
    ).toBe(true);
  });

  it('allows a new file written by a pipeline', async () => {
    expect(await needsOverwriteApproval('ls 2>&1 | tee new.log', repo)).toBe(
      false,
    );
  });

  it('asks for a file in a nested repository', async () => {
    const nested = join(repo, 'sub');
    await mkdir(nested);
    execFileSync('git', ['init', '-q'], { cwd: nested, stdio: 'ignore' });
    await writeFile(join(nested, 'f.txt'), 'f\n');
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', 'add', 'f.txt'],
      { cwd: nested, stdio: 'ignore' },
    );
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x'],
      { cwd: nested, stdio: 'ignore' },
    );
    expect(await needsOverwriteApproval('echo x > sub/f.txt', repo)).toBe(true);
  });

  it('never runs a clean filter from the repository', async () => {
    const marker = join(repo, 'filter-ran');
    await writeFile(join(repo, '.gitattributes'), 'a.txt filter=probe\n');
    git('config', 'filter.probe.clean', `touch ${marker}; cat`);
    // A changed modification time makes the index entry stat-dirty.
    const later = new Date(Date.now() + 60_000);
    await utimes(join(repo, 'a.txt'), later, later);
    await needsOverwriteApproval('echo x > a.txt', repo);
    await expect(stat(marker)).rejects.toThrow();
  });

  it('asks outside a Git repository', async () => {
    const outside = await realpath(await mkdtemp(join(tmpdir(), 'plain-')));
    try {
      await writeFile(join(outside, 'a.txt'), 'a\n');
      expect(await needsOverwriteApproval('echo x > a.txt', outside)).toBe(
        true,
      );
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
