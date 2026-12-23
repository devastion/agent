import { warn } from '@devastion/lib/diagnostics';
import {
  entryUsage,
  onRestartAfterError,
  sessionCost,
  sessionRetries,
} from '@devastion/lib/sessions';
import { displayLabel, openPageBrowser } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
  SessionEntry,
} from '@earendil-works/pi-coding-agent';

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

type Totals = ReturnType<typeof usageSummary>['total'];

function describe(row: Totals) {
  return [
    `Input ${row.input}   Output ${row.output}`,
    `Cache read ${row.cacheRead}   Cache write ${row.cacheWrite}`,
    `Billed $${row.provider.toFixed(5)}   Estimated $${row.estimate.toFixed(5)}`,
  ].join('\n');
}

export function usageReport(
  ctx: Pick<ExtensionContext, 'sessionManager' | 'getContextUsage'>,
) {
  const { total, breakdown, slowest } = usageSummary(
    ctx.sessionManager.getEntries(),
  );
  const context = ctx.getContextUsage();
  const retries = sessionRetries(ctx.sessionManager);
  return [
    describe(total),
    context
      ? `Context ${context.tokens ?? '?'} / ${context.contextWindow} tokens`
      : 'Context unavailable',
    `Since load · ${retries.main} restarts after error · ${retries.child} child retries`,
    ...[...breakdown].map(
      ([label, row]) => '\n' + displayLabel(label) + '\n' + describe(row),
    ),
    ...(slowest.length
      ? [
          '\nSlowest tools',
          ...slowest.map(
            ([name, time]) => `${displayLabel(name)}  ${Math.round(time)} ms`,
          ),
        ]
      : []),
  ].join('\n');
}

function limitCost(pi: ExtensionAPI, limit: number) {
  let warned = false;
  pi.on('session_start', () => {
    warned = false;
  });

  pi.on('turn_end', (event, ctx) => {
    if (event.outcome === 'aborted') {
      return;
    }
    const cost = sessionCost(ctx.sessionManager.getEntries());
    const spent = `This session has cost $${cost.toFixed(2)} of its $${limit} limit.`;
    if (cost >= limit) {
      const stops =
        event.continue ||
        event.toolResults.length > 0 ||
        ctx.hasPendingMessages();
      if (stops) {
        ctx.abort();
      }
      warn(
        ctx,
        `${spent} ${stops ? 'The run stopped.' : 'New runs stop after one reply.'} Raise usage.costLimit or start a new session.`,
      );
    } else if (cost >= limit * 0.8 && !warned) {
      warned = true;
      warn(ctx, spent);
    }
  });
  // Verification and goal handlers can request another turn after turn_end.
  pi.on('agent_before_settle', (event, ctx) => {
    if (!event.continue && !ctx.hasPendingMessages()) {
      return undefined;
    }
    const cost = sessionCost(ctx.sessionManager.getEntries());
    if (cost < limit) {
      return undefined;
    }
    if (ctx.hasPendingMessages()) {
      ctx.abort();
    }
    warn(ctx, `The run stopped at the session cost limit of $${limit}.`);
    return { continue: false };
  });
}

export default function usage(
  pi: ExtensionAPI,
  { costLimit }: { costLimit?: number | null } = {},
) {
  if (costLimit) {
    limitCost(pi, costLimit);
  }
  onRestartAfterError(pi, (ctx) => {
    sessionRetries(ctx.sessionManager).main++;
  });
  pi.registerCommand('usage', {
    description:
      'Show local session costs, tokens, context, retries and slowest tools',
    async handler(_, ctx) {
      const text = usageReport(ctx);
      if (!ctx.hasUI || ctx.mode !== 'tui') {
        if (ctx.mode === 'print') {
          process.stderr.write(text + '\n');
        } else if (ctx.hasUI) {
          ctx.ui.notify(text, 'info');
        }
        return;
      }
      await openPageBrowser(ctx, (browser) => ({
        title: 'Session usage',
        vim: true,
        text,
        actions: [{ label: 'Done', run: () => browser.close() }],
      }));
    },
  });
}
