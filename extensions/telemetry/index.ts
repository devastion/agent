import type { Action, ActionResult } from '@devastion/telemetry';
import { openTelemetry } from '@devastion/telemetry';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { SessionTelemetry } from './session.ts';

const sessions = new WeakMap<
  ExtensionContext['sessionManager'],
  SessionTelemetry
>();

export function recordAction(
  context: Partial<Pick<ExtensionContext, 'sessionManager'>>,
  action: Action,
  result: ActionResult,
) {
  if (context.sessionManager) {
    sessions.get(context.sessionManager)?.action(action, result);
  }
}

export function startChildTelemetry(
  context: ExtensionContext,
  kind: 'memory' | 'subagent',
  toolCallId?: string,
  queuedAt?: number,
) {
  return sessions
    .get(context.sessionManager)
    ?.child(kind, toolCallId, queuedAt);
}

export function startVerification(
  context: ExtensionContext,
  startedAt: number,
) {
  return sessions.get(context.sessionManager)?.startVerification(startedAt);
}

export default function telemetry(pi: ExtensionAPI) {
  let runtime: ReturnType<typeof openTelemetry>;
  let session: SessionTelemetry | undefined;
  let failed = false;

  pi.on('session_start', (_event, context) => {
    runtime = openTelemetry();
    if (runtime) {
      session = new SessionTelemetry(runtime.recorder, 'main');
      sessions.set(context.sessionManager, session);
    }
  });
  pi.on('agent_start', () => session?.start());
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
  pi.on('agent_settled', ({ aborted }) => {
    session?.finish(aborted ? 'cancelled' : failed ? 'error' : undefined);
    failed = false;
  });
  pi.on('session_shutdown', async (_event, context) => {
    await session?.shutdown();
    sessions.delete(context.sessionManager);
    session = undefined;
    await runtime?.close();
    runtime = undefined;
  });
}
