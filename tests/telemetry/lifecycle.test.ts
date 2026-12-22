import { executeChild } from '@devastion/lib';
import {
  openTelemetry,
  recordApproval,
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
import telemetry from '../../extensions/telemetry/index.ts';
import usage from '../../extensions/usage.ts';
import { runChild } from '../../extensions/subagents/child.ts';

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
  const api: object = {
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
    sessionManager,
    notify,
    emit,
    controller,
    pi,
  };
}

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
      name: 'test-writer',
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
