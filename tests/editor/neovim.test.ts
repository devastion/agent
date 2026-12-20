import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { TuiMainScreen } from '@earendil-works/pi-tui';
import { expect, test, vi } from 'vite-plus/test';
import { openNeovim } from '../../extensions/editor/neovim.ts';
import { terminal } from '../harness/vim.ts';

vi.mock(import('node:child_process'), { spy: true });

function screen() {
  const tui = new TuiMainScreen(terminal);
  tui.start = vi.fn();
  tui.stop = vi.fn();
  tui.requestRender = vi.fn();
  return tui;
}

test('refuses private, out-of-workspace and non-file targets before spawning', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'editor-test-'));
  const cwd = join(directory, 'workspace');
  const tui = screen();
  vi.mocked(spawn).mockClear();
  try {
    await mkdir(cwd);
    const outside = join(directory, 'outside.txt');
    await writeFile(outside, 'outside');
    await symlink(outside, join(cwd, 'link.txt'));
    await writeFile(join(cwd, '.env'), 'private');
    await writeFile(join(cwd, 'valid.txt'), 'public');
    for (const [path, line] of [
      ['link.txt', 1],
      ['.env', 1],
      ['.', 1],
      ['valid.txt', 0],
    ] as const) {
      await expect(
        openNeovim(tui, cwd, { path, line }, () => true),
      ).rejects.toThrow();
    }
    expect(spawn).not.toHaveBeenCalled();
    expect(tui.stop).not.toHaveBeenCalled();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function mockChild() {
  const events = new EventEmitter();
  const child: object = Object.assign(events, {
    kill: vi.fn(() => {
      events.emit('close', null);
      return true;
    }),
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only process events and kill are used.
  return child as ChildProcess;
}

test.for([
  { status: 0, executable: '/nix/store/custom-neovim/bin/nvim' },
  { status: 1, executable: undefined },
])(
  'uses a private temporary snippet and removes it after exit $status',
  async ({ status, executable }) => {
    const child = mockChild();
    const tui = screen();
    const { promise: path, resolve: spawned } = Promise.withResolvers<string>();
    vi.mocked(spawn).mockImplementationOnce((_, args) => {
      spawned(Array.isArray(args) ? String(args.at(-1)) : '');
      return child;
    });
    const editing = openNeovim(
      tui,
      process.cwd(),
      { code: 'example\n', language: 'ts' },
      () => true,
      undefined,
      executable,
    );
    try {
      const file = await path;
      expect(basename(dirname(file))).toMatch(/^pi-vim-/u);
      expect((await stat(file)).mode & 0o777).toBe(0o600);
      expect(await readFile(file, 'utf8')).toBe('example\n');
      expect(spawn).toHaveBeenLastCalledWith(
        executable ?? 'nvim',
        [
          '--clean',
          '-n',
          '-i',
          'NONE',
          '--cmd',
          'set nomodeline',
          '-R',
          '--',
          file,
        ],
        { cwd: process.cwd(), stdio: 'inherit' },
      );
      child.emit('close', status);
      if (status === 0) {
        await editing;
      } else {
        await expect(editing).rejects.toThrow('Neovim exited unsuccessfully');
      }
      await expect(stat(dirname(file))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      expect(tui.start).toHaveBeenCalledOnce();
    } finally {
      child.emit('close', 0);
      await editing.catch(() => undefined);
    }
  },
);

test('aborting the session stops Neovim without restarting the TUI', async () => {
  const child = mockChild();
  const tui = screen();
  const controller = new AbortController();
  const { promise: ready, resolve } = Promise.withResolvers<void>();
  vi.mocked(spawn).mockImplementationOnce(() => {
    resolve();
    return child;
  });
  const editing = openNeovim(
    tui,
    process.cwd(),
    { code: 'example', language: 'ts' },
    () => !controller.signal.aborted,
    controller.signal,
  );
  await ready;
  controller.abort();
  await editing;
  expect(child.kill).toHaveBeenCalledWith('SIGKILL');
  expect(tui.start).not.toHaveBeenCalled();
});
