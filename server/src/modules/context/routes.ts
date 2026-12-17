import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ContextAttachmentsInput, ContextPath } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';

const RepoQuery = z.object({ repo_id: z.string().uuid() });
const FileQuery = z.object({ path: ContextPath });

/**
 * Project Context module (specs/project-context/spec.md).
 *   GET /repos/:id/context                 → ContextDocList
 *   GET /repos/:id/context/file?path=      → SpecFile with content (404 when unreadable)
 *   GET|PUT /agents/:id/context?repo_id=   → ContextAttachments (own + inherited)
 *   GET|PUT /skills/:id/context?repo_id=   → ContextAttachments
 *
 * Paths are validated by `ContextPath` (422 before the handler runs).
 */
export default async function contextRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = app.container.context;

  app.get('/repos/:id/context', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.listDocs(workspaceId, req.params.id);
  });

  app.get('/repos/:id/context/file', { schema: { params: IdParams, querystring: FileQuery } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.readDoc(workspaceId, req.params.id, req.query.path);
  });

  app.get('/agents/:id/context', { schema: { params: IdParams, querystring: RepoQuery } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.getAgentContext(workspaceId, req.params.id, req.query.repo_id);
  });

  app.put(
    '/agents/:id/context',
    { schema: { params: IdParams, querystring: RepoQuery, body: ContextAttachmentsInput } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.setAgentContext(workspaceId, req.params.id, req.query.repo_id, req.body.paths);
    },
  );

  app.get('/skills/:id/context', { schema: { params: IdParams, querystring: RepoQuery } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.getSkillContext(workspaceId, req.params.id, req.query.repo_id);
  });

  app.put(
    '/skills/:id/context',
    { schema: { params: IdParams, querystring: RepoQuery, body: ContextAttachmentsInput } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.setSkillContext(workspaceId, req.params.id, req.query.repo_id, req.body.paths);
    },
  );
}
