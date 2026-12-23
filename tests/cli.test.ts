import { execFile } from 'node:child_process';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vite-plus/test';

const exec = promisify(execFile);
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

async function run(...args: Array<string>): Promise<string> {
  using home = mkdtempDisposableSync(join(tmpdir(), 'agent-test-'));
  const running = exec(process.execPath, [bin, ...args], {
    env: {
      ...process.env,
      HOME: home.path,
      AGENT_CODING_AGENT_DIR: join(home.path, 'profile'),
      PI_OFFLINE: '1',
    },
  });
  running.child.stdin?.end();
  return (await running).stdout;
}

test(
  '--version prints the package version',
  { concurrent: true, timeout: 15_000 },
  async () => {
    expect((await run('--version')).trim()).toBe(version);
  },
);

test(
  '--help names the binary agent',
  { concurrent: true, timeout: 15_000 },
  async () => {
    const help = await run('--help');
    expect(help).toContain('agent [options]');
    expect(help).toContain('~/.agents/agent');
  },
);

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
