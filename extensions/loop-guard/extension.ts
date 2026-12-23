import { warn } from '@devastion/lib/diagnostics';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { buildStepSignature, detectLoop, loopCorrection } from './signature.ts';
import type { StepSignature } from './signature.ts';

const window = 4;

export default function loopGuard(pi: ExtensionAPI) {
  let recent: Array<StepSignature> = [];
  let confirmations = 0;
  let stopped = false;
  const reset = () => {
    recent = [];
    confirmations = 0;
    stopped = false;
  };
  pi.on('session_start', reset);
  pi.on('session_compact', reset);
  pi.on('before_agent_start', reset);

  pi.on('turn_end', (event, ctx) => {
    const { message } = event;
    if (message.role !== 'assistant') {
      return;
    }
    // Interrupted steps are legitimately partial and must not seed a match.
    if (
      message.stopReason === 'aborted' ||
      message.stopReason === 'length' ||
      message.stopReason === 'error'
    ) {
      recent = [];
      confirmations = 0;
      return;
    }
    recent.push(buildStepSignature(message.content));
    if (recent.length > window) {
      recent.shift();
    }
    const period = detectLoop(recent);
    if (period === null) {
      confirmations = 0;
      return;
    }
    if (stopped) {
      return;
    }
    confirmations++;
    if (confirmations === 1) {
      warn(
        ctx,
        'Loop guard: the agent repeated the same step. Asked it to change approach.',
      );
      try {
        // A custom message, so /undo does not treat the correction as a prompt.
        pi.sendMessage(
          {
            customType: 'agent:loop-guard',
            content: loopCorrection(period),
            display: true,
          },
          { deliverAs: 'steer' },
        );
      } catch {
        // A replaced session rejects the message; the next repeat still stops the run.
      }
      return;
    }
    stopped = true;
    warn(
      ctx,
      'Loop guard stopped the run: the agent kept repeating the same step.',
    );
    ctx.abort();
  });
}
