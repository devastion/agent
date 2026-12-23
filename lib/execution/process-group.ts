import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { hasErrorCode } from '../diagnostics/records-and-errors.ts';

const stderrLimit = 2048;

const running = new Set<() => void>();
process.once('exit', () => {
  for (const stop of running) {
    stop();
  }
});

export function killProcessGroup(child: ChildProcess): void {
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

export function stopOnExit(stop: () => void): () => void {
  running.add(stop);
  return () => running.delete(stop);
}

export interface ServerProcess {
  readonly input: Writable;
  readonly output: Readable;

  readonly ended: Promise<string>;
  stop(): void;
}

export function startServerProcess(
  program: string,
  args: ReadonlyArray<string>,
  options: { cwd: string; env?: NodeJS.ProcessEnv },
): ServerProcess {
  const child = spawn(program, args, {
    ...options,
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stop = () => killProcessGroup(child);
  const release = stopOnExit(stop);
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-stderrLimit);
  });

  child.stdin.on('error', () => undefined);
  const ended = new Promise<string>((resolve) => {
    child.once('error', (error) => {
      release();
      resolve(error.message);
    });
    child.once('exit', (code, signal) => {
      stop();
      release();
      resolve(stderr.trim() || `It ended with ${signal ?? `code ${code}`}.`);
    });
  });
  return { input: child.stdin, output: child.stdout, ended, stop };
}
