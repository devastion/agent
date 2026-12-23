import { access, mkdtemp, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  credentialPaths,
  isPathWithin,
  privatePath,
  runCommand,
} from '@devastion/lib';
import type { BashOperations } from '@earendil-works/pi-coding-agent';

export interface AlternativeBase {
  root: string;
  commit: string;
}

export interface AlternativeWorkspace {
  root: string;
  dispose(): Promise<void>;
}

const gitEnvironment =
  'env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR -u GIT_OBJECT_DIRECTORY -u GIT_ALTERNATE_OBJECT_DIRECTORIES -u GIT_CONFIG -u GIT_CONFIG_COUNT -u GIT_CONFIG_PARAMETERS -u GIT_EXEC_PATH -u GIT_NAMESPACE -u GIT_CEILING_DIRECTORIES -u GIT_DISCOVERY_ACROSS_FILESYSTEM -u GIT_SHALLOW_FILE GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_ATTR_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 GIT_OPTIONAL_LOCKS=0';
/** Git without the user's settings. */
export const isolatedGit = `${gitEnvironment} git --no-optional-locks -c core.excludesFile=/dev/null -c core.attributesFile=/dev/null`;

const shellCredentialPattern = credentialPaths.replaceAll(
  /[a-z]/gu,
  (letter) => `[${letter}${letter.toUpperCase()}]`,
);

/** Quotes a value for Bash. */
export const quote = (value: string): string =>
  `'${value.replaceAll("'", String.raw`'\''`)}'`;

/** Runs Git without the user's settings and gets its output as bytes. */
export async function gitBytes(
  command: string,
  cwd: string,
  signal: AbortSignal,
  shell?: BashOperations,
  limit?: number,
): Promise<Buffer> {
  const result = await runCommand(
    `set -o pipefail; ${isolatedGit} ${command} | base64`,
    cwd,
    signal,
    shell,
    limit,
  );
  if (result.code !== 0 || result.truncated) {
    throw new Error('Git could not prepare an isolated alternative.');
  }
  return Buffer.from(result.output, 'base64');
}

export async function git(
  command: string,
  cwd: string,
  signal: AbortSignal,
  shell?: BashOperations,
): Promise<string> {
  const result = await runCommand(
    `${isolatedGit} ${command}`,
    cwd,
    signal,
    shell,
  );
  if (result.code !== 0 || result.truncated) {
    throw new Error('Git could not prepare an isolated alternative.');
  }
  return result.output.replace(/\r?\n$/u, '');
}

async function privateGitPaths(
  base: AlternativeBase,
  workspace: string,
  signal: AbortSignal,
  shell: BashOperations,
) {
  const command =
    `AGENT_PRIVATE_PATH_REGEX=${quote(shellCredentialPattern)}; set -o pipefail; ` +
    `${gitEnvironment} git --no-optional-locks -c core.excludesFile=/dev/null ` +
    `-c core.attributesFile=/dev/null -C ${quote(workspace)} ` +
    `ls-tree -r -z --name-only ${base.commit} | ` +
    `while IFS= read -r -d '' path; do ` +
    `if [[ "$path" =~ $AGENT_PRIVATE_PATH_REGEX ]]; then ` +
    `printf '%s\\0' "$path"; fi; done | base64`;
  const result = await runCommand(command, workspace, signal, shell);
  if (result.code !== 0 || result.truncated) {
    throw new Error('Git could not prepare an isolated alternative.');
  }
  return Buffer.from(result.output, 'base64')
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
}

export async function resolveAlternativeBase(
  cwd: string,
  signal: AbortSignal,
  shell?: BashOperations,
): Promise<AlternativeBase> {
  const root = await git('rev-parse --show-toplevel', cwd, signal, shell);
  if (
    !root.startsWith('/') ||
    root.split('').some((character) => {
      const code = character.charCodeAt(0);
      return code < 0x20 || code === 0x7f;
    })
  ) {
    throw new Error('The Git repository path cannot be isolated safely.');
  }
  const canonicalRoot = await realpath(root);
  const commit = await git(
    'rev-parse --verify HEAD^{commit}',
    canonicalRoot,
    signal,
    shell,
  );
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(commit)) {
    throw new Error('The Git repository has no usable committed HEAD.');
  }
  return { root: canonicalRoot, commit };
}

export async function createAlternativeWorkspace(
  base: AlternativeBase,
  signal: AbortSignal,
  shell?: BashOperations,
  temporaryRoot = tmpdir(),
): Promise<AlternativeWorkspace> {
  signal.throwIfAborted();
  const canonicalTemporaryRoot = await realpath(temporaryRoot);
  if (isPathWithin(base.root, canonicalTemporaryRoot)) {
    throw new Error(
      'Alternative workspaces cannot be created inside the repository.',
    );
  }
  const container = await mkdtemp(
    join(canonicalTemporaryRoot, 'agent-alternative-'),
  );
  const template = join(container, 'template');
  const root = join(container, 'workspace');
  try {
    const { mkdir } = await import('node:fs/promises');
    await mkdir(template);
    await git(
      `-c core.hooksPath=/dev/null clone --no-hardlinks --no-checkout --no-tags --no-recurse-submodules --template=${quote(template)} --quiet -- ${quote(base.root)} ${quote(root)}`,
      base.root,
      signal,
      shell,
    );
    await git(
      `-C ${quote(root)} -c core.hooksPath=/dev/null checkout --detach --quiet ${base.commit}`,
      base.root,
      signal,
      shell,
    );
    await git(
      `-C ${quote(root)} remote remove origin`,
      base.root,
      signal,
      shell,
    );
    const alternates = join(root, '.git', 'objects', 'info', 'alternates');
    try {
      await access(alternates);
      throw new Error('Alternative workspace still shares Git objects.');
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      )) {
        throw error;
      }
    }
    const checkedOut = await git(
      `-C ${quote(root)} rev-parse --verify HEAD^{commit}`,
      base.root,
      signal,
      shell,
    );
    const status = await git(
      `-C ${quote(root)} status --porcelain=v1 --untracked-files=all`,
      base.root,
      signal,
      shell,
    );
    if (checkedOut !== base.commit || status) {
      throw new Error('Alternative workspace does not match the clean base.');
    }
    return {
      root,
      async dispose() {
        await rm(container, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await rm(container, { recursive: true, force: true });
    throw error;
  }
}

export async function alternativeDiff(
  base: AlternativeBase,
  workspace: string,
  signal: AbortSignal,
  shell: BashOperations,
) {
  const exclusions = (await privateGitPaths(base, workspace, signal, shell))
    .map((path) => quote(`:(exclude,literal)${path}`))
    .join(' ');
  const names = await gitBytes(
    `-C ${quote(workspace)} -c core.fsmonitor=false diff --name-only -z --no-ext-diff --no-textconv --no-renames ${base.commit} -- . ${exclusions}`,
    workspace,
    signal,
    shell,
  );
  const trackedPaths = names.toString().split('\0').filter(Boolean);
  const tracked = await git(
    `-C ${quote(workspace)} -c core.fsmonitor=false diff --no-ext-diff --no-textconv --no-renames --no-color ${base.commit} -- . ${exclusions}`,
    workspace,
    signal,
    shell,
  );
  const untracked = await gitBytes(
    `-C ${quote(workspace)} -c core.fsmonitor=false status --porcelain=v1 -z --untracked-files=all --no-renames -- .`,
    workspace,
    signal,
    shell,
  );
  const additions = untracked
    .toString()
    .split('\0')
    .flatMap((record) => (record.startsWith('?? ') ? [record.slice(3)] : []))
    .filter((path) => !privatePath(path));
  const addedDiffs: Array<string> = [];
  for (const path of additions) {
    if (!path || path.startsWith('/') || path.split('/').includes('..')) {
      throw new Error('Alternative workspace has an unsafe new path.');
    }
    const result = await runCommand(
      `${isolatedGit} -C ${quote(workspace)} -c core.fsmonitor=false diff --no-index --no-ext-diff --no-textconv --no-color -- /dev/null ${quote(path)}`,
      workspace,
      signal,
      shell,
    );
    if (result.truncated || (result.code !== 0 && result.code !== 1)) {
      throw new Error('Git could not preview an alternative.');
    }
    if (result.output) {
      addedDiffs.push(result.output);
    }
  }
  return {
    changedPaths: [...new Set([...trackedPaths, ...additions])].sort(),
    diff: [tracked, ...addedDiffs].filter(Boolean).join('\n'),
  };
}
