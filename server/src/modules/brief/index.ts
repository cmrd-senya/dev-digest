import { BriefService, type BriefDeps } from './service.js';

/**
 * Module factory (onion rule 10): `platform/container.ts` builds the
 * infrastructure and passes it here; routes reach the service as
 * `app.container.brief`.
 */
export function createBriefService(deps: BriefDeps): BriefService {
  return new BriefService(deps);
}

export type { BriefService };
