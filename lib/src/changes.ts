import type {
  BashOperations,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { privatePath } from './path.ts';
import { redactionMarker } from './secrets.ts';
import { runCommand } from './commands.ts';
export type GitChange = {
  path: string;
  kind: 'Staged' | 'Unstaged' | 'Untracked';
  code: string;
};
const git =
  'git --no-optional-locks --literal-pathspecs -c core.quotepath=false -c status.relativePaths=true';
export function parseChanges(output: string) {
  const files: Array<GitChange> = [];
  if (output.startsWith('[Output truncated]')) {
    throw new Error('Git status exceeded the output limit.');
  }
  for (const line of output.split('\n')) {
    if (line[2] !== ' ') {
      continue;
    }
    const raw = line.slice(3);
    let path: unknown = raw;
    if (raw.startsWith('"')) {
      try {
        path = JSON.parse(raw);
      } catch {
        continue;
      }
    }
    if (
      typeof path !== 'string' ||
      !path ||
      privatePath(path) ||
      redactionMarker.test(path) ||
      /[\p{Cc}\p{Cf}]/u.test(path) ||
      path.split('/').includes('..')
    ) {
      continue;
    }
    if (line.startsWith('?? ')) {
      files.push({ path, kind: 'Untracked', code: '?' });
    } else {
      if (line[0] && /[MADUT]/u.test(line[0])) {
        files.push({ path, kind: 'Staged', code: line[0] });
      }
      if (line[1] && /[MADUT]/u.test(line[1])) {
        files.push({ path, kind: 'Unstaged', code: line[1] });
      }
    }
  }
  return files;
}

export async function changedFiles(
  ctx: Pick<ExtensionContext, 'cwd'>,
  signal: AbortSignal,
  shell?: BashOperations,
) {
  const result = await runCommand(
    git +
      ' -c color.status=false status --short --no-renames --untracked-files=all -- .',
    ctx.cwd,
    signal,
    shell,
  );
  if (result.code !== 0) {
    throw new Error('Cannot read Git status in this workspace.');
  }
  return parseChanges(result.output);
}

export async function readPatch(
  change: GitChange,
  ctx: Pick<ExtensionContext, 'cwd'>,
  signal: AbortSignal,
  shell?: BashOperations,
) {
  const path = "'" + change.path.replaceAll("'", String.raw`'\''`) + "'";
  const args =
    change.kind === 'Untracked'
      ? '--no-index -- /dev/null '
      : change.kind === 'Staged'
        ? '--cached -- '
        : '-- ';
  const result = await runCommand(
    git + ' diff --no-color --no-ext-diff --no-textconv ' + args + path,
    ctx.cwd,
    signal,
    shell,
  );
  if (
    result.code !== 0 &&
    !(change.kind === 'Untracked' && result.code === 1)
  ) {
    throw new Error('Cannot read the selected diff.');
  }
  return result.output;
}
