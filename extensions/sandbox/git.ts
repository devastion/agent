import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { isPathWithin } from '@devastion/lib';

/** Lists the per-user files Git reads on every command. */
export function gitUserFiles(home: string): ReadonlyArray<string> {
  const directory = join(home, '.config/git');
  return [
    join(home, '.gitconfig'),
    join(directory, 'config'),
    join(directory, 'ignore'),
    join(directory, 'attributes'),
  ];
}

/** Finds hooks that `core.hooksPath` places in the workspace instead of `.git/hooks`. */
export function gitHookPaths(workspace: string): ReadonlyArray<string> {
  const { stdout } = spawnSync(
    'git',
    ['config', '--type=path', '--get', 'core.hooksPath'],
    { cwd: workspace, encoding: 'utf8', timeout: 5000 },
  );
  // Without Git there are no hooks to run.
  const configured = stdout?.trimEnd();
  if (!configured) {
    return [];
  }
  const directory = resolve(workspace, configured);
  // Husky and Vite+ point Git at `_`, whose scripts run the hooks next to it.
  const hooks = basename(directory) === '_' ? dirname(directory) : directory;
  return hooks !== workspace && isPathWithin(workspace, hooks) ? [hooks] : [];
}

function linkedGitDirectory(path: string): string | undefined {
  const target = /^gitdir: (.+)$/mu.exec(readFileSync(path, 'utf8'))?.[1];
  return target === undefined ? undefined : resolve(dirname(path), target);
}

/** Explains why Git cannot work in a workspace whose Git data lies outside it. */
export function gitWarning(
  workspace: string,
  readablePaths: ReadonlyArray<string>,
): string | undefined {
  for (let directory = workspace; ; directory = dirname(directory)) {
    const path = join(directory, '.git');
    const entry = statSync(path, { throwIfNoEntry: false });
    if (entry && directory !== workspace) {
      return `Git commands fail in this sandbox because the workspace is inside the repository at ${directory}. Start Agent from that directory to use Git.`;
    }
    if (entry?.isFile()) {
      const target = linkedGitDirectory(path);
      return target === undefined ||
        [workspace, ...readablePaths].some((root) => isPathWithin(root, target))
        ? undefined
        : `Git commands fail in this sandbox because the workspace keeps its Git data in ${target}. Add the main repository's .git directory to sandbox.extraReadPaths to read history. Commits still need a regular checkout.`;
    }
    if (entry || directory === dirname(directory)) {
      return undefined;
    }
  }
}
