import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Readable } from 'node:stream';

export const workerPath = fileURLToPath(
  new URL('../../dist/sandbox-worker.mjs', import.meta.url),
);

export function requireBuiltWorker() {
  if (!existsSync(workerPath)) {
    throw new Error(`Missing ${workerPath}. Run \`vp run build\` first.`);
  }
}

type WorkerResponse = {
  result?: { content: Array<unknown>; details: unknown };
  error?: string;
  version?: string;
};

// Starts the built worker like the sandbox client does: request on stdin,
// readiness byte on fd 3, then a commit line on stdin.
export function startWorker(
  cwd: string,
  request: unknown,
  {
    prepare = true,
    command = process.execPath,
    prefix = [] as Array<string>,
  } = {},
) {
  const args = [
    ...prefix,
    workerPath,
    ...(prepare ? ['--prepare-mutation'] : []),
  ];
  const child = spawn(command, args, {
    cwd,
    stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const exit = new Promise<number | null>((resolve) => {
    child.on('close', resolve);
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- stdio[3] is a pipe per the spawn options.
  const control = child.stdio[3] as Readable;
  const ready = new Promise<boolean>((resolve) => {
    control.once('data', () => resolve(true));
    void exit.then(() => resolve(false));
  });
  child.stdin.write(`${JSON.stringify(request)}\n`);
  if (!prepare) {
    child.stdin.end();
  }
  async function response(): Promise<WorkerResponse> {
    const status = await exit;
    if (status !== 0) {
      throw new Error(`Worker exited with ${status}: ${stderr}`);
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test helper reading the worker's JSON reply.
    return JSON.parse(stdout) as WorkerResponse;
  }
  return {
    ready,
    commit() {
      child.stdin.end('commit\n');
      return response();
    },
    cancel(line?: string) {
      child.stdin.end(line === undefined ? '' : `${line}\n`);
      return response();
    },
    response,
  };
}
