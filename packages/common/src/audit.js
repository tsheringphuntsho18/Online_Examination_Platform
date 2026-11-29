// audit(action, entity, entityId, metadata) → publishes `audit.<service>` on the exchange.
// Fire-and-forget: an unavailable broker must never fail the user's request (it is logged instead).
import { getContext, traceIds } from './context.js';

export function createAudit({ amqp, service, logger }) {
  const short = service.replace(/-service$/, '');
  return function audit(action, entity, entityId, metadata = {}) {
    const { requestId, userId, userRole } = getContext();
    const data = {
      action,
      entity,
      entityId: entityId ?? null,
      actorId: metadata.actorId ?? userId ?? null,
      actorRole: metadata.actorRole ?? userRole ?? null,
      metadata,
      requestId: requestId ?? null,
      traceId: traceIds().trace_id,
    };
    if (!amqp) {
      logger.info({ audit: data }, 'audit (no broker configured)');
      return Promise.resolve();
    }
    return amqp.publish(`audit.${short}`, data).catch((err) => {
      logger.warn({ audit: data, err: { message: err.message } }, 'audit event not published');
    });
  };
}
