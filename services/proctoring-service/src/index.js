// Tracing MUST be loaded before anything else; the app is imported dynamically afterwards
// so the OpenTelemetry ESM hook can instrument express / http / pg / ioredis.
import '@exam/common/tracing';

const { runService } = await import('@exam/common');
const { default: service } = await import('./app.js');

await runService(service);
