import { IntentService, type IntentDeps } from './service.js';

/**
 * Module factory (onion rule 10): `platform/container.ts` builds the
 * infrastructure and passes it here; routes reach the service as
 * `app.container.intent`, the review executor through the same getter.
 */
export function createIntentService(deps: IntentDeps): IntentService {
  return new IntentService(deps);
}

export type { IntentService };
export type { ReviewIntentResult } from './service.js';
