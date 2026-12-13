import type { ContextCategory } from '@devdigest/shared';
import { DOC_EXTENSIONS, TRUNCATION_MARKER } from './constants.js';

/**
 * Pure Project Context logic (specs/project-context/spec.md). No I/O: the
 * token counter is passed in so tests can use a char counter.
 */

export type CountTokens = (text: string) => number;

/** True when `name` ends in a doc extension (case-insensitive). */
export function isDocFile(name: string): boolean {
  const lower = name.toLowerCase();
  return DOC_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Category from the path (AC-3), first matching rule wins. Only directory
 * segments count for `specs` / `docs` / `insights`; `LEARNINGS.md` is matched
 * against the file name. All matches are case-insensitive.
 */
export function categoryOf(path: string): ContextCategory {
  const segments = path.split('/');
  const file = (segments.pop() ?? '').toLowerCase();
  const dirs = segments.map((s) => s.toLowerCase());
  if (dirs.some((d) => d === 'specs' || d === 'spec')) return 'specs';
  if (dirs.some((d) => d === 'docs' || d === 'doc')) return 'docs';
  if (dirs.includes('insights') || file === 'learnings.md') return 'insights';
  return 'other';
}

/**
 * The doc list that reaches the prompt (AC-35): own attachments first, then
 * the inherited ones in the given order; a repeated path keeps its first position.
 */
export function resolveDocList(own: readonly string[], inherited: readonly { path: string }[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const path of [...own, ...inherited.map((i) => i.path)]) {
    if (seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}

/** One `specs` entry: a `path:` line, a blank line, then the content (AC-37). */
export function specEntry(path: string, content: string): string {
  return `path: ${path}\n\n${content}`;
}

/**
 * Cut `text` to at most `max` tokens (AC-39): the longest character prefix whose
 * count is ≤ max, found by binary search, then `\n[truncated by DevDigest]`.
 * The marker is not counted against `max`.
 */
export function truncateToTokens(
  text: string,
  max: number,
  count: CountTokens,
): { text: string; truncated: boolean } {
  if (count(text) <= max) return { text, truncated: false };
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (count(text.slice(0, mid)) <= max) lo = mid;
    else hi = mid - 1;
  }
  return { text: `${text.slice(0, lo)}\n${TRUNCATION_MARKER}`, truncated: true };
}

/**
 * Keep entries while the running token sum stays ≤ max (AC-40). The first entry
 * that would push it over is skipped, and so is every entry after it.
 */
export function applyBudget<T extends { path: string; text: string }>(
  entries: readonly T[],
  max: number,
  count: CountTokens,
): { sent: T[]; skipped: T[]; tokens: number } {
  const sent: T[] = [];
  let tokens = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const n = count(entry.text);
    if (tokens + n > max) return { sent, skipped: entries.slice(i), tokens };
    tokens += n;
    sent.push(entry);
  }
  return { sent, skipped: [], tokens };
}
