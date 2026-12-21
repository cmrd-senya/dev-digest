import { z } from 'zod';

/**
 * Intent Layer (SPEC-06): the PR's derived purpose and scope.
 *
 * `IntentModelOutput` is the structured output of the cheap classifier call
 * (no `.max()` bounds: strict json_schema providers reject them; the server
 * clips the text instead). `PrIntentRecord` is the persisted, server-enriched
 * shape: confidence, sources and missing context are computed by the server,
 * never taken from the model. `head_sha`, `provider`, `model` and `created_at`
 * are null on rows written before this feature.
 */

export const IntentModelOutput = z.object({
  summary: z.string(),
  in_scope: z.array(z.string()),
  out_of_scope: z.array(z.string()),
});
export type IntentModelOutput = z.infer<typeof IntentModelOutput>;

export const IntentConfidence = z.enum(['high', 'medium', 'low']);
export type IntentConfidence = z.infer<typeof IntentConfidence>;

export const IntentSourceKind = z.enum(['pr_title', 'pr_body', 'issue', 'doc', 'files', 'external']);
export type IntentSourceKind = z.infer<typeof IntentSourceKind>;

export const IntentSourceStatus = z.enum(['used', 'truncated', 'unavailable']);
export type IntentSourceStatus = z.infer<typeof IntentSourceStatus>;

export const IntentSource = z.object({
  kind: IntentSourceKind,
  ref: z.string(),
  status: IntentSourceStatus,
  reason: z.string().nullable(),
});
export type IntentSource = z.infer<typeof IntentSource>;

export const IntentUsage = z.object({
  tokens_in: z.number().int(),
  tokens_out: z.number().int(),
  cost_usd: z.number().nullable(),
});
export type IntentUsage = z.infer<typeof IntentUsage>;

export const PrIntentRecord = z.object({
  pr_id: z.string(),
  summary: z.string(),
  in_scope: z.array(z.string()),
  out_of_scope: z.array(z.string()),
  confidence: IntentConfidence,
  sources: z.array(IntentSource),
  missing_context: z.array(z.string()),
  head_sha: z.string().nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  usage: IntentUsage.nullable(),
  created_at: z.string().nullable(),
});
export type PrIntentRecord = z.infer<typeof PrIntentRecord>;

/** Response of `GET` / `POST /pulls/:id/intent`. */
export const PrIntentResponse = z.object({
  intent: PrIntentRecord.nullable(),
  stale: z.boolean(),
  current_head_sha: z.string(),
});
export type PrIntentResponse = z.infer<typeof PrIntentResponse>;
