import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ToolDeps } from '../deps.js';
import { toRunFindings } from '../format.js';
import { notFoundAs } from '../resolve.js';
import { guarded, ok } from '../result.js';
import { findingsLimitArg, RunFindingsShape, severityMinArg, type SeverityName } from '../schemas.js';

export const GET_FINDINGS_DESCRIPTION =
  'Get the verdict and findings of a DevDigest pull-request review that was already ' +
  'started by run_agent_on_pr. Use it to read results later or to check a run that ' +
  'was still running. Does not start a new review and costs nothing.';

const NOT_FOUND = (id: string) =>
  `Run ${id} not found. Run ids come from run_agent_on_pr; start a review there.`;

export function registerGetFindings(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    'get_findings',
    {
      title: 'Get DevDigest review findings',
      description: GET_FINDINGS_DESCRIPTION,
      inputSchema: {
        run_id: z.string().uuid(NOT_FOUND('with this id')).describe('run_id returned by run_agent_on_pr.'),
        severity_min: severityMinArg,
        limit: findingsLimitArg,
      },
      outputSchema: RunFindingsShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    guarded(async (args: { run_id: string; severity_min: SeverityName; limit: number }) => {
      const detail = await deps.api.getRun(args.run_id).catch((err) => notFoundAs(err, NOT_FOUND(args.run_id)));
      return ok(
        toRunFindings(detail, { severityMin: args.severity_min, limit: args.limit, from: 'get' }),
        'findings',
      );
    }),
  );
}
