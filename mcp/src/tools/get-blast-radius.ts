import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BlastRadiusReport } from '@devdigest/shared';
import type { ToolDeps } from '../deps.js';
import { fitBudget, LIMITS, truncate } from '../format.js';
import { resolvePull, resolveRepo } from '../resolve.js';
import { CONTENT_TRUST, guarded, ok } from '../result.js';
import { BlastRadiusShape, prArg, repoArg, type BlastRadiusOut } from '../schemas.js';

export const GET_BLAST_RADIUS_DESCRIPTION =
  "Show what else in the repo a pull request's changes can affect (blast radius): the " +
  'symbols declared in the changed files, who calls each one (file:line), and the HTTP ' +
  'endpoints and cron jobs that depend on those callers. Call it before reviewing or ' +
  'merging a PR that changes shared code. Reads the repo index (no model call); only ' +
  "refreshes the PR's file list from GitHub first, as opening the PR in the web UI does. " +
  'Same map as the Blast radius block in the DevDigest web UI.';

/** Symbol names, paths, endpoints and cron names all come from the repo's code. */
const UNTRUSTED = ['downstream', 'impacted_endpoints', 'impacted_crons'] as const;

interface Args {
  repo: string;
  pr: number;
}

/** What to do when the map is incomplete or empty (spec R5.3). */
const DEGRADED_NEXT_STEP: Record<NonNullable<BlastRadiusReport['reason']>, string> = {
  flag_off:
    'Repo intelligence is off (REPO_INTEL_ENABLED=false), so callers come from a text search and may be incomplete. Turn it on and resync the repo.',
  index_failed: 'The last index failed, so callers may be missing. Resync the repo in the DevDigest web UI, then retry.',
  index_partial: 'The index is partial, so some callers may be missing. Resync the repo in the DevDigest web UI, then retry.',
  repo_too_large: 'The repo is too large to index fully; callers come from a text search and may be incomplete.',
  no_data: 'The repo is not indexed yet; callers come from a text search. Wait for indexing or resync, then retry.',
};

export function registerGetBlastRadius(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    'get_blast_radius',
    {
      title: 'PR blast radius (impact map)',
      description: GET_BLAST_RADIUS_DESCRIPTION,
      inputSchema: { repo: repoArg, pr: prArg },
      outputSchema: BlastRadiusShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    guarded(async (args: Args) => {
      const repo = await resolveRepo(deps.api, args.repo);
      const pr = await resolvePull(deps.api, repo, args.pr);
      // Refresh the PR's changed files first, as the web UI does when the PR opens.
      await deps.api.loadPull(pr.id);
      const report = await deps.api.getBlast(pr.id);
      const out = fitBudget(toOutput(report, repo.full_name, args.pr), 'downstream', UNTRUSTED);
      return ok(out, UNTRUSTED);
    }),
  );
}

export function toOutput(report: BlastRadiusReport, repo: string, pr: number): BlastRadiusOut {
  const downstream = report.downstream.map((d) => ({
    symbol: d.symbol,
    callers: d.callers.map((c) => ({ name: c.name, file: truncate(c.file, LIMITS.path), line: c.line })),
    endpoints_affected: d.endpoints_affected,
    crons_affected: d.crons_affected,
  }));
  return {
    repo,
    pr,
    summary: report.summary,
    changed_files: report.changed_files,
    stats: report.stats,
    degraded: report.degraded,
    reason: report.reason,
    impacted_endpoints: report.impacted_endpoints,
    impacted_crons: report.impacted_crons,
    returned: downstream.length,
    truncated: false,
    downstream,
    next_step: nextStep(report),
    content_trust: CONTENT_TRUST,
  };
}

function nextStep(report: BlastRadiusReport): string | null {
  if (report.degraded && report.reason) return DEGRADED_NEXT_STEP[report.reason];
  if (report.changed_files === 0) {
    return 'DevDigest has no changed files for this PR. Connect a GitHub token in DevDigest Settings so the PR can sync, then retry.';
  }
  if (report.downstream.length === 0) {
    return 'Nothing else in the repo calls the changed symbols: the impact stays inside the diff.';
  }
  return null;
}
