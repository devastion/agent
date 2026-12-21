import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { privatePath, projectPath, resolveToolPath } from '@devastion/lib';

export type RoutingOptions = {
  enable?: boolean;
  trace?: string | null;
  review?: string | null;
  timeoutMs?: number;
};

export type Route =
  | { kind: 'trace'; role: string; symbol: string }
  | { kind: 'review'; role: string; path: string };

const symbol = String.raw`[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*`;
const path = String.raw`[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.[A-Za-z0-9_-]+`;

export async function safeReviewTarget(cwd: string, input: string) {
  const relative = projectPath(cwd, resolveToolPath(input, cwd));
  if (
    !relative ||
    relative.split('/').some((part) => part.toLowerCase() === '.git') ||
    privatePath(relative) ||
    /[\p{Cc}\p{Cf}]/u.test(relative)
  ) {
    return false;
  }
  let current = cwd;
  const parts = relative.split('/');
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (
        info.isSymbolicLink() ||
        (index === parts.length - 1 && (!info.isFile() || info.nlink !== 1))
      ) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

export function matchRoute(
  prompt: string,
  options: RoutingOptions,
): Route | undefined {
  if (!options.enable || prompt.length > 512 || /[\r\n]/u.test(prompt)) {
    return undefined;
  }
  const input = prompt.trim();
  const trace = new RegExp(
    `^(?:Trace (${symbol})|Where is (${symbol}) defined\\?)$`,
    'iu',
  ).exec(input);
  if (trace) {
    const name = trace[1] ?? trace[2];
    const role = options.trace === undefined ? 'scout' : options.trace;
    if (name && role !== null) {
      return { kind: 'trace', role, symbol: name };
    }
  }
  const review = new RegExp(`^Review (${path})$`, 'iu').exec(input);
  const file = review?.[1];
  const role = options.review === undefined ? 'reviewer' : options.review;
  if (
    file &&
    role !== null &&
    !file.startsWith('/') &&
    file
      .split('/')
      .every(
        (part) =>
          part !== '.' && part !== '..' && part.toLowerCase() !== '.git',
      ) &&
    !privatePath(file)
  ) {
    return { kind: 'review', role, path: file };
  }
  return undefined;
}
