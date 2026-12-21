import { modelOutcome } from '@devastion/lib';
import type {
  Action,
  ActionResult,
  AgentKind,
  Operation,
  Outcome,
  Recorder,
} from '@devastion/telemetry';
import type {
  AgentSessionEvent,
  SessionTreeEvent,
} from '@earendil-works/pi-coding-agent';

type ToolResult = Extract<
  Extract<AgentSessionEvent, { type: 'message_end' }>['message'],
  { role: 'toolResult' }
>;

export class SessionTelemetry {
  private readonly tools = new Map<string, Operation>();
  private readonly checks = new Set<Operation>();
  private run: Operation | undefined;
  private compact: Operation | undefined;
  private modelStartedAt: number | undefined;
  private lastModelOutcome: Outcome = 'success';
  private readonly recorder: Recorder;
  private readonly agent: AgentKind;
  private receivedToken = false;
  private closing = false;
  private readonly childRuns = new Set<Promise<void>>();
  private readonly onFinish: (() => void) | undefined;
  private finished = false;

  constructor(recorder: Recorder, agent: AgentKind, onFinish?: () => void) {
    this.recorder = recorder;
    this.agent = agent;
    this.onFinish = onFinish;
  }

  start(parent?: Operation) {
    if (
      this.agent === 'main' &&
      this.run &&
      this.lastModelOutcome === 'error'
    ) {
      this.recorder.recordRetry('main');
    }
    this.run ??= this.recorder.start(
      { kind: 'run', agent: this.agent },
      parent,
    );
  }

  action(action: Action, result: ActionResult) {
    this.recorder.recordAction(action, result);
  }

  startVerification(startedAt: number) {
    const check = this.recorder.start(
      { kind: 'verification', agent: this.agent },
      undefined,
      startedAt,
    );
    this.checks.add(check);
    return (outcome: 'success' | 'error' | 'cancelled') => {
      if (this.checks.delete(check)) {
        check.finish(outcome);
      }
    };
  }

  async shutdown() {
    this.closing = true;
    for (const check of this.checks) {
      check.finish('cancelled');
    }
    this.checks.clear();
    this.finish('cancelled');
    await Promise.all(this.childRuns);
  }

  startCompaction() {
    this.compact?.finish('cancelled');
    this.compact = this.recorder.start(
      { kind: 'compaction', agent: this.agent },
      this.run,
    );
  }

  compaction(
    outcome: 'success' | 'error' | 'cancelled',
    usage?: Parameters<Recorder['recordUsage']>[3],
  ) {
    this.compact?.finish(outcome);
    this.compact = undefined;
    this.action('compaction', outcome);
    if (usage) {
      this.recorder.recordUsage(this.agent, 'unknown', 'compaction', usage);
    }
  }

  child(kind: 'subagent' | 'memory', toolCallId?: string, queuedAt?: number) {
    if (this.closing) {
      return undefined;
    }
    let settle!: () => void;
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    this.childRuns.add(done);
    const child = new SessionTelemetry(this.recorder, kind, () => {
      this.childRuns.delete(done);
      settle();
    });
    if (queuedAt !== undefined) {
      this.recorder.recordLatency('queue', kind, performance.now() - queuedAt);
    }
    child.start(
      toolCallId ? (this.tools.get(toolCallId) ?? this.run) : undefined,
    );
    return child;
  }

  observe(event: AgentSessionEvent, cancelled = false) {
    switch (event.type) {
      case 'turn_start':
        this.modelStartedAt = performance.now();
        this.receivedToken = false;
        break;
      case 'message_update': {
        const delta = event.assistantMessageEvent;
        if (
          !this.receivedToken &&
          this.modelStartedAt !== undefined &&
          delta.type === 'text_delta' &&
          delta.delta
        ) {
          this.receivedToken = true;
          this.recorder.recordLatency(
            'first_token',
            this.agent,
            performance.now() - this.modelStartedAt,
          );
        }
        break;
      }
      case 'auto_retry_start':
        this.recorder.recordRetry(this.agent);
        break;
      case 'compaction_start':
        this.startCompaction();
        break;
      case 'compaction_end':
        if (event.result) {
          this.compaction('success', event.result.usage);
        } else {
          this.compaction(event.aborted ? 'cancelled' : 'error');
        }
        break;
      case 'message_end': {
        const { message } = event;
        if (message.role === 'toolResult') {
          this.toolUsage(message);
          break;
        }
        if (message.role !== 'assistant' || this.modelStartedAt === undefined) {
          break;
        }
        const { provider, model, responseModel, stopReason, usage } = message;
        const outcome = modelOutcome(stopReason);
        const duration = message.durationMs;
        const startedAt =
          duration !== undefined && Number.isFinite(duration) && duration >= 0
            ? performance.now() - duration
            : this.modelStartedAt;
        this.recorder
          .start(
            {
              kind: 'model',
              agent: this.agent,
              provider,
              model,
            },
            this.run,
            startedAt,
          )
          .finish(outcome);
        this.recorder.recordUsage(
          this.agent,
          provider,
          responseModel ?? model,
          usage,
        );
        this.lastModelOutcome = outcome;
        this.modelStartedAt = undefined;
        break;
      }
      case 'tool_execution_start':
        this.tools.set(
          event.toolCallId,
          this.recorder.start(
            { kind: 'tool', agent: this.agent, tool: event.toolName },
            (event.parentToolCallId &&
              this.tools.get(event.parentToolCallId)) ||
              this.run,
          ),
        );
        break;
      case 'tool_execution_end': {
        const tool =
          this.tools.get(event.toolCallId) ??
          this.recorder.start(
            { kind: 'tool', agent: this.agent, tool: event.toolName },
            this.run,
            event.durationMs === undefined
              ? undefined
              : performance.now() - event.durationMs,
          );
        tool.finish(
          event.isError ? (cancelled ? 'cancelled' : 'error') : 'success',
          event.durationMs,
        );
        this.tools.delete(event.toolCallId);
        break;
      }
      default:
        break;
    }
  }

  branchSummary(entry: SessionTreeEvent['summaryEntry']) {
    if (entry?.usage) {
      this.recorder.recordUsage(
        this.agent,
        'unknown',
        'branch_summary',
        entry.usage,
      );
    }
  }

  private toolUsage(message: ToolResult) {
    if (message.usage) {
      this.recorder.recordUsage(
        this.agent,
        'unknown',
        'tool_result',
        message.usage,
      );
    }
  }

  finish(outcome = this.lastModelOutcome) {
    for (const tool of this.tools.values()) {
      tool.finish('cancelled');
    }
    this.tools.clear();
    if (this.compact) {
      this.compaction('cancelled');
    }
    this.run?.finish(outcome);
    this.run = undefined;
    this.modelStartedAt = undefined;
    this.lastModelOutcome = 'success';
    if (!this.finished) {
      this.finished = true;
      this.onFinish?.();
    }
  }
}
