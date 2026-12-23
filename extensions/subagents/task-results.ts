import { truncateHead } from '@earendil-works/pi-coding-agent';
import type { AgentToolResult } from '@earendil-works/pi-coding-agent';

export type TaskStatus = {
  agent: string;
  status:
    | 'queued'
    | 'running'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'truncated'
    | 'deferred';
  tool?: string;
  output?: string;
};

export const taskOutputLimit = { maxBytes: 16_384, maxLines: 500 };

export const batchOutputLimit = { maxBytes: 45_000, maxLines: 1800 };

export function boundOutput(text: string, limit = taskOutputLimit) {
  const { truncated, content } = truncateHead(text, limit);
  if (!truncated) {
    return { truncated, output: text };
  }

  const kept =
    content ||
    Buffer.from(text)
      .subarray(0, limit.maxBytes)
      .toString()
      .replace(/\uFFFD+$/u, '');
  return {
    truncated,
    output: `${kept}\n[Output truncated. The rest is missing.]`,
  };
}

export function bounded(text: string): string {
  return boundOutput(text).output;
}

function fairShare(sizes: ReadonlyArray<number>, total: number) {
  let left = total;
  for (const [index, size] of sizes.toSorted((a, b) => a - b).entries()) {
    const share = Math.floor(left / (sizes.length - index));
    if (size > share) {
      return share;
    }
    left -= size;
  }
  return total;
}

function boundBatch(statuses: ReadonlyArray<TaskStatus>): Array<TaskStatus> {
  const outputs = statuses.map(({ output = '' }) => output);
  const limit = {
    maxBytes: fairShare(
      outputs.map((output) => Buffer.byteLength(output)),
      batchOutputLimit.maxBytes,
    ),
    maxLines: fairShare(
      outputs.map((output) => output.split('\n').length),
      batchOutputLimit.maxLines,
    ),
  };
  return statuses.map((status) => {
    if (status.output === undefined) {
      return status;
    }
    const bounded = boundOutput(status.output, limit);
    return {
      ...status,
      status:
        bounded.truncated && status.status === 'completed'
          ? 'truncated'
          : status.status,
      output: bounded.output,
    };
  });
}

export function taskResult(
  statuses: Array<TaskStatus>,
  includeOutput: boolean,
): AgentToolResult<Array<TaskStatus>> {
  const items = includeOutput ? boundBatch(statuses) : statuses.slice();
  const text = items.map(({ agent, status, tool, output }, index) => {
    const label = `${index + 1}. ${agent} (${status}${tool ? `, ${tool}` : ''})`;
    return includeOutput && output ? `${label}\n${output}` : label;
  });
  return {
    content: [{ type: 'text', text: text.join(includeOutput ? '\n\n' : '\n') }],
    details: items,
  };
}
