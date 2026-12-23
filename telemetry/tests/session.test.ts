import type { Operation, Recorder } from '../src/recorder.ts';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { expect, test, vi } from 'vite-plus/test';
import { SessionTelemetry } from '../src/session.ts';

type Message = Extract<
  Extract<AgentSessionEvent, { type: 'message_end' }>['message'],
  { role: 'assistant' }
>;

test('keeps a recovered model error on the failed call and records each response once', () => {
  const context: Operation['context'] = {
    getValue: () => undefined,
    setValue: () => context,
    deleteValue: () => context,
  };
  const start = vi.fn<Recorder['start']>().mockImplementation(() => ({
    context,
    finish: vi.fn(),
  }));
  const recordUsage = vi.fn<Recorder['recordUsage']>();
  const recordLatency = vi.fn();
  const recordRetry = vi.fn();
  const recordAction = vi.fn();
  const session = new SessionTelemetry(
    {
      start,
      recordUsage,
      recordLatency,
      recordRetry,
      recordAction,
      recordApproval: vi.fn(),
    },
    { agent: 'main', isTool: () => true },
  );
  const message: Message = {
    role: 'assistant',
    content: [],
    api: 'openai-completions',
    provider: 'fixture',
    model: 'test',
    timestamp: 0,
    stopReason: 'error',
    errorMessage: 'private error text',
    usage: {
      input: 4,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 5,
      cost: {
        input: 0.1,
        output: 0.1,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0.2,
      },
    },
  };

  session.start();
  session.observe({ type: 'turn_start' });
  for (const delta of ['', 'first', 'second']) {
    session.observe({
      type: 'message_update',
      message,
      assistantMessageEvent: {
        type: 'text_delta',
        delta,
        contentIndex: 0,
        partial: message,
      },
    });
  }
  expect(recordLatency).toHaveBeenCalledExactlyOnceWith(
    'first_token',
    'main',
    expect.any(Number),
  );
  session.observe({ type: 'message_end', message });
  session.observe({ type: 'message_end', message });
  session.restart();
  session.start();
  session.observe({ type: 'turn_start' });
  session.observe({
    type: 'message_end',
    message: { ...message, stopReason: 'stop' },
  });
  session.finish();

  const [run, failed, retried] = start.mock.results;
  expect(start).toHaveBeenCalledTimes(3);
  expect(recordRetry).toHaveBeenCalledExactlyOnceWith('main');
  expect(recordUsage).toHaveBeenCalledTimes(2);
  expect(run?.value?.finish).toHaveBeenCalledWith('success');
  expect(failed?.value?.finish).toHaveBeenCalledWith('error');
  expect(retried?.value?.finish).toHaveBeenCalledWith('success');
  expect(JSON.stringify(start.mock.calls)).not.toContain('private error text');
  session.startCompaction();
  session.compaction('success', message.usage);
  expect(start.mock.results.at(-1)?.value?.finish).toHaveBeenCalledWith(
    'success',
  );
  expect(recordUsage).toHaveBeenLastCalledWith(
    'main',
    'compaction',
    { provider: 'fixture', model: 'test' },
    message.usage,
  );
  expect(recordAction).not.toHaveBeenCalled();
  const child = session.child({ kind: 'memory', tools: [] });
  child?.observe({ type: 'turn_start' });
  child?.observe({
    type: 'message_end',
    message: { ...message, stopReason: 'length' },
  });
  child?.finish();
  expect(recordUsage).toHaveBeenLastCalledWith(
    'memory',
    'message',
    { provider: 'fixture', model: 'test' },
    message.usage,
  );
  expect(start.mock.results.at(-1)?.value?.finish).toHaveBeenCalledWith(
    'truncated',
  );
});

test('waits for cancelled child telemetry before session shutdown completes', async () => {
  const context: Operation['context'] = {
    getValue: () => undefined,
    setValue: () => context,
    deleteValue: () => context,
  };
  const start = vi.fn<Recorder['start']>(() => ({
    context,
    finish: vi.fn(),
  }));
  const session = new SessionTelemetry(
    {
      start,
      recordUsage: vi.fn(),
      recordLatency: vi.fn(),
      recordRetry: vi.fn(),
      recordAction: vi.fn(),
      recordApproval: vi.fn(),
    },
    { agent: 'main', isTool: () => true },
  );
  session.start();
  const child = session.child({ kind: 'memory', tools: [] });
  let settled = false;
  const shutdown = session.shutdown().then(() => {
    settled = true;
  });
  await Promise.resolve();
  expect(settled).toBe(false);
  child?.finish('cancelled');
  await shutdown;
  expect(settled).toBe(true);
  expect(start.mock.results.at(-1)?.value?.finish).toHaveBeenCalledWith(
    'cancelled',
  );
});

test('closes late child operations at the shutdown deadline and rejects late checks', async () => {
  vi.useFakeTimers();
  try {
    const context: Operation['context'] = {
      getValue: () => undefined,
      setValue: () => context,
      deleteValue: () => context,
    };
    const start = vi.fn<Recorder['start']>(() => ({
      context,
      finish: vi.fn(),
    }));
    const session = new SessionTelemetry(
      {
        start,
        recordUsage: vi.fn(),
        recordLatency: vi.fn(),
        recordRetry: vi.fn(),
        recordAction: vi.fn(),
        recordApproval: vi.fn(),
      },
      { agent: 'main', isTool: () => true },
    );
    session.start();
    const child = session.child({ kind: 'subagent', role: 'scout', tools: [] });
    child?.start();
    const finishCheck = child?.startVerification(performance.now());
    const shutdown = session.shutdown();
    expect(session.startVerification(performance.now())).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2000);
    await shutdown;
    const before = session.timeline.snapshot();
    expect(before.running).toBe(0);
    expect(before.rows).toContainEqual(
      expect.objectContaining({
        label: 'subagent (scout): verification',
        status: 'cancelled',
      }),
    );
    child?.observe({ type: 'turn_start' });
    child?.finish('success');
    finishCheck?.('success');
    expect(session.timeline.snapshot()).toEqual(before);
  } finally {
    vi.useRealTimers();
  }
});

test('bounds child telemetry handles and drains admitted children at shutdown', async () => {
  vi.useFakeTimers();
  try {
    const session = new SessionTelemetry(undefined, {
      agent: 'main',
      isTool: () => true,
    });
    const children = Array.from({ length: 10_000 }, () =>
      session.child({ kind: 'subagent', role: 'scout', tools: [] }),
    );
    expect(children.filter((child) => child !== undefined)).toHaveLength(128);
    expect(session.timeline.snapshot()).toMatchObject({
      running: 128,
      dropped: 9872,
    });
    const shutdown = session.shutdown();
    await vi.advanceTimersByTimeAsync(2000);
    await shutdown;
    expect(session.timeline.snapshot().running).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test('recorder failures cannot orphan local operations or block child shutdown', async () => {
  const context: Operation['context'] = {
    getValue: () => undefined,
    setValue: () => context,
    deleteValue: () => context,
  };
  const finish = vi.fn<Operation['finish']>(() => {
    throw new Error('export failed');
  });
  const session = new SessionTelemetry(
    {
      start: vi.fn<Recorder['start']>(() => ({ context, finish })),
      recordUsage: vi.fn(),
      recordLatency: vi.fn(),
      recordRetry: vi.fn(),
      recordAction: vi.fn(),
      recordApproval: vi.fn(),
    },
    { agent: 'main', isTool: () => true },
  );
  session.start();
  const child = session.child({ kind: 'subagent', role: 'scout', tools: [] });
  child?.start();
  child?.observe({ type: 'turn_start' });
  expect(() => child?.finish('success')).not.toThrow();
  await expect(session.shutdown()).resolves.toBeUndefined();
  expect(session.timeline.snapshot().running).toBe(0);
  expect(finish).toHaveBeenCalled();
});

test('does not retain verification handles rejected by the active-row limit', async () => {
  const session = new SessionTelemetry(undefined, {
    agent: 'main',
    isTool: () => true,
  });
  const checks = Array.from({ length: 10_000 }, () =>
    session.startVerification(0),
  );
  expect(checks.filter((check) => check !== undefined)).toHaveLength(128);
  expect(session.timeline.snapshot()).toMatchObject({
    running: 128,
    dropped: 9872,
  });
  await session.shutdown();
  expect(session.timeline.snapshot().running).toBe(0);
});

test('suppresses dropped tool ends without losing fallback for unseen calls', () => {
  const session = new SessionTelemetry(undefined, {
    agent: 'main',
    isTool: () => true,
  });
  const checks = Array.from({ length: 128 }, () =>
    session.startVerification(0),
  );
  for (let index = 0; index < 129; index++) {
    session.observe({
      type: 'tool_execution_start',
      toolName: 'read',
      toolCallId: `overflow-${index}`,
      args: {},
    });
  }
  checks[0]?.('success');
  session.observe({
    type: 'tool_execution_end',
    toolName: 'read',
    toolCallId: 'unobserved',
    result: {},
    isError: false,
    durationMs: 50,
  });
  session.observe({
    type: 'tool_execution_end',
    toolName: 'read',
    toolCallId: 'overflow-128',
    result: {},
    isError: false,
    durationMs: 25,
  });
  const snapshot = session.timeline.snapshot();
  expect(snapshot).toMatchObject({ running: 127, dropped: 129 });
  expect(snapshot.rows.filter(({ label }) => label === 'read')).toEqual([
    { label: 'read', status: 'success', durationMs: 50 },
  ]);
});

test('bounds recorder-backed tool handles and finishes admitted spans once', () => {
  const context: Operation['context'] = {
    getValue: () => undefined,
    setValue: () => context,
    deleteValue: () => context,
  };
  const finish = vi.fn<Operation['finish']>();
  const start = vi.fn<Recorder['start']>(() => ({ context, finish }));
  const session = new SessionTelemetry(
    {
      start,
      recordUsage: vi.fn(),
      recordLatency: vi.fn(),
      recordRetry: vi.fn(),
      recordAction: vi.fn(),
      recordApproval: vi.fn(),
    },
    { agent: 'main', isTool: () => true },
  );
  for (let index = 0; index < 10_000; index++) {
    session.observe({
      type: 'tool_execution_start',
      toolName: 'read',
      toolCallId: `tool-${index}`,
      args: {},
    });
  }
  expect(start).toHaveBeenCalledTimes(128);
  expect(session.timeline.snapshot()).toMatchObject({
    running: 128,
    dropped: 9872,
  });
  session.finish('cancelled');
  expect(finish).toHaveBeenCalledTimes(128);
  expect(session.timeline.snapshot().running).toBe(0);
});

test('enforces the verification handle cap with and without a recorder', async () => {
  const context: Operation['context'] = {
    getValue: () => undefined,
    setValue: () => context,
    deleteValue: () => context,
  };
  const finish = vi.fn<Operation['finish']>();
  const start = vi.fn<Recorder['start']>(() => ({ context, finish }));
  const session = new SessionTelemetry(
    {
      start,
      recordUsage: vi.fn(),
      recordLatency: vi.fn(),
      recordRetry: vi.fn(),
      recordAction: vi.fn(),
      recordApproval: vi.fn(),
    },
    { agent: 'main', isTool: () => true },
  );
  const checks = Array.from({ length: 10_000 }, () =>
    session.startVerification(0),
  );
  expect(checks.filter((check) => check !== undefined)).toHaveLength(128);
  expect(start).toHaveBeenCalledTimes(128);
  expect(session.timeline.snapshot()).toMatchObject({
    running: 128,
    dropped: 9872,
  });
  await session.shutdown();
  expect(finish).toHaveBeenCalledTimes(128);
  expect(session.timeline.snapshot().running).toBe(0);
});

test('attributes routed responses and tool-result usage without exporting tool names', () => {
  const tokens = {
    input: 5,
    output: 2,
    cacheRead: 1,
    cacheWrite: 0,
    totalTokens: 8,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  const context: Operation['context'] = {
    getValue: () => undefined,
    setValue: () => context,
    deleteValue: () => context,
  };
  const start = vi.fn<Recorder['start']>(() => ({
    context,
    finish: vi.fn(),
  }));
  const recordUsage = vi.fn<Recorder['recordUsage']>();
  const session = new SessionTelemetry(
    {
      start,
      recordUsage,
      recordLatency: vi.fn(),
      recordRetry: vi.fn(),
      recordAction: vi.fn(),
      recordApproval: vi.fn(),
    },
    { agent: 'main', isTool: () => true },
  );
  session.start();
  session.observe({ type: 'turn_start' });
  session.observe({
    type: 'message_end',
    message: {
      role: 'assistant',
      content: [],
      api: 'openai-completions',
      provider: 'fixture',
      model: 'requested',
      responseModel: 'served',
      timestamp: 0,
      stopReason: 'stop',
      usage: tokens,
    },
  });
  session.observe({
    type: 'message_end',
    message: {
      role: 'toolResult',
      content: [],
      toolCallId: 'private-call-id',
      toolName: 'private-tool-name',
      timestamp: 0,
      isError: false,
      usage: tokens,
    },
  });
  session.branchSummary({
    type: 'branch_summary',
    id: 'private-entry-id',
    parentId: null,
    timestamp: new Date(0).toISOString(),
    fromId: 'private-parent-id',
    summary: 'private summary',
    usage: tokens,
  });

  expect(recordUsage.mock.calls).toEqual([
    [
      'main',
      'message',
      { provider: 'fixture', model: 'requested', responseModel: 'served' },
      tokens,
    ],
    ['main', 'tool', { provider: 'fixture', model: 'requested' }, tokens],
    [
      'main',
      'branch_summary',
      { provider: 'fixture', model: 'requested' },
      tokens,
    ],
  ]);
  expect(start).toHaveBeenLastCalledWith(
    {
      kind: 'model',
      agent: 'main',
      provider: 'fixture',
      model: 'requested',
      responseModel: 'served',
    },
    expect.anything(),
    expect.any(Number),
  );
  expect(JSON.stringify(recordUsage.mock.calls)).not.toContain('private');
});
