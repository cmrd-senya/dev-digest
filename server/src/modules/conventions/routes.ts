import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ConventionPatch } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';

/**
 * Conventions module (docs/features/conventions-extractor/spec.md).
 *   GET   /repos/:id/conventions          → candidates + last scan
 *   POST  /repos/:id/conventions/extract  → one extraction run (one LLM call)
 *   PATCH /conventions/:id                → edit rule / accept / reject
 *
 * The extract call runs inside the request (spec D2): one bounded model call,
 * nothing to stream. It has its own tight rate limit.
 */
export default async function conventionsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = app.container.conventions;

  app.get('/repos/:id/conventions', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.list(workspaceId, req.params.id);
  });

  app.post(
    '/repos/:id/conventions/extract',
    { schema: { params: IdParams }, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const { list, stats } = await service.extract(workspaceId, req.params.id);
      req.log.info({ repoId: req.params.id, ...stats }, 'conventions extracted');
      return list;
    },
  );

  app.patch('/conventions/:id', { schema: { params: IdParams, body: ConventionPatch } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.update(workspaceId, req.params.id, req.body);
  });
}
