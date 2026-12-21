import type {
  IntentConfidence,
  IntentModelOutput,
  IntentSource,
  IntentSourceKind,
  PrIntentRecord,
} from '@devdigest/shared';
import {
  EMPTY_SECTION,
  TRUNCATION_MARKER,
  capLine,
  clip,
  fitText,
  hunkHeaders,
  longestFitting,
  packLines,
  renderSection,
  type Count,
  type Section,
} from '../_shared/prompt-sections.js';
import {
  FILE_ENTRY_MAX_TOKENS,
  MAX_HUNKS_PER_FILE,
  MAX_SCOPE_ITEMS,
  MEANINGFUL_BODY_MIN_CHARS,
  SCOPE_ITEM_MAX,
  SECTION_HEADINGS,
  SECTION_LABELS,
  SUMMARY_MAX,
} from './constants.js';

/**
 * Pure helpers of the Intent Layer (specs/intent-layer/spec.md, SPEC-06). No
 * I/O: the service gathers the sources and hands them in. Every `count` is the
 * container tokenizer.
 */

// ---- Body and confidence (AC-32 … AC-36) ----

/**
 * AC-32: meaningful when, after removing HTML comments, Markdown heading
 * lines, empty template checkboxes and URLs, at least 40 non-whitespace
 * characters remain.
 */
export function isMeaningfulBody(body: string | null): boolean {
  if (!body) return false;
  const stripped = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^[ \t]*#{1,6}[ \t].*$/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+\[ \].*$/gm, '')
    .replace(/https?:\/\/\S+/g, '');
  return stripped.replace(/\s+/g, '').length >= MEANINGFUL_BODY_MIN_CHARS;
}

/** AC-33 … AC-35: from the sources only, never from the model (AC-36). */
export function computeConfidence(args: { bodyMeaningful: boolean; sources: IntentSource[] }): IntentConfidence {
  const read = args.sources.some(
    (s) => (s.kind === 'issue' || s.kind === 'doc') && (s.status === 'used' || s.status === 'truncated'),
  );
  if (args.bodyMeaningful && read) return 'high';
  if (args.bodyMeaningful || read) return 'medium';
  return 'low';
}

// ---- Sections (AC-37 … AC-40) ----

export type SectionResult = Section & { truncated: boolean };

/** AC-38: the title, cut to its quota with the marker. */
export function buildTitleSection(title: string, quota: number, count: Count): SectionResult {
  return fitText({ heading: SECTION_HEADINGS.title, label: SECTION_LABELS.title, body: title, quota, count });
}

/** AC-38: the body (empty → no section), cut to its quota with the marker. */
export function buildBodySection(body: string | null, quota: number, count: Count): SectionResult {
  if (!body || body.trim().length === 0) return { ...EMPTY_SECTION, truncated: false };
  return fitText({ heading: SECTION_HEADINGS.body, label: SECTION_LABELS.body, body, quota, count });
}

/** Per-entry outcome of a packed multi-entry section. */
export type EntryStatus = 'used' | 'truncated' | 'budget';

/**
 * AC-38 / AC-39: each entry is first cut so it alone fits the section (marker,
 * `truncated`), then the longest prefix in body order that fits is kept; the
 * rest is `budget`. All entries share one `<untrusted>` block.
 */
function packEntries(
  heading: string,
  label: string,
  entries: string[],
  quota: number,
  count: Count,
): { section: Section; statuses: EntryStatus[] } {
  if (entries.length === 0) return { section: EMPTY_SECTION, statuses: [] };
  const fitted = entries.map((entry) => {
    if (count(renderSection(heading, label, entry)) <= quota) return { text: entry, truncated: false };
    const cut = (k: number) => `${entry.slice(0, k)}\n${TRUNCATION_MARKER}`;
    const k = longestFitting(entry.length - 1, (i) => count(renderSection(heading, label, cut(i))) <= quota);
    return { text: cut(Math.max(0, k)), truncated: true };
  });
  const render = (n: number) =>
    renderSection(
      heading,
      label,
      fitted
        .slice(0, n)
        .map((e) => e.text)
        .join('\n\n'),
    );
  const n = Math.max(0, longestFitting(fitted.length, (k) => count(render(k)) <= quota));
  const statuses: EntryStatus[] = fitted.map((e, i) => (i >= n ? 'budget' : e.truncated ? 'truncated' : 'used'));
  if (n === 0) return { section: EMPTY_SECTION, statuses };
  const text = render(n);
  return { section: { text, tokens: count(text) }, statuses };
}

export interface IssueText {
  n: number;
  title: string;
  body: string | null;
}

export function buildIssuesSection(issues: IssueText[], quota: number, count: Count) {
  const entries = issues.map((i) => `### Issue #${i.n}: ${i.title}\n\n${i.body ?? ''}`.trimEnd());
  return packEntries(SECTION_HEADINGS.issues, SECTION_LABELS.issues, entries, quota, count);
}

export interface DocText {
  path: string;
  content: string;
}

export function buildDocsSection(docs: DocText[], quota: number, count: Count) {
  const entries = docs.map((d) => `### ${d.path}\n\n${d.content}`.trimEnd());
  return packEntries(SECTION_HEADINGS.docs, SECTION_LABELS.docs, entries, quota, count);
}

export interface IntentFile {
  path: string;
  additions: number;
  deletions: number;
  patch: string | null;
}

/** AC-30: at most `MAX_HUNKS_PER_FILE` bare hunk headers, then `+K more hunks`. */
export function fileLine(f: IntentFile): string {
  const headers = hunkHeaders(f.patch);
  const shown = headers.slice(0, MAX_HUNKS_PER_FILE);
  if (headers.length > MAX_HUNKS_PER_FILE) shown.push(`+${headers.length - MAX_HUNKS_PER_FILE} more hunks`);
  const hunks = shown.length > 0 ? ` ${shown.join(' ')}` : ' (no patch)';
  return `${f.path} +${f.additions} −${f.deletions}${hunks}`;
}

/**
 * AC-30 / AC-40: files by churn (`additions + deletions`, desc), path, +/−
 * and hunk headers only; over the quota the tail becomes `+N more files`
 * and the source is `truncated`.
 */
export function buildFilesSection(files: IntentFile[], quota: number, count: Count): SectionResult {
  if (files.length === 0) return { ...EMPTY_SECTION, truncated: false };
  const sorted = [...files].sort(
    (a, b) =>
      b.additions + b.deletions - (a.additions + a.deletions) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );
  const lines = sorted.map((f) => capLine(fileLine(f), FILE_ENTRY_MAX_TOKENS, count));
  const r = packLines({
    heading: SECTION_HEADINGS.files,
    label: SECTION_LABELS.files,
    head: [],
    lines,
    tail: (omitted) => (omitted > 0 ? `+${omitted} more files` : ''),
    quota,
    count,
    keepFirst: true,
  });
  return { text: r.text, tokens: r.tokens, truncated: r.kept < lines.length };
}

// ---- Sources ----

const KIND_LABEL: Record<IntentSourceKind, string> = {
  pr_title: 'PR title',
  pr_body: 'PR description',
  issue: 'issue',
  doc: 'doc',
  files: 'changed files',
  external: '',
};

/** AC-29: one human line per unavailable source, e.g. `issue #42: not found`. */
export function missingContext(sources: IntentSource[]): string[] {
  return sources
    .filter((s) => s.status === 'unavailable')
    .map((s) => {
      const label = KIND_LABEL[s.kind];
      const name = label ? `${label} ${s.ref}`.trim() : s.ref;
      return s.reason ? `${name}: ${s.reason}` : name;
    });
}

export function sourceCounts(sources: IntentSource[]): { used: number; truncated: number; unavailable: number } {
  const out = { used: 0, truncated: 0, unavailable: 0 };
  for (const s of sources) out[s.status]++;
  return out;
}

// ---- Output and freshness ----

/** AC-48: summary ≤ 300 chars, items ≤ 160 chars, empty items removed, ≤ 6 per list. */
export function clipOutput(out: IntentModelOutput): IntentModelOutput {
  const items = (list: string[]) =>
    list
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map((s) => clip(s, SCOPE_ITEM_MAX))
      .slice(0, MAX_SCOPE_ITEMS);
  return { summary: clip(out.summary, SUMMARY_MAX), in_scope: items(out.in_scope), out_of_scope: items(out.out_of_scope) };
}

/** AC-7 / AC-10: a legacy row (no `head_sha`) or another head is stale; no intent is not. */
export function isIntentStale(rec: Pick<PrIntentRecord, 'head_sha'> | null | undefined, currentHeadSha: string): boolean {
  if (!rec) return false;
  return rec.head_sha == null || rec.head_sha !== currentHeadSha;
}

/** AC-91: the prompt composition logged per section (sizes only, never text). */
export function promptComposition(
  sections: Record<string, string>,
  count: Count,
): { section: string; chars: number; tokens: number }[] {
  return Object.entries(sections).map(([section, text]) => ({
    section,
    chars: text.length,
    tokens: text.length > 0 ? count(text) : 0,
  }));
}
