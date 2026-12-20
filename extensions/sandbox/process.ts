import { spawn, spawnSync } from 'node:child_process';
import { addAbortListener } from 'node:events';
import { constants } from 'node:os';

const seatbelt = '/usr/bin/sandbox-exec';

interface Invocation {
  profile: string;
  program: string;
  args: Array<string>;
  cwd: string;
  env: NodeJS.ProcessEnv;
}

function launchArguments({ profile, program, args }: Invocation) {
  return ['-p', profile, program, ...args];
}

export function verifySeatbelt(invocation: Invocation) {
  const result = spawnSync(seatbelt, launchArguments(invocation), {
    cwd: invocation.cwd,
    env: invocation.env,
    encoding: 'utf8',
    stdio: ['ignore', 'ignore', 'pipe'],
    timeout: 15_000,
  });
  if (result.status !== 0 || result.error) {
    const reason =
      result.error?.message ??
      (result.stderr.trim() || `exit code ${result.status ?? result.signal}`);
    throw new Error(
      `Seatbelt could not start with the sandbox policy. ${reason}`,
    );
  }
}

export function runSeatbelt(
  invocation: Invocation,
  options: {
    input?: string;
    onStdout: (chunk: Buffer) => void;
    onStderr: (chunk: Buffer) => void;
    signal?: AbortSignal | undefined;
    timeout?: number | undefined;
  },
): Promise<number> {
  const { signal, timeout } = options;
  signal?.throwIfAborted();
  const child = spawn(seatbelt, launchArguments(invocation), {
    cwd: invocation.cwd,
    env: invocation.env,
    detached: true,
    stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  let timedOut = false;
  function killGroup() {
    if (child.pid === undefined) {
      return;
    }
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'ESRCH'
      )) {
        child.kill('SIGKILL');
      }
    }
  }
  const abort = signal && addAbortListener(signal, killGroup);
  const timer =
    timeout === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          killGroup();
        }, timeout * 1000);

  child.stdout?.on('data', options.onStdout);
  child.stderr?.on('data', options.onStderr);
  child.stdin?.on('error', () => undefined);
  child.stdin?.end(options.input);
  child.once('exit', killGroup);
  return new Promise<number>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (status, exitSignal) => {
      if (timedOut) {
        reject(new Error(`timeout:${timeout}`));
      } else if (signal?.aborted) {
        reject(new Error('aborted'));
      } else {
        resolve(
          status ?? (exitSignal ? 128 + constants.signals[exitSignal] : 1),
        );
      }
    });
  }).finally(() => {
    abort?.[Symbol.dispose]();
    clearTimeout(timer);
  });
}
