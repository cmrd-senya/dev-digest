/**
 * Pure unified-diff helpers for blast radius (spec R6.1, R6.2). The index is
 * built from the base branch, so a PR's changes are located by the OLD-side
 * line numbers of its hunks; declarations the PR adds come from `+` lines.
 */
import { SUPPORTED_EXT } from './constants.js';

export interface PatchChanges {
  /** Old-side line numbers of removed (`-`) lines. */
  removed: number[];
  /** Old-side insertion points: `p` = added lines sit between old lines p-1 and p. */
  insertions: number[];
  /** Top-level declarations on added lines (may already exist at base). */
  addedDecls: { name: string; kind: string }[];
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/;

/** Parse a GitHub `patch` (hunks only, no file headers). Never throws. */
export function parsePatch(patch: string, file?: string): PatchChanges {
  const out: PatchChanges = { removed: [], insertions: [], addedDecls: [] };
  const declsWanted = file === undefined || SUPPORTED_EXT.some((e) => file.toLowerCase().endsWith(e));
  let oldLine = 0;
  let inHunk = false;
  for (const line of patch.split('\n')) {
    const h = HUNK_RE.exec(line);
    if (h) {
      const start = Number(h[1]);
      // `-a,0`: nothing removed; `a` is the line BEFORE the insertion point.
      oldLine = h[2] === '0' ? start + 1 : start;
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    const tag = line[0];
    if (tag === '+') {
      out.insertions.push(oldLine);
      if (declsWanted) {
        const decl = topLevelDecl(line.slice(1));
        if (decl) out.addedDecls.push(decl);
      }
    } else if (tag === '-') {
      out.removed.push(oldLine);
      oldLine += 1;
    } else if (tag === ' ') {
      oldLine += 1;
    }
    // `\ No newline at end of file` and blank trailing lines: ignored.
  }
  return out;
}

/**
 * Does the diff change the old-side range `[start, end]`? A removed line inside
 * it, or added lines inserted strictly inside it (after `start`, up to `end`).
 * Lines added right before a declaration or right after its last line do not
 * change it.
 */
export function touchesRange(changes: PatchChanges, start: number, end: number): boolean {
  if (changes.removed.some((r) => r >= start && r <= end)) return true;
  return changes.insertions.some((p) => p > start && p <= end);
}

/**
 * Does every change inside `outer` fall inside one of `inner` (ranges nested
 * in it)? Then `outer` (a class around a changed method) only contains the
 * change, and the inner symbols already stand for it (spec R6.9).
 */
export function changesCoveredBy(
  changes: PatchChanges,
  outer: { start: number; end: number },
  inner: { start: number; end: number }[],
): boolean {
  if (inner.length === 0) return false;
  const removedOk = changes.removed
    .filter((r) => r >= outer.start && r <= outer.end)
    .every((r) => inner.some((i) => r >= i.start && r <= i.end));
  const insertOk = changes.insertions
    .filter((p) => p > outer.start && p <= outer.end)
    .every((p) => inner.some((i) => p > i.start && p <= i.end));
  return removedOk && insertOk;
}

const NAME = '([A-Za-z_$][\\w$]*)';
const DECL_PATTERNS: { re: RegExp; kind: string }[] = [
  { re: new RegExp(`^(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s*\\*?\\s*${NAME}`), kind: 'function' },
  { re: new RegExp(`^(?:export\\s+)?(?:default\\s+)?(?:abstract\\s+)?class\\s+${NAME}`), kind: 'class' },
  { re: new RegExp(`^(?:export\\s+)?interface\\s+${NAME}`), kind: 'interface' },
  { re: new RegExp(`^(?:export\\s+)?type\\s+${NAME}\\s*[=<]`), kind: 'type' },
  { re: new RegExp(`^(?:export\\s+)?(?:const\\s+)?enum\\s+${NAME}`), kind: 'enum' },
  {
    re: new RegExp(
      `^(?:export\\s+)?(?:const|let|var)\\s+${NAME}\\s*(?::[^=]+)?=\\s*(?:async\\s*)?(?:function\\b|\\([^)]*\\)\\s*(?::[^=]*)?=>|[A-Za-z_$][\\w$]*\\s*=>)`,
    ),
    kind: 'function',
  },
  { re: new RegExp(`^export\\s+(?:const|let|var)\\s+${NAME}`), kind: 'const' },
];

/** A declaration starting at column 0 of an added line, or null. */
function topLevelDecl(text: string): { name: string; kind: string } | null {
  if (/^\s/.test(text)) return null; // indented: nested, not a module-level symbol
  for (const { re, kind } of DECL_PATTERNS) {
    const m = re.exec(text);
    if (m?.[1]) return { name: m[1], kind };
  }
  return null;
}
