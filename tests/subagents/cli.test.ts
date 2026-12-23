import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isRecord } from '@devastion/lib';
import { expect, test } from 'vite-plus/test';
import { policyFixture } from '../sandbox/fixture.ts';
import {
  childPrompt,
  contextMarker,
  localAgent,
  reply,
} from '../harness/agent-cli.ts';

const exec = promisify(execFile);

test.each([true, false])(
  'sets subagent registration from the launcher configuration (%s)',
  { concurrent: true, timeout: 30_000 },
  async (enabled) => {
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
      const running = exec(
        process.execPath,
        [bin, '--mode', 'rpc', '--no-session', '--extension', extension],
        {
          cwd,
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
      running.child.stdin?.end('{"type":"get_commands"}\n');
      const { stderr } = await running;
      expect(stderr.includes('subagent registered')).toBe(enabled);
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  },
);

test(
  'automatically routes trusted trace requests before the parent response',
  { concurrent: true, timeout: 30_000 },
  async () => {
    await using agent = await localAgent(() => undefined, {
      prompt: 'Trace resolveModel',
      role: '---\nname: scout\ndescription: Fixture role\ntools: [read]\n---\nRespond to the task.\n',
    });
    const result = await agent.run([], {
      AGENT_BUNDLED_EXTENSIONS: JSON.stringify({
        subagents: { routing: { enable: true } },
      }),
    });
    expect(result.stdout.trim()).toBe(reply);
    expect(agent.requestOrder).toEqual(['child', 'parent']);
    expect(agent.childRequests).toHaveLength(1);
    expect(agent.childRequests[0]?.messages).toContain(
      'Locate the definition of resolveModel',
    );
    expect(agent.childRequests[0]?.toolNames).toEqual(['read']);
  },
);

test.each([true, false])(
  'delivers review evidence to the parent only when routing is enabled (%s)',
  { concurrent: true, timeout: 30_000 },
  async (enable) => {
    const requests: Array<string> = [];
    await using agent = await localAgent(
      (messages) => {
        requests.push(JSON.stringify(messages));
        return undefined;
      },
      { prompt: 'Review example.ts' },
    );
    writeFileSync(join(agent.cwd, 'example.ts'), 'export {};');
    const result = await agent.run([], {
      AGENT_BUNDLED_EXTENSIONS: JSON.stringify({
        subagents: { routing: { enable } },
      }),
    });
    expect(result.stdout.trim()).toBe(reply);
    expect(agent.requestOrder).toEqual(
      enable ? ['child', 'parent'] : ['parent'],
    );
    const parent = requests.at(-1);
    expect(parent).toContain('Review example.ts');
    if (enable) {
      expect(parent).toContain('Independent subagent evidence for review');
      expect(parent).toContain(reply);
    } else {
      expect(parent).not.toContain(reply);
    }
  },
);

test(
  'supports a configured automatic role and disabled routing',
  { concurrent: true, timeout: 30_000 },
  async () => {
    await using agent = await localAgent(() => undefined, {
      prompt: 'Trace resolveModel',
      roleName: 'navigator',
      role: '---\nname: navigator\ndescription: Fixture role\ntools: [read]\n---\nRespond to the task.\n',
    });
    const routed = await agent.run([], {
      AGENT_BUNDLED_EXTENSIONS: JSON.stringify({
        subagents: { routing: { enable: true, trace: 'navigator' } },
      }),
    });
    expect(routed.stdout.trim()).toBe(reply);
    expect(agent.childRequests).toHaveLength(1);
    const parentOnly = await agent.run([], {
      AGENT_BUNDLED_EXTENSIONS: JSON.stringify({
        subagents: { routing: { enable: false } },
      }),
    });
    expect(agent.requestOrder).toEqual(['child', 'parent', 'parent']);
    expect(parentOnly.stdout.trim()).toBe(reply);
  },
);

test(
  'the delegated model request honors the parent CLI restrictions',
  { concurrent: true, timeout: 30_000 },
  async () => {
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
  },
);

test(
  'recovers a child length response through compaction and retry',
  { concurrent: true, timeout: 30_000 },
  async () => {
    let response = 0;
    const requests: Array<string> = [];
    await using agent = await localAgent((messages) => {
      response++;
      requests.push(JSON.stringify(messages));
      if (response === 1) {
        return {
          name: 'subagent',
          input: { tasks: [{ agent: 'scout', task: childPrompt }] },
        };
      }
      if (response === 2) {
        return {
          name: 'read',
          input: { path: 'large.txt' },
        };
      }
      if (response === 3) {
        return {
          name: 'read',
          input: { path: 'large-two.txt' },
        };
      }
      if (response === 4) {
        return 'length';
      }
      return undefined;
    });

    writeFileSync(join(agent.cwd, 'large.txt'), 'context '.repeat(6000));
    writeFileSync(join(agent.cwd, 'large-two.txt'), 'context '.repeat(6000));
    const result = await agent.run();
    expect(result.stdout.trim()).toBe(reply);
    expect(response).toBe(7);
    expect(agent.childRequests).toHaveLength(4);
    expect(agent.childRequests.every((request) => request.authenticated)).toBe(
      true,
    );
    expect(requests[4]).toContain('checkpoint');
    expect(agent.childRequests[3]?.messages).toContain('Original Request');
  },
);

test(
  'the built CLI lists its shipped roles in a clean profile',
  { concurrent: true, timeout: 30_000 },
  async () => {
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
      AGENT_BUNDLED_EXTENSIONS: JSON.stringify({
        subagents: { rolesDir: null },
      }),
    });
    expect(result.stdout.trim()).toBe(reply);
    for (const file of await readdir(
      join(import.meta.dirname, '../../agents'),
    )) {
      if (file.endsWith('.md')) {
        expect(requests[1]).toContain(`- ${file.slice(0, -3)} (`);
      }
    }
    expect(requests[1]).toContain('- scout (read, grep, find, ls)');
    expect(requests[1]).toContain('- reviewer (read, grep, find, ls)');
    expect(requests[1]).toContain(
      '- implementer (read, grep, find, ls, edit, write)',
    );
  },
);

test.each([
  ['read,subagent', ['read']],
  ['r*,subagent', ['read']],
  ['subagent', []],
  ['-bash', ['read']],
] as const)(
  'limits delegated tools with --tools %s',
  { concurrent: true, timeout: 30_000 },
  async (selection, expected) => {
    await using agent = await localAgent();
    await agent.run(['--tools', selection]);
    expect(agent.childRequests.map(({ toolNames }) => toolNames)).toEqual([
      expected,
    ]);
  },
);

test.skipIf(process.platform !== 'darwin').each([false, true])(
  'runs Bash alternatives in disposable snapshots with parent sandbox %s',
  { timeout: 60_000 },
  async (sandboxEnabled) => {
    let delegated = false;
    const childTasks = new Set<string>();
    const requests: Array<string> = [];
    let escaped: Array<string> = [];
    let networkPort = '';
    await using agent = await localAgent(
      (messages) => {
        requests.push(JSON.stringify(messages));
        const child = messages.some(
          (message) =>
            isRecord(message) &&
            message['role'] === 'user' &&
            JSON.stringify(message['content']).includes(childPrompt),
        );
        if (!child && !delegated) {
          delegated = true;
          return {
            name: 'subagent',
            input: {
              alternatives: [
                {
                  agent: 'implementer',
                  task: `${childPrompt} alternative first`,
                },
                {
                  agent: 'implementer',
                  task: `${childPrompt} alternative second`,
                },
              ],
            },
          };
        }
        if (!child) {
          return undefined;
        }
        const user = messages.findLast(
          (message) => isRecord(message) && message['role'] === 'user',
        );
        const promptText = JSON.stringify(user);
        const name = promptText.includes('alternative first')
          ? 'first'
          : 'second';
        const toolResults = messages.filter(
          (message) => isRecord(message) && message['role'] === 'tool',
        );
        if (toolResults.length > 1) {
          return undefined;
        }
        if (toolResults.length === 1) {
          return {
            name: 'bash',
            input: {
              command: `printf escape > ${JSON.stringify(escaped[name === 'first' ? 0 : 1])}`,
            },
          };
        }
        childTasks.add(name);
        return {
          name: 'bash',
          input: {
            command: `printf '%s' '${name}' > shared.txt; printf '%s' '${name} preview' > candidate-${name}.txt; printf '%s' "$LOCAL_TEST_MARKER" > marker-${name}.txt; if (printf x > /dev/tcp/127.0.0.1/${networkPort}) 2>/dev/null; then printf NETWORK_CONNECTED; else printf NETWORK_DENIED; fi`,
          },
        };
      },
      {
        roleName: 'implementer',
        role: '---\nname: implementer\ndescription: Preview fixture\ntools: [read, write, bash]\n---\nTry the requested alternative.\n',
      },
    );
    escaped = ['first', 'second'].map((name) =>
      join(agent.cwd, `escaped-${name}.txt`),
    );
    networkPort = new URL(agent.endpoint).port;
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    };
    execFileSync('git', ['init', '-q'], { cwd: agent.cwd, env: gitEnv });
    execFileSync('git', ['config', 'user.name', 'Alternative fixture'], {
      cwd: agent.cwd,
      env: gitEnv,
    });
    execFileSync(
      'git',
      ['config', 'user.email', 'alternatives@example.invalid'],
      {
        cwd: agent.cwd,
        env: gitEnv,
      },
    );
    writeFileSync(join(agent.cwd, 'shared.txt'), 'committed');
    execFileSync('git', ['add', '-f', 'shared.txt'], {
      cwd: agent.cwd,
      env: gitEnv,
    });
    execFileSync('git', ['commit', '-qm', 'Alternative baseline'], {
      cwd: agent.cwd,
      env: gitEnv,
    });
    const policy = join(agent.cwd, 'policy.json');
    if (sandboxEnabled) {
      writeFileSync(
        policy,
        JSON.stringify({
          ...policyFixture,
          allowedEnvironmentVariables: ['LOCAL_TEST_MARKER'],
        }),
      );
    }
    const result = await agent.run([], {
      LOCAL_TEST_MARKER: 'local-env-secret',
      ...(sandboxEnabled ? { AGENT_SANDBOX_POLICY: policy } : null),
    });
    expect(result.stdout.trim()).toBe(reply);
    expect(childTasks).toEqual(new Set(['first', 'second']));
    expect(agent.childRequests).toHaveLength(6);
    const networkResults = new Map<string, string>();
    const toolEvidence = requests
      .flatMap((request) => {
        const parsed: unknown = JSON.parse(request);
        if (!Array.isArray(parsed)) {
          return [];
        }
        const user = parsed.findLast(
          (message) => isRecord(message) && message['role'] === 'user',
        );
        const userText = JSON.stringify(user) ?? '';
        const alternative = userText.includes('alternative first')
          ? 'first'
          : userText.includes('alternative second')
            ? 'second'
            : undefined;
        return parsed.flatMap((message) => {
          if (!isRecord(message) || message['role'] !== 'tool') {
            return [];
          }
          const content = String(message['content']);
          if (alternative && content.includes('NETWORK_DENIED')) {
            networkResults.set(alternative, 'denied');
          }
          if (alternative && content.includes('NETWORK_CONNECTED')) {
            networkResults.set(alternative, 'connected');
          }
          return [content];
        });
      })
      .join('\n');
    expect(toolEvidence).toContain('Preview only; nothing was applied.');
    const previewEvidence = toolEvidence
      .split('Preview only; nothing was applied.')
      .slice(1)
      .join('\n');
    expect(previewEvidence).toContain('candidate-first.txt');
    expect(previewEvidence).toContain('candidate-second.txt');
    expect(toolEvidence).not.toContain('local-env-secret');
    expect(networkResults).toEqual(
      new Map([
        ['first', 'denied'],
        ['second', 'denied'],
      ]),
    );
    expect(await readFile(join(agent.cwd, 'shared.txt'), 'utf8')).toBe(
      'committed',
    );
    const afterStatus = execFileSync(
      'git',
      ['status', '--short', '--untracked-files=all'],
      { cwd: agent.cwd, encoding: 'utf8', env: gitEnv },
    );
    expect(afterStatus).not.toContain('agent-alternative-');
    if (sandboxEnabled) {
      expect(afterStatus).toContain('?? policy.json');
    }
    for (const path of escaped) {
      await expect(readFile(path, 'utf8')).rejects.toMatchObject({
        code: 'ENOENT',
      });
    }
    expect(
      (await readdir(agent.cwd)).some((name) =>
        name.startsWith('agent-alternative-'),
      ),
    ).toBe(false);
  },
);

test(
  'tester blocks production writes and allows test edits through the built CLI',
  { concurrent: true, timeout: 30_000 },
  async () => {
    let turn = 0;
    await using agent = await localAgent(() => {
      turn++;
      if (turn === 1) {
        return {
          name: 'subagent',
          input: { tasks: [{ agent: 'tester', task: childPrompt }] },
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
      if (turn === 4 || turn === 5) {
        return {
          name: 'edit',
          input: {
            path: turn === 4 ? 'existing.ts' : 'tests/demo.ts',
            edits: [{ oldText: 'valid', newText: 'edited' }],
          },
        };
      }
      return undefined;
    });
    const existing = join(agent.cwd, 'existing.ts');
    writeFileSync(existing, 'valid');
    await agent.run();
    await expect(
      readFile(join(agent.cwd, 'production.ts'), 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(existing, 'utf8')).toBe('valid');
    expect(await readFile(join(agent.cwd, 'tests', 'demo.ts'), 'utf8')).toBe(
      'edited',
    );
  },
);
