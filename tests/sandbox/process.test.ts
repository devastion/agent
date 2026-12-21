import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { runSeatbelt } from '../../extensions/sandbox/process.ts';

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock(import('node:child_process'), async (original) => ({
  ...(await original()),
  spawn,
}));

function processWithPipes() {
  const commit = new PassThrough();
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdio: [null, null, null, commit],
    unref: vi.fn(),
  });
  spawn.mockReturnValue(child);
  return child;
}

const invocation = {
  profile: '',
  program: '/bin/true',
  args: [],
  cwd: '/',
  env: {},
};

afterEach(() => {
  vi.useRealTimers();
});

test.each(['timeout', 'abort'] as const)(
  'settles after %s even while output remains open',
  async (kind) => {
    vi.useFakeTimers();
    const child = processWithPipes();
    const controller = new AbortController();
    const onStdout = vi.fn();
    const result = runSeatbelt(invocation, {
      signal: controller.signal,
      timeout: 1,
      onStdout,
      onStderr: vi.fn(),
    });
    const settled = expect(result).rejects.toThrow(
      kind === 'timeout' ? 'timeout:1' : 'aborted',
    );
    child.stdout.write('buffered output');
    if (kind === 'abort') {
      controller.abort();
    }
    await vi.advanceTimersByTimeAsync(1500);
    await settled;
    expect(onStdout).toHaveBeenCalledOnce();
    expect(child.stdout.destroyed).toBe(true);
    expect(child.stderr.destroyed).toBe(true);
    expect(child.unref).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  },
);

test('returns the exit status after normal output drains', async () => {
  const child = processWithPipes();
  const onStdout = vi.fn();
  const result = runSeatbelt(invocation, { onStdout, onStderr: vi.fn() });
  child.stdout.write('last line');
  child.emit('close', 3, null);
  await expect(result).resolves.toBe(3);
  expect(onStdout).toHaveBeenCalledOnce();
  expect(child.unref).not.toHaveBeenCalled();
});

test.each(['abort', 'timeout'] as const)(
  'does not permit commit after a preparation %s',
  async (kind) => {
    vi.useFakeTimers();
    const child = processWithPipes();
    const input = vi.fn();
    child.stdin.on('data', input);
    const controller = new AbortController();
    const result = runSeatbelt(invocation, {
      input: '{}',
      signal: controller.signal,
      timeout: 1,
      waitForCommit: true,
      onStdout: vi.fn(),
      onStderr: vi.fn(),
    });
    const settled = expect(result).rejects.toThrow(
      kind === 'abort' ? 'aborted' : 'timeout:1',
    );
    expect(input).toHaveBeenCalledWith(Buffer.from('{}\n'));
    if (kind === 'abort') {
      controller.abort();
    } else {
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(child.stdin.writableEnded).toBe(true);
    child.stdio[3]?.emit('data', Buffer.from('1'));
    await vi.advanceTimersByTimeAsync(250);
    await settled;
    expect(input).toHaveBeenCalledOnce();
  },
);

test('lets a permitted commit finish even if the turn is cancelled', async () => {
  vi.useFakeTimers();
  const child = processWithPipes();
  const input = vi.fn();
  child.stdin.on('data', input);
  const controller = new AbortController();
  const result = runSeatbelt(invocation, {
    input: '{}',
    signal: controller.signal,
    timeout: 1,
    waitForCommit: true,
    onStdout: vi.fn(),
    onStderr: vi.fn(),
  });
  child.stdio[3]?.write('1');
  expect(input).toHaveBeenLastCalledWith(Buffer.from('commit\n'));
  controller.abort();
  await vi.advanceTimersByTimeAsync(1500);
  child.emit('close', 0, null);
  await expect(result).resolves.toBe(0);
  expect(child.unref).not.toHaveBeenCalled();
});
