import { z } from 'zod';

/**
 * PR Brief building blocks: Intent, Blast radius, Risks, PR History,
 * Smart Diff. Composed into PrBrief.
 */

// ---- Intent ----
export const Intent = z.object({
  intent: z.string(),
  in_scope: z.array(z.string()),
  out_of_scope: z.array(z.string()),
});
export type Intent = z.infer<typeof Intent>;

// ---- Blast radius ----
export const ChangedSymbol = z.object({
  name: z.string(),
  file: z.string(),
  kind: z.string(),
});
export type ChangedSymbol = z.infer<typeof ChangedSymbol>;

export const BlastCaller = z.object({
  name: z.string(),
  file: z.string(),
  line: z.number().int(),
});
export type BlastCaller = z.infer<typeof BlastCaller>;

export const DownstreamImpact = z.object({
  symbol: z.string(),
  callers: z.array(BlastCaller),
  endpoints_affected: z.array(z.string()),
  crons_affected: z.array(z.string()),
});
export type DownstreamImpact = z.infer<typeof DownstreamImpact>;

export const BlastRadius = z.object({
  changed_symbols: z.array(ChangedSymbol),
  downstream: z.array(DownstreamImpact),
  summary: z.string(),
});
export type BlastRadius = z.infer<typeof BlastRadius>;

// ---- Risks ----
export const RiskSeverity = z.enum(['high', 'medium', 'low']);
export type RiskSeverity = z.infer<typeof RiskSeverity>;

export const Risk = z.object({
  kind: z.string(),
  title: z.string(),
  explanation: z.string(),
  severity: RiskSeverity,
  file_refs: z.array(z.string()),
});
export type Risk = z.infer<typeof Risk>;

export const Risks = z.object({
  risks: z.array(Risk),
});
export type Risks = z.infer<typeof Risks>;

// ---- PR History ----
export const PrHistoryItem = z.object({
  pr_number: z.number().int(),
  title: z.string(),
  merged_at: z.string(),
  author: z.string(),
  files_overlap: z.array(z.string()),
  notes: z.string(),
});
export type PrHistoryItem = z.infer<typeof PrHistoryItem>;

export const PrHistory = z.object({
  history: z.array(PrHistoryItem),
});
export type PrHistory = z.infer<typeof PrHistory>;

// ---- Smart Diff ----
export const SmartDiffRole = z.enum(['core', 'wiring', 'boilerplate']);
export type SmartDiffRole = z.infer<typeof SmartDiffRole>;

export const SmartDiffFile = z.object({
  path: z.string(),
  pseudocode_summary: z.string().nullish(),
  additions: z.number().int(),
  deletions: z.number().int(),
  finding_lines: z.array(z.number().int()),
});
export type SmartDiffFile = z.infer<typeof SmartDiffFile>;

export const SmartDiffGroup = z.object({
  role: SmartDiffRole,
  files: z.array(SmartDiffFile),
});
export type SmartDiffGroup = z.infer<typeof SmartDiffGroup>;

export const ProposedSplit = z.object({
  name: z.string(),
  files: z.array(z.string()),
});
export type ProposedSplit = z.infer<typeof ProposedSplit>;

export const SmartDiff = z.object({
  groups: z.array(SmartDiffGroup),
  split_suggestion: z.object({
    too_big: z.boolean(),
    total_lines: z.number().int(),
    proposed_splits: z.array(ProposedSplit),
  }),
});
export type SmartDiff = z.infer<typeof SmartDiff>;

// ---- Composed PR Brief (pr_brief.json) ----
/** @deprecated legacy composed brief; not used by modules/brief (SPEC-04). */
export const PrBrief = z.object({
  intent: Intent,
  blast: BlastRadius,
  risks: Risks,
  history: PrHistory,
});
export type PrBrief = z.infer<typeof PrBrief>;

// ---- PR Brief, SPEC-04 (specs/pr-brief/spec.md) ----
// No `.max()` anywhere: strict json_schema modes reject it; the server caps lengths.

/** One "read this first" item. `line` is null when it failed the hunk / caller check. */
export const ReviewFocusItem = z.object({
  file: z.string(),
  line: z.number().int().nullable(),
  reason: z.string(),
});
export type ReviewFocusItem = z.infer<typeof ReviewFocusItem>;

/** What the model returns in its one structured call (before grounding). */
export const BriefModelOutput = z.object({
  summary: z.string(),
  risks: z.array(Risk),
  review_focus: z.array(ReviewFocusItem),
});
export type BriefModelOutput = z.infer<typeof BriefModelOutput>;

/** Input sources the brief may have been generated without. */
export const BriefSource = z.enum([
  'intent',
  'smart_diff',
  'linked_issue',
  'blast',
  'review_findings',
  'project_context',
]);
export type BriefSource = z.infer<typeof BriefSource>;

/** Tokens per prompt section, plus the total over the submitted messages. */
export const BriefInputTokens = z.object({
  system: z.number().int(),
  title: z.number().int(),
  body: z.number().int(),
  linked_issue: z.number().int(),
  files: z.number().int(),
  blast: z.number().int(),
  findings: z.number().int(),
  docs: z.number().int(),
  total: z.number().int(),
});
export type BriefInputTokens = z.infer<typeof BriefInputTokens>;

/** The stored brief (`pr_brief.json`). `dropped`, `usage`, `input_tokens` are nullish for P1 rows. */
export const PrBriefRecord = z.object({
  version: z.literal(1),
  head_sha: z.string(),
  generated_at: z.string(),
  model: z.string(),
  summary: z.string(),
  risks: z.array(Risk),
  review_focus: z.array(ReviewFocusItem),
  intent: Intent.nullable(),
  missing_sources: z.array(BriefSource),
  dropped: z.object({ risks: z.number().int(), review_focus: z.number().int() }).nullish(),
  usage: z
    .object({ tokens_in: z.number().int(), tokens_out: z.number().int(), cost_usd: z.number().nullable() })
    .nullish(),
  input_tokens: BriefInputTokens.nullish(),
});
export type PrBriefRecord = z.infer<typeof PrBriefRecord>;

/** `GET` / `POST /pulls/:id/brief` response. */
export const PrBriefResponse = z.object({
  brief: PrBriefRecord.nullable(),
  stale: z.boolean(),
  current_head_sha: z.string(),
});
export type PrBriefResponse = z.infer<typeof PrBriefResponse>;
