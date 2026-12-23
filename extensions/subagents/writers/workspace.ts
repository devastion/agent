import { lstat, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasErrorCode, privatePath, runCommand } from '@devastion/lib';
import type { BashOperations } from '@earendil-works/pi-coding-agent';
import {
  createAlternativeWorkspace,
  git,
  gitBytes,
  isolatedGit,
  quote,
  resolveAlternativeBase,
} from '../alternatives.ts';
import type { AlternativeWorkspace } from '../alternatives.ts';

const nameLimit = 4 * 1024 * 1024;
const patchLimit = 4 * 1024 * 1024;
/** Copying more than this would take long and fill the disk. */
const copyLimit = 256 * 1024 * 1024;

// Another `tar` in PATH may not know these options.
const tar = process.platform === 'darwin' ? '/usr/bin/tar' : 'tar';

/** A clone that starts with the uncommitted changes of the project. */
export interface WriterClone extends AlternativeWorkspace {
  /** The commit in the clone that holds the starting state. */
  readonly base: string;
}

/** What a writer changed since its clone was made. */
export interface WriterPatch {
  readonly paths: ReadonlyArray<string>;
  /** The full patch, also for binary files. */
  readonly bytes: Buffer;
  /** The patch to read, without the content of binary files. */
  readonly text: string;
}

async function listNames(
  command: string,
  root: string,
  signal: AbortSignal,
  shell?: BashOperations,
): Promise<ReadonlyArray<string>> {
  const output = await gitBytes(
    `-C ${quote(root)} -c core.fsmonitor=false ${command}`,
    root,
    signal,
    shell,
    nameLimit,
  );
  return output.toString().split('\0').filter(Boolean);
}

/** Copies the changed files, because a commit does not contain them. */
async function copyChanges(
  source: string,
  target: string,
  signal: AbortSignal,
  shell?: BashOperations,
) {
  const tracked = await listNames(
    'diff --name-only -z --no-ext-diff --no-renames --ignore-submodules=all HEAD',
    source,
    signal,
    shell,
  );
  const untracked = await listNames(
    'ls-files -z --others --exclude-standard',
    source,
    signal,
    shell,
  );
  const present: Array<string> = [];
  const deleted: Array<string> = [];
  let size = 0;
  for (const path of [...tracked, ...untracked]) {
    // Git lists an untracked nested repository as a directory.
    if (privatePath(path) || path.endsWith('/')) {
      continue;
    }
    try {
      size += (await lstat(join(source, path))).size;
      present.push(path);
    } catch (error) {
      if (!hasErrorCode(error, 'ENOENT') && !hasErrorCode(error, 'ENOTDIR')) {
        throw error;
      }
      deleted.push(path);
    }
  }
  if (size > copyLimit) {
    throw new Error(
      `The uncommitted files are over ${copyLimit / 1024 / 1024} MB. Ignore or commit the large ones first.`,
    );
  }
  const lists = await mkdtemp(join(await realpath(tmpdir()), 'agent-files-'));
  const run = async (command: string) => {
    const { code } = await runCommand(command, source, signal, shell);
    if (code !== 0) {
      throw new Error('Could not copy the uncommitted changes.');
    }
  };
  try {
    if (deleted.length) {
      const list = join(lists, 'deleted');
      await writeFile(list, deleted.join('\0'));
      await git(
        `--literal-pathspecs -C ${quote(target)} rm --quiet --force --ignore-unmatch --pathspec-from-file=${quote(list)} --pathspec-file-nul`,
        source,
        signal,
        shell,
      );
    }
    if (present.length) {
      const list = join(lists, 'present');
      await writeFile(list, present.map((path) => `./${path}\0`).join(''));
      await run(
        `set -o pipefail; export COPYFILE_DISABLE=1; ${tar} -C ${quote(source)} --no-recursion --null -T ${quote(list)} -cf - | ${tar} -C ${quote(target)} -xf -`,
      );
    }
  } finally {
    await rm(lists, { recursive: true, force: true });
  }
}

/** Clones the project as it is now, with uncommitted and untracked files. */
export async function createWriterClone(
  cwd: string,
  signal: AbortSignal,
  shell?: BashOperations,
): Promise<WriterClone> {
  const base = await resolveAlternativeBase(cwd, signal, shell);
  if ((await realpath(cwd)) !== base.root) {
    throw new Error(
      'Writers need a session that starts in the root of the Git repository.',
    );
  }
  const workspace = await createAlternativeWorkspace(base, signal, shell);
  try {
    await copyChanges(base.root, workspace.root, signal, shell);
    const inClone = (command: string) =>
      git(`-C ${quote(workspace.root)} ${command}`, base.root, signal, shell);
    await inClone('add --all --force');
    await inClone(
      '-c user.name=agent -c user.email=agent@localhost -c core.hooksPath=/dev/null commit --quiet --no-verify --allow-empty --message=Start',
    );
    const commit = await inClone('rev-parse --verify HEAD^{commit}');
    return { ...workspace, base: commit };
  } catch (error) {
    await workspace.dispose();
    throw error;
  }
}

/** Collects the changes in a clone, except those to private files. */
export async function writerPatch(
  { root, base }: WriterClone,
  signal: AbortSignal,
  shell: BashOperations,
): Promise<WriterPatch> {
  await git(
    `-C ${quote(root)} -c core.fsmonitor=false add --all`,
    root,
    signal,
    shell,
  );
  const diff = `diff --cached --no-ext-diff --no-textconv --no-renames --no-color --ignore-submodules=all`;
  const changed = await listNames(
    `${diff} --name-only -z ${base}`,
    root,
    signal,
    shell,
  );
  const paths = changed.filter((path) => !privatePath(path));
  if (!paths.length) {
    return { paths, bytes: Buffer.alloc(0), text: '' };
  }
  const exclusions = changed
    .filter(privatePath)
    .map((path) => quote(`:(exclude,literal)${path}`))
    .join(' ');
  const read = (options: string) =>
    gitBytes(
      `-C ${quote(root)} -c core.fsmonitor=false ${diff} ${options} ${base} -- . ${exclusions}`,
      root,
      signal,
      shell,
      patchLimit,
    ).catch((error: unknown) => {
      signal.throwIfAborted();
      throw new Error('The patch is too large or could not be read.', {
        cause: error,
      });
    });
  return {
    paths,
    bytes: await read('--binary --full-index'),
    text: (await read('')).toString(),
  };
}

/**
 * Applies a patch to the working tree and leaves the index alone. A patch that
 * does not fit changes no files. `confirm` runs when the patch is known to fit.
 */
export async function applyPatch(
  root: string,
  patch: WriterPatch,
  {
    signal,
    shell,
    confirm,
  }: {
    signal: AbortSignal;
    shell?: BashOperations | undefined;
    confirm: () => Promise<boolean>;
  },
): Promise<
  | { kind: 'applied' }
  | { kind: 'declined' }
  | { kind: 'conflict'; reason: string }
> {
  const directory = await mkdtemp(
    join(await realpath(tmpdir()), 'agent-patch-'),
  );
  const file = join(directory, 'patch');
  const apply = async (options: string) => {
    const { code, output } = await runCommand(
      `${isolatedGit} -C ${quote(root)} -c core.fsmonitor=false apply --whitespace=nowarn ${options} ${quote(file)} 2>&1`,
      root,
      signal,
      shell,
    );
    return code === 0 ? undefined : output.trim() || 'Git refused the patch.';
  };
  try {
    await writeFile(file, patch.bytes, { mode: 0o600 });
    const conflict = await apply('--check');
    if (conflict !== undefined) {
      return { kind: 'conflict', reason: conflict };
    }
    if (!(await confirm())) {
      return { kind: 'declined' };
    }
    const failure = await apply('');
    if (failure !== undefined) {
      throw new Error(
        `Git could not write every file, so some may have changed. Use /checkpoint to restore them.\n${failure}`,
      );
    }
    return { kind: 'applied' };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
