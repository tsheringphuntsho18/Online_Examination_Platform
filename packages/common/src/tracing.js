// OpenTelemetry bootstrap. MUST be the first import of every service's src/index.js;
// the rest of the app is then loaded with a dynamic import() so that the ESM loader hook
// registered here can patch express / pg / ioredis / http before they are evaluated.
//
// Env: SERVICE_NAME, OTEL_EXPORTER_OTLP_ENDPOINT (base URL, e.g. http://jaeger:4318),
//      OTEL_SDK_DISABLED=true to turn tracing off, OTEL_TRACES_SAMPLER(_ARG) standard vars.
import { register } from 'node:module';

const disabled = String(process.env.OTEL_SDK_DISABLED).toLowerCase() === 'true';

let sdk = null;

if (!disabled) {
  // http/https are excluded from the ESM hook: express require()s them, so the CJS hook already
  // patches them — patching both produced duplicate client spans.
  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url, {
    data: { exclude: [/^(node:)?https?$/] },
  });

  const { NodeSDK } = await import('@opentelemetry/sdk-node');
  const { OTLPTraceExporter } = await import('@opentelemetry/exporter-trace-otlp-proto');
  const { HttpInstrumentation } = await import('@opentelemetry/instrumentation-http');
  const { ExpressInstrumentation } = await import('@opentelemetry/instrumentation-express');
  const { PgInstrumentation } = await import('@opentelemetry/instrumentation-pg');
  const { IORedisInstrumentation } = await import('@opentelemetry/instrumentation-ioredis');
  const { UndiciInstrumentation } = await import('@opentelemetry/instrumentation-undici');

  const NOISY = new Set(['/healthz', '/readyz', '/metrics']);

  sdk = new NodeSDK({
    serviceName: process.env.SERVICE_NAME || 'unknown-service',
    traceExporter: new OTLPTraceExporter(), // reads OTEL_EXPORTER_OTLP_(TRACES_)ENDPOINT
    instrumentations: [
      new HttpInstrumentation({
        // Probes and scrapes would drown real traffic in Jaeger.
        ignoreIncomingRequestHook: (req) => NOISY.has((req.url || '').split('?')[0]),
      }),
      // Keep route-handler spans only (middleware/router layer spans are noise and misnamed on Express 5).
      new ExpressInstrumentation({ ignoreLayersType: ['middleware', 'router'] }),
      // requireParentSpan: DB calls are traced only inside a request/message trace. Background jobs (outbox relay
      // every second, sweepers, gauges) otherwise create a new one-span trace per query: thousands per minute,
      // which evicted real request traces from Jaeger's in-memory store within minutes (Phase 3).
      new PgInstrumentation({ enhancedDatabaseReporting: false, requireParentSpan: true }),
      new IORedisInstrumentation({ requireParentSpan: true }),
      new UndiciInstrumentation(), // global fetch() used by the shared HTTP client
      // RabbitMQ context propagation is done explicitly in amqp.js (inject on publish, extract on consume).
    ],
  });
  sdk.start();
}

/** Flush and stop the SDK (called by graceful shutdown). */
export async function shutdownTracing() {
  if (!sdk) return;
  try {
    await sdk.shutdown();
  } catch {
    /* exporter may be unreachable; never block shutdown */
  }
}

export const tracingEnabled = !disabled;
