import { Redis } from 'ioredis';

/** ioredis client that reconnects forever with capped backoff; readiness = connected + PING. */
export function createRedis({ url, logger }) {
  const redis = new Redis(url, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    retryStrategy: (times) => Math.min(times * 250, 5000),
    reconnectOnError: () => true,
  });
  let lastErr = '';
  redis.on('error', (err) => {
    if (err.message !== lastErr) logger.warn({ err: { message: err.message } }, 'redis error');
    lastErr = err.message;
  });
  redis.on('ready', () => {
    lastErr = '';
    logger.info('redis connected');
  });

  return {
    client: redis,
    async ready() {
      if (redis.status !== 'ready') throw new Error(`status ${redis.status}`);
      await redis.ping();
      return true;
    },
    async close() {
      try {
        await redis.quit();
      } catch {
        redis.disconnect();
      }
    },
  };
}
