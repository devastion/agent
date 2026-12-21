import { usageSummary, sessionRetries } from '@devastion/lib';
import { displayLabel, openSkillBrowser } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';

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

export default function usage(pi: ExtensionAPI) {
  let failed = false;
  pi.on('message_end', ({ message }) => {
    if (message.role === 'assistant') {
      failed = message.stopReason === 'error';
    }
  });
  pi.on('agent_start', (_, ctx) => {
    if (failed) {
      sessionRetries(ctx.sessionManager).main++;
    }
    failed = false;
  });
  pi.on('agent_settled', () => {
    failed = false;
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
      await openSkillBrowser(ctx, (browser) => ({
        title: 'Session usage',
        vim: true,
        text,
        actions: [{ label: 'Done', run: () => browser.close() }],
      }));
    },
  });
}
