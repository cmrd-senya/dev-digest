import type { SpecFile } from "@devdigest/shared";

export interface ContextRow {
  path: string;
  attached: boolean;
  /** Attached, but not in the current doc list (deleted / renamed / over the cap). */
  missing: boolean;
  /** The list entry; absent for a missing row. */
  doc?: SpecFile;
}

/**
 * Rows for a Context tab (AC-21, AC-29): attached paths first in saved order
 * (missing ones included), then the unattached docs by path. `filter` matches
 * the path and only hides rows; it never changes the saved order (AC-22).
 */
export function buildContextRows(docs: SpecFile[], attached: string[], filter: string): ContextRow[] {
  const byPath = new Map(docs.map((d) => [d.path, d]));
  const attachedSet = new Set(attached);
  const rows: ContextRow[] = [
    ...attached.map((path) => {
      const doc = byPath.get(path);
      return { path, attached: true, missing: !doc, ...(doc ? { doc } : {}) };
    }),
    ...docs
      .filter((d) => !attachedSet.has(d.path))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map((doc) => ({ path: doc.path, attached: false, missing: false, doc })),
  ];
  const q = filter.trim().toLowerCase();
  return q ? rows.filter((r) => r.path.toLowerCase().includes(q)) : rows;
}

/** Tokens that reach the prompt (AC-23): the `effective` paths found in the list. */
export function promptTokens(docs: SpecFile[], effective: string[]): number {
  const tokens = new Map(docs.map((d) => [d.path, d.tokens ?? 0]));
  return effective.reduce((sum, path) => sum + (tokens.get(path) ?? 0), 0);
}
