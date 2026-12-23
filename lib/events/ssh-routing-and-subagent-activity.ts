import type { EventBus } from '@earendil-works/pi-coding-agent';

export function isSshRouted(events: EventBus): boolean {
  let routed = false;
  events.emit('ssh:routing:query', () => {
    routed = true;
  });
  return routed;
}

export const subagentActivityStarted = 'agent:activity:subagent-started';
export const subagentActivityFinished = 'agent:activity:subagent-finished';

export type SubagentActivityOutcome =
  | 'success'
  | 'error'
  | 'cancelled'
  | 'truncated'
  | 'deferred';
