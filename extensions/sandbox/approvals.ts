import { confirmCommandPreview } from '@devastion/lib/ui';
import type { OverlayHost } from '@devastion/lib/ui';
import type { ApprovalDecider } from '@devastion/telemetry';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { SandboxPolicy } from './policy.ts';

export type Approval = {
  sessionManager?: ExtensionContext['sessionManager'];
  hasUI: boolean;
  mode?: ExtensionContext['mode'];
  ui: Pick<ExtensionContext['ui'], 'confirm'> & Partial<OverlayHost['ui']>;
};

function confirmCommand(
  approver: Approval,
  title: string,
  preview: string,
  signal: AbortSignal | undefined,
) {
  const { confirm, custom, notify } = approver.ui;
  if (approver.mode !== 'tui' || !custom || !notify) {
    return confirm(title, preview, { ...(signal && { signal }) });
  }
  return confirmCommandPreview(
    { mode: approver.mode, ui: { custom, notify } },
    title,
    preview,
    signal,
  );
}

function commandWords(command: string): ReadonlyArray<ReadonlyArray<string>> {
  // Quotes, escapes and groups do not change what runs, so read past them.
  return command
    .replaceAll('\\\n', ' ')
    .split(/[\n;&|(){}`]/u)
    .map((part) =>
      part
        .replaceAll(/["'\\]/gu, '')
        .split(/\s+/u)
        .filter((word) => word !== ''),
    );
}

function hasFlag(
  words: ReadonlyArray<string>,
  letters: string,
  ...names: ReadonlyArray<string>
): boolean {
  const short = new RegExp(`^-[a-zA-Z]*[${letters}]`, 'u');
  return words.some((word) => names.includes(word) || short.test(word));
}

const gitOptionsWithValue = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
]);

function gitCommand(words: ReadonlyArray<string>): ReadonlyArray<string> {
  let index = 0;
  while (words[index]?.startsWith('-')) {
    index += gitOptionsWithValue.has(words[index] ?? '') ? 2 : 1;
  }
  return words.slice(index);
}

function isDestructiveGit(words: ReadonlyArray<string>): boolean {
  const [name, ...args] = gitCommand(words);
  switch (name) {
    case 'clean':
      return hasFlag(args, 'f', '--force');
    case 'reset':
      return args.includes('--hard');
    case 'checkout':
      return (
        args.includes('--') ||
        args.includes('.') ||
        hasFlag(args, 'f', '--force')
      );
    case 'switch':
      return hasFlag(args, 'f', '--force', '--discard-changes');
    case 'restore':
      return (
        !hasFlag(args, 'S', '--staged') || hasFlag(args, 'W', '--worktree')
      );
    case 'branch':
      return (
        hasFlag(args, 'D') ||
        (hasFlag(args, 'd', '--delete') && hasFlag(args, 'f', '--force'))
      );
    case 'stash':
      return args[0] === 'drop' || args[0] === 'clear';
    case 'push':
      return (
        hasFlag(args, 'fd', '--force', '--delete', '--mirror') ||
        args.some((arg) => /^(?:--force-with-lease|[+:])/u.test(arg))
      );
    default:
      return false;
  }
}

/**
 * Recognizes common commands that discard work, so the user can stop a mistake.
 * It is a convenience: Seatbelt is the boundary for commands it does not match.
 */
export function isDestructive(command: string): boolean {
  return commandWords(command).some((words) => {
    for (const [index, word] of words.entries()) {
      const args = words.slice(index + 1);
      const program = word.split('/').at(-1);
      if (program === 'git') {
        // Later words are Git arguments, such as a commit message.
        return isDestructiveGit(args);
      }
      if (
        (program === 'rm' && hasFlag(args, 'rR', '--recursive')) ||
        (program === 'find' && args.includes('-delete'))
      ) {
        return true;
      }
    }
    return false;
  });
}

class ApprovalError extends Error {
  readonly decider: ApprovalDecider;
  constructor(message: string, decider: ApprovalDecider) {
    super(message);
    this.decider = decider;
  }
}

/** Tells who refused an approval. */
export function deniedBy(error: unknown): ApprovalDecider {
  return error instanceof ApprovalError ? error.decider : 'user';
}

/** Resolves with who approved the operation, or throws. */
export async function requireApproval(
  decision: SandboxPolicy['network'],
  approver: Approval,
  title: string,
  description: string,
  signal?: AbortSignal,
): Promise<ApprovalDecider> {
  signal?.throwIfAborted();
  if (decision === 'allow') {
    return 'policy';
  }
  if (decision === 'deny') {
    throw new ApprovalError(`${title} denied by sandbox policy.`, 'policy');
  }
  if (!approver.hasUI) {
    throw new ApprovalError(
      `${title} requires an interactive approver.`,
      'no_approver',
    );
  }
  const preview = description.replaceAll(
    /[^\P{Cc}\n]|\p{Cf}|\p{Zl}|\p{Zp}/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`,
  );
  if (preview.length > 2048) {
    throw new ApprovalError(
      `${title} requires a command preview of at most 2,048 characters.`,
      'preview_limit',
    );
  }
  const approved = await confirmCommand(approver, title, preview, signal);
  signal?.throwIfAborted();
  if (!approved) {
    throw new ApprovalError(`${title} declined.`, 'user');
  }
  return 'user';
}
