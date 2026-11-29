// Prometheus metrics (prom-client). Every metric gets a constant `service` label.
import client from 'prom-client';

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Collapse ids so route labels have bounded cardinality: /api/x/<uuid>/y -> /api/x/:id/y */
export function normalizeRoute(path) {
  return (
    path
      .split('?')[0]
      .replace(UUID_RE, ':id')
      .replace(/\/\d+(?=\/|$)/g, '/:n')
      .replace(/\/+$/, '') || '/'
  );
}

export function createMetrics({ service }) {
  const registry = new client.Registry();
  registry.setDefaultLabels({ service });
  client.collectDefaultMetrics({ register: registry });

  const labelNames = ['method', 'route', 'status_code'];
  const httpDuration = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });
  const httpTotal = new client.Counter({
    name: 'http_requests_total',
    help: 'Total HTTP requests',
    labelNames,
    registers: [registry],
  });

  /** Express middleware recording the standard HTTP metrics. */
  function middleware(req, res, next) {
    if (req.path === '/metrics') return next();
    const end = httpDuration.startTimer();
    res.on('finish', () => {
      // Only label with the real path if a route matched; unknown paths share one label.
      const route = res.locals.metricsRoute || (req.route ? normalizeRoute(req.originalUrl) : 'unmatched');
      const labels = { method: req.method, route, status_code: String(res.statusCode) };
      end(labels);
      httpTotal.inc(labels);
    });
    next();
  }

  async function handler(_req, res) {
    res.set('Content-Type', registry.contentType);
    res.end(await registry.metrics());
  }

  const make = (Type) => (cfg) => new Type({ ...cfg, registers: [registry] });

  return {
    registry,
    middleware,
    handler,
    counter: make(client.Counter),
    gauge: make(client.Gauge),
    histogram: make(client.Histogram),
    summary: make(client.Summary),
  };
}
