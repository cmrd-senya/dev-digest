/** Intent Layer limits (specs/intent-layer/spec.md, SPEC-06). */

// ---- Input budget (AC-37, spec "Non-functional requirements") ----

/** Whole classifier prompt: `count(system) + count(user)` of the submitted messages. */
export const INTENT_INPUT_BUDGET = 6_000;

/**
 * Per-section quotas; the sum is exactly `INTENT_INPUT_BUDGET`. `system` also
 * covers the missing-context list and the user-message framing.
 */
export const SECTION_QUOTAS = {
  system: 600,
  title: 100,
  body: 1_500,
  issues: 1_000,
  docs: 1_800,
  files: 1_000,
} as const;

export type IntentSectionKey = keyof typeof SECTION_QUOTAS;

/** Safety margin of the last-resort body shrink. */
export const BUDGET_MARGIN_TOKENS = 16;

// ---- Sources (AC-19 … AC-31) ----

export const MAX_ISSUES = 3;
export const MAX_DOCS = 3;
/** External refs kept in `sources`; the rest collapse into one `+N more links` entry (D7). */
export const MAX_EXTERNAL_SOURCES = 10;
export const DOC_EXTENSIONS = ['.md', '.mdx', '.txt'] as const;
/** Extensions that mark an arbitrary http(s) URL as a document (AC-26). */
export const DOC_LIKE_URL_EXTENSIONS = ['.md', '.mdx', '.txt', '.pdf'] as const;
/** Path words that mark an arbitrary http(s) URL as a plan or spec (AC-26). */
export const DOC_LIKE_URL_WORDS = /spec|plan|design|rfc|adr/i;

/** External trackers and document hosts; `*.` matches any subdomain (AC-26). */
export const EXTERNAL_HOSTS = [
  '*.atlassian.net',
  'linear.app',
  'notion.so',
  'notion.site',
  'docs.google.com',
  '*.youtrack.cloud',
  'app.shortcut.com',
  'app.clickup.com',
  'trello.com',
  'app.asana.com',
] as const;

/** A bare ticket key like `ENG-123` (D6). */
export const TICKET_KEY = /\b[A-Z][A-Z]{1,9}-\d{1,6}\b/g;
/** Prefixes that look like ticket keys but are standards or algorithms (D6). */
export const TICKET_KEY_DENYLIST = ['UTF', 'SHA', 'ISO', 'RFC', 'CVE', 'ES', 'TLS', 'HTTP', 'GPT'] as const;

/** AC-32: non-whitespace characters a body needs, after stripping template noise. */
export const MEANINGFUL_BODY_MIN_CHARS = 40;
/** AC-30: hunk headers per file before `+K more hunks`. */
export const MAX_HUNKS_PER_FILE = 12;
/** One file line is never longer than this. */
export const FILE_ENTRY_MAX_TOKENS = 200;
/** Stored `ref` of a source is cut to this many characters. */
export const REF_MAX_CHARS = 200;

/** Short reasons recorded on `unavailable` / `truncated` sources. */
export const REASONS = {
  empty: 'empty',
  limit: 'limit',
  budget: 'budget',
  invalidPath: 'invalid path',
  external: 'external, not fetched',
  otherRepo: 'other repository, not fetched',
  filesNotLoaded: 'files not loaded',
  noClone: 'no clone',
  notFound: 'not found',
  commitNotFetched: 'commit not fetched',
  tooLarge: 'too large',
  noToken: 'no token',
  timeout: 'timeout',
  fetchFailed: 'fetch failed',
} as const;

// ---- Output limits (AC-48) ----

export const SUMMARY_MAX = 300;
export const SCOPE_ITEM_MAX = 160;
export const MAX_SCOPE_ITEMS = 6;

// ---- Model call (AC-41, AC-47) ----

export const INTENT_MAX_TOKENS = 800;
export const INTENT_TIMEOUT_MS = 60_000;
export const INTENT_SCHEMA_NAME = 'IntentModelOutput';
/** Each issue read (D8). */
export const ISSUE_TIMEOUT_MS = 5_000;
/** All document reads together, including one `fetchPullHead` (D8). */
export const DOCS_BUDGET_MS = 5_000;
/** AC-16: tighter than the global limit in `app.ts`. */
export const INTENT_RATE_LIMIT = { max: 6, timeWindow: '1 minute' };

// ---- Prompt framing ----

export const SECTION_SEPARATOR = '\n\n';
export const CLOSING_LINE = 'Return the intent as JSON.';

/** Fixed server headings, one per section (never PR-derived). */
export const SECTION_HEADINGS = {
  title: '## PR title',
  body: '## PR description',
  issues: '## Linked issues',
  docs: '## Plan / specification documents',
  files: '## Changed files (path +additions −deletions, hunk headers only)',
} as const;

/** Fixed `wrapUntrusted` labels (never a path or other PR text). */
export const SECTION_LABELS = {
  title: 'pr_title',
  body: 'pr_body',
  issues: 'issues',
  docs: 'docs',
  files: 'changed_files',
  missing: 'missing_context',
} as const;
