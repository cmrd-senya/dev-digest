/**
 * PR list FINDINGS column: pick the latest review of each agent on a PR and sum
 * their findings per severity, plus a capped preview for the hover card.
 * Pure functions; the route feeds them rows from two queries (no N+1).
 * Spec: docs/features/pr-findings-column/spec.md
 */
import type { PrFindingPreview, PrFindingsSummary, Severity } from '@devdigest/shared';

/**
 * Max findings shipped per PR **per severity** for the hover preview (counts are
 * never capped). Per level, so hovering any severity icon always has items even
 * when another level has many findings.
 */
export const PREVIEW_LIMIT_PER_SEVERITY = 10;
/** Rationale is cut to this many characters in the preview. */
export const RATIONALE_MAX = 240;

const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 0, WARNING: 1, SUGGESTION: 2 };

export interface ReviewRow {
  id: string;
  prId: string;
  agentId: string | null;
}

export interface FindingRow {
  id: string;
  reviewId: string;
  severity: string;
  title: string;
  category: string;
  file: string;
  startLine: number;
  endLine: number;
  confidence: number;
  rationale: string;
  agentName: string | null;
}

/**
 * Given reviews ordered NEWEST FIRST, return the latest review id per (PR, agent),
 * grouped by PR. Reviews without an agent count as one more agent.
 */
export function latestReviewIdsByPr(reviewsNewestFirst: ReviewRow[]): Map<string, string[]> {
  const seen = new Set<string>();
  const byPr = new Map<string, string[]>();
  for (const r of reviewsNewestFirst) {
    const key = `${r.prId}\u0000${r.agentId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ids = byPr.get(r.prId) ?? [];
    ids.push(r.id);
    byPr.set(r.prId, ids);
  }
  return byPr;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function isSeverity(v: string): v is Severity {
  return v in SEVERITY_RANK;
}

/**
 * Sum findings per severity over the given latest reviews and build the preview.
 * Findings with a severity outside the contract enum are ignored.
 */
export function summarizeFindings(reviewIds: string[], findings: FindingRow[]): PrFindingsSummary {
  const wanted = new Set(reviewIds);
  const summary: PrFindingsSummary = {
    CRITICAL: 0,
    WARNING: 0,
    SUGGESTION: 0,
    runs: reviewIds.length,
    preview: [],
  };
  const items: PrFindingPreview[] = [];
  for (const f of findings) {
    if (!wanted.has(f.reviewId) || !isSeverity(f.severity)) continue;
    summary[f.severity] += 1;
    items.push({
      id: f.id,
      severity: f.severity,
      title: f.title,
      category: f.category,
      file: f.file,
      start_line: f.startLine,
      end_line: f.endLine,
      confidence: f.confidence,
      rationale: truncate(f.rationale, RATIONALE_MAX),
      agent_name: f.agentName,
    });
  }
  items.sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.confidence - a.confidence,
  );
  const kept: Record<Severity, number> = { CRITICAL: 0, WARNING: 0, SUGGESTION: 0 };
  summary.preview = items.filter((f) => ++kept[f.severity] <= PREVIEW_LIMIT_PER_SEVERITY);
  return summary;
}
