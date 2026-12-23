import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { isRecord } from '@devastion/lib';
import { openJobPanel } from '@devastion/lib/ui';
import type { JobRow } from '@devastion/lib/ui';
import { createLocalBashOperations } from '@earendil-works/pi-coding-agent';
import type { BashOperations } from '@earendil-works/pi-coding-agent';
import { expect, onTestFinished, test, vi } from 'vite-plus/test';
import { JobStore } from '../extensions/jobs/store.ts';
import type { Job, WakeReason } from '../extensions/jobs/store.ts';
import { createOverlay, plain } from '../lib/tests/ui/harness.ts';
import { localAgent, prompt } from './harness/agent-cli.ts';

function createStore() {
  const wake = vi.fn<(job: Job, reason: WakeReason) => void>();
  const store = new JobStore(wake);
  onTestFinished(() => store.close());
  function start(
    command: string,
    options: { wakeOn?: string; signal?: AbortSignal } = {},
    shell: BashOperations = createLocalBashOperations(),
  ) {
    return store.start({
      command,
      script: command,
      cwd: tmpdir(),
      ...options,
      shell(onStart) {
        onStart();
        return shell;
      },
    });
  }
  return { store, wake, start };
}

function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('wakes the agent when a job ends', async () => {
  const { store, wake, start } = createStore();
  const job = await start('echo out; echo err >&2; exit 3');
  expect(job.state.kind).toBe('running');
  await vi.waitFor(() => expect(wake).toHaveBeenCalledOnce());
  expect(wake).toHaveBeenCalledWith(job, 'ended');
  expect(job.state).toEqual({ kind: 'exited', code: 3 });
  expect(job.output().trim().split('\n').sort()).toEqual(['err', 'out']);
  expect(store.list()).toHaveLength(1);
});

test('wakes the agent once for text, also when it arrives in pieces', async () => {
  const { store, wake, start } = createStore();
  const job = await start(
    String.raw`printf 'server re'; sleep 0.1; printf '\033[32mady\033[0m on 80'; sleep 0.1; printf '\nready\n'; sleep 30`,
    { wakeOn: 'ready on 80' },
  );
  await vi.waitFor(() => expect(wake).toHaveBeenCalledWith(job, 'matched'));
  await store.wait(job.id, 300).catch(() => undefined);
  expect(wake).toHaveBeenCalledOnce();
  expect(job.state.kind).toBe('running');
});

test('does not wake the agent for what a wait already returns', async () => {
  const { store, wake, start } = createStore();
  const job = await start('echo ready; sleep 0.2', { wakeOn: 'ready' });
  await store.wait(job.id, 10_000);
  expect(job.hasMatched).toBe(true);
  expect(job.state.kind).toBe('running');
  await store.wait(job.id, 10_000);
  expect(job.state).toEqual({ kind: 'exited', code: 0 });
  expect(wake).not.toHaveBeenCalled();
});

test('a wait that times out or is cancelled leaves the job running', async () => {
  const { store, start } = createStore();
  const job = await start('sleep 30');
  await store.wait(job.id, 20);
  expect(job.state.kind).toBe('running');
  const controller = new AbortController();
  const waiting = store.wait(job.id, 10_000, controller.signal);
  controller.abort();
  await expect(waiting).rejects.toThrow('abort');
  expect(job.state.kind).toBe('running');
});

test('stops the whole process group without waking the agent', async () => {
  const { store, wake, start } = createStore();
  const job = await start('sleep 300 & echo $!; wait');
  await vi.waitFor(() => expect(job.output()).toMatch(/\d+\n/u));
  const pid = Number(job.output());
  expect(isAlive(pid)).toBe(true);
  await store.stop(job.id);
  expect(job.state).toEqual({ kind: 'stopped' });
  await vi.waitFor(() => expect(isAlive(pid)).toBe(false));
  expect(wake).not.toHaveBeenCalled();
});

test('closing stops jobs that run and jobs that wait for approval', async () => {
  const { store, wake, start } = createStore();
  const running = await start('sleep 300');
  const waiting = store.start({
    command: 'waits',
    script: 'waits',
    cwd: tmpdir(),
    shell: () => ({
      exec: (_command, _cwd, { signal }) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    }),
  });
  const rejected = expect(waiting).rejects.toThrow('aborted');
  await store.close();
  await rejected;
  expect(running.state.kind).toBe('stopped');
  expect(wake).not.toHaveBeenCalled();
  await expect(start('echo late')).rejects.toThrow();
});

test('a command that is refused leaves no job behind', async () => {
  const { store, wake } = createStore();
  await expect(
    store.start({
      command: 'refused',
      script: 'refused',
      cwd: tmpdir(),
      shell: () => ({ exec: () => Promise.reject(new Error('Declined.')) }),
    }),
  ).rejects.toThrow('Declined.');
  expect(store.list()).toEqual([]);
  expect(wake).not.toHaveBeenCalled();
});

test('keeps the latest output and limits how many jobs run', async () => {
  const { store, start } = createStore();
  const chatty = await start('yes 0123456789 | head -n 100000; echo last');
  await store.wait(chatty.id, 10_000);
  expect(chatty.output().length).toBeLessThanOrEqual(256 * 1024);
  expect(chatty.output()).toMatch(/^0123456789\n[^]*\nlast\n$/u);
  await Promise.all(Array.from({ length: 8 }, () => start('sleep 300')));
  await expect(start('sleep 300')).rejects.toThrow('At most 8 jobs');
});

test('the panel selects, follows, scrolls and stops jobs', async () => {
  const rows: Array<JobRow> = [1, 2].map((id) => ({
    id,
    command: `command ${id}`,
    state: 'running',
    detail: 'running 1 s',
  }));
  const stop = vi.fn();
  const release = vi.fn();
  const screen = createOverlay(30);
  const closed = openJobPanel(
    { mode: 'tui', ui: { custom: screen.custom, notify: vi.fn() } },
    {
      rows: () => rows,
      output: (id) =>
        Array.from({ length: 100 }, (_, i) => `job ${id} line ${i}`).join('\n'),
      stop,
      onChange: () => release,
    },
  );
  await vi.waitFor(() => expect(screen.view).toBeDefined());
  const text = () => plain(screen.view?.render(80) ?? []).join('\n');
  const press = (key: string) => screen.view?.handleInput?.(key);
  // Nothing is on screen yet, so there is no job to stop.
  press('x');
  expect(stop).not.toHaveBeenCalled();
  expect(text()).toContain('job 2 line 99');
  press('u');
  expect(text()).not.toContain('job 2 line 99');
  press('k');
  expect(text()).toContain('job 1 line 99');
  press('x');
  expect(stop).toHaveBeenCalledExactlyOnceWith(1);
  press('q');
  await closed;
  expect(release).toHaveBeenCalledOnce();
});

test(
  'the CLI starts a job, wakes for it when idle and stops the rest on exit',
  { timeout: 30_000 },
  async () => {
    const requests: Array<string> = [];
    await using agent = await localAgent((messages) => {
      requests.push(JSON.stringify(messages));
      switch (requests.length) {
        case 1:
          return [
            {
              name: 'jobs',
              input: { action: 'start', command: 'sleep 300 & echo $!; wait' },
            },
            {
              name: 'jobs',
              input: {
                action: 'start',
                command: 'sleep 1.5; echo private; exit 4',
              },
            },
          ];
        default:
          return undefined;
      }
    });
    const rpc = agent.rpc({});
    const done = once(rpc, 'close', { signal: AbortSignal.timeout(20_000) });
    const lines = createInterface({ input: rpc.stdout });
    let settled = 0;
    lines.on('line', (line) => {
      const event: unknown = JSON.parse(line);
      if (isRecord(event) && event['type'] === 'agent_settled') {
        settled++;
        if (settled === 2) {
          rpc.stdin.end();
        }
      }
    });
    try {
      rpc.stdin.write(
        JSON.stringify({ type: 'prompt', message: prompt }) + '\n',
      );
      await done;
    } finally {
      lines.close();
      rpc.kill();
    }
    expect(requests).toHaveLength(3);
    const pid = /running for 1 s\.\\+n(\d+)/u.exec(requests[1] ?? '')?.[1];
    expect(pid, requests[1]).toBeDefined();
    await vi.waitFor(() => expect(isAlive(Number(pid))).toBe(false));
    const woken = requests[2] ?? '';
    expect(woken).toContain('exited with code 4');
    // Output reaches the model only as a tool result.
    expect(woken).not.toContain(String.raw`private\n`);
  },
);

test('the guard asks before a job runs a destructive command', async () => {
  await using agent = await localAgent((messages) =>
    messages.length < 4
      ? {
          name: 'jobs',
          input: { action: 'start', command: 'rm -rf build' },
        }
      : undefined,
  );
  const { stdout } = await agent.run(['--mode', 'json']);
  expect(stdout).toContain('Do not try another way to do this');
}, 30_000);
