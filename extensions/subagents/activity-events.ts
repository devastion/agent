export const subagentActivityStarted = 'agent:activity:subagent-started';
export const subagentActivityFinished = 'agent:activity:subagent-finished';

export type SubagentActivityOutcome =
  | 'success'
  | 'error'
  | 'cancelled'
  | 'truncated'
  | 'deferred';
