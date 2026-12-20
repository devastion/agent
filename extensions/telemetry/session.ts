import type { Operation, Outcome, Recorder } from '@devastion/telemetry';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';

type ObservedEvent = Extract<
  AgentSessionEvent,
  {
    type:
      | 'turn_start'
      | 'message_end'
      | 'tool_execution_start'
      | 'tool_execution_end';
  }
>;

export class SessionTelemetry {
  private readonly tools = new Map<string, Operation>();
  private run: Operation | undefined;
  private modelStartedAt: number | undefined;
  private lastModelOutcome: Outcome = 'success';
  private readonly recorder: Recorder;
  private readonly agent: 'main' | 'subagent';

  constructor(recorder: Recorder, agent: 'main' | 'subagent') {
    this.recorder = recorder;
    this.agent = agent;
  }

  start(parent?: Operation) {
    this.run ??= this.recorder.start(
      { kind: 'run', agent: this.agent },
      parent,
    );
  }

  child(toolCallId: string) {
    const child = new SessionTelemetry(this.recorder, 'subagent');
    child.start(this.tools.get(toolCallId) ?? this.run);
    return child;
  }

  observe(event: ObservedEvent, cancelled = false) {
    switch (event.type) {
      case 'turn_start':
        this.modelStartedAt = performance.now();
        break;
      case 'message_end': {
        const { message } = event;
        if (message.role !== 'assistant' || this.modelStartedAt === undefined) {
          break;
        }
        const { provider, model, stopReason, usage } = message;
        const outcome = modelOutcome(stopReason);
        this.recorder
          .start(
            {
              kind: 'model',
              agent: this.agent,
              provider,
              model,
            },
            this.run,
            this.modelStartedAt,
          )
          .finish(outcome);
        this.recorder.recordUsage(this.agent, provider, model, usage);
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
    }
  }

  finish(outcome = this.lastModelOutcome) {
    for (const tool of this.tools.values()) {
      tool.finish('cancelled');
    }
    this.tools.clear();
    this.run?.finish(outcome);
    this.run = undefined;
    this.modelStartedAt = undefined;
    this.lastModelOutcome = 'success';
  }
}

function modelOutcome(reason: string): Outcome {
  switch (reason) {
    case 'error':
      return 'error';
    case 'aborted':
      return 'cancelled';
    case 'length':
      return 'truncated';
    case 'deferred':
      return 'deferred';
    default:
      return 'success';
  }
}
