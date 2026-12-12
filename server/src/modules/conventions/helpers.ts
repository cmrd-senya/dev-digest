import { CATEGORY_MAX, MIN_SNIPPET_CHARS, RULE_MAX, SNIPPET_MAX_LINES } from './constants.js';

/**
 * Pure helpers of the Conventions Extractor (docs/features/conventions-extractor/spec.md).
 * No I/O: the service reads files and hands their text in.
 */

/** What the model returns per candidate (before grounding). */
export interface RawCandidate {
  rule: string;
  category: string;
  evidence_path: string;
  evidence_snippet: string;
  confidence: number;
}

/** A candidate that passed the grounding gate, ready to insert. */
export interface GroundedCandidate {
  rule: string;
  category: string;
  evidencePath: string;
  evidenceSnippet: string;
  evidenceStartLine: number;
  evidenceEndLine: number;
  confidence: number;
}

/** Why a candidate was dropped (logged as counts, never shown to the model). */
export type DropReason = 'empty' | 'path_not_sampled' | 'file_unreadable' | 'snippet_too_short' | 'snippet_not_found';

/** An accepted or rejected convention: the re-scan dedupe baseline (spec R5.2). */
export interface KeptConvention {
  rule: string;
  evidencePath: string | null;
  evidenceSnippet: string | null;
}

export type GroundResult = { ok: true; value: GroundedCandidate } | { ok: false; reason: DropReason };

/** Normalize a repo-relative path the way the samples are keyed (`./a/b` → `a/b`). */
export function normalizePath(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

/** Lines of `s` without trailing `\r`. */
function splitLines(s: string): string[] {
  return s.split('\n').map((l) => l.replace(/\r$/, ''));
}

/**
 * Locate `snippet` in `file` and return its 1-based inclusive line range, or
 * null (spec R4.3). Every non-blank snippet line, trimmed, must equal a WHOLE
 * file line, trimmed, and the lines must be consecutive non-blank file lines
 * (models often re-indent or drop blank lines when quoting). A fragment of a
 * line never matches, so a hallucinated `});` cannot anchor to unrelated code.
 */
export function locateSnippet(file: string, snippet: string): { start: number; end: number } | null {
  const want = splitLines(snippet)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (want.length === 0) return null;
  const lines = splitLines(file);
  // Indices of non-blank file lines, so blank lines inside the snippet's span are skipped.
  const nonBlank: number[] = [];
  lines.forEach((l, i) => {
    if (l.trim().length > 0) nonBlank.push(i);
  });
  for (let k = 0; k + want.length <= nonBlank.length; k++) {
    let match = true;
    for (let j = 0; j < want.length; j++) {
      if (lines[nonBlank[k + j]!]!.trim() !== want[j]) {
        match = false;
        break;
      }
    }
    if (match) return { start: nonBlank[k]! + 1, end: nonBlank[k + want.length - 1]! + 1 };
  }
  return null;
}

/** Non-whitespace characters of a snippet (the minimum-evidence check). */
export function snippetWeight(snippet: string): number {
  return snippet.replace(/\s+/g, '').length;
}

/** The snippet as it appears in the file (exact text of the matched lines), capped. */
export function sliceLines(file: string, start: number, end: number): string {
  const last = Math.min(end, start + SNIPPET_MAX_LINES - 1);
  return splitLines(file)
    .slice(start - 1, last)
    .join('\n');
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/**
 * The grounding gate (spec R4). `files` maps every path SENT to the model to its
 * content (null = unreadable). The model's own line numbers are never used.
 */
export function groundCandidate(raw: RawCandidate, files: Map<string, string | null>): GroundResult {
  const rule = raw.rule.trim().slice(0, RULE_MAX);
  const path = normalizePath(raw.evidence_path);
  if (!rule || !path || !raw.evidence_snippet.trim()) return { ok: false, reason: 'empty' };
  if (!files.has(path)) return { ok: false, reason: 'path_not_sampled' };
  const content = files.get(path);
  if (content == null) return { ok: false, reason: 'file_unreadable' };
  if (snippetWeight(raw.evidence_snippet) < MIN_SNIPPET_CHARS) return { ok: false, reason: 'snippet_too_short' };
  const loc = locateSnippet(content, raw.evidence_snippet);
  if (!loc) return { ok: false, reason: 'snippet_not_found' };
  return {
    ok: true,
    value: {
      rule,
      category: raw.category.trim().toLowerCase().slice(0, CATEGORY_MAX),
      evidencePath: path,
      evidenceSnippet: sliceLines(content, loc.start, loc.end),
      evidenceStartLine: loc.start,
      evidenceEndLine: Math.min(loc.end, loc.start + SNIPPET_MAX_LINES - 1),
      confidence: clamp01(raw.confidence),
    },
  };
}

/** Key for "same rule" comparisons: lowercase, alphanumerics only. */
export function ruleKey(rule: string): string {
  return rule.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Key for "same evidence" comparisons: path + whitespace-collapsed snippet. */
export function evidenceKey(path: string, snippet: string): string {
  return `${normalizePath(path)}::${snippet.replace(/\s+/g, ' ').trim()}`;
}

/**
 * Re-scan dedupe (spec R5.2): drop candidates that repeat a kept (accepted or
 * rejected) convention, or each other, by rule or by evidence.
 */
export function dedupeCandidates(
  fresh: GroundedCandidate[],
  kept: KeptConvention[],
): GroundedCandidate[] {
  const rules = new Set(kept.map((k) => ruleKey(k.rule)));
  const evidence = new Set(
    kept.filter((k) => k.evidencePath && k.evidenceSnippet).map((k) => evidenceKey(k.evidencePath!, k.evidenceSnippet!)),
  );
  const out: GroundedCandidate[] = [];
  for (const c of fresh) {
    const rk = ruleKey(c.rule);
    const ek = evidenceKey(c.evidencePath, c.evidenceSnippet);
    if (rules.has(rk) || evidence.has(ek)) continue;
    rules.add(rk);
    evidence.add(ek);
    out.push(c);
  }
  return out;
}

/**
 * Where to look for config files: the repo root, then the top-level folders the
 * sampled sources live in (monorepo packages such as `server/`, `client/`), in
 * order of first appearance, at most `maxDirs` in total. Returns candidate paths.
 */
export function configCandidates(sourcePaths: string[], configNames: readonly string[], maxDirs: number): string[] {
  const dirs = [''];
  for (const p of sourcePaths) {
    const slash = p.indexOf('/');
    if (slash <= 0) continue;
    const top = `${p.slice(0, slash)}/`;
    if (!dirs.includes(top)) dirs.push(top);
    if (dirs.length >= maxDirs) break;
  }
  return dirs.flatMap((d) => configNames.map((n) => `${d}${n}`));
}

/** Truncate a sampled file for the prompt: at most `maxLines` lines and `maxBytes` chars. */
export function truncateForPrompt(content: string, maxLines: number, maxChars: number): string {
  const lines = content.split('\n');
  let out = lines.slice(0, maxLines).join('\n');
  if (out.length > maxChars) out = out.slice(0, maxChars);
  return out.length < content.length ? `${out}\n… (truncated)` : out;
}
