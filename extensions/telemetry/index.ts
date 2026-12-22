import { onRestartAfterError } from '@devastion/lib';
import type {
  Action,
  ActionResult,
  ApprovalDecider,
  ApprovalResult,
  ApprovalSubject,
} from '@devastion/telemetry';
import { openTelemetry } from '@devastion/telemetry';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { SessionTelemetry } from './session.ts';
import type { ChildTelemetryOptions } from './session.ts';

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

export function recordApproval(
  context: Partial<Pick<ExtensionContext, 'sessionManager'>>,
  subject: ApprovalSubject,
  result: ApprovalResult,
  decider: ApprovalDecider,
) {
  if (context.sessionManager) {
    sessions.get(context.sessionManager)?.approval(subject, result, decider);
  }
}

export function startChildTelemetry(
  context: ExtensionContext,
  options: ChildTelemetryOptions,
) {
  return sessions.get(context.sessionManager)?.child(options);
}

export function startVerification(
  context: ExtensionContext,
  startedAt: number,
) {
  return sessions.get(context.sessionManager)?.startVerification(startedAt);
}

/**
 * Connects Pi's events to the recorder. Register this extension last: its
 * shutdown closes the export, so other extensions must stop their work first,
 * and model timing starts after their prompt handlers.
 */
export default function telemetry(pi: ExtensionAPI) {
  let runtime: ReturnType<typeof openTelemetry>;
  let session: SessionTelemetry | undefined;
  let failed = false;

  pi.on('session_start', (_event, context) => {
    runtime = openTelemetry();
    if (runtime) {
      session = new SessionTelemetry(runtime.recorder, {
        agent: 'main',
        isTool: (name) => pi.getAllTools().some((tool) => tool.name === name),
      });
      session.useModel(context.model);
      session.skipEntries(context.sessionManager.getEntries());
      sessions.set(context.sessionManager, session);
    }
  });
  onRestartAfterError(pi, () => session?.restart());
  pi.on('model_select', ({ model }) => session?.useModel(model));
  pi.on('agent_start', (_event, context) => {
    session?.cacheWarming(context.sessionManager.getEntries());
    session?.start();
  });
  // The sandbox answers this event itself and records its own commands.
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
    await session?.shutdown();
    sessions.delete(context.sessionManager);
    session = undefined;
    await runtime?.close();
    runtime = undefined;
  });
}
