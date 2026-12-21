import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PrIntentResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { INTENT_RATE_LIMIT } from './constants.js';

/**
 * Intent Layer module (specs/intent-layer/spec.md, SPEC-06).
 *   GET  /pulls/:id/intent → stored intent or `intent: null` (no model, no GitHub)
 *   POST /pulls/:id/intent → derive synchronously (one cheap model call)
 *
 * POST triggers an LLM call, so it has its own tighter rate limit (AC-16).
 */
export default async function intentRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/pulls/:id/intent',
    { schema: { params: IdParams, response: { 200: PrIntentResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return app.container.intent.get(workspaceId, req.params.id);
    },
  );

  app.post(
    '/pulls/:id/intent',
    { schema: { params: IdParams, response: { 200: PrIntentResponse } }, config: { rateLimit: INTENT_RATE_LIMIT } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return app.container.intent.derive(workspaceId, req.params.id, req.log);
    },
  );
}
