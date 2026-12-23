import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import {
  detectResources,
  envDetector,
  resourceFromAttributes,
  serviceInstanceIdDetector,
} from '@opentelemetry/resources';
import {
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import { createRecorder } from './recorder.ts';

export type {
  Action,
  ActionResult,
  AgentKind,
  ApprovalDecider,
  ApprovalResult,
  ApprovalSubject,
  Operation,
  Outcome,
  Recorder,
  UsageSource,
  UsedModel,
} from './recorder.ts';
export {
  recordAction,
  recordApproval,
  registerSession,
  sessionTimeline,
  startChildTelemetry,
  startVerification,
  unregisterSession,
} from './registry.ts';
export { SessionTelemetry } from './session.ts';
export { RunTimeline } from './timeline.ts';

export function exportOptions(signal: 'METRICS' | 'TRACES') {
  const env = process.env;
  const endpoint =
    env[`OTEL_EXPORTER_OTLP_${signal}_ENDPOINT`] ||
    env['OTEL_EXPORTER_OTLP_ENDPOINT'];
  const protocol =
    env[`OTEL_EXPORTER_OTLP_${signal}_PROTOCOL`] ||
    env['OTEL_EXPORTER_OTLP_PROTOCOL'];
  const url = endpoint && URL.parse(endpoint);
  if (
    !url ||
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    (protocol && protocol !== 'http/protobuf')
  ) {
    return undefined;
  }
  const timeout = Number(
    env[`OTEL_EXPORTER_OTLP_${signal}_TIMEOUT`] ||
      env['OTEL_EXPORTER_OTLP_TIMEOUT'],
  );
  return {
    timeoutMillis:
      Number.isSafeInteger(timeout) && timeout > 0
        ? Math.min(timeout, 5000)
        : 2000,
  };
}

const sdkDisabled = () =>
  process.env['OTEL_SDK_DISABLED']?.toLowerCase() === 'true';

/** Describes the export configuration of a signal without contacting the endpoint. */
export function exportStatus(signal: 'METRICS' | 'TRACES') {
  if (sdkDisabled()) {
    return 'disabled';
  }
  if (exportOptions(signal)) {
    return 'configured';
  }
  return process.env[`OTEL_EXPORTER_OTLP_${signal}_ENDPOINT`] ||
    process.env['OTEL_EXPORTER_OTLP_ENDPOINT']
    ? 'invalid configuration'
    : 'no endpoint';
}

export function openTelemetry() {
  if (sdkDisabled()) {
    return undefined;
  }
  const traceOptions = exportOptions('TRACES');
  const metricOptions = exportOptions('METRICS');
  if (!traceOptions && !metricOptions) {
    return undefined;
  }

  try {
    // Collectors tell concurrent agents apart by instance ID. Later sources win.
    const resource = resourceFromAttributes({ 'service.name': 'agent' }).merge(
      detectResources({ detectors: [serviceInstanceIdDetector, envDetector] }),
    );
    const tracer = new TracerProvider({
      resource,
      spanProcessors: traceOptions
        ? [
            new BatchSpanProcessor({
              exporter: new OTLPTraceExporter(traceOptions),
              exportTimeoutMillis: traceOptions.timeoutMillis,
            }),
          ]
        : [],
    });
    const meter = new MeterProvider({
      resource,
      readers: metricOptions
        ? [
            new PeriodicExportingMetricReader({
              exporter: new OTLPMetricExporter(metricOptions),
              exportTimeoutMillis: metricOptions.timeoutMillis,
            }),
          ]
        : [],
    });
    let closing: Promise<void> | undefined;
    return {
      recorder: createRecorder(
        tracer.getTracer('agent'),
        meter.getMeter('agent'),
      ),
      close() {
        closing ??= Promise.allSettled([
          tracer.shutdown(),
          meter.shutdown(),
        ]).then(() => undefined);
        return closing;
      },
    };
  } catch {
    return undefined;
  }
}
