import { forEachChild, parse } from 'unbash';
import type { Command, Pipeline, SyntaxNode } from 'unbash';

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

/** Programs that run the text they are given as shell commands. */
const shells = new Set(['bash', 'dash', 'fish', 'ksh', 'sh', 'zsh']);
const scriptRunners = new Set([
  ...shells,
  'eval',
  'nix-shell',
  'ssh',
  'su',
  'watch',
]);
/** Programs that only print or search for their arguments. */
const textPrograms = new Set(['echo', 'grep', 'printf', 'rg']);
const findActions = new Set(['-exec', '-execdir', '-ok', '-okdir']);

function programName(word: string | undefined): string {
  return word?.split('/').at(-1) ?? '';
}

function commandWords({ name, args }: Command): ReadonlyArray<string> {
  const words = args.map((arg) => (arg.type === 'Word' ? arg.value : arg.text));
  return name ? [name.value, ...words] : words;
}

function isDestructiveProgram(words: ReadonlyArray<string>): boolean {
  // Any word can be the program, because wrappers such as `sudo` and `xargs` run the rest.
  for (const [index, word] of words.entries()) {
    const args = words.slice(index + 1);
    switch (programName(word)) {
      case 'git':
        // Later words are Git arguments, such as a commit message.
        return isDestructiveGit(args);
      case 'rm':
        if (
          hasFlag(args, 'rR', '--recursive') ||
          words
            .slice(0, index)
            .some((before) => findActions.has(before) || before === 'xargs')
        ) {
          return true;
        }
        break;
      case 'find':
        if (args.includes('-delete')) {
          return true;
        }
        break;
      default:
    }
  }
  return false;
}

/** Reads the text that a command receives as arguments or input. */
function receivedText(command: Command): ReadonlyArray<string> {
  const input = command.redirects.flatMap((redirect) => {
    switch (redirect.type) {
      case 'HereDoc':
        return [redirect.body.text];
      case 'HereString':
        return redirect.target ? [redirect.target.value] : [];
      default:
        return [];
    }
  });
  return [...commandWords(command).slice(1), ...input];
}

function isDestructiveCommand(command: Command): boolean {
  const words = commandWords(command);
  if (textPrograms.has(programName(words[0]))) {
    return false;
  }
  return (
    isDestructiveProgram(words) ||
    (words.some((word) => scriptRunners.has(programName(word))) &&
      receivedText(command).some(isDestructiveScript))
  );
}

/** Covers text that is piped into a shell, such as `echo "rm -r folder" | sh`. */
function feedsDestructiveScript({ commands }: Pipeline): boolean {
  const shell = commands.findLastIndex(
    (command) =>
      command.type === 'Command' &&
      commandWords(command).some((word) => shells.has(programName(word))),
  );
  return commands
    .slice(0, Math.max(shell, 0))
    .some(
      (command) =>
        command.type === 'Command' &&
        receivedText(command).some(isDestructiveScript),
    );
}

function containsDestructive(node: SyntaxNode): boolean {
  if (
    (node.type === 'Command' && isDestructiveCommand(node)) ||
    (node.type === 'Pipeline' && feedsDestructiveScript(node))
  ) {
    return true;
  }
  let found = false;
  forEachChild(node, (child) => {
    found ||= containsDestructive(child);
  });
  return found;
}

/** Text inside a command is often no script, so parse errors in it mean nothing. */
function isDestructiveScript(text: string): boolean {
  // One word can't delete anything, and stopping here ends the recursion.
  return /\s/u.test(text.trim()) && containsDestructive(parse(text));
}

/**
 * Recognizes common commands that discard work, so the user can stop a mistake.
 * It is a convenience and not a boundary, because it misses other ways to do the same.
 * A command that is not valid Bash counts as destructive, because nobody can tell what it does.
 */
export function isDestructive(command: string): boolean {
  const script = parse(command);
  return Boolean(script.errors?.length) || containsDestructive(script);
}
