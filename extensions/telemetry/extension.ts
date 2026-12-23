import { onRestartAfterError } from '@devastion/lib/sessions';
import {
  openTelemetry,
  registerSession,
  SessionTelemetry,
  unregisterSession,
} from '@devastion/telemetry';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';

import { directModel } from '../model-router.ts';

function summaryModel(
  context: ExtensionContext,
  selected: ExtensionContext['model'],
) {
  const model = directModel(context, selected);
  return model?.api === 'pi-virtual' ? undefined : model;
}

export default function telemetry(pi: ExtensionAPI) {
  let runtime: ReturnType<typeof openTelemetry>;
  let session: SessionTelemetry | undefined;
  let failed = false;

  pi.on('session_start', (_event, context) => {
    runtime = openTelemetry();
    session = new SessionTelemetry(runtime?.recorder, {
      agent: 'main',
      isTool: (name) => pi.getAllTools().some((tool) => tool.name === name),
    });
    session.useModel(summaryModel(context, context.model));
    session.skipEntries(context.sessionManager.getEntries());
    registerSession(context, session);
  });
  onRestartAfterError(pi, () => session?.restart());
  pi.on('model_select', ({ model }, context) =>
    session?.useModel(summaryModel(context, model)),
  );
  pi.on('agent_start', (_event, context) => {
    session?.cacheWarming(context.sessionManager.getEntries());
    session?.start();
  });

  pi.on('user_bash', () => session?.action('user_command', 'submitted'));
  pi.on('turn_start', (event) => session?.observe(event));
  pi.on('message_update', (event) => session?.observe(event));
  pi.on('session_before_compact', () => session?.startCompaction());
  pi.on('session_compact', (event) =>
    session?.compaction('success', event.compactionEntry.usage),
  );
  pi.on('session_tree', (event) => session?.branchSummary(event.summaryEntry));
  pi.on('session_compact_failed', (event) =>
    session?.compaction(event.aborted ? 'cancelled' : 'error'),
  );
  pi.on('message_end', (event) => session?.observe(event));
  pi.on('tool_execution_start', (event) => session?.observe(event));
  pi.on('tool_execution_end', (event, context) =>
    session?.observe(event, context.signal?.aborted),
  );
  pi.on('agent_before_settle', (event) => {
    failed = event.outcome === 'error';
  });
  pi.on('agent_settled', ({ aborted }, context) => {
    session?.cacheWarming(context.sessionManager.getEntries());
    session?.finish(aborted ? 'cancelled' : failed ? 'error' : undefined);
    failed = false;
  });
  pi.on('session_shutdown', async (_event, context) => {
    session?.cacheWarming(context.sessionManager.getEntries());
    const endingSession = session;
    const endingRuntime = runtime;
    session = undefined;
    runtime = undefined;
    unregisterSession(context);
    try {
      await endingSession?.shutdown();
    } finally {
      await endingRuntime?.close();
    }
  });
}
