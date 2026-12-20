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

export function startSubagentTelemetry(
  context: ExtensionContext,
  toolCallId: string,
) {
  return sessions.get(context.sessionManager)?.child(toolCallId);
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
    sessions.delete(context.sessionManager);
    session?.finish('cancelled');
    session = undefined;
    await runtime?.close();
    runtime = undefined;
  });
}
