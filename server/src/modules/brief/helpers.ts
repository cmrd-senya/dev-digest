import type { BlastRadiusReport, BriefModelOutput, ChatMessage, PrBriefRecord, Risk, ReviewFocusItem } from '@devdigest/shared';
import { wrapUntrusted } from '@devdigest/reviewer-core';
import {
  BLAST_SYMBOLS_QUOTA,
  BUDGET_MARGIN_TOKENS,
  EXPLANATION_MAX,
  FILE_ENTRY_MAX_TOKENS,
  MAX_FOCUS,
  MAX_RANGES_PER_FILE,
  MAX_RISKS,
  REASON_MAX,
  RISK_TITLE_MAX,
  SECTION_DROP_ORDER,
  SECTION_HEADINGS,
  SUMMARY_MAX,
  TRUNCATION_MARKER,
  type DropKey,
} from './constants.js';

/**
 * Pure helpers of the PR Brief (specs/pr-brief/spec.md). No I/O: the service
 * gathers the facts and hands them in. Every `count` is the container tokenizer.
 */

export type Count = (text: string) => number;

/** The seven fixed `wrapUntrusted` labels (D-b): never a path or other PR text. */
export type SectionLabel =
  | 'pr_title'
  | 'pr_body'
  | 'linked_issue'
  | 'changed_files'
  | 'blast_radius'
  | 'review_findings'
  | 'project_docs';

/** A rendered section and its token count (of the full wrapped text). */
export interface Section {
  text: string;
  tokens: number;
}

export const EMPTY_SECTION: Section = { text: '', tokens: 0 };

export interface HunkRange {
  start: number;
  end: number;
}

// ---- Paths and hunks ----

/** AC-37: trim, strip wrapping backticks, leading `./` and `/`. Case and `a/` are kept. */
export function normalizePath(p: string): string {
  let s = p.trim();
  while (s.length >= 2 && s.startsWith('`') && s.endsWith('`')) s = s.slice(1, -1).trim();
  return s.replace(/^(?:\.\/|\/)+/, '');
}

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/** AC-16 / R4: new-side line ranges from the hunk headers only. `+c,0` is an empty range. */
export function hunkRanges(patch: string | null): HunkRange[] {
  if (!patch) return [];
  const out: HunkRange[] = [];
  for (const line of patch.split('\n')) {
    const m = HUNK_HEADER.exec(line);
    if (!m) continue;
    const start = Number(m[1]);
    const len = m[2] === undefined ? 1 : Number(m[2]);
    if (len <= 0) continue;
    out.push({ start, end: start + len - 1 });
  }
  return out;
}

/** `"12-18, 40-52"`; past `max` ranges, the first `max` plus `+K more ranges`. */
export function formatRanges(ranges: HunkRange[], max: number = MAX_RANGES_PER_FILE): string {
  const shown = ranges.slice(0, max).map((r) => (r.start === r.end ? `${r.start}` : `${r.start}-${r.end}`));
  if (ranges.length > max) shown.push(`+${ranges.length - max} more ranges`);
  return shown.join(', ');
}

const ISSUE_REF = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)\b/i;

/** Q2: the issue a closing keyword points at, or null. No fallback to a bare `#N`. */
export function parseLinkedIssueRef(body: string | null): number | null {
  if (!body) return null;
  const m = ISSUE_REF.exec(body);
  return m ? Number(m[1]) : null;
}

// ---- Section rendering ----

/** The only place section text is produced (D-b): a fixed heading plus one `<untrusted>` block. */
export function renderSection(heading: string, label: SectionLabel, body: string): string {
  return `${heading}\n${wrapUntrusted(label, body)}`;
}

/** Largest k in [0, n] with `fits(k)`, assuming `fits` is monotone; -1 when even 0 fails. */
function longestFitting(n: number, fits: (k: number) => boolean): number {
  if (n <= 0) return fits(0) ? 0 : -1;
  if (fits(n)) return n;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return fits(lo) ? lo : -1;
}

/** Cut one line to at most `max` tokens, ending with `…` when cut. */
function capLine(line: string, max: number, count: Count): string {
  if (count(line) <= max) return line;
  const k = longestFitting(line.length, (i) => count(`${line.slice(0, i)}…`) <= max);
  return `${line.slice(0, Math.max(0, k))}…`;
}

/**
 * AC-25: the section as-is when it fits `quota`, else the longest body prefix
 * followed by `[truncated by DevDigest]` that fits.
 */
export function fitText(args: {
  heading: string;
  label: SectionLabel;
  body: string;
  quota: number;
  count: Count;
}): Section & { truncated: boolean } {
  const { heading, label, body, quota, count } = args;
  const full = renderSection(heading, label, body);
  const tokens = count(full);
  if (tokens <= quota) return { text: full, tokens, truncated: false };
  const cut = (k: number) => renderSection(heading, label, `${body.slice(0, k)}\n${TRUNCATION_MARKER}`);
  const k = longestFitting(body.length - 1, (i) => count(cut(i)) <= quota);
  const text = cut(Math.max(0, k));
  return { text, tokens: count(text), truncated: true };
}

/**
 * Add `lines` in order while the wrapped section fits `quota`, then verify with
 * one full count and pop tail lines (never the first) until it fits. `tail(n)`
 * renders the server line for the `n` omitted entries ('' when none).
 */
function packLines(args: {
  heading: string;
  label: SectionLabel;
  head: string[];
  lines: string[];
  tail: (omitted: number) => string;
  quota: number;
  count: Count;
  keepFirst: boolean;
}): Section & { kept: number } {
  const { heading, label, head, lines, tail, quota, count, keepFirst } = args;
  const render = (n: number) => {
    const t = tail(lines.length - n);
    return renderSection(heading, label, [...head, ...lines.slice(0, n), ...(t ? [t] : [])].join('\n'));
  };
  const base = count(render(0));
  const tailReserve = count(tail(lines.length)) + 1;
  let used = base + tailReserve;
  let n = 0;
  for (const line of lines) {
    const c = count(line) + 1;
    if (used + c > quota && !(keepFirst && n === 0)) break;
    used += c;
    n++;
  }
  let text = render(n);
  let tokens = count(text);
  while (tokens > quota && n > (keepFirst ? 1 : 0)) {
    n--;
    text = render(n);
    tokens = count(text);
  }
  return { text, tokens, kept: n };
}

export interface BriefFile {
  path: string;
  additions: number;
  deletions: number;
  patch: string | null;
}

/** AC-24 / AC-26: files by churn, hunk ranges only; the tail becomes `+N more files, +X −Y`. */
export function buildFilesSection(files: BriefFile[], quota: number, count: Count): Section {
  if (files.length === 0) return EMPTY_SECTION;
  const sorted = [...files].sort(
    (a, b) =>
      b.additions + b.deletions - (a.additions + a.deletions) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );
  const lines = sorted.map((f) => {
    const ranges = hunkRanges(f.patch);
    const hunks = ranges.length > 0 ? ` hunks: ${formatRanges(ranges)}` : ' (no patch)';
    return capLine(`${f.path} +${f.additions} −${f.deletions}${hunks}`, FILE_ENTRY_MAX_TOKENS, count);
  });
  const tail = (omitted: number) => {
    if (omitted === 0) return '';
    const rest = sorted.slice(sorted.length - omitted);
    const add = rest.reduce((s, f) => s + f.additions, 0);
    const del = rest.reduce((s, f) => s + f.deletions, 0);
    return `+${omitted} more files, +${add} −${del}`;
  };
  const r = packLines({
    heading: SECTION_HEADINGS.files,
    label: 'changed_files',
    head: [],
    lines,
    tail,
    quota,
    count,
    keepFirst: true,
  });
  return { text: r.text, tokens: r.tokens };
}

/** Unique callers in `downstream[].callers[]` report order. */
export function blastCallers(report: BlastRadiusReport): { file: string; line: number; name: string }[] {
  const seen = new Set<string>();
  const out: { file: string; line: number; name: string }[] = [];
  for (const d of report.downstream) {
    for (const c of d.callers) {
      const key = `${c.file}:${c.line}:${c.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
  }
  return out;
}

/**
 * AC-17 / AC-27 / Q8: summary + degraded line, changed symbols up to
 * `BLAST_SYMBOLS_QUOTA`, then callers in report order; the tail is `+N more callers`.
 */
export function buildBlastSection(
  report: BlastRadiusReport,
  quota: number,
  count: Count,
  opts: { includeCallers: boolean },
): Section & { omittedCallers: number } {
  const heading = SECTION_HEADINGS.blast;
  const callers = blastCallers(report);
  const head = [
    `summary: ${report.summary}`,
    `degraded: ${report.degraded ? (report.reason ?? 'yes') : 'no'}`,
  ];

  const symbolLines: string[] = [];
  let symTokens = 0;
  for (const s of report.changed_symbols) {
    const line = capLine(`- ${s.name} ${s.kind} ${s.file}`, FILE_ENTRY_MAX_TOKENS, count);
    const c = count(line) + 1;
    if (symTokens + c > BLAST_SYMBOLS_QUOTA) break;
    symTokens += c;
    symbolLines.push(line);
  }
  const moreSymbols = report.changed_symbols.length - symbolLines.length;
  if (report.changed_symbols.length > 0) {
    head.push('changed symbols:', ...symbolLines);
    if (moreSymbols > 0) head.push(`+${moreSymbols} more symbols`);
  }

  // The head alone must fit; a pathological summary is cut like any text.
  const headBody = head.join('\n');
  const headFit = fitText({ heading, label: 'blast_radius', body: headBody, quota, count });
  if (headFit.truncated || !opts.includeCallers || callers.length === 0) {
    return { text: headFit.text, tokens: headFit.tokens, omittedCallers: callers.length };
  }

  const lines = callers.map((c) => capLine(`- ${c.file}:${c.line} (${c.name})`, FILE_ENTRY_MAX_TOKENS, count));
  const r = packLines({
    heading,
    label: 'blast_radius',
    head: [...head, 'callers:'],
    lines,
    tail: (n) => (n > 0 ? `+${n} more callers` : ''),
    quota,
    count,
    keepFirst: false,
  });
  if (r.tokens > quota) {
    return { text: headFit.text, tokens: headFit.tokens, omittedCallers: callers.length };
  }
  return { text: r.text, tokens: r.tokens, omittedCallers: callers.length - r.kept };
}

// ---- Findings ----

export interface BriefFinding {
  title: string;
  severity: string;
  file: string;
  line: number;
}

export interface ReviewWithFindings {
  review: { agentId: string | null };
  findings: { title: string; severity: string; file: string; startLine: number; dismissedAt: Date | null }[];
}

/**
 * AC-18 / Q9: the latest review per agent (input is newest first; a null agent
 * is its own agent), dismissed findings excluded. Order is applied by
 * `buildFindingsSection`.
 */
export function latestFindings(reviewsNewestFirst: ReviewWithFindings[]): BriefFinding[] {
  const seen = new Set<string>();
  const out: BriefFinding[] = [];
  for (const r of reviewsNewestFirst) {
    const key = r.review.agentId ?? '\u0000null';
    if (seen.has(key)) continue;
    seen.add(key);
    for (const f of r.findings) {
      if (f.dismissedAt) continue;
      out.push({ title: f.title, severity: f.severity, file: f.file, line: f.startLine });
    }
  }
  return out;
}

const SEVERITY_RANK: Record<string, number> = { CRITICAL: 0, WARNING: 1, SUGGESTION: 2 };
const rank = (s: string) => SEVERITY_RANK[s] ?? 3;

/** Findings by severity, then input order; the tail is `+N more findings`. */
export function buildFindingsSection(findings: BriefFinding[], quota: number, count: Count): Section {
  if (findings.length === 0) return EMPTY_SECTION;
  const sorted = findings
    .map((f, i) => ({ f, i }))
    .sort((a, b) => rank(a.f.severity) - rank(b.f.severity) || a.i - b.i)
    .map((x) => x.f);
  const lines = sorted.map((f) =>
    capLine(`- [${f.severity}] ${f.title} — ${f.file}:${f.line}`, FILE_ENTRY_MAX_TOKENS, count),
  );
  const r = packLines({
    heading: SECTION_HEADINGS.findings,
    label: 'review_findings',
    head: [],
    lines,
    tail: (n) => (n > 0 ? `+${n} more findings` : ''),
    quota,
    count,
    keepFirst: true,
  });
  return { text: r.text, tokens: r.tokens };
}

// ---- Docs ----

/**
 * AC-25 / AC-28 / Q7: each doc truncated so it alone fits the section, then the
 * longest path-ordered prefix that fits; the rest is dropped from the end.
 */
export function buildDocsSection(
  docs: { path: string; content: string }[],
  quota: number,
  count: Count,
): Section & { sent: string[] } {
  if (docs.length === 0) return { ...EMPTY_SECTION, sent: [] };
  const heading = SECTION_HEADINGS.docs;
  const entries = docs.map((d) => {
    const entry = `### ${d.path}\n${d.content}`;
    if (count(renderSection(heading, 'project_docs', entry)) <= quota) return { path: d.path, text: entry };
    const cut = (k: number) => `${entry.slice(0, k)}\n${TRUNCATION_MARKER}`;
    const k = longestFitting(entry.length - 1, (i) => count(renderSection(heading, 'project_docs', cut(i))) <= quota);
    return { path: d.path, text: cut(Math.max(0, k)) };
  });
  const render = (n: number) =>
    renderSection(
      heading,
      'project_docs',
      entries
        .slice(0, n)
        .map((e) => e.text)
        .join('\n\n'),
    );
  const n = longestFitting(entries.length, (k) => count(render(k)) <= quota);
  if (n <= 0) return { ...EMPTY_SECTION, sent: [] };
  const text = render(n);
  return { text, tokens: count(text), sent: entries.slice(0, n).map((e) => e.path) };
}

// ---- Total budget ----

/** Tokens of the complete submitted messages. */
export function messagesTokens(messages: ChatMessage[], count: Count): number {
  return messages.reduce((s, m) => s + count(m.content), 0);
}

/**
 * AC-24 / AC-29: build the messages, count them whole, and drop sections in
 * `SECTION_DROP_ORDER` while over budget. When still over after all four, the
 * body is re-fitted to its quota minus the overshoot and a margin.
 * `build(dropped, bodyQuota)` must assemble the exact messages to submit.
 */
export function enforceTotalBudget(args: {
  build: (dropped: readonly DropKey[], bodyQuota: number) => ChatMessage[];
  count: Count;
  budget: number;
  bodyQuota: number;
}): { messages: ChatMessage[]; total: number; droppedSections: DropKey[]; bodyQuota: number } {
  const { build, count, budget } = args;
  let bodyQuota = args.bodyQuota;
  const dropped: DropKey[] = [];
  let messages = build(dropped, bodyQuota);
  let total = messagesTokens(messages, count);
  for (const key of SECTION_DROP_ORDER) {
    if (total <= budget) break;
    dropped.push(key);
    messages = build(dropped, bodyQuota);
    total = messagesTokens(messages, count);
  }
  // Last resort: shrink the body. Re-checked; a few rounds at most.
  for (let i = 0; i < 3 && total > budget && bodyQuota > 0; i++) {
    bodyQuota = Math.max(0, bodyQuota - (total - budget) - BUDGET_MARGIN_TOKENS);
    messages = build(dropped, bodyQuota);
    total = messagesTokens(messages, count);
  }
  return { messages, total, droppedSections: dropped, bodyQuota };
}

// ---- Grounding (AC-37 … AC-47) ----

/** Trim, then cut to `max` chars (ellipsis included) ending with `…` when cut. */
export function clip(text: string, max: number): string {
  const s = text.trim();
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

export interface GroundContext {
  /** PR file path → new-side hunk ranges. */
  prFiles: Map<string, HunkRange[]>;
  /** Blast caller file → caller lines. Empty when Blast is degraded or empty (AC-39). */
  callers: Map<string, Set<number>>;
}

export interface GroundedBrief {
  summary: string;
  risks: Risk[];
  review_focus: ReviewFocusItem[];
  dropped: { risks: number; review_focus: number };
}

/** Server grounding of the model output: paths, lines, caps and clipping. */
export function groundBrief(output: BriefModelOutput, ctx: GroundContext): GroundedBrief {
  const grounded = (p: string) => ctx.prFiles.has(p) || ctx.callers.has(p);
  const dropped = { risks: 0, review_focus: 0 };

  const risks: Risk[] = [];
  for (const r of output.risks) {
    const refs = [...new Set(r.file_refs.map(normalizePath))].filter((p) => p.length > 0 && grounded(p));
    if (refs.length === 0) {
      dropped.risks++;
      continue;
    }
    risks.push({
      kind: r.kind.trim().toLowerCase(),
      title: clip(r.title, RISK_TITLE_MAX),
      explanation: clip(r.explanation, EXPLANATION_MAX),
      severity: r.severity,
      file_refs: refs,
    });
  }

  const focus: ReviewFocusItem[] = [];
  for (const f of output.review_focus) {
    const file = normalizePath(f.file);
    if (!file || !grounded(file)) {
      dropped.review_focus++;
      continue;
    }
    const line = f.line;
    const inHunk = line != null && (ctx.prFiles.get(file) ?? []).some((h) => line >= h.start && line <= h.end);
    const isCaller = line != null && (ctx.callers.get(file)?.has(line) ?? false);
    focus.push({ file, line: inHunk || isCaller ? line : null, reason: clip(f.reason, REASON_MAX) });
  }

  return {
    summary: clip(output.summary, SUMMARY_MAX),
    risks: risks.slice(0, MAX_RISKS),
    review_focus: focus.slice(0, MAX_FOCUS),
    dropped,
  };
}

/** AC-13. */
export function isStale(brief: Pick<PrBriefRecord, 'head_sha'> | null, currentHeadSha: string): boolean {
  return brief != null && brief.head_sha !== currentHeadSha;
}
