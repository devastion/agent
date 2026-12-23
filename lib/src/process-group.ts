import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { hasErrorCode } from './record.ts';

const stderrLimit = 2048;
// Detached groups outlive Agent, so stop the ones still running when it exits.
const running = new Set<() => void>();
process.once('exit', () => {
  for (const stop of running) {
    stop();
  }
});

/** Kills a detached child with everything it started. */
export function killGroup(child: ChildProcess): void {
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

/** Calls `stop` if Agent exits before the returned function runs. */
export function stopOnExit(stop: () => void): () => void {
  running.add(stop);
  return () => running.delete(stop);
}

/** A program that runs until it is stopped and talks over its standard streams. */
export interface ServerProcess {
  readonly input: Writable;
  readonly output: Readable;
  /** Resolves with the reason when the program ends. */
  readonly ended: Promise<string>;
  stop(): void;
}

/** Starts a program that keeps running, in a process group of its own. */
export function startServer(
  program: string,
  args: ReadonlyArray<string>,
  options: { cwd: string; env?: NodeJS.ProcessEnv },
): ServerProcess {
  const child = spawn(program, args, {
    ...options,
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stop = () => killGroup(child);
  const release = stopOnExit(stop);
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-stderrLimit);
  });
  // Writing to a server that just ended must not end Agent.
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
