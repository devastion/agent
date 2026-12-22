import type { Operation, Recorder } from '@devastion/telemetry';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { expect, test, vi } from 'vite-plus/test';
import { SessionTelemetry } from '../../extensions/telemetry/session.ts';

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
