import { z } from 'zod';
import { REPO_FORMAT_HINT, REPO_PATTERN } from './resolve.js';

/**
 * Input and output schemas of the tools (spec R3). Inputs are flat scalars only
 * (R1.2); the `describe()` texts are what the calling model reads per argument.
 */

export const SEVERITIES = ['CRITICAL', 'WARNING', 'SUGGESTION'] as const;
export type SeverityName = (typeof SEVERITIES)[number];

export const RUN_STATUSES = ['done', 'running', 'failed', 'cancelled'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const VERDICTS = ['approve', 'comment', 'request_changes'] as const;
export type VerdictName = (typeof VERDICTS)[number];

// ---- input fields ----------------------------------------------------------

export const repoArg = z
  .string()
  .regex(REPO_PATTERN, REPO_FORMAT_HINT)
  .describe('Repository as owner/name, e.g. acme/payments-api.');

export const prArg = z.number().int().min(1).describe('Pull request number, e.g. 482.');

export const severityMinArg = z
  .enum(SEVERITIES)
  .default('SUGGESTION')
  .describe('Lowest severity to include. Default SUGGESTION (all).');

export const findingsLimitArg = z
  .number()
  .int()
  .min(1)
  .max(50)
  .default(20)
  .describe('Max findings to return, most severe first. Default 20.');

// ---- outputs ---------------------------------------------------------------

export const FindingOut = z.object({
  id: z.string(),
  severity: z.enum(SEVERITIES),
  category: z.string(),
  title: z.string(),
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int(),
  rationale: z.string(),
  suggestion: z.string().nullable(),
  confidence: z.number(),
});
export type FindingOut = z.infer<typeof FindingOut>;

export const RunFindingsShape = {
  status: z.enum(RUN_STATUSES),
  run_id: z.string(),
  repo: z.string().nullable(),
  pr: z.number().int().nullable(),
  agent_id: z.string().nullable(),
  agent_name: z.string().nullable(),
  verdict: z.enum(VERDICTS).nullable(),
  score: z.number().nullable(),
  counts: z.object({ critical: z.number().int(), warning: z.number().int(), suggestion: z.number().int() }),
  total_findings: z.number().int(),
  returned: z.number().int(),
  truncated: z.boolean(),
  findings: z.array(FindingOut),
  cost_usd: z.number().nullable(),
  error: z.string().nullable(),
  next_step: z.string().nullable(),
  content_trust: z.string(),
};
export type RunFindings = z.infer<z.ZodObject<typeof RunFindingsShape>>;

export const AgentOut = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  provider: z.string(),
  model: z.string(),
  enabled: z.boolean(),
});

export const AgentListShape = {
  agents: z.array(AgentOut),
  total: z.number().int(),
  next_step: z.string().nullable(),
};
export type AgentList = z.infer<z.ZodObject<typeof AgentListShape>>;

export const CONVENTION_STATUSES = ['pending', 'accepted', 'rejected'] as const;

export const ConventionOut = z.object({
  id: z.string(),
  rule: z.string(),
  category: z.string(),
  evidence_path: z.string(),
  evidence_start_line: z.number().int().nullable(),
  evidence_end_line: z.number().int().nullable(),
  confidence: z.number(),
  status: z.enum(CONVENTION_STATUSES),
  snippet: z.string().optional(),
});
export type ConventionOut = z.infer<typeof ConventionOut>;

export const ConventionsShape = {
  repo: z.string(),
  last_scan_at: z.string().nullable(),
  total: z.number().int(),
  returned: z.number().int(),
  truncated: z.boolean(),
  conventions: z.array(ConventionOut),
  next_step: z.string().nullable(),
  content_trust: z.string(),
};
export type Conventions = z.infer<z.ZodObject<typeof ConventionsShape>>;

export const BLAST_REASONS = ['flag_off', 'index_failed', 'index_partial', 'repo_too_large', 'no_data'] as const;

export const BlastGroupOut = z.object({
  symbol: z.string(),
  callers: z.array(z.object({ name: z.string(), file: z.string(), line: z.number().int() })),
  endpoints_affected: z.array(z.string()),
  crons_affected: z.array(z.string()),
});
export type BlastGroupOut = z.infer<typeof BlastGroupOut>;

export const BlastRadiusShape = {
  repo: z.string(),
  pr: z.number().int(),
  summary: z.string(),
  changed_files: z.number().int(),
  stats: z.object({
    symbols: z.number().int(),
    callers: z.number().int(),
    endpoints: z.number().int(),
    crons: z.number().int(),
  }),
  degraded: z.boolean(),
  reason: z.enum(BLAST_REASONS).nullable(),
  impacted_endpoints: z.array(z.string()),
  impacted_crons: z.array(z.string()),
  returned: z.number().int(),
  truncated: z.boolean(),
  downstream: z.array(BlastGroupOut),
  next_step: z.string().nullable(),
  content_trust: z.string(),
};
export type BlastRadiusOut = z.infer<z.ZodObject<typeof BlastRadiusShape>>;
