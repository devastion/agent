import { isRecord } from '@devastion/lib';
import type { SandboxFileOperation } from '@devastion/lib';
import type { AgentToolResult } from '@earendil-works/pi-coding-agent';
import { runSeatbelt } from './process.ts';
import type { ReadOptions } from './read-options.ts';
import { workerPrepareMutationArgument } from './protocol.ts';

const workerBufferLimit = 64 * 1024 * 1024;
const mutationPreparationTimeout = 30;

function isWorkerResult(value: unknown): value is AgentToolResult<unknown> {
  return (
    isRecord(value) &&
    Array.isArray(value['content']) &&
    value['content'].every(
      (item: unknown) =>
        isRecord(item) &&
        ((item['type'] === 'text' && typeof item['text'] === 'string') ||
          (item['type'] === 'image' &&
            typeof item['data'] === 'string' &&
            typeof item['mimeType'] === 'string')),
    )
  );
}

/** Runs file tools in a sandboxed worker process. */
export function workerClient(
  worker: string,
  profile: string,
  env: NodeJS.ProcessEnv,
) {
  return async function call<Details>(
    name: SandboxFileOperation,
    args: unknown,
    cwd: string,
    expectedVersion: string | undefined,
    signal?: AbortSignal,
    readOptions?: ReadOptions,
  ): Promise<
    { result: AgentToolResult<Details> } | { error: string; version?: string }
  > {
    signal?.throwIfAborted();
    const mutation = name === 'edit' || name === 'write' || name === 'restore';
    const chunks: Array<Buffer> = [];
    const errors: Array<Buffer> = [];
    const limit = new AbortController();
    const combined = signal
      ? AbortSignal.any([signal, limit.signal])
      : limit.signal;
    let size = 0;
    function collect(target: Array<Buffer>, chunk: Buffer) {
      size += chunk.length;
      if (size > workerBufferLimit) {
        limit.abort();
        return;
      }
      target.push(chunk);
    }
    const status = await runSeatbelt(
      {
        profile,
        program: process.execPath,
        args: mutation ? [worker, workerPrepareMutationArgument] : [worker],
        cwd,
        env,
      },
      {
        input: JSON.stringify({ name, args, expectedVersion, readOptions }),
        onStdout: (chunk) => collect(chunks, chunk),
        onStderr: (chunk) => collect(errors, chunk),
        signal: combined,
        timeout: mutation ? mutationPreparationTimeout : undefined,
        waitForCommit: mutation,
      },
    ).catch((error: unknown) => {
      if (limit.signal.aborted) {
        throw new Error('Sandbox tool output exceeded the worker limit.');
      }
      throw error;
    });
    if (limit.signal.aborted) {
      throw new Error('Sandbox tool output exceeded the worker limit.');
    }
    if (status !== 0) {
      const stderr = Buffer.concat(errors).toString('utf8').trim();
      throw new Error(
        `Sandbox tool exited with code ${status}.${stderr ? `\n${stderr}` : ''}`,
      );
    }
    let response: unknown;
    try {
      response = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new Error('Invalid response from the sandbox tool.');
    }
    if (isRecord(response)) {
      if (typeof response['error'] === 'string') {
        return {
          error: response['error'],
          ...(typeof response['version'] === 'string'
            ? { version: response['version'] }
            : null),
        };
      }
      const result = response['result'];
      if (isWorkerResult(result)) {
        // The worker uses the same Pi definition as the caller, including its details type.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        return { result: result as AgentToolResult<Details> };
      }
    }
    throw new Error('Invalid response from the sandbox tool.');
  };
}
