import { expect, test } from 'vite-plus/test';
import {
  matchRoute,
  safeReviewTarget,
} from '../../extensions/subagents/router.ts';

const options = { enable: true } as const;

test.each([
  [
    'Trace resolveModel',
    { kind: 'trace', role: 'scout', symbol: 'resolveModel' },
  ],
  [
    'Trace registry.find',
    { kind: 'trace', role: 'scout', symbol: 'registry.find' },
  ],
  [
    'Where is resolveModel defined?',
    { kind: 'trace', role: 'scout', symbol: 'resolveModel' },
  ],
  [
    'Review extensions/index.ts',
    { kind: 'review', role: 'reviewer', path: 'extensions/index.ts' },
  ],
])('matches %s', (prompt, expected) => {
  expect(matchRoute(prompt, options)).toEqual(expected);
});

test.each([
  '',
  'Trace resolveModel without subagents',
  'src/a.ts and fix it',
  'Trace not-valid',
  'Trace Foo.3',
  'Review ../outside.ts',
  'Review /tmp/example.ts',
  'Review .env.local',
  'Review .git/config.ts',
  'Review src/.GiT/config.ts',
  'Review src//a.ts',
  'Review src/a.ts\nand fix it',
  'Review '.padEnd(520, 'x'),
])('does not route unsupported prompt %s', (prompt) => {
  expect(matchRoute(prompt, options)).toBeUndefined();
});

test('allows existing workspace files outside test directories for review', async () => {
  const { mkdtemp, mkdir, rm, symlink, writeFile } =
    await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const cwd = await mkdtemp(join(tmpdir(), 'agent-review-target-'));
  try {
    await mkdir(join(cwd, 'src'));
    await writeFile(join(cwd, 'src', 'example.ts'), 'export {}');
    expect(await safeReviewTarget(cwd, 'src/example.ts')).toBe(true);
    await mkdir(join(cwd, 'src', '.GiT'));
    await writeFile(join(cwd, 'src', '.GiT', 'example.ts'), 'export {}');
    expect(await safeReviewTarget(cwd, 'src/.GiT/example.ts')).toBe(false);
    await symlink(join(cwd, 'src', 'example.ts'), join(cwd, 'alias.ts'));
    expect(await safeReviewTarget(cwd, 'alias.ts')).toBe(false);
    expect(await safeReviewTarget(cwd, '../outside.ts')).toBe(false);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
});

test('supports disabling each route and all routing', () => {
  expect(matchRoute('Trace resolveModel', { enable: false })).toBeUndefined();
  expect(
    matchRoute('Trace resolveModel', { enable: true, trace: null }),
  ).toBeUndefined();
  expect(
    matchRoute('Review src/a.ts', { enable: true, review: null }),
  ).toBeUndefined();
});

test('trims surrounding whitespace and matches keywords case-insensitively', () => {
  expect(matchRoute('  tRaCe resolveModel  ', options)).toEqual({
    kind: 'trace',
    role: 'scout',
    symbol: 'resolveModel',
  });
});
