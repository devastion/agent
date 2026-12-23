import { ROOT_CONTEXT, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Attributes, Context, Meter, Tracer } from '@opentelemetry/api';

export type AgentKind = 'main' | 'subagent' | 'memory';
export type Action =
  | 'interview'
  | 'skill_install'
  | 'skill_update'
  | 'skill_remove'
  | 'branch_summary'
  | 'checkpoint_auto'
  | 'checkpoint_manual'
  | 'checkpoint_restore'
  | 'memory_save'
  | 'memory_edit'
  | 'memory_forget'
  | 'memory_export'
  | 'memory_recall'
  | 'user_command';
export type ActionResult =
  | 'cancelled'
  | 'submitted'
  /** An interview with at least one skipped question. */
  | 'partial'
  | 'unavailable'
  | 'success'
  | 'error';
/** What a sandbox approval was for. */
export type ApprovalSubject =
  | 'network'
  | 'command'
  | 'overwrite'
  | 'restore'
  | 'private_file';
export type ApprovalResult = 'approved' | 'denied' | 'cancelled';
/** Who or what settled an approval. */
export type ApprovalDecider =
  | 'user'
  | 'yolo'
  | 'policy'
  | 'no_approver'
  | 'preview_limit';
/** The kind of request that used the tokens. */
export type UsageSource =
  | 'message'
  | 'tool'
  | 'compaction'
  | 'branch_summary'
  | 'cache_warm';
export type Outcome =
  | 'success'
  | 'error'
  | 'cancelled'
  | 'truncated'
  | 'deferred';

export type UsedModel = {
  provider: string;
  model: string;
  /** The model that answered, when the provider reports it. */
  responseModel?: string | undefined;
};

type OperationDetails =
  | { kind: 'run' | 'compaction' | 'verification'; agent: AgentKind }
  | ({ kind: 'model'; agent: AgentKind } & UsedModel)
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

function modelAttributes(used: UsedModel | undefined): Attributes {
  return {
    'gen_ai.provider.name': used?.provider ?? 'unknown',
    'gen_ai.request.model': used?.model ?? 'unknown',
    ...(used?.responseModel === undefined
      ? null
      : { 'gen_ai.response.model': used.responseModel }),
  };
}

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
  const approvals = meter.createCounter('agent.approval.count');
  function recordAction(action: Action, outcome: ActionResult) {
    actions.add(1, { 'agent.action': action, 'agent.outcome': outcome });
  }
  function recordApproval(
    subject: ApprovalSubject,
    outcome: ApprovalResult,
    decider: ApprovalDecider,
  ) {
    approvals.add(1, {
      'agent.approval.subject': subject,
      'agent.approval.decider': decider,
      'agent.outcome': outcome,
    });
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
      Object.assign(attributes, modelAttributes(details));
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
    source: UsageSource,
    used: UsedModel | undefined,
    usage: ModelUsage,
  ) {
    const attributes = {
      'agent.kind': agent,
      'agent.usage.source': source,
      ...modelAttributes(used),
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

  return {
    start,
    recordUsage,
    recordLatency,
    recordAction,
    recordApproval,
    recordRetry,
  };
}

export type Recorder = ReturnType<typeof createRecorder>;
