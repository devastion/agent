import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { isRecord } from '@devastion/lib';
import { expect, test } from 'vite-plus/test';
import {
  childPrompt,
  contextMarker,
  localAgent,
  prompt,
  providerKey,
  reply,
  toolCallId,
} from '../harness/agent-cli.ts';
import { decodeTokenTotals, decodeSpans } from './otlp.ts';

test.each([false, true])(
  'runs without exporting when telemetry is disabled (configured endpoint: %s)',
  { concurrent: true, timeout: 30_000 },
  async (configured) => {
    await using agent = await localAgent();
    const result = await agent.run(
      [],
      configured
        ? {
            OTEL_SDK_DISABLED: 'true',
            OTEL_EXPORTER_OTLP_ENDPOINT: agent.endpoint,
          }
        : {},
    );
    expect(result.stdout.trim()).toBe(reply);
    expect(agent.childRequests).toHaveLength(1);
    expect(agent.exports).toEqual([]);
  },
);

test(
  'exports related spans and token totals on CLI shutdown',
  { concurrent: true, timeout: 30_000 },
  async () => {
    await using agent = await localAgent();
    const result = await agent.run([], {
      OTEL_EXPORTER_OTLP_ENDPOINT: `${agent.endpoint}/otel`,
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `${agent.endpoint}/override`,
      OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer%20test',
    });
    expect(result.stdout.trim()).toBe(reply);
    expect(agent.childRequests).toHaveLength(1);
    expect(agent.exports.map(({ path }) => path).sort()).toEqual([
      '/otel/v1/metrics',
      '/override',
    ]);
    const traces = agent.exports.find(({ path }) => path === '/override');
    const metrics = agent.exports.find(
      ({ path }) => path === '/otel/v1/metrics',
    );
    if (!traces || !metrics) {
      throw new Error('Expected trace and metric exports');
    }
    for (const { body, auth, contentType } of agent.exports) {
      expect(auth).toBe('Bearer test');
      expect(contentType).toBe('application/x-protobuf');
      for (const secret of [
        prompt,
        reply,
        childPrompt,
        contextMarker,
        toolCallId,
        agent.cwd,
        providerKey,
        'Bearer test',
      ]) {
        expect(body.includes(secret)).toBe(false);
      }
    }

    const spans = decodeSpans(traces.body);
    expect(spans).toHaveLength(6);
    const getSpan = (name: string, agentKind: string) => {
      const span = spans.find(
        (candidate) =>
          candidate.name === name &&
          candidate.attributes.get('agent.kind') === agentKind,
      );
      if (!span?.spanId) {
        throw new Error(`Missing span ${name} for ${agentKind}`);
      }
      return span;
    };
    const mainRun = getSpan('agent.run', 'main');
    const tool = getSpan('agent.tool', 'main');
    const childRun = getSpan('agent.run', 'subagent');
    const childModel = getSpan('agent.model', 'subagent');
    expect(mainRun.traceId).toHaveLength(32);
    expect(mainRun.parentSpanId).toBeUndefined();
    expect(spans.every(({ traceId }) => traceId === mainRun.traceId)).toBe(
      true,
    );
    expect(tool.parentSpanId).toBe(mainRun.spanId);
    expect(Object.fromEntries(tool.attributes)).toEqual({
      'agent.kind': 'main',
      'agent.operation': 'tool',
      'agent.outcome': 'success',
      'gen_ai.tool.name': 'subagent',
    });
    expect(childRun.parentSpanId).toBe(tool.spanId);
    expect(childModel.parentSpanId).toBe(childRun.spanId);
    expect(Object.fromEntries(childModel.attributes)).toEqual({
      'agent.kind': 'subagent',
      'agent.operation': 'model',
      'agent.outcome': 'success',
      'gen_ai.provider.name': 'fixture',
      'gen_ai.request.model': 'fixture-model',
    });
    expect(
      spans.filter(
        (span) =>
          span.name === 'agent.model' && span.parentSpanId === mainRun.spanId,
      ),
    ).toHaveLength(2);

    const points = decodeTokenTotals(metrics.body);
    expect(points).toHaveLength(4);
    expect(
      Object.fromEntries(
        points.map(({ attributes, value }) => [
          `${attributes.get('agent.kind')}/${attributes.get('agent.token.type')}`,
          value,
        ]),
      ),
    ).toEqual({
      'main/input': 8,
      'main/output': 4,
      'subagent/input': 4,
      'subagent/output': 2,
    });
  },
);

test(
  'skips telemetry export when the bundled extension is disabled',
  { concurrent: true, timeout: 30_000 },
  async () => {
    await using agent = await localAgent();
    const result = await agent.run([], {
      AGENT_BUNDLED_EXTENSIONS: JSON.stringify({
        telemetry: { enable: false },
      }),
      OTEL_EXPORTER_OTLP_ENDPOINT: agent.endpoint,
    });
    expect(result.stdout.trim()).toBe(reply);
    expect(agent.childRequests).toHaveLength(1);
    expect(agent.exports).toEqual([]);
  },
);

test(
  'collector failures leave the CLI result intact',
  { concurrent: true, timeout: 30_000 },
  async () => {
    await using agent = await localAgent();
    const baseline = await agent.run();
    const failed = await agent.run([], {
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `${agent.endpoint}/unavailable`,
      OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${agent.endpoint}/unavailable`,
      OTEL_EXPORTER_OTLP_TIMEOUT: '200',
    });
    expect(agent.exports.length).toBeGreaterThanOrEqual(2);
    expect(agent.exports.every(({ path }) => path === '/unavailable')).toBe(
      true,
    );
    expect(failed).toEqual(baseline);
    expect(failed.stdout.trim()).toBe(reply);
  },
);

test.each([true, false])(
  'includes child usage exactly once in parent RPC stats (OTLP %s)',
  { concurrent: true, timeout: 30_000 },
  async (enabled) => {
    await using agent = await localAgent();
    const rpc = agent.rpc(
      enabled ? { OTEL_EXPORTER_OTLP_ENDPOINT: agent.endpoint } : {},
    );
    const done = once(rpc, 'close', { signal: AbortSignal.timeout(14_000) });
    const lines = createInterface({ input: rpc.stdout });
    let stats: unknown;
    lines.on('line', (line) => {
      const event: unknown = JSON.parse(line);
      if (!isRecord(event)) {
        return;
      }
      if (event['type'] === 'agent_settled') {
        rpc.stdin.write('{"type":"get_session_stats"}\n');
      }
      if (event['command'] === 'get_session_stats') {
        stats = event['data'];
        rpc.stdin.end();
      }
    });
    try {
      rpc.stdin.write(
        JSON.stringify({ type: 'prompt', message: prompt }) + '\n',
      );
      await done;
      expect(stats).toMatchObject({
        tokens: { input: 12, output: 6, total: 18 },
      });
      if (enabled) {
        const metric = agent.exports.find((item) =>
          item.path.endsWith('/metrics'),
        );
        if (!metric) {
          throw new Error('Missing metrics');
        }
        const points = decodeTokenTotals(metric.body);
        expect(points.reduce((sum, item) => sum + item.value, 0)).toBe(18);
      } else {
        expect(agent.exports).toEqual([]);
      }
    } finally {
      lines.close();
      rpc.kill();
    }
  },
);
