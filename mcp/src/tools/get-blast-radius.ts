import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { fail } from '../result.js';
import { prArg, repoArg } from '../schemas.js';

export const GET_BLAST_RADIUS_DESCRIPTION =
  "Not implemented yet. Will show which code a pull request's changes affect (blast " +
  'radius / impact map). For now it returns an error that names the tools to use instead.';

export const BLAST_RADIUS_NOT_IMPLEMENTED =
  'get_blast_radius is not implemented yet. For the risks of this PR call run_agent_on_pr ' +
  '(or get_findings for an earlier run); for the repo\'s rules call get_conventions.';

/**
 * Stub (spec R3). The input is already the final contract, so the real
 * implementation can replace the handler without changing the tool's shape.
 * No outputSchema: the result is always isError.
 */
export function registerGetBlastRadius(server: McpServer): void {
  server.registerTool(
    'get_blast_radius',
    {
      title: 'PR blast radius (not implemented yet)',
      description: GET_BLAST_RADIUS_DESCRIPTION,
      inputSchema: { repo: repoArg, pr: prArg },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => fail(BLAST_RADIUS_NOT_IMPLEMENTED),
  );
}
