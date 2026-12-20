import { execFileSync } from 'node:child_process';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';

const root = join(import.meta.dirname, '..');
const bin = join(root, 'dist', 'cli.mjs');
const pkg: unknown = JSON.parse(
  readFileSync(join(root, 'package.json'), 'utf8'),
);
if (
  typeof pkg !== 'object' ||
  pkg === null ||
  !('version' in pkg) ||
  typeof pkg.version !== 'string'
) {
  throw new Error('package.json has no version');
}
const { version } = pkg;

function run(...args: Array<string>): string {
  using home = mkdtempDisposableSync(join(tmpdir(), 'agent-test-'));
  return execFileSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home.path,
      AGENT_CODING_AGENT_DIR: join(home.path, 'profile'),
      PI_OFFLINE: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

test('--version prints the package version', () => {
  expect(run('--version').trim()).toBe(version);
});

test('--help names the binary agent', () => {
  const help = run('--help');
  expect(help).toContain('agent [options]');
  expect(help).toContain('~/.agents/agent');
});

test('includes the documentation referenced by the packaged CLI', () => {
  for (const resource of [
    'README.md',
    'docs/providers.md',
    'docs/models.md',
    'docs/extensions.md',
  ]) {
    expect(
      readFileSync(join(root, 'dist/pi', resource), 'utf8').trim(),
    ).not.toBe('');
  }
});
