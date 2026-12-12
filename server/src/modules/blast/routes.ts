import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { BlastRadiusReport } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';

/**
 * Blast Radius module (docs/features/blast-radius/spec.md).
 *   GET /pulls/:id/blast → BlastRadiusReport
 *
 * Read-only over the repo-intel index: no LLM call, no re-parse, so the global
 * rate limit is enough. The response schema validates every reply against the
 * contract.
 */
export default async function blastRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/pulls/:id/blast',
    { schema: { params: IdParams, response: { 200: BlastRadiusReport } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const { report, log } = await app.container.blast.forPull(workspaceId, req.params.id);
      req.log.info({ prId: req.params.id, ...log }, 'blast radius read from repo-intel index');
      return report;
    },
  );
}
