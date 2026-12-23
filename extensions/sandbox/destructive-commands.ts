import { forEachChild, parse } from 'unbash';
import type { Command, Pipeline, Redirection, SyntaxNode, Word } from 'unbash';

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

function subcommand(
  args: ReadonlyArray<string>,
  optionsWithValue: ReadonlySet<string> = new Set(),
): ReadonlyArray<string> {
  let index = 0;
  while (args[index]?.startsWith('-')) {
    index += optionsWithValue.has(args[index] ?? '') ? 2 : 1;
  }
  return args.slice(index);
}

const containerOptionsWithValue = new Set([
  '--context',
  '-c',
  '--host',
  '-H',
  '--config',
  '--log-level',
  '-l',
]);
const containerObjects = new Set([
  'container',
  'image',
  'volume',
  'network',
  'system',
  'builder',
]);
const containerRemovals = new Set(['rm', 'remove', 'prune']);

function isDestructiveCompose(args: ReadonlyArray<string>): boolean {
  const [name, ...rest] = subcommand(args, containerOptionsWithValue);
  return (
    name === 'rm' ||
    (name === 'down' &&
      rest.some((arg) => ['-v', '--volumes', '--rmi'].includes(arg)))
  );
}

function isDestructiveContainer(args: ReadonlyArray<string>): boolean {
  const [name, next, ...rest] = subcommand(args, containerOptionsWithValue);
  if (name === 'rm' || name === 'rmi') {
    return true;
  }
  if (name === 'compose') {
    return isDestructiveCompose([next ?? '', ...rest]);
  }
  return (
    name !== undefined &&
    containerObjects.has(name) &&
    containerRemovals.has(next ?? '')
  );
}

function isDestructiveCloud(
  program: string,
  args: ReadonlyArray<string>,
): boolean {
  const [name, next, ...rest] = subcommand(args);
  switch (program) {
    // Their global options take values, so the subcommand position is unknown.
    case 'kubectl':
      return args.includes('delete');
    case 'helm':
      return args.some((arg) =>
        ['uninstall', 'delete', 'del', 'un'].includes(arg),
      );
    case 'terraform':
    case 'tofu':
      return (
        name === 'destroy' ||
        (name === 'apply' && args.includes('-destroy')) ||
        (name === 'state' && next === 'rm')
      );
    case 'pulumi':
      return name === 'destroy' || (name === 'stack' && next === 'rm');
    case 'aws':
      return (
        args.some((arg) =>
          /^(?:delete|terminate|remove|deregister|purge)-/u.test(arg),
        ) ||
        (name === 's3' &&
          (next === 'rm' ||
            next === 'rb' ||
            (next === 'sync' && rest.includes('--delete'))))
      );
    case 'gcloud':
    case 'az':
      return args.includes('delete');
    case 'gh':
      return (
        args[1] === 'delete' ||
        (args[0] === 'api' &&
          args.some(
            (arg, index) =>
              arg === '-XDELETE' ||
              ((arg === '-X' || arg === '--method') &&
                args[index + 1]?.toUpperCase() === 'DELETE'),
          ))
      );
    case 'fly':
    case 'flyctl':
      return args.includes('destroy');
    default:
      return false;
  }
}

const cloudPrograms = new Set([
  'kubectl',
  'helm',
  'terraform',
  'tofu',
  'pulumi',
  'aws',
  'gcloud',
  'az',
  'gh',
  'fly',
  'flyctl',
]);

const sqlClients = new Set([
  'psql',
  'mysql',
  'mariadb',
  'sqlite3',
  'duckdb',
  'mongosh',
  'mongo',
  'clickhouse-client',
  'cockroach',
]);

function isDestructiveSql(text: string): boolean {
  return (
    /\b(?:drop\s+(?:table|database|schema|view|index|collection|user|role)|truncate\b|delete\s+from|alter\s+table\s+\S+\s+drop)\b/iu.test(
      text,
    ) || /\.(?:drop|dropDatabase|deleteMany|remove)\(/u.test(text)
  );
}

const shells = new Set(['bash', 'dash', 'fish', 'ksh', 'sh', 'zsh']);
const scriptRunners = new Set([
  ...shells,
  'eval',
  'nix-shell',
  'ssh',
  'su',
  'watch',
]);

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
  for (const [index, word] of words.entries()) {
    const args = words.slice(index + 1);
    switch (programName(word)) {
      case 'git':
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
      case 'dropdb':
      case 'dropuser':
      case 'shred':
        return true;
      case 'dd':
        if (args.some((arg) => arg.startsWith('of='))) {
          return true;
        }
        break;
      case 'docker':
      case 'podman':
        if (isDestructiveContainer(args)) {
          return true;
        }
        break;
      case 'docker-compose':
      case 'podman-compose':
        if (isDestructiveCompose(args)) {
          return true;
        }
        break;
      case 'redis-cli':
        if (args.some((arg) => /^(?:flushall|flushdb)$/iu.test(arg))) {
          return true;
        }
        break;
      case 'prisma':
        if (args.includes('reset') || args.includes('--force-reset')) {
          return true;
        }
        break;
      case 'rails':
      case 'rake':
        if (
          args.some((arg) =>
            /^db:(?:drop|reset|purge|schema:load|truncate_all)$/u.test(arg),
          )
        ) {
          return true;
        }
        break;
      case 'artisan':
        if (
          args.some((arg) =>
            /^(?:migrate:(?:fresh|reset|refresh)|db:wipe)$/u.test(arg),
          )
        ) {
          return true;
        }
        break;
      default: {
        const program = programName(word);
        if (program.startsWith('mkfs')) {
          return true;
        }
        if (cloudPrograms.has(program) && isDestructiveCloud(program, args)) {
          return true;
        }
      }
    }
  }
  return false;
}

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
      receivedText(command).some(isDestructiveScript)) ||
    (words.some((word) => sqlClients.has(programName(word))) &&
      receivedText(command).some(isDestructiveSql))
  );
}

function feedsDestructiveInput(
  commands: Pipeline['commands'],
  receivers: ReadonlySet<string>,
  isDestructiveInput: (text: string) => boolean,
): boolean {
  const receiver = commands.findLastIndex(
    (command) =>
      command.type === 'Command' &&
      commandWords(command).some((word) => receivers.has(programName(word))),
  );
  return commands
    .slice(0, Math.max(receiver, 0))
    .some(
      (command) =>
        command.type === 'Command' &&
        receivedText(command).some(isDestructiveInput),
    );
}

function feedsDestructiveScript({ commands }: Pipeline): boolean {
  return (
    feedsDestructiveInput(commands, shells, isDestructiveScript) ||
    feedsDestructiveInput(commands, sqlClients, isDestructiveSql)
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

function isDestructiveScript(text: string): boolean {
  return /\s/u.test(text.trim()) && containsDestructive(parse(text));
}

export function isPotentiallyDestructiveCommand(command: string): boolean {
  const script = parse(command);
  return Boolean(script.errors?.length) || containsDestructive(script);
}

const nullDevices = new Set([
  '/dev/null',
  '/dev/stdout',
  '/dev/stderr',
  '/dev/tty',
]);
const directoryChanges = new Set(['cd', 'pushd', 'popd', 'source', '.']);
const commandWrappers = new Set(['builtin', 'command']);
const overwriteRedirects = new Set(['>', '>|', '&>', '<>']);
const overwritingPrograms = new Set(['sed', 'perl', 'truncate', 'tee']);

function operandIndices(
  values: ReadonlyArray<string>,
  isOptionWithValue: (value: string) => boolean,
): Array<number> {
  const indices: Array<number> = [];
  for (let index = 0; index < values.length; index++) {
    const value = values[index] ?? '';
    if (isOptionWithValue(value)) {
      index++;
    } else if (!value.startsWith('-') || value === '-') {
      indices.push(index);
    }
  }
  return indices;
}

function sedTargets(values: ReadonlyArray<string>): Array<number> {
  if (!values.some((value) => /^-[a-zA-Z]*i|^--in-place/u.test(value))) {
    return [];
  }
  let scriptOption = false;
  const indices: Array<number> = [];
  for (let index = 0; index < values.length; index++) {
    const value = values[index] ?? '';
    if (['-e', '--expression', '-f', '--file'].includes(value)) {
      scriptOption = true;
      index++;
    } else if (/^--(?:expression|file)=/u.test(value)) {
      scriptOption = true;
    } else if (/^-[a-zA-Z]*i$/u.test(value) && values[index + 1] === '') {
      // BSD sed takes the backup suffix as a separate, possibly empty, word.
      index++;
    } else if (!value.startsWith('-')) {
      indices.push(index);
    }
  }
  return scriptOption ? indices : indices.slice(1);
}

function programTargets(
  program: string,
  values: ReadonlyArray<string>,
): Array<number> {
  switch (program) {
    case 'sed':
      return sedTargets(values);
    case 'perl':
      return values.some((value) => /^-[a-zA-Z]*i/u.test(value))
        ? operandIndices(values, (value) => /^-[a-zA-Z]*[eE]$/u.test(value))
        : [];
    case 'truncate':
      return operandIndices(values, (value) =>
        ['-s', '--size', '-r', '--reference'].includes(value),
      );
    case 'tee':
      return values.some(
        (value) => value === '--append' || /^-[a-z]*a/u.test(value),
      )
        ? []
        : operandIndices(values, () => false);
    default:
      return [];
  }
}

interface OverwriteScan {
  targets: Array<Word>;
  commands: number;
  unknown: boolean;
  relocated: boolean;
}

function scanRedirects(
  redirects: ReadonlyArray<Redirection>,
  scan: OverwriteScan,
) {
  for (const redirect of redirects) {
    if (redirect.type !== 'Redirect') {
      continue;
    }
    const { operator, target } = redirect;
    if (
      overwriteRedirects.has(operator) ||
      (operator === '>&' && !/^(?:\d+|-)$/u.test(target?.value ?? ''))
    ) {
      if (target) {
        scan.targets.push(target);
      } else {
        scan.unknown = true;
      }
    }
  }
}

function scanCommand(command: Command, scan: OverwriteScan) {
  scan.commands++;
  scanRedirects(command.redirects, scan);
  const words = [
    ...(command.name ? [command.name] : []),
    ...command.args.filter((arg) => arg.type === 'Word'),
  ];
  const names = words.map((word) => programName(word.value));
  const [first, second] = names;
  // Relative targets would resolve against another directory.
  if (
    directoryChanges.has(first ?? '') ||
    (commandWrappers.has(first ?? '') && directoryChanges.has(second ?? ''))
  ) {
    scan.relocated = true;
  }
  // Scripts run by another interpreter are checked like the outer command.
  if (names.some((name) => scriptRunners.has(name))) {
    for (const text of receivedText(command)) {
      if (/\s/u.test(text.trim()) && overwriteTargets(text)?.length !== 0) {
        scan.unknown = true;
      }
    }
  }
  // Wrappers such as env, nice or timeout put the real program later.
  const index = names.findIndex((name) => overwritingPrograms.has(name));
  if (index === -1) {
    return;
  }
  const rest = words.slice(index + 1);
  for (const target of programTargets(
    names[index] ?? '',
    rest.map((word) => word.value),
  )) {
    const word = rest[target];
    if (word) {
      scan.targets.push(word);
    }
  }
}

export interface OverwriteTargets {
  paths: ReadonlyArray<string>;
  // With other commands in the script, an earlier one may replace or move a
  // target, so only targets that do not exist yet are safe.
  requireAbsent: boolean;
}

// Paths that a command overwrites, or undefined when they cannot be known
// without running it.
export function overwriteTargetsOf(
  command: string,
): OverwriteTargets | undefined {
  const script = parse(command);
  if (script.errors?.length) {
    return undefined;
  }
  const scan: OverwriteScan = {
    targets: [],
    commands: 0,
    unknown: false,
    relocated: false,
  };
  const visit = (node: SyntaxNode) => {
    if (node.type === 'Command') {
      scanCommand(node, scan);
    } else if (node.type === 'Redirected') {
      scanRedirects(node.redirects, scan);
    }
    forEachChild(node, visit);
  };
  visit(script);
  const paths: Array<string> = [];
  for (const word of scan.targets) {
    if (/[$`*?[{~]/u.test(word.text)) {
      return undefined;
    }
    if (!nullDevices.has(word.value)) {
      paths.push(word.value);
    }
  }
  if (scan.unknown || (paths.length && scan.relocated)) {
    return undefined;
  }
  return { paths, requireAbsent: paths.length > 0 && scan.commands > 1 };
}

export function overwriteTargets(
  command: string,
): ReadonlyArray<string> | undefined {
  return overwriteTargetsOf(command)?.paths;
}
