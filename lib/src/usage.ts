import type {
  ExtensionAPI,
  ExtensionContext,
  SessionEntry,
} from '@earendil-works/pi-coding-agent';

export function entryUsage(entry: SessionEntry) {
  switch (entry.type) {
    case 'message':
      return entry.message.role === 'assistant' ||
        entry.message.role === 'toolResult'
        ? entry.message.usage
        : undefined;
    case 'usage':
    case 'compaction':
    case 'branch_summary':
      return entry.usage;
    default:
      return undefined;
  }
}

function totals() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    provider: 0,
    estimate: 0,
  };
}

export function usageSummary(entries: ReadonlyArray<SessionEntry>) {
  const total = totals();
  const breakdown = new Map<string, ReturnType<typeof totals>>();
  const tools = new Map<string, number>();
  for (const entry of entries) {
    const message = entry.type === 'message' ? entry.message : undefined;
    if (message?.role === 'toolResult' && message.durationMs !== undefined) {
      tools.set(
        message.toolName,
        Math.max(tools.get(message.toolName) ?? 0, message.durationMs),
      );
    }
    const usage = entryUsage(entry);
    if (!usage) {
      continue;
    }
    const label =
      entry.type === 'usage'
        ? `${entry.kind} · ${entry.provider}/${entry.model}`
        : message?.role === 'assistant'
          ? `main · ${message.provider}/${message.responseModel ?? message.model}`
          : message?.role === 'toolResult'
            ? `tool · ${message.toolName}`
            : entry.type;
    const row = breakdown.get(label) ?? totals();
    breakdown.set(label, row);
    for (const item of [total, row]) {
      item.input += usage.input;
      item.output += usage.output;
      item.cacheRead += usage.cacheRead;
      item.cacheWrite += usage.cacheWrite;
      item[usage.cost.totalFromProvider ? 'provider' : 'estimate'] +=
        usage.cost.total;
    }
  }
  return {
    total,
    breakdown,
    slowest: [...tools].sort((a, b) => b[1] - a[1]).slice(0, 5),
  };
}

type SessionKey = object;
const retries = new WeakMap<SessionKey, { main: number; child: number }>();
export function sessionRetries(key: SessionKey) {
  let counts = retries.get(key);
  if (!counts) {
    counts = { main: 0, child: 0 };
    retries.set(key, counts);
  }
  return counts;
}

/**
 * Reports each time the main session restarts after a model error. Pi only
 * announces retries inside child sessions, so watch for a new agent loop
 * between an error and the final settlement.
 */
export function onRestartAfterError(
  pi: Pick<ExtensionAPI, 'on'>,
  report: (context: ExtensionContext) => void,
) {
  let failed = false;
  pi.on('message_end', ({ message }) => {
    if (message.role === 'assistant') {
      failed = message.stopReason === 'error';
    }
  });
  pi.on('agent_start', (_event, context) => {
    if (failed) {
      report(context);
    }
    failed = false;
  });
  pi.on('agent_settled', () => {
    failed = false;
  });
}
