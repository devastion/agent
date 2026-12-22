import { SessionManager } from '@earendil-works/pi-coding-agent';
import { expect, test } from 'vite-plus/test';
import { sessionRetries } from '@devastion/lib';
import { usageSummary } from '../extensions/usage.ts';

test('accounts for model, memory, child and compaction usage and finds slowest tools', () => {
  const manager = SessionManager.inMemory();
  const usage = {
    input: 5,
    output: 2,
    cacheRead: 3,
    cacheWrite: 1,
    totalTokens: 11,
    cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2 },
  };
  manager.appendUsage('memory', 'local', 'test', usage);
  manager.appendUsage('subagent', 'local', 'test', usage);
  manager.appendMessage({
    role: 'assistant',
    content: [],
    provider: 'local',
    model: 'requested',
    responseModel: 'served',
    timestamp: 0,
    api: 'openai-completions',
    stopReason: 'stop',
    usage: { ...usage, cost: { ...usage.cost, totalFromProvider: true } },
  });
  for (const durationMs of [500, 10]) {
    manager.appendMessage({
      role: 'toolResult',
      content: [],
      isError: false,
      toolCallId: String(durationMs),
      toolName: 'read',
      timestamp: 0,
      durationMs,
    });
  }
  manager.appendCompaction('summary', null, 10, undefined, false, usage);
  const report = usageSummary(manager.getEntries());
  expect(report.total).toEqual({
    input: 20,
    output: 8,
    cacheRead: 12,
    cacheWrite: 4,
    estimate: 6,
    provider: 2,
  });
  expect(report.slowest).toEqual([['read', 500]]);
  expect([...report.breakdown.keys()]).toEqual([
    'memory · local/test',
    'subagent · local/test',
    'main · local/served',
    'compaction',
  ]);
  sessionRetries(manager).child++;
  expect(sessionRetries(manager).child).toBe(1);
  expect(sessionRetries(SessionManager.inMemory()).child).toBe(0);
});
