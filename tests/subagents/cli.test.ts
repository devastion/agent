import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import {
  childPrompt,
  contextMarker,
  localAgent,
  reply,
} from '../harness/agent-cli.ts';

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
  expect(agent.childRequests.every((request) => request.authenticated)).toBe(
    true,
  );
  const [unrestrictedChild, restrictedChild] = agent.childRequests;
  expect(unrestrictedChild?.toolNames).toEqual(['read', 'bash']);
  expect(restrictedChild?.toolNames).toEqual(['read']);
  expect(unrestrictedChild?.messages).toContain(contextMarker);
  expect(restrictedChild?.messages).not.toContain(contextMarker);
}, 20_000);

test('the built CLI lists its shipped roles in a clean profile', async () => {
  const requests: Array<string> = [];
  await using agent = await localAgent((messages) => {
    requests.push(JSON.stringify(messages));
    if (requests.length === 1) {
      return { name: 'subagent', input: {} };
    }
    return undefined;
  });
  await unlink(join(agent.cwd, 'profile', 'agents', 'scout.md'));

  const result = await agent.run([], {
    AGENT_BUNDLED_EXTENSIONS: JSON.stringify({ subagents: { rolesDir: null } }),
  });
  expect(result.stdout.trim()).toBe(reply);
  expect(requests[1]).toContain('- scout (read, grep, find, ls)');
  expect(requests[1]).toContain('- reviewer (read, grep, find, ls)');
  expect(requests[1]).toContain(
    '- implementer (read, grep, find, ls, edit, write)',
  );
}, 20_000);

test.each([
  ['read,subagent', ['read']],
  ['r*,subagent', ['read']],
  ['subagent', []],
  ['-bash', ['read']],
] as const)(
  'limits delegated tools with --tools %s',
  async (selection, expected) => {
    await using agent = await localAgent();
    await agent.run(['--tools', selection]);
    expect(agent.childRequests.map(({ toolNames }) => toolNames)).toEqual([
      expected,
    ]);
  },
  20_000,
);

test('test-writer blocks production writes and allows test edits through the built CLI', async () => {
  let turn = 0;
  await using agent = await localAgent(() => {
    turn++;
    if (turn === 1) {
      return {
        name: 'subagent',
        input: { tasks: [{ agent: 'test-writer', task: childPrompt }] },
      };
    }
    if (turn === 2) {
      return {
        name: 'write',
        input: { path: 'production.ts', content: 'invalid' },
      };
    }
    if (turn === 3) {
      return {
        name: 'write',
        input: { path: 'tests/demo.ts', content: 'valid' },
      };
    }
    return undefined;
  });
  await agent.run();
  await expect(
    readFile(join(agent.cwd, 'production.ts'), 'utf8'),
  ).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readFile(join(agent.cwd, 'tests', 'demo.ts'), 'utf8')).toBe(
    'valid',
  );
}, 15_000);
