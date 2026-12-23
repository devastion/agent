import { execFileSync, execSync } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { captureFile } from '@devastion/lib/files';
import type { FileSnapshot } from '@devastion/lib/files';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { bashCapture } from '../../extensions/checkpoints/bash-capture.ts';
import {
  headCommit,
  headVersion,
} from '../../extensions/checkpoints/head-version.ts';

const text = (file: FileSnapshot | undefined) =>
  file?.bytes === null || file === undefined
    ? null
    : Buffer.from(file.bytes, 'base64').toString();

describe.skipIf(process.platform === 'win32')('bashCapture', () => {
  let repo: string;
  let saved: Array<FileSnapshot>;
  let warnings: Array<string>;
  let ctx: Pick<ExtensionContext, 'cwd' | 'signal'>;

  const git = (...args: Array<string>) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd: repo, stdio: 'ignore' },
    );

  // Runs a shell command between the before and after hooks, like a Bash call.
  async function run(command: string) {
    const captures = bashCapture({
      capture: (_ctx, path) => captureFile(repo, path),
      save: async (_ctx, file) => {
        saved.push(file);
      },
      shell: () => undefined,
      headCommit,
      headVersion,
      warn: (_ctx, message) => warnings.push(message),
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bashCapture reads only cwd and signal.
    const context = ctx as ExtensionContext;
    await captures.before('call', context);
    execSync(command, { cwd: repo, stdio: 'ignore' });
    await captures.after('call', context);
  }

  beforeEach(async () => {
    repo = await realpath(await mkdtemp(join(tmpdir(), 'bash-capture-')));
    saved = [];
    warnings = [];
    ctx = { cwd: repo, signal: undefined };
    git('init', '-q');
    await writeFile(join(repo, 'a.txt'), 'committed\n');
    git('add', 'a.txt');
    git('commit', '-qm', 'init');
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('saves the committed version of a clean file that Bash overwrites', async () => {
    await run('echo bash > a.txt');
    expect(saved.map(text)).toEqual(['committed\n']);
    expect(saved[0]?.path).toBe('a.txt');
  });

  it('saves the earlier version of a modified file', async () => {
    await writeFile(join(repo, 'a.txt'), 'mine\n');
    await run('echo bash > a.txt');
    expect(saved.map(text)).toEqual(['mine\n']);
  });

  it('records a new file as absent', async () => {
    await run('echo new > b.txt');
    expect(saved).toHaveLength(1);
    expect(saved[0]?.path).toBe('b.txt');
    expect(saved[0]?.bytes).toBeNull();
  });

  it('saves changes that Git discards', async () => {
    await writeFile(join(repo, 'a.txt'), 'mine\n');
    await run('git checkout -- a.txt');
    expect(await readFile(join(repo, 'a.txt'), 'utf8')).toBe('committed\n');
    expect(saved.map(text)).toEqual(['mine\n']);
  });

  it('captures after the run was interrupted', async () => {
    ctx = { cwd: repo, signal: AbortSignal.abort() };
    await run('echo bash > a.txt');
    expect(saved.map(text)).toEqual(['committed\n']);
  });

  it('uses the commit that was checked out before the command', async () => {
    await writeFile(join(repo, 'a.txt'), 'second\n');
    git('commit', '-qam', 'second');
    await run('git checkout -q HEAD~1 2>/dev/null && echo bash > a.txt');
    expect(saved.map(text)).toEqual(['second\n']);
  });

  it('saves nothing when nothing changed', async () => {
    await writeFile(join(repo, 'a.txt'), 'mine\n');
    await run('ls');
    expect(saved).toEqual([]);
  });

  it('skips capture when too many files have changes', async () => {
    await Promise.all(
      Array.from({ length: 51 }, (_, index) =>
        writeFile(join(repo, `f${index}.txt`), 'x\n'),
      ),
    );
    await run('echo bash > a.txt');
    expect(saved).toEqual([]);
    expect(warnings).toHaveLength(1);
  });
});
