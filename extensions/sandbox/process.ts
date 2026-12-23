import { spawn, spawnSync } from 'node:child_process';
import { addAbortListener } from 'node:events';
import { constants } from 'node:os';

import { hasErrorCode } from '@devastion/lib';
import { workerCommitSignal } from './protocol.ts';

const seatbelt = '/usr/bin/sandbox-exec';
const pipeDrainMs = 250;
// Detached groups outlive Agent, so stop the ones still running when it exits.
const running = new Set<() => void>();
process.once('exit', () => {
  for (const stop of running) {
    stop();
  }
});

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
    waitForCommit?: boolean;
  },
): Promise<number> {
  const { signal, timeout, waitForCommit } = options;
  signal?.throwIfAborted();
  const child = spawn(seatbelt, launchArguments(invocation), {
    cwd: invocation.cwd,
    env: invocation.env,
    detached: true,
    stdio: [
      options.input === undefined ? 'ignore' : 'pipe',
      'pipe',
      'pipe',
      ...(waitForCommit ? ['pipe' as const] : []),
    ],
  });
  function killGroup() {
    if (child.pid === undefined) {
      return;
    }
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (error) {
      if (!hasErrorCode(error, 'ESRCH')) {
        child.kill('SIGKILL');
      }
    }
  }
  child.stdout?.on('data', options.onStdout);
  child.stderr?.on('data', options.onStderr);
  child.stdin?.on('error', () => undefined);
  child.once('exit', killGroup);
  // A mutation worker stops by itself when its input closes, and killing it
  // after the commit could leave a partial file.
  if (!waitForCommit) {
    running.add(killGroup);
  }
  let abort: ReturnType<typeof addAbortListener> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let drainTimer: NodeJS.Timeout | undefined;
  return new Promise<number>((resolve, reject) => {
    let interruption: Error | undefined;
    function interrupt(message: string) {
      if (interruption) {
        return;
      }
      const error = new Error(message);
      interruption = error;
      if (waitForCommit) {
        child.stdin?.end();
      }
      drainTimer = setTimeout(() => {
        killGroup();
        child.stdin?.destroy();
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.stdio[3]?.destroy();
        child.unref();
        reject(error);
      }, pipeDrainMs);
      if (!waitForCommit) {
        killGroup();
      }
    }

    abort = signal && addAbortListener(signal, () => interrupt('aborted'));
    if (timeout !== undefined) {
      timer = setTimeout(() => interrupt(`timeout:${timeout}`), timeout * 1000);
    }
    if (waitForCommit) {
      // The worker keeps the destination intact until the parent permits the write.
      child.stdio[3]?.once('data', () => {
        if (interruption || signal?.aborted) {
          interrupt('aborted');
          return;
        }
        abort?.[Symbol.dispose]();
        clearTimeout(timer);
        child.stdin?.end(`${workerCommitSignal}\n`);
      });
      child.stdin?.write(`${options.input}\n`);
    } else {
      child.stdin?.end(options.input);
    }
    child.once('error', (error) => reject(interruption ?? error));
    child.once('close', (status, exitSignal) => {
      if (interruption) {
        reject(interruption);
      } else {
        resolve(
          status ?? (exitSignal ? 128 + constants.signals[exitSignal] : 1),
        );
      }
    });
  }).finally(() => {
    running.delete(killGroup);
    abort?.[Symbol.dispose]();
    clearTimeout(timer);
    clearTimeout(drainTimer);
  });
}
