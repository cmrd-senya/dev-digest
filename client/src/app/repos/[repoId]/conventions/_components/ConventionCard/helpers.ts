/** Pure helpers for ConventionCard. */
import type { ConventionCandidate } from "@devdigest/shared";

type Evidence = Pick<ConventionCandidate, "evidence_path" | "evidence_start_line" | "evidence_end_line">;

/** `path:a-b`, `path:a` for one line, or the bare path when lines are unknown. */
export function evidenceLabel(c: Evidence): string {
  const a = c.evidence_start_line;
  const b = c.evidence_end_line;
  if (a == null) return c.evidence_path;
  return b != null && b !== a ? `${c.evidence_path}:${a}-${b}` : `${c.evidence_path}:${a}`;
}

/** GitHub blob URL of the evidence at the repo's default branch, with a line anchor. */
export function evidenceUrl(
  repo: { owner: string; name: string; default_branch: string },
  c: Evidence,
): string {
  const path = c.evidence_path.split("/").map(encodeURIComponent).join("/");
  const base = `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/blob/${encodeURIComponent(repo.default_branch)}/${path}`;
  const a = c.evidence_start_line;
  const b = c.evidence_end_line;
  if (a == null) return base;
  return b != null && b !== a ? `${base}#L${a}-L${b}` : `${base}#L${a}`;
}

/** Confidence as a whole percentage, clamped to 0..100. */
export function confidencePct(confidence: number): number {
  return Math.round(Math.min(1, Math.max(0, confidence)) * 100);
}
