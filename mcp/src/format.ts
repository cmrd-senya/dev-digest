import type { RunDetail } from '@devdigest/shared';
import { CONTENT_TRUST, toText, type UntrustedKeys } from './result.js';
import {
  SEVERITIES,
  type FindingOut,
  type RunFindings,
  type RunStatus,
  type SeverityName,
  type VerdictName,
} from './schemas.js';

/** Hard cap on the text copy of one result (~6k tokens; Claude Code warns at 10k). */
export const TEXT_BUDGET_CHARS = 24_000;

export const LIMITS = {
  title: 160,
  rationale: 300,
  suggestion: 200,
  description: 200,
  rule: 300,
  snippet: 400,
  path: 300,
} as const;

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

const SEVERITY_RANK: Record<SeverityName, number> = { CRITICAL: 0, WARNING: 1, SUGGESTION: 2 };

export function normalizeStatus(status: string | null): RunStatus {
  return status === 'done' || status === 'failed' || status === 'cancelled' ? status : 'running';
}

/**
 * Computed, never taken from the model (spec R3.1, same rule as
 * reviewer-core toGitHubReview): no findings → approve; findings that trip the
 * agent's gate → request_changes; otherwise comment. Null until the run is done.
 */
export function computeVerdict(status: RunStatus, findings: number, blockers: number | null): VerdictName | null {
  if (status !== 'done') return null;
  if (findings === 0) return 'approve';
  if ((blockers ?? 0) > 0) return 'request_changes';
  return 'comment';
}

export function nextStepFor(status: RunStatus, runId: string, from: 'run' | 'get'): string | null {
  switch (status) {
    case 'running':
      return from === 'run'
        ? `Review still running. Call get_findings with run_id=${runId} in about 60 s.`
        : `Still running. Call get_findings again in about 30 s.`;
    case 'failed':
      return "Check the agent's provider key in DevDigest Settings, then start a new review with run_agent_on_pr.";
    case 'cancelled':
      return 'The run was cancelled. Start a new review with run_agent_on_pr.';
    default:
      return null;
  }
}

/**
 * Projects a run + review onto the concise RunFindings shape: severity counts
 * over all findings, then the filtered list sorted by severity and confidence,
 * cut to `limit` and to the text budget.
 */
export function toRunFindings(
  detail: RunDetail,
  opts: { severityMin: SeverityName; limit: number; from: 'run' | 'get'; repo?: string; pr?: number },
): RunFindings {
  const { run, review } = detail;
  const status = normalizeStatus(run.status);
  const all = review?.findings ?? [];
  const counts = { critical: 0, warning: 0, suggestion: 0 };
  for (const f of all) {
    if (f.severity === 'CRITICAL') counts.critical++;
    else if (f.severity === 'WARNING') counts.warning++;
    else counts.suggestion++;
  }
  const minRank = SEVERITY_RANK[opts.severityMin];
  const selected = all
    .filter((f) => SEVERITY_RANK[f.severity] <= minRank)
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.confidence - a.confidence);

  const findings: FindingOut[] = selected.slice(0, opts.limit).map((f) => ({
    id: f.id,
    severity: SEVERITIES.includes(f.severity) ? f.severity : 'SUGGESTION',
    category: f.category,
    title: truncate(f.title, LIMITS.title),
    file: truncate(f.file, LIMITS.path),
    start_line: f.start_line,
    end_line: f.end_line,
    rationale: truncate(f.rationale, LIMITS.rationale),
    suggestion: f.suggestion ? truncate(f.suggestion, LIMITS.suggestion) : null,
    confidence: f.confidence,
  }));

  const result: RunFindings = {
    status,
    run_id: run.run_id,
    repo: opts.repo ?? run.repo,
    pr: opts.pr ?? run.pr_number,
    agent_id: run.agent_id,
    agent_name: run.agent_name,
    verdict: computeVerdict(status, all.length, run.blockers),
    score: status === 'done' ? (review?.score ?? run.score) : null,
    counts,
    total_findings: all.length,
    returned: findings.length,
    truncated: findings.length < selected.length,
    findings,
    cost_usd: run.cost_usd ?? null,
    error: status === 'failed' || status === 'cancelled' ? run.error : null,
    next_step: nextStepFor(status, run.run_id, opts.from),
    content_trust: CONTENT_TRUST,
  };
  return fitBudget(result, 'findings');
}

/** Drops list items from the end until the text copy fits TEXT_BUDGET_CHARS. */
export function fitBudget<T extends { returned: number; truncated: boolean } & Record<string, unknown>>(
  result: T,
  listKey: keyof T & string,
  untrustedKeys: UntrustedKeys<T> = listKey,
): T {
  const list = result[listKey] as unknown[];
  let out = result;
  while (list.length > 0 && toText(out, untrustedKeys).length > TEXT_BUDGET_CHARS) {
    list.pop();
    out = { ...out, returned: list.length, truncated: true };
  }
  return out;
}
