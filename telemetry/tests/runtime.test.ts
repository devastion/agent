import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { openTelemetry, exportOptions } from '../src/index.ts';

beforeEach(() => {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('OTEL_')) {
      vi.stubEnv(key, undefined);
    }
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test.each(['TRACES', 'METRICS'] as const)(
  'starts %s independently and closes once',
  async (signal) => {
    vi.stubEnv(
      'OTEL_EXPORTER_OTLP_' + signal + '_ENDPOINT',
      'http://127.0.0.1:4318',
    );
    expect(exportOptions(signal)).toEqual({ timeoutMillis: 2000 });
    expect(
      exportOptions(signal === 'TRACES' ? 'METRICS' : 'TRACES'),
    ).toBeUndefined();
    const runtime = openTelemetry();
    expect(runtime).toBeDefined();
    const close = runtime?.close();
    expect(runtime?.close()).toBe(close);
    await close;
  },
);

test('rejects invalid endpoints and protocols, caps timeout and honors disablement', () => {
  vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', 'file:///bad');
  expect(openTelemetry()).toBeUndefined();
  vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', 'https://collector.example');
  vi.stubEnv('OTEL_EXPORTER_OTLP_PROTOCOL', 'grpc');
  expect(openTelemetry()).toBeUndefined();
  vi.stubEnv('OTEL_EXPORTER_OTLP_TRACES_PROTOCOL', 'http/protobuf');
  vi.stubEnv('OTEL_EXPORTER_OTLP_TIMEOUT', '8000');
  expect(exportOptions('TRACES')).toEqual({ timeoutMillis: 5000 });
  vi.stubEnv('OTEL_EXPORTER_OTLP_TRACES_TIMEOUT', '75');
  expect(exportOptions('TRACES')).toEqual({ timeoutMillis: 75 });
  vi.stubEnv('OTEL_SDK_DISABLED', 'true');
  expect(openTelemetry()).toBeUndefined();
});
