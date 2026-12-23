import { createLocalBashOperations } from '@earendil-works/pi-coding-agent';
import type { BashOperations } from '@earendil-works/pi-coding-agent';

/** Runs a Bash command and keeps the last `limit` bytes of its output. */
export async function runCommand(
  command: string,
  cwd: string,
  signal: AbortSignal,
  shell: BashOperations = createLocalBashOperations(),
  limit = 256 * 1024,
) {
  signal.throwIfAborted();
  const buffer = Buffer.allocUnsafe(limit);
  let size = 0;
  const { exitCode } = await shell.exec(command, cwd, {
    signal,
    onData(chunk) {
      // Keep only the tail, even for long, chatty builds.
      const offset = size % limit;
      size += chunk.length;
      if (chunk.length >= limit) {
        const tail = chunk.subarray(-limit);
        const split = size % limit;
        tail.copy(buffer, split);
        tail.copy(buffer, 0, limit - split);
        return;
      }
      chunk.copy(buffer, offset);
      if (offset + chunk.length > limit) {
        chunk.copy(buffer, 0, limit - offset);
      }
    },
  });
  signal.throwIfAborted();
  const split = size % limit;
  const truncated = size > limit;
  const output = truncated
    ? Buffer.concat([
        buffer.subarray(split),
        buffer.subarray(0, split),
      ]).toString('utf8')
    : buffer.toString('utf8', 0, size);
  return { code: exitCode, output, truncated };
}
