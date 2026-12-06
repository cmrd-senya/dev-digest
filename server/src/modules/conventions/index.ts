import { ConventionsService, type ConventionsDeps } from './service.js';

/**
 * Module factory (onion rule 10): `platform/container.ts` builds the
 * infrastructure and passes it here; routes reach the service as
 * `app.container.conventions`.
 */
export function createConventionsService(deps: ConventionsDeps): ConventionsService {
  return new ConventionsService(deps);
}

export type { ConventionsService };
