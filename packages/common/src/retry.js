export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Exponential backoff with jitter, capped. attempt starts at 1. */
export function backoff(attempt, base = 250, max = 10000) {
  const exp = Math.min(max, base * 2 ** (attempt - 1));
  return Math.round(exp / 2 + Math.random() * (exp / 2));
}

/**
 * Keep calling fn until it succeeds or `isStopped()` returns true.
 * Used to connect to dependencies that may not be up yet (no start-order guarantees on Kubernetes).
 */
export async function retryForever(fn, { logger, what, isStopped = () => false, max = 10000 }) {
  for (let attempt = 1; ; attempt++) {
    if (isStopped()) return undefined;
    try {
      return await fn();
    } catch (err) {
      const delay = backoff(attempt, 250, max);
      logger.warn({ err: { message: err.message, code: err.code }, attempt, retry_in_ms: delay }, `${what} failed, retrying`);
      await sleep(delay);
    }
  }
}
