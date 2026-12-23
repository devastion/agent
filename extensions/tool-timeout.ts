import { warn } from '@devastion/lib/diagnostics';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';

// These wait for a person or for a whole child session, which is bounded by
// its own timeout.
const exempt = new Set(['ask_user', 'subagent']);

// Children ask for approval through the parent's UI, so parent and children
// share one count of open prompts.
export interface OpenPrompts {
  count: number;
}

export default function toolTimeout(
  pi: ExtensionAPI,
  minutes = 30,
  prompts: OpenPrompts = { count: 0 },
) {
  const limitMs = minutes * 60_000;
  const timers = new Map<string, NodeJS.Timeout>();

  function clear(id: string) {
    clearTimeout(timers.get(id));
    timers.delete(id);
  }
  function clearAll() {
    for (const timer of timers.values()) {
      clearTimeout(timer);
    }
    timers.clear();
  }
  function arm(id: string, name: string, ctx: ExtensionContext) {
    const timer = setTimeout(() => {
      timers.delete(id);
      // Time spent answering an approval prompt is not the tool's fault.
      if (prompts.count > 0) {
        arm(id, name, ctx);
        return;
      }
      try {
        if (ctx.isIdle()) {
          return;
        }
        warn(
          ctx,
          `Tool timeout: ${name} ran longer than ${minutes} minutes. Stopped the run.`,
        );
        ctx.abort();
      } catch {
        // The session was replaced; there is no run left to stop.
      }
    }, limitMs);
    timer.unref();
    timers.set(id, timer);
  }

  pi.on('tool_execution_start', (event, ctx) => {
    if (exempt.has(event.toolName) || event.parentToolCallId) {
      return;
    }
    clear(event.toolCallId);
    arm(event.toolCallId, event.toolName, ctx);
  });
  pi.on('tool_execution_end', (event) => clear(event.toolCallId));
  pi.on('ui_prompt_start', () => {
    prompts.count++;
  });
  pi.on('ui_prompt_end', () => {
    prompts.count = Math.max(0, prompts.count - 1);
  });
  pi.on('agent_settled', clearAll);
  pi.on('session_shutdown', clearAll);
}
