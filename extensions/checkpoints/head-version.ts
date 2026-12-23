import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { snapshotFromBytes } from '@devastion/lib/files';
import type { FileSnapshot } from '@devastion/lib/files';

const run = promisify(execFile);
const maxBytes = 2 * 1024 * 1024;

// Runs on the host, outside the sandbox. None of these subcommands runs
// filters, hooks or fsmonitor, because the repository may be hostile.
function gitOptions(cwd: string, signal: AbortSignal) {
  return {
    cwd,
    signal,
    timeout: 10_000,
    env: Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
    ),
  };
}

const git = [
  '--no-optional-locks',
  '-c',
  'core.fsmonitor=false',
  '--literal-pathspecs',
];

async function gitText(
  cwd: string,
  args: ReadonlyArray<string>,
  signal: AbortSignal,
) {
  const { stdout } = await run('git', [...git, ...args], {
    ...gitOptions(cwd, signal),
    encoding: 'utf8',
  });
  return stdout;
}

export async function headCommit(
  cwd: string,
  signal: AbortSignal,
): Promise<string> {
  return (await gitText(cwd, ['rev-parse', '--verify', 'HEAD'], signal)).trim();
}

// The blob is the checked-in form. When attributes or settings convert it on
// checkout, it differs from what was on disk, and running the conversion
// would execute repository-defined commands. Such files are not captured.
async function convertsOnCheckout(
  cwd: string,
  path: string,
  signal: AbortSignal,
): Promise<boolean> {
  const fields = (
    await gitText(
      cwd,
      [
        'check-attr',
        '-z',
        'filter',
        'ident',
        'eol',
        'working-tree-encoding',
        '--',
        path,
      ],
      signal,
    )
  ).split('\0');
  for (let index = 0; index + 2 < fields.length; index += 3) {
    const attribute = fields[index + 1];
    const value = fields[index + 2] ?? 'unspecified';
    if (value === 'unspecified' || value === 'unset') {
      continue;
    }
    if (attribute !== 'eol' || value === 'crlf') {
      return true;
    }
  }
  const autocrlf = await gitText(
    cwd,
    ['config', '--get', 'core.autocrlf'],
    signal,
  ).catch(() => '');
  return autocrlf.trim() === 'true';
}

// The committed version of a file that was clean before a command changed it.
// A path missing from the commit was created by the command, so its original
// is absent.
export async function headVersion(
  cwd: string,
  path: string,
  signal: AbortSignal,
  commit = 'HEAD',
): Promise<FileSnapshot> {
  const stdout = await gitText(
    cwd,
    ['ls-tree', '-z', commit, '--', path],
    signal,
  );
  if (!stdout) {
    return snapshotFromBytes(path, 0, null);
  }
  // Symbolic links (120000) and submodules (160000) cannot be checkpointed.
  const match = /^(100644|100755) blob ([0-9a-f]+)\t/u.exec(stdout);
  const mode = match?.[1];
  const object = match?.[2];
  if (!mode || !object) {
    throw new Error('Unsupported file type.');
  }
  if (await convertsOnCheckout(cwd, path, signal)) {
    throw new Error('Git converts this file on checkout.');
  }
  const { stdout: bytes } = await run(
    'git',
    [...git, 'cat-file', 'blob', object],
    {
      ...gitOptions(cwd, signal),
      encoding: 'buffer',
      maxBuffer: maxBytes + 1,
    },
  );
  return snapshotFromBytes(path, mode === '100755' ? 0o755 : 0o644, bytes);
}
