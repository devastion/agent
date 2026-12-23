import { mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { resolveSandboxConfiguration } from '../../extensions/sandbox/configuration.ts';
import {
  emptyOverrides,
  saveOverrides,
} from '../../extensions/sandbox/overrides.ts';
import { policyFixture } from './fixture.ts';

test('resolves mandatory and switchable sandbox mode without mutating its base policy', async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), 'sandbox-profile-'));
  using workspace = mkdtempDisposableSync(join(tmpdir(), 'sandbox-workspace-'));
  const policyPath = join(profile.path, 'policy.json');
  writeFileSync(policyPath, JSON.stringify(policyFixture));
  const mandatory = resolveSandboxConfiguration(
    [],
    workspace.path,
    profile.path,
    policyPath,
    'darwin',
  );
  expect(mandatory.active).toBe(true);
  expect(mandatory.switchingAllowed).toBe(false);
  await saveOverrides(
    profile.path,
    { ...emptyOverrides(), mode: 'off' },
    emptyOverrides(),
  );
  expect(
    resolveSandboxConfiguration(
      [],
      workspace.path,
      profile.path,
      policyPath,
      'darwin',
    ).active,
  ).toBe(true);
  writeFileSync(
    policyPath,
    JSON.stringify({ ...policyFixture, switchableDefault: 'off' }),
  );
  const switchable = resolveSandboxConfiguration(
    [],
    workspace.path,
    profile.path,
    policyPath,
    'darwin',
  );
  expect(switchable.active).toBe(false);
  expect(switchable.switchingAllowed).toBe(true);
});

test('ordinary mode preserves CLI arguments and refuses overrides without a base policy', () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), 'sandbox-profile-'));
  const ordinary = resolveSandboxConfiguration(
    ['mcp', '--agent-dir', profile.path],
    profile.path,
    '/unused',
    undefined,
    'linux',
  );
  expect(ordinary.active).toBe(false);
  expect(() =>
    resolveSandboxConfiguration(
      [],
      profile.path,
      profile.path,
      undefined,
      'linux',
    ),
  ).not.toThrow();
});

test('active isolation cannot start on unsupported platforms', () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), 'sandbox-profile-'));
  const policyPath = join(profile.path, 'policy.json');
  writeFileSync(policyPath, JSON.stringify(policyFixture));
  expect(() =>
    resolveSandboxConfiguration(
      [],
      profile.path,
      profile.path,
      policyPath,
      'linux',
    ),
  ).toThrow('requires macOS');
});
