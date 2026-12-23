import { describe, expect, it } from 'vite-plus/test';
import { isReadOnlyCommand } from '../../extensions/plan-mode/read-only-commands.ts';

// Command strings are only parsed, never executed.
const allowed = [
  'rg foo src',
  'git log --oneline -5',
  'git diff HEAD',
  'git -C repo status',
  'ls -la | head',
  "find . -name '*.ts'",
  'cat a > /dev/null',
  'cat a 2>&1',
  'git branch --show-current',
  'git stash list',
  'git config --get user.name',
  'cd src && rg foo',
  'git config --get user.name',
  'git config --list',
  'test -f a.txt',
];

const blocked = [
  'echo x > a',
  'echo x >> a',
  'sed -i s/a/b/ f',
  'pnpm test',
  'git commit -m x',
  'git branch -D x',
  'git branch feature',
  'git stash',
  'git diff --output=patch.diff',
  'find . -delete',
  'find . -exec rm {} ;',
  "bash -c 'ls'",
  'cat $(rm -rf x)',
  'rg --pre ./script foo',
  'fd -x rm',
  'sort -o out.txt in.txt',
  'uniq in.txt out.txt',
  '{ cat a; } > b',
  '( cat a ) > b',
  'for f in a; do cat $f; done > b',
  './test',
  'bin/cat a',
  'git -c core.pager=x log',
  'git --config-env=a.b=C status',
  'git config user.name x',
  'git config --get user.name --replace-all',
  'A=1 git diff',
  'PATH=. cat x',
  'X=1',
  'printf -v x y',
  'test -v x',
  'rg --hostname-bin=./x foo',
  '$CMD',
  "'unterminated",
];

describe('isReadOnlyCommand', () => {
  it.each(allowed)('allows %j', (command) => {
    expect(isReadOnlyCommand(command)).toBe(true);
  });

  it.each(blocked)('blocks %j', (command) => {
    expect(isReadOnlyCommand(command)).toBe(false);
  });
});
