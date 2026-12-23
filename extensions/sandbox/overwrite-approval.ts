import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { hasErrorCode } from '@devastion/lib/diagnostics';
import { overwriteTargetsOf } from './destructive-commands.ts';

const run = promisify(execFile);

// Runs on the host, outside the sandbox, in a repository the model may have
// written. None of these subcommands runs filters, hooks or fsmonitor.
async function git(cwd: string, args: ReadonlyArray<string>) {
  const { stdout } = await run(
    'git',
    [
      '--no-optional-locks',
      '-c',
      'core.fsmonitor=false',
      '--literal-pathspecs',
      ...args,
    ],
    {
      cwd,
      env: Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !name.startsWith('GIT_'),
        ),
      ),
      timeout: 5000,
      encoding: 'utf8',
    },
  );
  return stdout.trim();
}

// Git can restore a file whose bytes match a stored blob, so overwriting it
// needs no prompt. The file must belong to the session's repository, not a
// nested one the model could have created. Any doubt counts as not clean.
async function isRestorableFromGit(
  path: string,
  cwd: string,
): Promise<boolean> {
  const directory = dirname(path);
  const name = basename(path);
  try {
    const [root, owner] = await Promise.all([
      git(cwd, ['rev-parse', '--show-toplevel']),
      git(directory, ['rev-parse', '--show-toplevel']),
    ]);
    if (!root || root !== owner) {
      return false;
    }
    const entry = /^(100644|100755) ([0-9a-f]+) 0\t[^\n]*$/u.exec(
      await git(directory, ['ls-files', '--stage', '--', name]),
    );
    const blob = entry?.[2];
    if (!blob) {
      return false;
    }
    if (
      (await git(directory, ['hash-object', '--no-filters', '--', name])) !==
      blob
    ) {
      return false;
    }
    await git(directory, ['cat-file', '-e', blob]);
    return true;
  } catch {
    return false;
  }
}

export async function needsOverwriteApproval(
  command: string,
  cwd: string,
): Promise<boolean> {
  const targets = overwriteTargetsOf(command);
  if (targets === undefined) {
    return true;
  }
  for (const target of targets.paths) {
    const path = resolve(cwd, target);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT')) {
        continue;
      }
      return true;
    }
    if (
      targets.requireAbsent ||
      !info.isFile() ||
      !(await isRestorableFromGit(path, cwd))
    ) {
      return true;
    }
  }
  return false;
}
