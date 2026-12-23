import { describe, expect, it } from 'vite-plus/test';
import { overwriteTargets } from '../../extensions/sandbox/destructive-commands.ts';

// Command strings are only parsed, never executed.
const cases: ReadonlyArray<[string, ReadonlyArray<string> | undefined]> = [
  ['echo hi > out.txt', ['out.txt']],
  ['echo hi >> out.txt', []],
  ['cmd 2>&1', []],
  ['cmd > /dev/null 2>&1', []],
  ['cmd &> log.txt', ['log.txt']],
  ['cmd >| f', ['f']],
  ['cmd 2> err.log', ['err.log']],
  ["sed -i 's/a/b/' a.txt b.txt", ['a.txt', 'b.txt']],
  ["sed -i '' 's/a/b/' a.txt", ['a.txt']],
  ["sed -i.bak -e 's/a/b/' a.txt", ['a.txt']],
  ["sed 's/a/b/' a.txt", []],
  ["perl -pi -e 's/a/b/' a.txt", ['a.txt']],
  ['truncate -s 0 a.log', ['a.log']],
  ['echo x | tee a.txt', ['a.txt']],
  ['echo x | tee -a a.txt', []],
  ['ls -la', []],
  ['echo x > "$F"', undefined],
  ['echo x > ~/a', undefined],
  ['echo x > *.txt', undefined],
  ['cd sub && echo x > a.txt', undefined],
  ['builtin cd sub && echo x > a.txt', undefined],
  ['cd sub && npm test', []],
  ['{ :; } > a.txt', ['a.txt']],
  ['( echo x ) > a.txt', ['a.txt']],
  ['for f in a; do echo $f; done > a.txt', ['a.txt']],
  ['if true; then echo x; fi > a.txt', ['a.txt']],
  ["bash -c ': > a'", undefined],
  ["eval ': > a'", undefined],
  ["bash -c 'ls -la'", []],
  ['env tee a', ['a']],
  ['printf x | nice tee a', ['a']],
  ["command sed -i '' s/a/b/ n.md", ['n.md']],
  ["sed -Ei '' s/a/b/ n.md", ['n.md']],
  ['tee {a,b}', undefined],
  ['echo x 1<>a', ['a']],
  ["echo 'unterminated", undefined],
];

describe('overwriteTargets', () => {
  it.each(cases)('%j', (command, expected) => {
    expect(overwriteTargets(command)).toEqual(expected);
  });
});
