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
 * It is a convenience and not a boundary, because it misses other ways to do the same.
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
