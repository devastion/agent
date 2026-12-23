import { expect, test } from 'vite-plus/test';
import { sandboxReport } from '../../extensions/sandbox/commands.ts';
import type { SandboxConfiguration } from '../../extensions/sandbox/configuration.ts';
import {
  emptyOverrides,
  mergePolicy,
} from '../../extensions/sandbox/overrides.ts';
import { policyFixture } from './fixture.ts';
import { parsePolicy } from '../../extensions/sandbox/policy.ts';

function configuration(overrides = emptyOverrides()): SandboxConfiguration {
  const basePolicy = parsePolicy({
    ...policyFixture,
    switchableDefault: 'on',
    deniedPaths: ['/base'],
  });
  return {
    agentDir: '/profile',
    args: [],
    policyPath: '/immutable/policy.json',
    basePolicy,
    policy: mergePolicy(basePolicy, overrides),
    overrides,
    active: overrides.mode !== 'off',
    switchingAllowed: true,
    nextMode: overrides.mode,
    overridesPath: '/profile/sandbox-overrides.json',
  };
}

test('reports effective status, rule origins, differences and security help', () => {
  const overrides = {
    ...emptyOverrides(),
    mode: 'off' as const,
    deniedPaths: ['/user'],
  };
  const config = configuration(overrides);
  expect(sandboxReport(config, 'status')).toContain('Restart required: yes');
  expect(sandboxReport(config, 'status')).toContain(
    'Configured network policy: ask (inactive)',
  );
  expect(sandboxReport(config, 'list')).toContain('/base [base]');
  expect(sandboxReport(config, 'list')).toContain('/user [user]');
  expect(sandboxReport(config, 'list')).toContain(
    'inactive until isolation is enabled',
  );
  expect(sandboxReport(config, 'diff')).toContain('Mode: off [user]');
  expect(sandboxReport(config, 'help')).toContain(
    'never changes sandbox isolation',
  );
});

test('reports absent configuration and empty override diffs', () => {
  expect(sandboxReport(undefined, 'status')).toContain('full user permissions');
  expect(sandboxReport(configuration(), 'diff')).toBe('No user overrides.');
  expect(sandboxReport(configuration(), 'list')).toContain(
    'Read-only path:\n  (none)',
  );
});
