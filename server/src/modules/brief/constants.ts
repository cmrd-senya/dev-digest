/** PR Brief limits (specs/pr-brief/spec.md, SPEC-04). */

// ---- Input budget (AC-24, spec "Non-functional requirements") ----

/** Whole prompt: `count(system) + count(user)` of the submitted messages. */
export const INPUT_BUDGET_TOKENS = 8_000;

/**
 * Per-section quotas; the sum is exactly `INPUT_BUDGET_TOKENS`. `system` also
 * covers the user-message framing (separators + closing line).
 */
export const SECTION_QUOTAS = {
  system: 700,
  title: 100,
  body: 1_500,
  linked_issue: 700,
  files: 1_800,
  blast: 1_200,
  findings: 1_000,
  docs: 1_000,
} as const;

export type SectionKey = Exclude<keyof typeof SECTION_QUOTAS, 'system'>;

/** Changed-symbol lines inside the blast section stop at this many tokens (Q8). */
export const BLAST_SYMBOLS_QUOTA = 600;
/** Safety margin of the last-resort body shrink. */
export const BUDGET_MARGIN_TOKENS = 16;

// ---- Files list (AC-26) ----

/** Hunk ranges printed per file before `+K more ranges`. */
export const MAX_RANGES_PER_FILE = 12;
/** One file (or finding) line is never longer than this. */
export const FILE_ENTRY_MAX_TOKENS = 200;

// ---- Prompt framing ----

export const SECTION_SEPARATOR = '\n\n';
export const CLOSING_LINE = 'Return the brief as JSON.';

/** Fixed server headings, one per section (never PR-derived). */
export const SECTION_HEADINGS: Record<SectionKey, string> = {
  title: '## PR title',
  body: '## PR description',
  linked_issue: '## Linked issue',
  files: '## Changed files (path +additions −deletions, new-side hunk line ranges)',
  blast: '## Blast radius (changed symbols and their callers)',
  findings: '## Findings of the latest reviews',
  docs: '## Project docs',
};

/** AC-29: whole sections dropped in this order while the total is over budget. */
export const SECTION_DROP_ORDER = ['docs', 'findings', 'linked_issue', 'blast_callers'] as const;
export type DropKey = (typeof SECTION_DROP_ORDER)[number];

export { TRUNCATION_MARKER } from '../_shared/prompt-sections.js';

// ---- Output limits (AC-45, AC-46) ----

export const MAX_RISKS = 6;
export const MAX_FOCUS = 8;
export const SUMMARY_MAX = 600;
export const RISK_TITLE_MAX = 120;
export const EXPLANATION_MAX = 600;
export const REASON_MAX = 200;

// ---- Model call (AC-31, AC-34) ----

export const BRIEF_MAX_TOKENS = 1_500;
export const BRIEF_TIMEOUT_MS = 60_000;
export const BRIEF_SCHEMA_NAME = 'BriefModelOutput';

// ---- Other ----

/** Best-effort linked-issue fetch (AC-20). */
export const ISSUE_TIMEOUT_MS = 5_000;
/** AC-11: tighter than the global limit in `app.ts`. */
export const BRIEF_RATE_LIMIT = { max: 5, timeWindow: '1 minute' };
