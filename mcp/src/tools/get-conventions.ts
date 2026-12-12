import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ToolDeps } from '../deps.js';
import { fitBudget, LIMITS, truncate } from '../format.js';
import { resolveRepo } from '../resolve.js';
import { CONTENT_TRUST, guarded, ok } from '../result.js';
import { ConventionsShape, repoArg, type ConventionOut, type Conventions } from '../schemas.js';

export const GET_CONVENTIONS_DESCRIPTION =
  "Get the coding conventions (house rules) DevDigest extracted from a repository's " +
  'code, each with the file and lines that show it. Returns accepted rules by default. ' +
  'Read-only: does not run a new extraction.';

interface Args {
  repo: string;
  status: 'accepted' | 'pending' | 'all';
  limit: number;
  include_snippets: boolean;
}

export function registerGetConventions(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    'get_conventions',
    {
      title: 'Get repository coding conventions',
      description: GET_CONVENTIONS_DESCRIPTION,
      inputSchema: {
        repo: repoArg,
        status: z
          .enum(['accepted', 'pending', 'all'])
          .default('accepted')
          .describe('accepted = rules the team approved (default); pending = unreviewed candidates; all = every status.'),
        limit: z.number().int().min(1).max(50).default(30).describe('Max conventions to return. Default 30.'),
        include_snippets: z
          .boolean()
          .default(false)
          .describe('Add the code snippet behind each rule (larger output). Default false.'),
      },
      outputSchema: ConventionsShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    guarded(async (args: Args) => {
      const repo = await resolveRepo(deps.api, args.repo);
      const list = await deps.api.listConventions(repo.id);
      const all = list.candidates;
      const matching = args.status === 'all' ? all : all.filter((c) => c.status === args.status);

      const conventions: ConventionOut[] = matching.slice(0, args.limit).map((c) => ({
        id: c.id,
        rule: truncate(c.rule, LIMITS.rule),
        category: c.category,
        evidence_path: truncate(c.evidence_path, LIMITS.path),
        evidence_start_line: c.evidence_start_line,
        evidence_end_line: c.evidence_end_line,
        confidence: c.confidence,
        status: c.status,
        ...(args.include_snippets ? { snippet: truncate(c.evidence_snippet, LIMITS.snippet) } : {}),
      }));

      let next_step: string | null = null;
      if (all.length === 0) {
        next_step =
          'No conventions yet. Run the extraction in the DevDigest web UI (Conventions → Scan); ' +
          'the repo must be indexed first.';
      } else if (matching.length === 0 && args.status === 'accepted') {
        const pending = all.filter((c) => c.status === 'pending').length;
        next_step = pending
          ? `${pending} pending candidates. Accept them in the DevDigest web UI, or call get_conventions with status="pending".`
          : 'No accepted conventions. Call get_conventions with status="all" to see the rest.';
      }

      const result: Conventions = {
        repo: repo.full_name,
        last_scan_at: list.last_scan_at,
        total: matching.length,
        returned: conventions.length,
        truncated: conventions.length < matching.length,
        conventions,
        next_step,
        content_trust: CONTENT_TRUST,
      };
      return ok(fitBudget(result, 'conventions'), 'conventions');
    }),
  );
}
