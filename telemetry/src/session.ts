import { modelOutcome } from '@devastion/lib';
import { RunTimeline } from './timeline.ts';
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

function attempt<Result>(record: () => Result): Result | undefined {
  try {
    return record();
  } catch {
    return undefined;
  }
}

export interface ChildTelemetryOptions {
  kind: ChildKind;
  /** Local activity label only; never exported. */
  role?: string;
  /** Names of the tools the child can call. */
  tools: ReadonlyArray<string>;
  toolCallId?: string | undefined;
  queuedAt?: number | undefined;
}

// A model can name any tool, so only export names that exist.
const unknownTool = '_other';
const childShutdownMs = 2000;
const maxChecks = 128;
const maxChildren = 128;
const maxTools = 128;
const maxUntrackedTools = 256;

interface SessionOptions {
  agent: AgentKind;
  isTool: (name: string) => boolean;
  onFinish?: (outcome: Outcome) => void;
  timeline?: RunTimeline;
  role?: string | undefined;
}

type Activity = Pick<Operation, 'finish'> & {
  span: Operation | undefined;
  tracked: boolean;
};

export class SessionTelemetry {
  readonly timeline: RunTimeline;
  private readonly tools = new Map<string, Activity>();
  private readonly untrackedTools = new Set<string>();
  private suppressUnknownToolEnds = false;
  private readonly checks = new Set<Activity>();
  private run: Activity | undefined;
  private compact: Activity | undefined;
  private request: ReturnType<RunTimeline['start']> | undefined;
  private lastModelOutcome: Outcome = 'success';
  private readonly recorder: Recorder | undefined;
  private readonly agent: AgentKind;
  private readonly role: string | undefined;
  private readonly isTool: (name: string) => boolean;
  private model: UsedModel | undefined;
  private entriesSeen = 0;
  private receivedToken = false;
  private closing = false;
  private readonly childRuns = new Map<Promise<void>, () => void>();
  private readonly onFinish: SessionOptions['onFinish'];
  private finished = false;

  constructor(
    recorder: Recorder | undefined,
    { agent, isTool, onFinish, timeline, role }: SessionOptions,
  ) {
    this.timeline = timeline ?? new RunTimeline();
    this.recorder = recorder;
    this.agent = agent;
    this.role = role;
    this.isTool = isTool;
    this.onFinish = onFinish;
  }

  /** Sets the model that usage without its own model belongs to. */
  useModel(model: { provider: string; id: string } | undefined) {
    this.model = model && { provider: model.provider, model: model.id };
  }

  start(parent?: Operation) {
    if (this.closing || this.finished) {
      return;
    }
    this.run ??= this.activity({ kind: 'run', agent: this.agent }, parent);
  }

  action(action: Action, result: ActionResult) {
    attempt(() => this.recorder?.recordAction(action, result));
  }

  approval(
    subject: ApprovalSubject,
    result: ApprovalResult,
    decider: ApprovalDecider,
  ) {
    attempt(() => this.recorder?.recordApproval(subject, result, decider));
  }

  restart() {
    attempt(() => this.recorder?.recordRetry(this.agent));
  }

  /** Records cache warming, which Pi stores as entries without an event. */
  cacheWarming(entries: ReadonlyArray<SessionEntry>) {
    if (!this.recorder) {
      return;
    }
    for (const entry of entries.slice(this.entriesSeen)) {
      if (entry.type === 'usage' && entry.kind === 'cache_warm') {
        attempt(() =>
          this.recorder?.recordUsage(
            this.agent,
            'cache_warm',
            { provider: entry.provider, model: entry.model },
            entry.usage,
          ),
        );
      }
    }
    this.entriesSeen = entries.length;
  }

  /** Leaves entries from before this session was loaded out of the export. */
  skipEntries(entries: ReadonlyArray<SessionEntry>) {
    this.entriesSeen = entries.length;
  }

  private label(name: string) {
    return this.agent === 'main'
      ? name
      : `${this.agent}${this.role ? ` (${this.role})` : ''}: ${name}`;
  }

  private rememberUntrackedTool(id: string) {
    if (this.untrackedTools.has(id)) {
      return;
    }
    if (this.untrackedTools.size < maxUntrackedTools) {
      this.untrackedTools.add(id);
    } else {
      // Without more ID slots, unknown ends could match rejected starts.
      this.suppressUnknownToolEnds = true;
    }
  }

  private activity(...args: Parameters<Recorder['start']>): Activity {
    const [details, , startedAt] = args;
    const name = details.kind === 'tool' ? details.tool : details.kind;
    const span = attempt(() => this.recorder?.start(...args));
    const local = this.timeline.start(this.label(name), startedAt);
    return {
      span,
      tracked: local.tracked,
      finish(outcome, durationMs) {
        local.finish(outcome, durationMs);
        attempt(() => {
          if (durationMs === undefined) {
            span?.finish(outcome);
          } else {
            span?.finish(outcome, durationMs);
          }
        });
      },
    };
  }

  startVerification(startedAt: number) {
    if (this.closing || this.finished) {
      return undefined;
    }
    if (this.checks.size >= maxChecks) {
      this.timeline.discard();
      return undefined;
    }
    const check = this.activity(
      { kind: 'verification', agent: this.agent },
      undefined,
      startedAt,
    );
    if (!check.tracked && !check.span) {
      return undefined;
    }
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
      Promise.all(this.childRuns.keys()),
      new Promise((resolve) => {
        timer = setTimeout(resolve, childShutdownMs);
      }),
    ]);
    clearTimeout(timer);
    for (const cancel of this.childRuns.values()) {
      cancel();
    }
    await Promise.all(this.childRuns.keys());
  }

  startCompaction() {
    if (this.closing || this.finished) {
      return;
    }
    this.compact?.finish('cancelled');
    this.compact = this.activity(
      { kind: 'compaction', agent: this.agent },
      this.run?.span,
    );
  }

  compaction(outcome: 'success' | 'error' | 'cancelled', usage?: Usage) {
    if (!this.compact && (this.closing || this.finished)) {
      return;
    }
    this.compact?.finish(outcome);
    this.compact = undefined;
    this.usage('compaction', usage);
  }

  child({ kind, role, tools, toolCallId, queuedAt }: ChildTelemetryOptions) {
    if (this.closing || this.finished) {
      return undefined;
    }
    if (this.childRuns.size >= maxChildren) {
      this.timeline.discard();
      return undefined;
    }
    let settle!: () => void;
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const child = new SessionTelemetry(this.recorder, {
      agent: kind,
      timeline: this.timeline,
      role,
      isTool: (name) => tools.includes(name),
      onFinish: () => {
        this.childRuns.delete(done);
        settle();
      },
    });
    this.childRuns.set(done, () => child.finish('cancelled'));
    if (queuedAt !== undefined) {
      attempt(() =>
        this.recorder?.recordLatency(
          'queue',
          kind,
          performance.now() - queuedAt,
        ),
      );
    }
    // Memory drafts come from a command, not from the current run.
    child.start(
      kind === 'memory'
        ? undefined
        : (toolCallId && this.tools.get(toolCallId)?.span) || this.run?.span,
    );
    return child;
  }

  observe(event: AgentSessionEvent, cancelled = false) {
    if (this.closing || this.finished) {
      return;
    }
    switch (event.type) {
      case 'turn_start':
        this.request?.finish('cancelled');
        this.request = this.timeline.start(this.label('model'));
        this.receivedToken = false;
        break;
      case 'message_update': {
        const delta = event.assistantMessageEvent;
        const request = this.request;
        if (
          !this.receivedToken &&
          request &&
          (delta.type === 'text_delta' ||
            delta.type === 'thinking_delta' ||
            delta.type === 'toolcall_delta') &&
          delta.delta
        ) {
          this.receivedToken = true;
          attempt(() =>
            this.recorder?.recordLatency(
              'first_token',
              this.agent,
              performance.now() - request.started,
            ),
          );
        }
        break;
      }
      case 'auto_retry_start':
        this.restart();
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
        if (!this.request) {
          break;
        }
        if (message.role !== 'assistant') {
          // Pi handles the prompt inside the turn, and a routed subagent can
          // run there. The model request starts after it.
          this.request.restart();
          break;
        }
        const { provider, model, responseModel, stopReason, usage } = message;
        const outcome = modelOutcome(stopReason);
        const ms = message.durationMs;
        const duration =
          ms !== undefined && Number.isFinite(ms) && ms >= 0 ? ms : undefined;
        const startedAt =
          duration === undefined
            ? this.request.started
            : performance.now() - duration;
        this.request.finish(outcome, duration);
        this.request = undefined;
        const used = { provider, model, responseModel };
        attempt(() =>
          this.recorder
            ?.start(
              { kind: 'model', agent: this.agent, ...used },
              this.run?.span,
              startedAt,
            )
            .finish(outcome),
        );
        attempt(() =>
          this.recorder?.recordUsage(this.agent, 'message', used, usage),
        );
        this.model = { provider, model };
        this.lastModelOutcome = outcome;
        break;
      }
      case 'tool_execution_start': {
        this.tools.get(event.toolCallId)?.finish('cancelled');
        this.tools.delete(event.toolCallId);
        if (this.tools.size >= maxTools) {
          this.timeline.discard();
          this.rememberUntrackedTool(event.toolCallId);
          break;
        }
        const tool = this.activity(
          this.tool(event.toolName),
          (event.parentToolCallId &&
            this.tools.get(event.parentToolCallId)?.span) ||
            this.run?.span,
        );
        if (tool.tracked || tool.span) {
          this.tools.set(event.toolCallId, tool);
        } else {
          this.rememberUntrackedTool(event.toolCallId);
        }
        break;
      }
      case 'tool_execution_end': {
        const tracked = this.tools.get(event.toolCallId);
        this.tools.delete(event.toolCallId);
        if (tracked) {
          tracked.finish(
            event.isError ? (cancelled ? 'cancelled' : 'error') : 'success',
            event.durationMs,
          );
          break;
        }
        if (this.untrackedTools.delete(event.toolCallId)) {
          break;
        }
        if (this.suppressUnknownToolEnds) {
          break;
        }
        const tool = this.activity(
          this.tool(event.toolName),
          this.run?.span,
          event.durationMs === undefined
            ? undefined
            : performance.now() - event.durationMs,
        );
        tool.finish(
          event.isError ? (cancelled ? 'cancelled' : 'error') : 'success',
          event.durationMs,
        );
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
      attempt(() =>
        this.recorder?.recordUsage(this.agent, source, this.model, usage),
      );
    }
  }

  finish(outcome = this.lastModelOutcome) {
    if (this.finished) {
      return;
    }
    if (this.onFinish) {
      for (const check of this.checks) {
        check.finish('cancelled');
      }
      this.checks.clear();
      for (const cancel of this.childRuns.values()) {
        cancel();
      }
    }
    for (const tool of this.tools.values()) {
      tool.finish('cancelled');
    }
    this.tools.clear();
    // A settled run cannot still own tool completions; reset bounded tombstones.
    this.untrackedTools.clear();
    this.suppressUnknownToolEnds = false;
    if (this.compact) {
      this.compaction('cancelled');
    }
    this.run?.finish(outcome);
    this.run = undefined;
    this.request?.finish(outcome === 'error' ? 'error' : 'cancelled');
    this.request = undefined;
    this.lastModelOutcome = 'success';
    if (this.onFinish) {
      this.finished = true;
      this.onFinish(outcome);
    }
  }
}
