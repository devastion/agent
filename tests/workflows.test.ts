import { isRecord } from '@devastion/lib';
import { checkpointStore } from '../extensions/checkpoints/store.ts';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { bundle } from '../extensions/bundle.ts';
import { readTasks } from '../extensions/tasks.ts';
import { usageReport } from '../extensions/usage.ts';

import { execFile } from 'node:child_process';
import {
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vite-plus/test';
import { validationCommands } from '../extensions/verify.ts';
import { localAgent } from './harness/agent-cli.ts';

const exec = promisify(execFile);
const root = join(import.meta.dirname, '..');
test('discovers project validation tasks without running the config', () => {
  expect(
    validationCommands(
      new Set(),
      {},
      readFileSync(join(root, 'vite.config.ts'), 'utf8'),
    ),
  ).toEqual([
    { stage: 'build', command: 'vp run build' },
    { stage: 'check', command: 'vp run check' },
    { stage: 'test', command: 'vp run test' },
    { stage: 'knip', command: 'vp run knip' },
  ]);
  expect(
    validationCommands(
      new Set(['pnpm-lock.yaml', 'Cargo.toml', 'go.mod', 'pyproject.toml']),
      { scripts: { test: 'ignored', other: 'skip' } },
      '',
    ),
  ).toEqual([
    { stage: 'test', command: 'pnpm run test' },
    { stage: 'check', command: 'cargo check' },
    { stage: 'test', command: 'cargo test' },
    { stage: 'test', command: 'go test ./...' },
    { stage: 'test', command: 'python3 -m pytest' },
  ]);
  expect(validationCommands(new Set(), null, '')).toEqual([]);
});

test(
  'persists task updates across model turns',
  { concurrent: true, timeout: 30_000 },
  async () => {
    const requests: Array<string> = [];
    await using agent = await localAgent((messages) => {
      requests.push(JSON.stringify(messages));
      const input = [
        { title: 'Verify new tasks' },
        { id: 1, state: 'completed' },
        {},
      ][requests.length - 1];
      return input ? { name: 'tasks', input } : undefined;
    });
    await agent.run();
    expect(requests).toHaveLength(4);
    expect(requests.at(-1)).toContain('Verify new tasks');
    expect(requests.at(-1)).toContain('completed');
  },
);

test('discovers prompts and selected skills from one bundled resource extension', () => {
  let discover:
    | (() => { promptPaths: Array<string>; skillPaths: Array<string> })
    | undefined;
  const api: object = {
    getCommands: () => [{ name: 'plan' }],
    on(
      event: string,
      handler: () => { promptPaths: Array<string>; skillPaths: Array<string> },
    ) {
      if (event === 'resources_discover') {
        discover = handler;
      }
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Stub only discovery and command lookup.
  bundle(api as ExtensionAPI, new Set(['testing']));
  const resources = discover?.();
  const directory = join(root, 'prompts');
  const expected = readdirSync(directory)
    .values()
    .filter((name) => name.endsWith('.md') && name !== 'plan.md')
    .map((name) => join(directory, name))
    .toArray();
  expect(resources?.promptPaths.toSorted()).toEqual(expected.toSorted());
  expect(resources?.skillPaths).toEqual([
    join(root, 'skills/testing/SKILL.md'),
  ]);

  let promptsDisabled:
    | (() => { promptPaths: Array<string>; skillPaths: Array<string> })
    | undefined;
  const disabledApi: object = {
    getCommands: () => [],
    on(
      event: string,
      handler: () => { promptPaths: Array<string>; skillPaths: Array<string> },
    ) {
      if (event === 'resources_discover') {
        promptsDisabled = handler;
      }
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Stub only resource discovery and command lookup.
  bundle(disabledApi as ExtensionAPI, new Set(['testing']), false);
  expect(promptsDisabled?.().promptPaths).toEqual([]);
  expect(promptsDisabled?.().skillPaths).toEqual([
    join(root, 'skills/testing/SKILL.md'),
  ]);
});

test(
  'loads packaged commands and respects prompt overrides and flags',
  { concurrent: true, timeout: 30_000 },
  async () => {
    using project = mkdtempDisposableSync(join(tmpdir(), 'agent-commands-'));
    async function commands(flags: Array<string> = [], extensions = '{}') {
      const running = exec(
        process.execPath,
        [
          join(root, 'dist/cli.mjs'),
          '--mode',
          'rpc',
          '--no-session',
          '--approve',
          '--agent-dir',
          join(project.path, 'profile'),
          ...flags,
        ],
        {
          env: {
            ...process.env,
            HOME: project.path,
            PI_OFFLINE: '1',
            AGENT_BUNDLED_EXTENSIONS: extensions,
          },
          cwd: project.path,
          timeout: 15_000,
        },
      );
      running.child.stdin?.end('{"type":"get_commands"}\n');
      const { stdout: output } = await running;
      for (const line of output.trim().split('\n')) {
        const response: unknown = JSON.parse(line);
        if (isRecord(response) && response['command'] === 'get_commands') {
          const data = response['data'];
          if (isRecord(data) && Array.isArray(data['commands'])) {
            return data['commands'].filter(isRecord);
          }
        }
      }
      throw new Error('Missing get_commands response');
    }
    const [loaded, disabled] = await Promise.all([
      commands(),
      commands(['--no-prompt-templates']),
    ]);
    for (const name of [
      'address-review',
      'audit',
      'commit',
      'commit-message',
      'discuss',
      'document',
      'explore',
      'fix',
      'handoff',
      'implement',
      'optimize',
      'plan',
      'pr-description',
      'refactor',
      'reflect',
      'research',
      'review-code',
      'simplify',
      'test',
      'verify-claims',
    ]) {
      expect(
        loaded.filter((command) => command['name'] === name),
        name,
      ).toMatchObject([{ source: 'prompt' }]);
      expect(
        readFileSync(join(root, 'dist/prompts', name + '.md'), 'utf8'),
      ).toBe(readFileSync(join(root, 'prompts', name + '.md'), 'utf8'));
      if (name === 'review-code') {
        expect(
          readFileSync(join(root, 'dist/prompts', name + '.md'), 'utf8'),
        ).toContain('independently selectable action per finding, up to eight');
      }
    }
    expect(
      loaded.filter((command) => command['name'] === 'followup'),
    ).toMatchObject([{ source: 'extension' }]);
    for (const name of [
      'checkpoint',
      'checkpoints',
      'restore',
      'verify',
      'usage',
      'tasks',
      'doctor',
      'yolo',
      'sandbox',
    ]) {
      expect(
        loaded.filter((command) => command['name'] === name),
        name,
      ).toMatchObject([{ source: 'extension' }]);
    }
    expect(disabled).not.toContainEqual(
      expect.objectContaining({ source: 'prompt' }),
    );
    const skillsOnly = await commands(
      [],
      JSON.stringify({
        prompts: { enable: false },
        skills: { include: ['testing'] },
      }),
    );
    expect(skillsOnly).toContainEqual(
      expect.objectContaining({ name: 'skill:testing', source: 'skill' }),
    );
    expect(skillsOnly).not.toContainEqual(
      expect.objectContaining({ source: 'prompt' }),
    );
    for (const name of ['verify']) {
      expect(disabled).toContainEqual(
        expect.objectContaining({ name, source: 'extension' }),
      );
    }
    const directory = join(project.path, '.agents', 'prompts');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'plan.md'), 'Custom project plan');
    const custom = await commands();
    expect(
      custom.filter((command) => command['name'] === 'plan'),
    ).toMatchObject([{ description: 'Custom project plan' }]);
  },
);

test('branch navigation and compaction preserve the correct task snapshot', () => {
  const sessionManager = SessionManager.inMemory(root);
  const ctx = { sessionManager, getContextUsage: () => undefined };
  const task = { id: 1, title: 'New task', state: 'pending' };
  const start = sessionManager.appendCustomEntry('agent.tasks', {
    version: 1,
    tasks: [task],
  });
  sessionManager.appendCustomEntry('agent.tasks', {
    version: 1,
    tasks: [{ ...task, state: 'completed' }],
  });
  expect(readTasks(ctx)[0]?.state).toBe('completed');
  sessionManager.appendCustomEntry('agent.tasks', {
    version: 2,
    tasks: [{ ...task, state: 'parked' }],
  });
  sessionManager.appendCompaction('Summary', start, 15);
  expect(readTasks(ctx)[0]?.state).toBe('parked');
  sessionManager.branch(start);
  expect(readTasks(ctx)).toEqual([task]);
  expect(usageReport(ctx)).toContain('Input 0   Output 0');
});

test('resumed sessions restore parked version-2 tasks', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'tasks-'));
  const manager = SessionManager.create(dir.path, join(dir.path, 'sessions'));
  manager.appendMessage({
    role: 'user',
    content: 'Park this work for later',
    timestamp: 0,
  });
  manager.appendCustomEntry('agent.tasks', {
    version: 2,
    tasks: [{ id: 1, title: 'Update the docs', state: 'parked' }],
  });
  const path = manager.getSessionFile();
  if (!path) {
    throw new Error('Missing persisted session file');
  }
  const resumed = SessionManager.open(path);
  expect(readTasks({ sessionManager: resumed })).toEqual([
    { id: 1, title: 'Update the docs', state: 'parked' },
  ]);
});

test(
  'checkpoints the intermediate version between mutations in one response',
  { concurrent: true, timeout: 30_000 },
  async () => {
    let sent = false;
    const path = 'batch.txt';
    await using agent = await localAgent(() => {
      if (sent) {
        return undefined;
      }
      sent = true;
      return [
        { name: 'write', input: { path, content: 'middle' } },
        {
          name: 'edit',
          input: { path, edits: [{ oldText: 'middle', newText: 'last' }] },
        },
      ];
    });
    const { stderr } = await agent.run();
    expect(stderr).toBe('');
    expect(readFileSync(join(agent.cwd, path), 'utf8')).toBe('last');
    const store = await checkpointStore(join(agent.cwd, 'profile'), agent.cwd);
    const snapshots = await Promise.all((await store.list()).map(store.load));
    expect(snapshots.map((file) => file.bytes)).toEqual([
      Buffer.from('middle').toString('base64'),
      null,
    ]);
  },
);
