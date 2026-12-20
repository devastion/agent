import { checkpointStore } from '@devastion/lib';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { readTasks } from '../extensions/tasks.ts';
import { usageReport } from '../extensions/usage.ts';

import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { validationCommands } from '../extensions/verify.ts';
import { localAgent } from './harness/agent-cli.ts';

const root = join(import.meta.dirname, '..');
test('discovers project validation tasks without running the config', () => {
  expect(
    validationCommands(
      new Set(),
      {},
      readFileSync(join(root, 'vite.config.ts'), 'utf8'),
    ),
  ).toEqual(['vp run build', 'vp run check', 'vp run test', 'vp run knip']);
  expect(
    validationCommands(
      new Set(['pnpm-lock.yaml', 'Cargo.toml', 'go.mod', 'pyproject.toml']),
      { scripts: { test: 'ignored', other: 'skip' } },
      '',
    ),
  ).toEqual([
    'pnpm run test',
    'cargo check',
    'cargo test',
    'go test ./...',
    'python3 -m pytest',
  ]);
  expect(validationCommands(new Set(), null, '')).toEqual([]);
});

test('persists task updates across model turns', async () => {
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
}, 15_000);

test('loads packaged commands and respects prompt overrides and flags', () => {
  using project = mkdtempDisposableSync(join(tmpdir(), 'agent-commands-'));
  function commands(...flags: Array<string>) {
    return execFileSync(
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
        env: { ...process.env, HOME: project.path, PI_OFFLINE: '1' },
        cwd: project.path,
        encoding: 'utf8',
        input: '{"type":"get_commands"}\n',
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 10_000,
      },
    );
  }
  const loaded = commands();
  for (const name of [
    'plan',
    'review-diff',
    'fix',
    'refactor',
    'test',
    'explain',
    'handoff',
    'commit-message',
    'pr-description',
    'changes',
    'review',
    'checkpoint',
    'checkpoints',
    'restore',
    'verify',
    'usage',
    'tasks',
    'doctor',
  ]) {
    expect(loaded).toContain('"name":"' + name + '"');
  }
  expect(commands('--no-prompt-templates')).not.toContain('"name":"plan"');
  const directory = join(project.path, '.agents', 'prompts');
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'plan.md'), 'Custom project plan');
  const custom = commands();
  expect(custom).toContain('Custom project plan');
  expect(custom.match(/"name":"plan"/gu)).toHaveLength(1);
}, 30_000);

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
  sessionManager.appendCompaction('Summary', start, 15);
  expect(readTasks(ctx)[0]?.state).toBe('completed');
  sessionManager.branch(start);
  expect(readTasks(ctx)).toEqual([task]);
  expect(usageReport(ctx)).toContain('Input 0   Output 0');
});

test('checkpoints the intermediate version between mutations in one response', async () => {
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
}, 15_000);
