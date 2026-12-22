import { SpanStatusCode } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { expect, test } from 'vite-plus/test';
import { createRecorder } from '../src/recorder.ts';

test('exports related spans and counts completed operations and model usage', async () => {
  const spans = new InMemorySpanExporter();
  const tracer = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: spans })],
  });
  const metrics = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const meter = new MeterProvider({
    readers: [new PeriodicExportingMetricReader({ exporter: metrics })],
  });
  try {
    const recorder = createRecorder(
      tracer.getTracer('test'),
      meter.getMeter('test'),
    );
    const used = { provider: 'fixture', model: 'test' };
    const run = recorder.start({ kind: 'run', agent: 'main' });
    const tool = recorder.start(
      { kind: 'tool', agent: 'main', tool: 'subagent' },
      run,
    );
    const children = [
      recorder.start({ kind: 'run', agent: 'subagent' }, tool),
      recorder.start({ kind: 'run', agent: 'subagent' }, tool),
    ];
    const model = recorder.start(
      {
        kind: 'model',
        agent: 'subagent',
        provider: 'fixture',
        model: 'test',
      },
      children[0],
    );
    model.finish('error');
    model.finish('success');
    recorder.recordUsage('main', 'message', used, {
      input: 7,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cost: { total: 0.07 },
    });
    recorder.recordUsage('subagent', 'message', used, {
      input: 5,
      output: 3,
      cacheRead: 2,
      cacheWrite: 1,
      cost: { total: 0.1 },
    });
    recorder.recordUsage('subagent', 'message', used, {
      input: 2,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      cost: { total: 0.2, totalFromProvider: true },
    });
    children[0]?.finish('error');
    children[1]?.finish('cancelled');
    tool.finish('success', 125);
    run.finish('success');
    const verification = recorder.start({
      kind: 'verification',
      agent: 'main',
    });
    verification.finish('error', 240);
    await Promise.all([tracer.forceFlush(), meter.forceFlush()]);

    const exportedSpans = spans.getFinishedSpans();
    const verificationSpan = exportedSpans.find(
      (span) => span.name === 'agent.verification',
    );
    const verificationAttributes = {
      'agent.kind': 'main',
      'agent.operation': 'verification',
      'agent.outcome': 'error',
      'error.type': 'verification_error',
    };
    expect(verificationSpan?.attributes).toEqual(verificationAttributes);
    expect(verificationSpan?.parentSpanContext).toBeUndefined();
    const parentTool = exportedSpans.find((span) => span.name === 'agent.tool');
    expect(parentTool).toBeDefined();
    const childSpans = exportedSpans.filter(
      (span) => span.attributes['agent.kind'] === 'subagent',
    );
    expect(childSpans.map((span) => span.attributes['agent.outcome'])).toEqual([
      'error',
      'error',
      'cancelled',
    ]);
    expect(childSpans[0]?.status.code).toBe(SpanStatusCode.ERROR);
    expect(childSpans[2]?.status.code).toBe(SpanStatusCode.UNSET);
    expect(childSpans[0]?.parentSpanContext?.spanId).toBe(
      childSpans[1]?.spanContext().spanId,
    );
    for (const child of childSpans.slice(1)) {
      expect(child.parentSpanContext).toEqual(parentTool?.spanContext());
    }

    const exported = metrics
      .getMetrics()
      .flatMap((resource) =>
        resource.scopeMetrics.flatMap((scope) => scope.metrics),
      );
    const points = (name: string) =>
      exported.find((metric) => metric.descriptor.name === name)?.dataPoints;
    expect(
      points('agent.model.tokens')?.map(({ attributes, value }) => [
        attributes['agent.kind'],
        attributes['agent.token.type'],
        value,
      ]),
    ).toEqual([
      ['main', 'input', 7],
      ['subagent', 'input', 7],
      ['subagent', 'output', 4],
      ['subagent', 'cache_read', 2],
      ['subagent', 'cache_write', 1],
    ]);
    expect(
      points('agent.model.cost')?.map(({ attributes, value }) => [
        attributes['agent.kind'],
        attributes['agent.cost.source'],
        value,
      ]),
    ).toEqual([
      ['main', 'estimate', 0.07],
      ['subagent', 'estimate', 0.1],
      ['subagent', 'provider', 0.2],
    ]);
    expect(
      points('agent.operation.count')?.find(
        ({ attributes }) => attributes['agent.operation'] === 'model',
      )?.value,
    ).toBe(1);
    expect(
      points('agent.operation.duration')?.find(
        ({ attributes }) => attributes['agent.operation'] === 'tool',
      )?.value,
    ).toMatchObject({ sum: 0.125 });
    const verificationDuration = points('agent.operation.duration')?.find(
      ({ attributes }) => attributes['agent.operation'] === 'verification',
    );
    expect(verificationDuration?.attributes).toEqual(verificationAttributes);
    expect(verificationDuration?.value).toMatchObject({ count: 1, sum: 0.24 });
  } finally {
    await Promise.all([tracer.shutdown(), meter.shutdown()]);
  }
});
