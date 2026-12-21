import type { ChatMessage } from '@devdigest/shared';
import { wrapUntrusted } from '@devdigest/reviewer-core';

/**
 * Pure prompt-budget helpers shared by modules that build a token-budgeted
 * prompt from PR facts (PR Brief, Intent Layer). Moved unchanged from
 * `modules/brief/helpers.ts`; every `count` is the container tokenizer.
 * Each section is a fixed server heading plus exactly one `<untrusted>` block.
 */

export type Count = (text: string) => number;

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

/** Marker appended to text cut to its quota. */
export const TRUNCATION_MARKER = '[truncated by DevDigest]';

// ---- Paths and hunks ----

/** Trim, strip wrapping backticks, leading `./` and `/`. Case and `a/` are kept. */
export function normalizePath(p: string): string {
  let s = p.trim();
  while (s.length >= 2 && s.startsWith('`') && s.endsWith('`')) s = s.slice(1, -1).trim();
  return s.replace(/^(?:\.\/|\/)+/, '');
}

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/** New-side line ranges from the hunk headers only. `+c,0` is an empty range. */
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

/**
 * The hunk headers of a patch as `@@ -a,b +c,d @@`, without the context tail
 * after the second `@@` and without any body line (SPEC-06 AC-30).
 */
export function hunkHeaders(patch: string | null): string[] {
  if (!patch) return [];
  const out: string[] = [];
  for (const line of patch.split('\n')) {
    const m = HUNK_HEADER.exec(line);
    if (m) out.push(m[0]);
  }
  return out;
}

// ---- Section rendering ----

/** The only place section text is produced: a fixed heading plus one `<untrusted>` block. */
export function renderSection(heading: string, label: string, body: string): string {
  return `${heading}\n${wrapUntrusted(label, body)}`;
}

/** Largest k in [0, n] with `fits(k)`, assuming `fits` is monotone; -1 when even 0 fails. */
export function longestFitting(n: number, fits: (k: number) => boolean): number {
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
export function capLine(line: string, max: number, count: Count): string {
  if (count(line) <= max) return line;
  const k = longestFitting(line.length, (i) => count(`${line.slice(0, i)}…`) <= max);
  return `${line.slice(0, Math.max(0, k))}…`;
}

/**
 * The section as-is when it fits `quota`, else the longest body prefix
 * followed by `[truncated by DevDigest]` that fits.
 */
export function fitText(args: {
  heading: string;
  label: string;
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
export function packLines(args: {
  heading: string;
  label: string;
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

// ---- Totals and output ----

/** Tokens of the complete submitted messages. */
export function messagesTokens(messages: ChatMessage[], count: Count): number {
  return messages.reduce((s, m) => s + count(m.content), 0);
}

/** Trim, then cut to `max` chars (ellipsis included) ending with `…` when cut. */
export function clip(text: string, max: number): string {
  const s = text.trim();
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}
