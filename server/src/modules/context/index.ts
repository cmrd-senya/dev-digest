import { ContextService, type ContextDeps, type RunSpecs } from './service.js';

/**
 * Module factory (onion rule 10): `platform/container.ts` builds the
 * infrastructure and passes it here; routes and the run executor reach the
 * service as `container.context`.
 */
export function createContextService(deps: ContextDeps): ContextService {
  return new ContextService(deps);
}

export type { ContextService, RunSpecs };
