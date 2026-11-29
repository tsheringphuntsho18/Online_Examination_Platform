import { z } from 'zod';

/**
 * validate({ body, query, params }) → middleware that parses each part with its zod schema
 * and exposes the typed result as req.valid.body / req.valid.query / req.valid.params.
 * A ZodError becomes a 400 VALIDATION_ERROR through the shared error handler.
 */
export function validate(schemas) {
  return (req, _res, next) => {
    req.valid = {
      body: schemas.body ? schemas.body.parse(req.body ?? {}) : req.body,
      query: schemas.query ? schemas.query.parse(req.query ?? {}) : req.query,
      params: schemas.params ? schemas.params.parse(req.params ?? {}) : req.params,
    };
    next();
  };
}

/** Reusable schema pieces. */
export const schemas = {
  id: z.uuid(),
  idParam: (name = 'id') => z.object({ [name]: z.uuid() }),
  pagination: z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  isoDate: z.iso.datetime({ offset: true }),
};
