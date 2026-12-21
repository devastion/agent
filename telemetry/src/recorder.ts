import { ROOT_CONTEXT, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Attributes, Context, Meter, Tracer } from '@opentelemetry/api';

export type AgentKind = 'main' | 'subagent' | 'memory';
export type Action =
  | 'approval'
  | 'interview'
  | 'skill_install'
  | 'skill_update'
  | 'skill_remove'
  | 'compaction';
export type ActionResult =
  | 'approved'
  | 'denied'
  | 'cancelled'
  | 'submitted'
  | 'unavailable'
  | 'success'
  | 'error'
  | 'skipped';
export type Outcome =
  | 'success'
  | 'error'
  | 'cancelled'
  | 'truncated'
  | 'deferred';

type OperationDetails =
  | { kind: 'run' | 'compaction' | 'verification'; agent: AgentKind }
  | { kind: 'model'; agent: AgentKind; provider: string; model: string }
  | { kind: 'tool'; agent: AgentKind; tool: string };

export type ModelUsage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: { total: number; totalFromProvider?: boolean };
};

export type Operation = {
  context: Context;
  finish(outcome: Outcome, durationMs?: number): void;
};

const wallTime = (time: number) => performance.timeOrigin + time;

export function createRecorder(tracer: Tracer, meter: Meter) {
  const operations = meter.createCounter('agent.operation.count', {
    unit: '{operation}',
  });
  const duration = meter.createHistogram('agent.operation.duration', {
    unit: 's',
  });
  const tokens = meter.createCounter('agent.model.tokens', { unit: '{token}' });
  const cost = meter.createCounter('agent.model.cost', { unit: 'USD' });

  const firstToken = meter.createHistogram('agent.model.time_to_first_token', {
    unit: 's',
  });
  const queue = meter.createHistogram('agent.subagent.queue.duration', {
    unit: 's',
  });
  const retries = meter.createCounter('agent.model.retries');
  const actions = meter.createCounter('agent.action.count');
  function recordAction(action: Action, outcome: ActionResult) {
    actions.add(1, { 'agent.action': action, 'agent.outcome': outcome });
  }
  function recordRetry(agent: AgentKind) {
    retries.add(1, {
      'agent.kind': agent,
      'agent.retry.source':
        agent === 'main' ? 'restart_after_error' : 'auto_retry',
    });
  }
  function recordLatency(
    kind: 'first_token' | 'queue',
    agent: AgentKind,
    ms: number,
  ) {
    const metric = kind === 'first_token' ? firstToken : queue;
    metric.record(Math.max(0, ms) / 1000, { 'agent.kind': agent });
  }

  function start(
    details: OperationDetails,
    parent?: Operation,
    startedAt = performance.now(),
  ): Operation {
    const attributes: Attributes = {
      'agent.kind': details.agent,
      'agent.operation': details.kind,
    };
    if (details.kind === 'model') {
      attributes['gen_ai.provider.name'] = details.provider;
      attributes['gen_ai.request.model'] = details.model;
    } else if (details.kind === 'tool') {
      attributes['gen_ai.tool.name'] = details.tool;
    }

    const parentContext = parent?.context ?? ROOT_CONTEXT;
    const span = tracer.startSpan(
      `agent.${details.kind}`,
      { attributes, startTime: wallTime(startedAt) },
      parentContext,
    );
    let finished = false;
    return {
      context: trace.setSpan(parentContext, span),
      finish(outcome, durationMs) {
        if (finished) {
          return;
        }
        finished = true;
        const endedAt = performance.now();
        const result: Attributes = { ...attributes, 'agent.outcome': outcome };
        span.setAttribute('agent.outcome', outcome);
        if (outcome === 'error' || outcome === 'truncated') {
          const errorType =
            outcome === 'truncated' ? 'output_limit' : `${details.kind}_error`;
          result['error.type'] = errorType;
          span.setAttribute('error.type', errorType);
          span.setStatus({ code: SpanStatusCode.ERROR });
        }
        span.end(wallTime(endedAt));
        operations.add(1, result);
        duration.record((durationMs ?? endedAt - startedAt) / 1000, result);
      },
    };
  }

  function recordUsage(
    agent: AgentKind,
    provider: string,
    model: string,
    usage: ModelUsage,
  ) {
    const attributes = {
      'agent.kind': agent,
      'gen_ai.provider.name': provider,
      'gen_ai.request.model': model,
    };
    for (const [type, value] of [
      ['input', usage.input],
      ['output', usage.output],
      ['cache_read', usage.cacheRead],
      ['cache_write', usage.cacheWrite],
    ] as const) {
      if (Number.isFinite(value) && value > 0) {
        tokens.add(value, { ...attributes, 'agent.token.type': type });
      }
    }
    if (
      Number.isFinite(usage.cost.total) &&
      (usage.cost.total > 0 || usage.cost.totalFromProvider === true)
    ) {
      cost.add(usage.cost.total, {
        ...attributes,
        'agent.cost.source':
          usage.cost.totalFromProvider === true ? 'provider' : 'estimate',
      });
    }
  }

  return { start, recordUsage, recordLatency, recordAction, recordRetry };
}

export type Recorder = ReturnType<typeof createRecorder>;
