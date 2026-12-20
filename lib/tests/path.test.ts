import { homedir } from 'node:os';
import { describe, expect, it } from 'vite-plus/test';
import { pathInput, projectPath } from '@devastion/lib';

describe('projectPath', () => {
  it.each([
    ['src/a.ts', 'src/a.ts'],
    ['/repo/src/a.ts', 'src/a.ts'],
    ['@src/a.ts', 'src/a.ts'],
  ])('resolves %s inside the project to %s', (path, expected) => {
    expect(projectPath('/repo', path)).toBe(expected);
  });

  it('expands a leading ~ to the home directory', () => {
    expect(projectPath(homedir(), '~/x')).toBe('x');
  });

  it.each(['/repo', '.', '../other', '/elsewhere/a.ts'])(
    'returns undefined for %s',
    (path) => {
      expect(projectPath('/repo', path)).toBeUndefined();
    },
  );
});

describe('pathInput', () => {
  it('returns the path of an object with a string path', () => {
    expect(pathInput({ path: 'a.ts' })).toBe('a.ts');
  });

  it.each([{ path: 1 }, {}, null, 'a.ts'])(
    'returns undefined for %j',
    (input) => {
      expect(pathInput(input)).toBeUndefined();
    },
  );
});
