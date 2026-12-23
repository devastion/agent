import { modelOutcome } from '@devastion/lib';
import type { ChildKind } from '@devastion/lib';
import type {
  ApprovalDecider,
  ApprovalResult,
  ApprovalSubject,
} from '@devastion/lib';
import type {
  Action,
  ActionResult,
  AgentKind,
  Operation,
  Outcome,
  Recorder,
  UsageSource,
  UsedModel,
} from './recorder.ts';
import type {
  AgentSessionEvent,
  SessionEntry,
  SessionTreeEvent,
} from '@earendil-works/pi-coding-agent';

type Usage = Parameters<Recorder['recordUsage']>[3];

export interface ChildTelemetryOptions {
  kind: ChildKind;
  /** Names of the tools the child can call. */
  tools: ReadonlyArray<string>;
  toolCallId?: string | undefined;
  queuedAt?: number | undefined;
}

// A model can name any tool, so only export names that exist.
const unknownTool = '_other';
const childShutdownMs = 2000;

interface SessionOptions {
  agent: AgentKind;
  isTool: (name: string) => boolean;
  onFinish?: () => void;
}

export class SessionTelemetry {
  private readonly tools = new Map<string, Operation>();
  private readonly checks = new Set<Operation>();
  private run: Operation | undefined;
  private compact: Operation | undefined;
  private modelStartedAt: number | undefined;
  private lastModelOutcome: Outcome = 'success';
  private readonly recorder: Recorder;
  private readonly agent: AgentKind;
  private readonly isTool: (name: string) => boolean;
  private model: UsedModel | undefined;
  private entriesSeen = 0;
  private receivedToken = false;
  private closing = false;
  private readonly childRuns = new Set<Promise<void>>();
  private readonly onFinish: (() => void) | undefined;
  private finished = false;

  constructor(recorder: Recorder, { agent, isTool, onFinish }: SessionOptions) {
    this.recorder = recorder;
    this.agent = agent;
    this.isTool = isTool;
    this.onFinish = onFinish;
  }

  /** Sets the model that usage without its own model belongs to. */
  useModel(model: { provider: string; id: string } | undefined) {
    this.model = model && { provider: model.provider, model: model.id };
  }

  start(parent?: Operation) {
    this.run ??= this.recorder.start(
      { kind: 'run', agent: this.agent },
      parent,
    );
  }

  action(action: Action, result: ActionResult) {
    this.recorder.recordAction(action, result);
  }

  approval(
    subject: ApprovalSubject,
    result: ApprovalResult,
    decider: ApprovalDecider,
  ) {
    this.recorder.recordApproval(subject, result, decider);
  }

  restart() {
    this.recorder.recordRetry(this.agent);
  }

  /** Records cache warming, which Pi stores as entries without an event. */
  cacheWarming(entries: ReadonlyArray<SessionEntry>) {
    for (const entry of entries.slice(this.entriesSeen)) {
      if (entry.type === 'usage' && entry.kind === 'cache_warm') {
        this.recorder.recordUsage(
          this.agent,
          'cache_warm',
          { provider: entry.provider, model: entry.model },
          entry.usage,
        );
      }
    }
    this.entriesSeen = entries.length;
  }

  /** Leaves entries from before this session was loaded out of the export. */
  skipEntries(entries: ReadonlyArray<SessionEntry>) {
    this.entriesSeen = entries.length;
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
    // A child that ignores cancellation must not hold up the export.
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(this.childRuns),
      new Promise((resolve) => {
        timer = setTimeout(resolve, childShutdownMs);
      }),
    ]);
    clearTimeout(timer);
  }

  startCompaction() {
    this.compact?.finish('cancelled');
    this.compact = this.recorder.start(
      { kind: 'compaction', agent: this.agent },
      this.run,
    );
  }

  compaction(outcome: 'success' | 'error' | 'cancelled', usage?: Usage) {
    this.compact?.finish(outcome);
    this.compact = undefined;
    this.usage('compaction', usage);
  }

  child({ kind, tools, toolCallId, queuedAt }: ChildTelemetryOptions) {
    if (this.closing) {
      return undefined;
    }
    let settle!: () => void;
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    this.childRuns.add(done);
    const child = new SessionTelemetry(this.recorder, {
      agent: kind,
      isTool: (name) => tools.includes(name),
      onFinish: () => {
        this.childRuns.delete(done);
        settle();
      },
    });
    if (queuedAt !== undefined) {
      this.recorder.recordLatency('queue', kind, performance.now() - queuedAt);
    }
    // Memory drafts come from a command, not from the current run.
    child.start(
      kind === 'memory'
        ? undefined
        : (toolCallId && this.tools.get(toolCallId)) || this.run,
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
          (delta.type === 'text_delta' ||
            delta.type === 'thinking_delta' ||
            delta.type === 'toolcall_delta') &&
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
          this.usage('tool', message.usage);
          break;
        }
        if (this.modelStartedAt === undefined) {
          break;
        }
        if (message.role !== 'assistant') {
          // Pi handles the prompt inside the turn, and a routed subagent can
          // run there. The model request starts after it.
          this.modelStartedAt = performance.now();
          break;
        }
        const { provider, model, responseModel, stopReason, usage } = message;
        const outcome = modelOutcome(stopReason);
        const duration = message.durationMs;
        const startedAt =
          duration !== undefined && Number.isFinite(duration) && duration >= 0
            ? performance.now() - duration
            : this.modelStartedAt;
        const used = { provider, model, responseModel };
        this.recorder
          .start(
            { kind: 'model', agent: this.agent, ...used },
            this.run,
            startedAt,
          )
          .finish(outcome);
        this.recorder.recordUsage(this.agent, 'message', used, usage);
        this.model = { provider, model };
        this.lastModelOutcome = outcome;
        this.modelStartedAt = undefined;
        break;
      }
      case 'tool_execution_start':
        this.tools.set(
          event.toolCallId,
          this.recorder.start(
            this.tool(event.toolName),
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
            this.tool(event.toolName),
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
    if (entry) {
      this.action('branch_summary', 'success');
      this.usage('branch_summary', entry.usage);
    }
  }

  private tool(name: string) {
    return {
      kind: 'tool',
      agent: this.agent,
      tool: this.isTool(name) ? name : unknownTool,
    } as const;
  }

  private usage(source: UsageSource, usage: Usage | undefined) {
    if (usage) {
      this.recorder.recordUsage(this.agent, source, this.model, usage);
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
