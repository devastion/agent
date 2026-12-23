import { forEachChild, parse } from 'unbash';
import type { Command, Redirection, SyntaxNode } from 'unbash';

const readOnlyPrograms = new Set([
  'cat',
  'head',
  'tail',
  'ls',
  'pwd',
  'cd',
  'wc',
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'stat',
  'du',
  'df',
  'echo',
  'printf',
  'which',
  'type',
  'date',
  'uname',
  'whoami',
  'basename',
  'dirname',
  'realpath',
  'readlink',
  'jq',
  'cut',
  'tr',
  'column',
  'diff',
  'cmp',
  'comm',
  'nl',
  'test',
  '[',
  'true',
  'false',
]);

const findWrites = new Set([
  '-delete',
  '-exec',
  '-execdir',
  '-ok',
  '-okdir',
  '-fprint',
  '-fprint0',
  '-fprintf',
  '-fls',
]);

const readOnlyGit = new Set([
  'status',
  'log',
  'diff',
  'show',
  'blame',
  'ls-files',
  'ls-tree',
  'rev-parse',
  'grep',
  'describe',
  'shortlog',
  'cat-file',
]);

const branchListing = new Set([
  '-a',
  '-r',
  '-v',
  '-vv',
  '--list',
  '--show-current',
  '--all',
  '--remotes',
]);

const writingRedirects = new Set(['>', '>>', '>|', '&>', '&>>', '<>']);

// Options that make an otherwise read-only program write files or run commands.
const unsafeOptions: Readonly<Record<string, RegExp>> = {
  rg: /^--(?:pre|hostname-bin)(?:=|$)/u,
  git: /^(?:--output|-O|--open-files-in-pager)/u,
  // Bash expands array subscripts in the -v name, which can run commands.
  printf: /^-v/u,
  test: /^-v$/u,
  '[': /^-v$/u,
};

// Options that point Git at other configuration, programs or repositories.
const gitConfigOptions =
  /^(?:-c|--config-env|--exec-path|--git-dir|--work-tree)(?:=|$)/u;

function isReadOnlyGit(args: ReadonlyArray<string>): boolean {
  let index = 0;
  while (args[index]?.startsWith('-')) {
    if (gitConfigOptions.test(args[index] ?? '')) {
      return false;
    }
    index += args[index] === '-C' ? 2 : 1;
  }
  const [name, ...rest] = args.slice(index);
  switch (name) {
    case undefined:
      return false;
    case 'branch':
      return rest.every((arg) => branchListing.has(arg));
    case 'remote':
      return rest.every((arg) => arg === '-v');
    case 'tag':
      return rest.every((arg) => arg === '-l' || arg === '--list');
    case 'stash':
      return rest[0] === 'list' || rest[0] === 'show';
    case 'config':
      return (
        (rest.length === 2 && ['--get', '--get-all'].includes(rest[0] ?? '')) ||
        (rest.length === 1 && ['--list', '-l'].includes(rest[0] ?? ''))
      );
    default:
      return readOnlyGit.has(name);
  }
}

function writesFiles(redirects: ReadonlyArray<Redirection>): boolean {
  return redirects.some((redirect) => {
    if (redirect.type !== 'Redirect') {
      return false;
    }
    const target = redirect.target?.value ?? '';
    return (
      (writingRedirects.has(redirect.operator) && target !== '/dev/null') ||
      (redirect.operator === '>&' && !/^(?:\d+|-)$/u.test(target))
    );
  });
}

function isReadOnly(command: Command): boolean {
  // Assignments can change PATH or Git's environment for the command.
  if (
    writesFiles(command.redirects) ||
    command.prefix.some((part) => part.type === 'Assignment') ||
    !command.name
  ) {
    return false;
  }
  // A path runs a project file, which may share a name with an allowed program.
  const program = command.name.value;
  if (program.includes('/')) {
    return false;
  }
  const args = command.args.map((arg) =>
    arg.type === 'Word' ? arg.value : arg.text,
  );
  const unsafe = unsafeOptions[program];
  if (unsafe && args.some((arg) => unsafe.test(arg))) {
    return false;
  }
  switch (program) {
    case 'find':
      return !args.some((arg) => findWrites.has(arg));
    case 'git':
      return isReadOnlyGit(args);
    default:
      return readOnlyPrograms.has(program);
  }
}

// An allowlist, so anything not known to be read-only is refused.
export function isReadOnlyCommand(command: string): boolean {
  const script = parse(command);
  if (script.errors?.length) {
    return false;
  }
  let readOnly = true;
  const visit = (node: SyntaxNode) => {
    if (
      (node.type === 'Command' && !isReadOnly(node)) ||
      (node.type === 'Redirected' && writesFiles(node.redirects))
    ) {
      readOnly = false;
    }
    forEachChild(node, visit);
  };
  visit(script);
  return readOnly;
}
