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
    },
    'main',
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
    'unknown',
    'compaction',
    message.usage,
  );
  expect(recordAction).toHaveBeenCalledWith('compaction', 'success');
  const child = session.child('memory');
  child.observe({ type: 'turn_start' });
  child.observe({
    type: 'message_end',
    message: { ...message, stopReason: 'length' },
  });
  child.finish();
  expect(recordUsage).toHaveBeenLastCalledWith(
    'memory',
    'fixture',
    'test',
    message.usage,
  );
  expect(start.mock.results.at(-1)?.value?.finish).toHaveBeenCalledWith(
    'truncated',
  );
});
