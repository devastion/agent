import { homedir } from 'node:os';
import { describe, expect, it } from 'vite-plus/test';
import {
  memoryDatabasePath,
  pathInput,
  privatePath,
  projectPath,
} from '@devastion/lib';

describe('projectPath', () => {
  it.each([
    ['src/a.ts', 'src/a.ts'],
    ['/repo/src/a.ts', 'src/a.ts'],
    ['@src/a.ts', '@src/a.ts'],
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

it('recognizes sandbox credential paths without excluding neighbors', () => {
  for (const path of [
    '.config/gh/hosts.yml',
    'a/.config/op/config',
    'gcloud/credentials.db',
    'application_default_credentials.json',
  ]) {
    expect(privatePath(path)).toBe(true);
    expect(privatePath(path.toUpperCase())).toBe(true);
  }
  expect(privatePath('a/.config/options/config')).toBe(false);
  expect(privatePath('credentials.db.test.ts')).toBe(false);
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

it('prefers the configured path, then an absolute XDG data home, then the home default', () => {
  expect(memoryDatabasePath('/custom/memory.db', '/data', '/home')).toBe(
    '/custom/memory.db',
  );
  expect(memoryDatabasePath(null, '/data', '/home')).toBe(
    '/data/agent/memory.db',
  );
  for (const dataHome of ['', 'relative/data']) {
    expect(memoryDatabasePath(null, dataHome, '/home')).toBe(
      '/home/.local/share/agent/memory.db',
    );
  }
  expect(() => memoryDatabasePath('relative.db', '/data', '/home')).toThrow(
    'absolute',
  );
});
