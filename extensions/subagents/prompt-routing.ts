import {
  isPrivatePath,
  classifyProjectFile,
  projectRelativePath,
  resolveToolPath,
} from '@devastion/lib/files';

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
  const relative = projectRelativePath(cwd, resolveToolPath(input, cwd));
  return (
    (await classifyProjectFile(cwd, relative).catch(() => undefined)) === 'file'
  );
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
    !isPrivatePath(file)
  ) {
    return { kind: 'review', role, path: file };
  }
  return undefined;
}
