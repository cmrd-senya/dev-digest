import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { SkillImportRequest, SkillInput, SkillPatch } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { NotFoundError } from '../../platform/errors.js';
import { SkillsService } from './service.js';
import { IMPORT_BODY_LIMIT } from './constants.js';

/** Postgres `integer` max: a larger `:version` is a 422, not a DB error (500). */
const PG_INT_MAX = 2_147_483_647;
const VersionParams = IdParams.extend({ version: z.coerce.number().int().min(1).max(PG_INT_MAX) });

/**
 * Skills module (docs/features/skills/spec.md).
 *   GET    /skills                  → list with linked-agent counts
 *   GET    /skills/:id              → one skill
 *   POST   /skills                  → create (manual or confirmed import)
 *   PUT    /skills/:id              → edit / toggle enabled (body change bumps version)
 *   GET    /skills/:id/versions     → body snapshots, newest first (skill-versions spec)
 *   POST   /skills/:id/versions/:version/restore → old body saved as a new version
 *   DELETE /skills/:id              → delete (agent links cascade)
 *   POST   /skills/import/preview   → parse an uploaded .md / .zip; persists nothing
 */
export default async function skillsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = new SkillsService(app.container);

  app.get('/skills', async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.list(workspaceId);
  });

  app.get('/skills/:id', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    const skill = await service.get(workspaceId, req.params.id);
    if (!skill) throw new NotFoundError('Skill not found');
    return skill;
  });

  app.post('/skills', { schema: { body: SkillInput } }, async (req, reply) => {
    const { workspaceId } = await getContext(app.container, req);
    const skill = await service.create(workspaceId, req.body);
    reply.status(201);
    return skill;
  });

  app.put('/skills/:id', { schema: { params: IdParams, body: SkillPatch } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    const skill = await service.update(workspaceId, req.params.id, req.body);
    if (!skill) throw new NotFoundError('Skill not found');
    return skill;
  });

  app.get('/skills/:id/versions', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.versions(workspaceId, req.params.id);
  });

  app.post('/skills/:id/versions/:version/restore', { schema: { params: VersionParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.restore(workspaceId, req.params.id, req.params.version);
  });

  app.delete('/skills/:id', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    const ok = await service.delete(workspaceId, req.params.id);
    if (!ok) throw new NotFoundError('Skill not found');
    return { ok: true };
  });

  app.post(
    '/skills/import/preview',
    { bodyLimit: IMPORT_BODY_LIMIT, schema: { body: SkillImportRequest } },
    async (req) => {
      await getContext(app.container, req);
      return service.preview(req.body.filename, req.body.content_base64);
    },
  );
}
