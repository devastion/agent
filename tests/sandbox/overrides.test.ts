import {
  mkdtempDisposableSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import {
  emptyOverrides,
  loadOverrides,
  mergePolicy,
  parseOverrides,
  saveOverrides,
} from '../../extensions/sandbox/overrides.ts';
import {
  parsePolicy,
  toolCredentials,
} from '../../extensions/sandbox/policy.ts';
import { policyFixture } from './fixture.ts';

test.each([
  { version: 2 },
  { mode: true },
  { network: 'allow' },
  { protectRepository: false },
  { extraReadPaths: ['relative'] },
  { allowedEnvironmentVariables: ['NAME=value'] },
  { yolo: true },
])('refuses invalid overrides %o', (invalid) => {
  expect(() => parseOverrides({ ...emptyOverrides(), ...invalid })).toThrow();
});

test('adds unique rules without changing inherited restrictions or exposing redacted variables', () => {
  const base = parsePolicy({
    ...policyFixture,
    network: 'deny',
    deniedPaths: ['/private'],
    redactEnvironmentVariables: ['INTERNAL'],
  });
  const merged = mergePolicy(base, {
    ...emptyOverrides(),
    extraReadPaths: ['/private'],
    deniedPaths: ['/private', '/other', '/other'],
    allowedEnvironmentVariables: ['INTERNAL'],
  });
  expect(merged.network).toBe('deny');
  expect(merged.deniedPaths).toEqual(['/private', '/other']);
  expect(base.deniedPaths).toEqual(['/private']);
  expect(
    toolCredentials(merged, { INTERNAL: 'fixture' }, '/tmp').env,
  ).not.toHaveProperty('INTERNAL');
});

test('missing lists default to empty but explicit null lists are invalid', () => {
  expect(parseOverrides({ version: 1 }).extraReadPaths).toEqual([]);
  expect(() => parseOverrides({ version: 1, extraReadPaths: null })).toThrow();
});

test('saves private overrides and refuses concurrent, stale and cancelled updates', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'overrides-'));
  const original = loadOverrides(dir.path);
  expect(original).toEqual(emptyOverrides());
  const next = { ...original, deniedPaths: ['/local'] };
  const results = await Promise.allSettled(
    [1, 2].map(() => saveOverrides(dir.path, next, original)),
  );
  expect(
    results.filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
  expect(statSync(join(dir.path, 'sandbox-overrides.json')).mode & 0o777).toBe(
    0o600,
  );
  await expect(saveOverrides(dir.path, original, original)).rejects.toThrow();
  await expect(
    saveOverrides(dir.path, original, next, () => false),
  ).rejects.toThrow();
  expect(loadOverrides(dir.path)).toEqual(next);
});

test('refuses symbolic links and hides malformed override content', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'overrides-'));
  const target = join(dir.path, 'sandbox-overrides.json');
  writeFileSync(target, 'invalid-fixture');
  expect(() => loadOverrides(dir.path)).toThrow('sandbox overrides');
  using second = mkdtempDisposableSync(join(tmpdir(), 'profile-'));
  writeFileSync(target, JSON.stringify(emptyOverrides()));
  symlinkSync(target, join(second.path, 'sandbox-overrides.json'));
  expect(() => loadOverrides(second.path)).toThrow();
});
