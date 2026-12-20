import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { contextMarker, localAgent, reply } from '../harness/agent-cli.ts';

test.each([true, false])(
  'sets subagent registration from the launcher configuration (%s)',
  (enabled) => {
    const cwd = mkdtempSync(join(tmpdir(), 'subagents-cli-'));
    try {
      const extension = join(cwd, 'inspect.mjs');
      writeFileSync(
        extension,
        `
      export default (pi) => pi.on('session_start', () => {
        if (pi.getAllTools().some(({ name }) => name === 'subagent')) {
          process.stderr.write('subagent registered\\n');
        }
      });
    `,
      );
      const bin = join(import.meta.dirname, '../../dist/cli.mjs');
      const result = spawnSync(
        process.execPath,
        [bin, '--mode', 'rpc', '--no-session', '--extension', extension],
        {
          cwd,
          input: '{"type":"get_commands"}\n',
          encoding: 'utf8',
          env: {
            ...process.env,
            AGENT_CODING_AGENT_DIR: join(cwd, 'profile'),
            AGENT_BUNDLED_EXTENSIONS: enabled
              ? undefined
              : JSON.stringify({ subagents: { enable: false } }),
            PI_OFFLINE: '1',
          },
          timeout: 15_000,
        },
      );
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stderr.includes('subagent registered')).toBe(enabled);
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  },
  20_000,
);

test('the delegated model request honors the parent CLI restrictions', async () => {
  await using agent = await localAgent();
  const baseline = await agent.run();
  const restricted = await agent.run([
    '--exclude-tools',
    'b*',
    '--no-context-files',
  ]);
  expect(baseline.stdout.trim()).toBe(reply);
  expect(restricted.stdout).toBe(baseline.stdout);
  expect(agent.childRequests).toHaveLength(2);
  const [unrestrictedChild, restrictedChild] = agent.childRequests;
  expect(unrestrictedChild?.toolNames).toEqual(['read', 'bash']);
  expect(restrictedChild?.toolNames).toEqual(['read']);
  expect(unrestrictedChild?.messages).toContain(contextMarker);
  expect(restrictedChild?.messages).not.toContain(contextMarker);
}, 20_000);
