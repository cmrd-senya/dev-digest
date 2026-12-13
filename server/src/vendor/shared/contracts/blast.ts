import { z } from 'zod';
import { BlastRadius } from './brief.js';

/**
 * Blast Radius API (docs/features/blast-radius/spec.md): `GET /pulls/:id/blast`.
 * The brief's `BlastRadius` (changed_symbols / downstream / summary) plus the
 * counts, the PR-wide unions, the commit the line numbers refer to, and the
 * repo-intel degradation state, so the UI can tell "no callers" from
 * "index incomplete".
 */

export const BlastDegradedReason = z.enum([
  'flag_off',
  'index_failed',
  'index_partial',
  'repo_too_large',
  'no_data',
]);
export type BlastDegradedReason = z.infer<typeof BlastDegradedReason>;

export const BlastStats = z.object({
  symbols: z.number().int(),
  callers: z.number().int(),
  endpoints: z.number().int(),
  crons: z.number().int(),
});
export type BlastStats = z.infer<typeof BlastStats>;

export const BlastRadiusReport = BlastRadius.extend({
  /** Files of the PR the map was computed for (0 → nothing to map). */
  changed_files: z.number().int(),
  stats: BlastStats,
  /** "METHOD /path", union over the whole PR (also the unattributed ones). */
  impacted_endpoints: z.array(z.string()),
  impacted_crons: z.array(z.string()),
  /** Commit (or branch) the caller line numbers refer to; null when unknown. */
  source_ref: z.string().nullable(),
  degraded: z.boolean(),
  reason: BlastDegradedReason.nullable(),
});
export type BlastRadiusReport = z.infer<typeof BlastRadiusReport>;
