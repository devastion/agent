import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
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
  const home = mkdtempSync(join(tmpdir(), 'agent-test-'));
  return execFileSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, PI_OFFLINE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

test('--version prints the package version', () => {
  expect(run('--version').trim()).toBe(version);
});

test('--help names the binary agent', () => {
  expect(run('--help')).toContain('agent [options]');
});
