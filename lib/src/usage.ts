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

/** Adds up what the session has cost in USD, including subagents. */
export function sessionCost(entries: ReadonlyArray<SessionEntry>): number {
  return entries.reduce(
    (total, entry) => total + (entryUsage(entry)?.cost.total ?? 0),
    0,
  );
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
