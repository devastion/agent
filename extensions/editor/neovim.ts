import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { TUI } from '@earendil-works/pi-tui';

import { hasErrorCode } from '@devastion/lib/diagnostics';
import {
  isPathWithin,
  isPrivatePath,
  resolveToolPath,
} from '@devastion/lib/files';
import { redactionMarkerPattern } from '@devastion/lib/permissions';

export type EditorTarget =
  | { path: string; line: number }
  | { code: string; language: string };

const refused = 'Only non-private workspace files can be opened in Neovim.';

export async function openNeovim(
  tui: TUI,
  cwd: string,
  target: EditorTarget,
  active: () => boolean,
  signal?: AbortSignal,
  executable = 'nvim',
) {
  const args = ['--clean', '-n', '-i', 'NONE', '--cmd', 'set nomodeline'];
  let directory: string | undefined;
  if (signal?.aborted || !active()) {
    return;
  }
  try {
    if ('path' in target) {
      if (
        !Number.isSafeInteger(target.line) ||
        target.line < 1 ||
        redactionMarkerPattern.test(target.path)
      ) {
        throw new Error('This file reference cannot be opened.');
      }
      const path = resolveToolPath(target.path, cwd);
      if (!isPathWithin(cwd, path) || isPrivatePath(path)) {
        throw new Error(refused);
      }
      const file = await realpath(path).catch((error: unknown) => {
        throw hasErrorCode(error, 'ENOENT')
          ? new Error('The file no longer exists.', { cause: error })
          : error;
      });
      if (
        !isPathWithin(await realpath(cwd), file) ||
        isPrivatePath(file) ||
        !(await stat(file)).isFile()
      ) {
        throw new Error(refused);
      }
      args.push(`+${target.line}`, '--', file);
    } else {
      directory = await mkdtemp(join(tmpdir(), 'pi-vim-'));
      const extension = /^[a-z0-9]{1,16}$/u.test(target.language)
        ? target.language
        : 'txt';
      const file = join(directory, `snippet.${extension}`);
      await writeFile(file, target.code, { mode: 0o600 });
      args.push('-R', '--', file);
    }
    if (signal?.aborted || !active()) {
      return;
    }
    tui.stop();
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(executable, args, { stdio: 'inherit', cwd });
        let error: Error | undefined;
        const stop = () => {
          child.kill('SIGKILL');
        };
        signal?.addEventListener('abort', stop, { once: true });
        child.once('error', (failure) => {
          error = hasErrorCode(failure, 'ENOENT')
            ? new Error('Neovim is not installed or not on PATH.', {
                cause: failure,
              })
            : failure;
        });
        child.once('close', (status) => {
          signal?.removeEventListener('abort', stop);
          if (status === 0 || signal?.aborted) {
            resolve();
          } else {
            reject(error ?? new Error('Neovim exited unsuccessfully'));
          }
        });
      });
    } finally {
      if (active()) {
        tui.start();
        tui.requestRender(true);
      }
    }
  } finally {
    if (directory) {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
