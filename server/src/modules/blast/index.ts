import { BlastService, type BlastDeps } from './service.js';

/**
 * Module factory (onion rule 10): `platform/container.ts` builds the
 * infrastructure and passes it here; routes reach the service as
 * `app.container.blast`.
 */
export function createBlastService(deps: BlastDeps): BlastService {
  return new BlastService(deps);
}

export type { BlastService };
