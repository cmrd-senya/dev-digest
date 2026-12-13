import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PrBriefResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { BRIEF_RATE_LIMIT } from './constants.js';

/**
 * PR Brief module (specs/pr-brief/spec.md, SPEC-04).
 *   GET  /pulls/:id/brief → cached brief or `brief: null` (no model, no GitHub)
 *   POST /pulls/:id/brief → generate synchronously (one model call)
 *
 * POST triggers an LLM call, so it has its own tighter rate limit (AC-11).
 */
export default async function briefRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/pulls/:id/brief',
    { schema: { params: IdParams, response: { 200: PrBriefResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return app.container.brief.get(workspaceId, req.params.id, req.log);
    },
  );

  app.post(
    '/pulls/:id/brief',
    { schema: { params: IdParams, response: { 200: PrBriefResponse } }, config: { rateLimit: BRIEF_RATE_LIMIT } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return app.container.brief.generate(workspaceId, req.params.id, req.log);
    },
  );
}
