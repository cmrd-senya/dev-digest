import type { SkillVersion } from "@devdigest/shared";

/** One line of a line diff: kept, removed (only in the old text) or added. */
export interface DiffLine {
  kind: "same" | "del" | "add";
  text: string;
}

/**
 * Line diff of `before` → `after` from a longest-common-subsequence table
 * (docs/features/skill-versions/spec.md D2). Bodies are capped at 20 000 chars,
 * so the O(n·m) table stays small.
 */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length;
  const m = b.length;
  // lcs[i * (m + 1) + j] = LCS length of a[i..] and b[j..]
  const lcs = new Int32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => lcs[i * (m + 1) + j] ?? 0;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * (m + 1) + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i]! });
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      out.push({ kind: "del", text: a[i++]! });
    } else {
      out.push({ kind: "add", text: b[j++]! });
    }
  }
  while (i < n) out.push({ kind: "del", text: a[i++]! });
  while (j < m) out.push({ kind: "add", text: b[j++]! });
  return out;
}

/** True when the diff has no added or removed line. */
export function isUnchanged(diff: DiffLine[]): boolean {
  return diff.every((l) => l.kind === "same");
}

/** What the row says about a version (spec R2.2), as an i18n key + values. */
export function versionNote(
  v: Pick<SkillVersion, "version" | "note" | "restored_from">,
): { key: "custom" | "restored" | "initial" | "updated"; values: Record<string, string | number> } {
  if (v.note) return { key: "custom", values: { note: v.note } };
  if (v.restored_from != null) return { key: "restored", values: { version: v.restored_from } };
  if (v.version === 1) return { key: "initial", values: {} };
  return { key: "updated", values: {} };
}
