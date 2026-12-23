import { executeChild } from '@devastion/lib';
import {
  openTelemetry,
  recordApproval,
  sessionTimeline,
  startChildTelemetry,
  startVerification,
} from '@devastion/telemetry';
import type { Operation, Recorder } from '@devastion/telemetry';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from '@earendil-works/pi-coding-agent';
import { expect, test, vi } from 'vite-plus/test';
import { createOverlay, plain } from '../../lib/tests/ui/harness.ts';
import activityExtension from '../../extensions/activity.ts';
import runsExtension from '../../extensions/runs.ts';
import telemetry from '../../extensions/telemetry/index.ts';
import usage from '../../extensions/usage.ts';
import { runChild } from '../../extensions/subagents/child.ts';
import {
  subagentActivityFinished,
  subagentActivityStarted,
} from '../../lib/src/events.ts';

vi.mock(import('@devastion/telemetry'), { spy: true });
vi.mock(import('@devastion/lib'), { spy: true });

const tokens = {
  input: 12,
  output: 4,
  cacheRead: 2,
  cacheWrite: 1,
  totalTokens: 19,
  cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0, total: 1 },
};
function fixture() {
  const span: Operation['context'] = {
    getValue: () => undefined,
    setValue: () => span,
    deleteValue: () => span,
  };
  const start = vi.fn<Recorder['start']>(() => ({
    context: span,
    finish: vi.fn(),
  }));
  const recordAction = vi.fn();
  const recordLatency = vi.fn();
  const recordUsage = vi.fn();
  const recordRetry = vi.fn();
  const recordApproval = vi.fn();
  const close = vi.fn(async () => {});
  vi.mocked(openTelemetry).mockReturnValue({
    recorder: {
      start,
      recordAction,
      recordApproval,
      recordUsage,
      recordLatency,
      recordRetry,
    },
    close,
  });
  const sessionManager = SessionManager.inMemory();
  const notify = vi.fn();
  const controller = new AbortController();
  const contextFixture: object = {
    sessionManager,
    cwd: process.cwd(),
    signal: controller.signal,
    ui: { notify },
    mode: 'print',
    hasUI: false,
    getContextUsage: () => ({ tokens: 20, contextWindow: 128 }),
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Mock the session methods accessed by the extensions.
  const context = contextFixture as ExtensionCommandContext;
  type Command = Parameters<ExtensionAPI['registerCommand']>[1];
  const commands = new Map<string, Command>();
  const callbacks = new Map<
    string,
    Array<
      (
        event: object,
        ctx: ExtensionCommandContext,
      ) => void | Promise<void | object>
    >
  >();
  const eventHandlers = new Map<string, Array<(value: unknown) => void>>();
  const events = {
    on(channel: string, handler: (value: unknown) => void) {
      const handlers = eventHandlers.get(channel) ?? [];
      handlers.push(handler);
      eventHandlers.set(channel, handlers);
      return () =>
        eventHandlers.set(
          channel,
          handlers.filter((item) => item !== handler),
        );
    },
    emit(channel: string, value: unknown) {
      for (const handler of eventHandlers.get(channel) ?? []) {
        handler(value);
      }
    },
  };
  const api: object = {
    events,
    getAllTools: () => [{ name: 'read' }, { name: 'subagent' }],
    on(
      type: string,
      callback: (
        event: object,
        ctx: ExtensionCommandContext,
      ) => void | Promise<void | object>,
    ) {
      const hooks = callbacks.get(type) ?? [];
      hooks.push(callback);
      callbacks.set(type, hooks);
    },
    registerCommand(name: string, command: Command) {
      commands.set(name, command);
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Minimal Pi event and command harness.
  const pi = api as ExtensionAPI;
  telemetry(pi);
  usage(pi);
  runsExtension(pi);
  async function emit(type: string, fields: object = {}) {
    for (const callback of callbacks.get(type) ?? []) {
      const result: object | undefined | void = await callback(
        { type, ...fields },
        context,
      );
      if (result !== undefined) {
        return result;
      }
    }
    return undefined;
  }
  return {
    start,
    recordAction,
    recordUsage,
    recordLatency,
    recordRetry,
    recordApproval,
    close,
    commands,
    context,
    event: events.emit,
    sessionManager,
    notify,
    emit,
    controller,
    pi,
  };
}

test('shows local operations without an exporter and clears them on reload', async () => {
  const app = fixture();
  vi.mocked(openTelemetry).mockReturnValueOnce(undefined);
  Object.assign(app.context, { mode: 'rpc', hasUI: true });
  await app.emit('session_start');
  const timeline = sessionTimeline(app.context);
  expect(timeline).toBeDefined();
  await app.emit('turn_start');
  expect(timeline?.snapshot().rows).toContainEqual(
    expect.objectContaining({ label: 'model', status: 'running' }),
  );
  await app.emit('message_end', {
    message: {
      role: 'assistant',
      stopReason: 'stop',
      durationMs: 125,
      usage: tokens,
    },
  });
  await app.emit('tool_execution_start', {
    toolCallId: 'private-id',
    toolName: 'read',
  });
  const finish = startVerification(app.context, performance.now());
  await app.emit('session_before_compact');
  await app.emit('session_compact_failed', { aborted: true });
  finish?.('error');
  await app.emit('agent_settled', { aborted: true });
  const rows = timeline?.snapshot().rows ?? [];
  expect(rows).toContainEqual(
    expect.objectContaining({
      label: 'model',
      status: 'success',
      durationMs: 125,
    }),
  );
  expect(rows).toContainEqual(
    expect.objectContaining({ label: 'read', status: 'cancelled' }),
  );
  expect(rows).toContainEqual(
    expect.objectContaining({ label: 'verification', status: 'error' }),
  );
  expect(rows).toContainEqual(
    expect.objectContaining({ label: 'compaction', status: 'cancelled' }),
  );
  await app.commands.get('runs')?.handler('', app.context);
  expect(app.notify.mock.lastCall?.[0]).toContain('recent');
  expect(app.notify.mock.lastCall?.[0]).toContain('model · success · 125ms');
  expect(app.notify.mock.lastCall?.[0]).toContain('verification · error');
  expect(app.notify.mock.lastCall?.[0]).not.toContain('private-id');
  expect(JSON.stringify(rows)).not.toContain('private');
  expect(app.start).not.toHaveBeenCalled();
  await app.emit('session_shutdown');
  await app.emit('session_start');
  expect(sessionTimeline(app.context)?.snapshot().rows).toEqual([]);
  await app.emit('session_shutdown');
});

test('shows parallel child lifetimes in Activity and /runs without exporting roles', async () => {
  const app = fixture();
  activityExtension(app.pi);
  const activity = createOverlay(24);
  Object.assign(app.context, { mode: 'tui', hasUI: true });
  Object.assign(app.context.ui, { custom: activity.custom });
  await app.emit('session_start');
  app.event(subagentActivityStarted, { id: 'one', name: 'scout' });
  app.event(subagentActivityStarted, { id: 'two', name: 'reviewer' });
  await vi.waitFor(() => expect(activity.view).toBeDefined());
  const hud = () => plain(activity.view?.render(42) ?? []).join('\n');
  expect(hud()).toContain('scout');
  expect(hud()).toContain('reviewer');
  app.event(subagentActivityFinished, { id: 'one', outcome: 'error' });
  expect(hud()).toContain('scout');
  expect(hud()).toContain('reviewer');
  const first = startChildTelemetry(app.context, {
    kind: 'subagent',
    role: 'scout',
    tools: [],
  });
  const second = startChildTelemetry(app.context, {
    kind: 'subagent',
    role: 'reviewer',
    tools: [],
  });
  first?.finish('error');
  const viewer = createOverlay(24);
  Object.assign(app.context.ui, { custom: viewer.custom });
  const closed = app.commands.get('runs')?.handler('', app.context);
  await vi.waitFor(() => expect(viewer.view).toBeDefined());
  const runs = () => plain(viewer.view?.render(80) ?? []).join('\n');
  expect(runs()).toMatch(/scout\): run .*error/u);
  expect(runs()).toMatch(/reviewer\): run .*running/u);
  second?.finish('truncated');
  expect(runs()).toMatch(/reviewer\): run .*truncated/u);
  viewer.view?.handleInput?.('\u001b');
  await closed;
  expect(viewer.view).toBeUndefined();
  expect(JSON.stringify(app.start.mock.calls)).not.toContain('scout');
  await app.emit('session_shutdown');
  expect(activity.view).toBeUndefined();
});

test('expires failed subagent activity rows after a short linger', async () => {
  vi.useFakeTimers();
  try {
    const app = fixture();
    activityExtension(app.pi);
    const activity = createOverlay(24);
    Object.assign(app.context, { mode: 'tui', hasUI: true });
    Object.assign(app.context.ui, { custom: activity.custom });
    await app.emit('session_start');
    await Promise.resolve();
    app.event(subagentActivityStarted, { id: 'one', name: 'scout' });
    app.event(subagentActivityFinished, { id: 'one', outcome: 'error' });
    const hud = () => plain(activity.view?.render(42) ?? []).join('\n');
    expect(hud()).toContain('scout');
    await vi.advanceTimersByTimeAsync(1000);
    expect(hud()).toContain('scout');
    const redraws = activity.redraws;
    await vi.advanceTimersByTimeAsync(1000);
    expect(activity.redraws).toBeGreaterThan(redraws);
    expect(vi.getTimerCount()).toBe(0);
    expect(hud()).not.toContain('scout');
    await app.emit('session_shutdown');
  } finally {
    vi.useRealTimers();
  }
});

test('bounds Activity rows and ignores subagent events outside the TUI', async () => {
  vi.useFakeTimers();
  try {
    const app = fixture();
    activityExtension(app.pi);
    const activity = createOverlay(24);
    Object.assign(app.context, { mode: 'tui', hasUI: true });
    Object.assign(app.context.ui, { custom: activity.custom });
    await app.emit('session_start');
    await Promise.resolve();
    for (let index = 0; index < 10_000; index++) {
      app.event(subagentActivityStarted, {
        id: `job-${index}`,
        name: `job ${index}`,
      });
    }
    expect(plain(activity.view?.render(42) ?? []).join('\n')).toContain(
      '+124 more',
    );
    await app.emit('session_shutdown');
    expect(vi.getTimerCount()).toBe(0);

    Object.assign(app.context, { mode: 'rpc', hasUI: true });
    await app.emit('session_start');
    app.event(subagentActivityStarted, { id: 'outside', name: 'outside' });
    expect(vi.getTimerCount()).toBe(0);
    await app.emit('session_shutdown');
  } finally {
    vi.useRealTimers();
  }
});

test('emits bounded subagent activity lifecycle without changing its result', async () => {
  const app = fixture();
  const started = vi.fn();
  const finished = vi.fn();
  app.pi.events.on(subagentActivityStarted, started);
  app.pi.events.on(subagentActivityFinished, finished);
  await app.emit('session_start');
  vi.mocked(executeChild).mockResolvedValueOnce({
    text: 'done',
    outcome: 'success',
    usage: [],
    durationMs: 12,
  });
  await expect(
    runChild({
      pi: app.pi,
      context: app.context,
      role: { name: 'scout', tools: [], prompt: '', model: undefined },
      task: 'inspect',
      kind: 'subagent',
      signal: app.controller.signal,
    }),
  ).resolves.toMatchObject({ text: 'done', outcome: 'success' });
  expect(started).toHaveBeenCalledExactlyOnceWith({
    id: expect.any(String),
    name: 'scout',
  });
  expect(finished).toHaveBeenCalledExactlyOnceWith({
    id: started.mock.calls[0]?.[0].id,
    outcome: 'success',
  });
  await app.emit('session_shutdown');
});

test('closes open spans, flushes once and detaches the old session on shutdown', async () => {
  const app = fixture();
  await app.emit('session_start');
  await app.emit('agent_start');
  await app.emit('tool_execution_start', {
    toolName: 'subagent',
    toolCallId: 'first',
  });
  await app.emit('tool_execution_start', {
    toolName: 'read',
    toolCallId: 'nested',
    parentToolCallId: 'first',
  });
  const [run, tool, nested] = app.start.mock.results.map((result) =>
    result.type === 'return' ? result.value : undefined,
  );
  expect(app.start.mock.calls[2]?.[1]).toBe(tool);
  const child = startChildTelemetry(app.context, {
    kind: 'subagent',
    tools: [],
    toolCallId: 'first',
    queuedAt: performance.now(),
  });
  expect(app.start.mock.calls[3]?.[1]).toBe(tool);
  expect(app.recordLatency).toHaveBeenCalledWith(
    'queue',
    'subagent',
    expect.any(Number),
  );
  child?.observe({
    type: 'auto_retry_start',
    attempt: 1,
    maxAttempts: 3,
    delayMs: 100,
    errorMessage: 'private',
  });
  child?.observe({ type: 'compaction_start', reason: 'threshold' });
  child?.observe({
    type: 'compaction_end',
    reason: 'threshold',
    aborted: true,
    willRetry: false,
    result: undefined,
  });
  child?.finish('cancelled');
  expect(app.recordRetry).toHaveBeenCalledWith('subagent');
  await app.emit('tool_execution_end', {
    toolName: 'read',
    toolCallId: 'nested',
    isError: false,
    durationMs: 35,
  });
  expect(nested?.finish).toHaveBeenCalledExactlyOnceWith('success', 35);
  await app.emit('session_before_compact');
  recordApproval(app.context, 'network', 'denied', 'policy');
  expect(app.recordApproval).toHaveBeenCalledWith(
    'network',
    'denied',
    'policy',
  );
  const startedAt = performance.now();
  const finishCheck = startVerification(app.context, startedAt);
  expect(app.start).toHaveBeenLastCalledWith(
    { kind: 'verification', agent: 'main' },
    undefined,
    startedAt,
  );
  const check = app.start.mock.results.at(-1)?.value;
  app.close.mockImplementationOnce(async () => {
    expect(check?.finish).toHaveBeenCalledExactlyOnceWith('cancelled');
  });
  await app.emit('session_shutdown');
  finishCheck?.('error');
  await app.emit('session_shutdown');
  expect(check?.finish).toHaveBeenCalledExactlyOnceWith('cancelled');
  expect(startVerification(app.context, startedAt)).toBeUndefined();
  expect(tool?.finish).toHaveBeenCalledExactlyOnceWith('cancelled');
  expect(run?.finish).toHaveBeenCalledExactlyOnceWith('cancelled');
  expect(app.close).toHaveBeenCalledOnce();
  expect(
    startChildTelemetry(app.context, { kind: 'memory', tools: [] }),
  ).toBeUndefined();
});

test('records compaction, recovered requests and fallback tool durations and renders local usage', async () => {
  const app = fixture();
  await app.emit('session_start');
  await app.emit('agent_start');
  await app.emit('turn_start');
  await app.emit('message_update', {
    assistantMessageEvent: { type: 'text_delta', delta: 'abc' },
  });
  await app.emit('message_end', {
    message: {
      role: 'assistant',
      provider: 'fixture',
      model: 'test',
      stopReason: 'error',
      usage: tokens,
    },
  });
  await app.emit('agent_start');
  await app.emit('session_before_compact');
  await app.emit('session_compact', { compactionEntry: { usage: tokens } });
  await app.emit('session_before_compact');
  await app.emit('session_compact_failed', { aborted: false });
  expect(app.recordUsage).toHaveBeenCalledWith(
    'main',
    'compaction',
    { provider: 'fixture', model: 'test' },
    tokens,
  );
  await app.emit('tool_execution_end', {
    toolName: 'read',
    toolCallId: 'unobserved',
    isError: true,
    durationMs: 75,
  });
  expect(app.start.mock.results.at(-1)?.value?.finish).toHaveBeenCalledWith(
    'error',
    75,
  );
  await app.emit('agent_before_settle', { outcome: 'error' });
  await app.emit('agent_settled', { aborted: false });
  expect(
    app.start.mock.results[0]?.value?.finish,
  ).toHaveBeenCalledExactlyOnceWith('error');
  await app.emit('agent_start');
  await app.emit('agent_settled', { aborted: true });
  expect(app.start.mock.results.at(-1)?.value?.finish).toHaveBeenCalledWith(
    'cancelled',
  );
  app.sessionManager.appendUsage('memory', 'fixture', 'test', tokens);
  app.sessionManager.appendMessage({
    role: 'toolResult',
    content: [],
    toolName: 'read',
    toolCallId: 'call',
    timestamp: 0,
    isError: false,
    durationMs: 75,
  });
  const write = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation(() => true);
  await app.commands.get('usage')?.handler('', app.context);
  const report = write.mock.calls.map(([text]) => String(text)).join('');
  write.mockRestore();
  for (const text of [
    'Input 12',
    'Cache read 2',
    'Estimated $1.00000',
    'Context 20 / 128',
    '1 restarts after error',
    'memory · fixture/test',
    'read  75 ms',
  ]) {
    expect(report).toContain(text);
  }
  await app.emit('session_shutdown');
});

test.each(['truncated', 'deferred', 'cancelled', 'error'] as const)(
  'finishes a memory child as %s exactly once',
  async (outcome) => {
    const app = fixture();
    await app.emit('session_start');
    vi.mocked(executeChild).mockImplementationOnce(async (_, __, observe) => {
      observe({ type: 'turn_start' });
      if (outcome === 'cancelled') {
        app.controller.abort();
      }
      if (outcome === 'error' || outcome === 'cancelled') {
        throw new Error('incomplete');
      }
      return { text: 'partial', durationMs: 10, usage: [], outcome };
    });
    const result = runChild({
      pi: app.pi,
      context: app.context,
      role: { name: 'memory', tools: [], prompt: 'draft', model: undefined },
      task: 'draft',
      kind: 'memory',
      signal: app.controller.signal,
    });
    if (outcome === 'error' || outcome === 'cancelled') {
      await expect(result).rejects.toThrow('incomplete');
    } else {
      await expect(result).resolves.toMatchObject({ outcome });
    }
    expect(app.start).toHaveBeenCalledExactlyOnceWith(
      { kind: 'run', agent: 'memory' },
      undefined,
    );
    expect(
      app.start.mock.results[0]?.value?.finish,
    ).toHaveBeenCalledExactlyOnceWith(outcome);
    await app.emit('session_shutdown');
  },
);

test('records nested tool usage from child sessions exactly once', async () => {
  const app = fixture();
  await app.emit('session_start');
  vi.mocked(executeChild).mockImplementationOnce(async (_, __, observe) => {
    observe({
      type: 'message_end',
      message: {
        role: 'toolResult',
        content: [],
        toolCallId: 'private-tool-call',
        toolName: 'private-tool-name',
        timestamp: 0,
        isError: false,
        usage: tokens,
      },
    });
    return { text: 'done', outcome: 'success', usage: [], durationMs: 12 };
  });
  await runChild({
    pi: app.pi,
    context: app.context,
    role: { name: 'scout', tools: [], prompt: '', model: undefined },
    task: 'inspect',
    kind: 'subagent',
    signal: app.controller.signal,
  });
  expect(app.recordUsage).toHaveBeenCalledExactlyOnceWith(
    'subagent',
    'tool',
    undefined,
    tokens,
  );
  expect(JSON.stringify(app.recordUsage.mock.calls)).not.toContain('private');
  await app.emit('session_shutdown');
});

test('installs the writer restriction before the child checkpoint hook', async () => {
  const app = fixture();
  const checkpoint = vi.fn();
  vi.mocked(executeChild).mockImplementationOnce(async (_, factories) => {
    for (const factory of factories) {
      if (typeof factory === 'function') {
        await factory(app.pi);
      }
    }
    await expect(
      app.emit('tool_call', { toolName: 'edit', input: { path: 'cli.ts' } }),
    ).resolves.toMatchObject({ block: true });
    expect(checkpoint).not.toHaveBeenCalled();
    await app.emit('tool_call', {
      toolName: 'write',
      input: { path: 'tests/example.test.ts' },
    });
    await app.emit('tool_call', {
      toolName: 'read',
      input: { path: 'cli.ts' },
    });
    expect(checkpoint).toHaveBeenCalledTimes(2);
    return { text: 'done', outcome: 'success', usage: [], durationMs: 12 };
  });
  const result = await runChild({
    pi: app.pi,
    context: app.context,
    role: {
      name: 'tester',
      tools: ['read', 'edit', 'write'],
      prompt: 'tests',
      model: undefined,
    },
    kind: 'subagent',
    task: 'add tests',
    signal: app.controller.signal,
    extensions: [
      (pi) => {
        pi.on('tool_call', checkpoint);
      },
    ],
  });
  expect(result.text).toBe('done');
});
