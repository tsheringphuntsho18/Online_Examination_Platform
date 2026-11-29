// /healthz = liveness (process is up). /readyz = readiness (own dependencies are usable).
const CHECK_TIMEOUT_MS = 1500;

function withTimeout(promise, ms) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      t = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

export function createHealth() {
  const checks = new Map();
  let shuttingDown = false;

  return {
    /** fn returns truthy / resolves when healthy; throws or returns false otherwise. */
    register(name, fn) {
      checks.set(name, fn);
    },
    markShuttingDown() {
      shuttingDown = true;
    },
    get shuttingDown() {
      return shuttingDown;
    },
    liveness(_req, res) {
      res.json({ status: 'ok' });
    },
    async readiness(_req, res) {
      if (shuttingDown) return res.status(503).json({ status: 'shutting_down' });
      const results = {};
      let ok = true;
      await Promise.all(
        [...checks].map(async ([name, fn]) => {
          try {
            const r = await withTimeout(Promise.resolve().then(fn), CHECK_TIMEOUT_MS);
            results[name] = r === false ? 'down' : 'up';
            if (r === false) ok = false;
          } catch (e) {
            results[name] = `down: ${e.message}`;
            ok = false;
          }
        }),
      );
      res.status(ok ? 200 : 503).json({ status: ok ? 'ready' : 'not_ready', checks: results });
    },
  };
}
