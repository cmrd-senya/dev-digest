import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ToolDeps } from '../deps.js';
import { LIMITS, truncate } from '../format.js';
import { guarded, ok } from '../result.js';
import { AgentListShape, type AgentList } from '../schemas.js';

export const LIST_AGENTS_DESCRIPTION =
  "List the AI code-review agents configured in DevDigest. Returns each agent's id, " +
  'name, short description and model. Call this before run_agent_on_pr: pass an id ' +
  'or the exact name as its `agent` argument.';

export function registerListAgents(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    'list_agents',
    {
      title: 'List DevDigest reviewer agents',
      description: LIST_AGENTS_DESCRIPTION,
      inputSchema: {
        enabled_only: z.boolean().default(true).describe('Only agents that are switched on. Default true.'),
      },
      outputSchema: AgentListShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    guarded(async ({ enabled_only }: { enabled_only: boolean }) => {
      const all = await deps.api.listAgents();
      const agents = all
        .filter((a) => !enabled_only || a.enabled)
        .map((a) => ({
          id: a.id,
          name: a.name,
          description: truncate(a.description ?? '', LIMITS.description),
          provider: a.provider,
          model: a.model,
          enabled: a.enabled,
        }));
      let next_step: string | null = null;
      if (agents.length === 0) {
        const disabled = all.length;
        next_step =
          enabled_only && disabled > 0
            ? `No enabled agents (${disabled} disabled). Enable one in the DevDigest web UI, or call list_agents with enabled_only=false.`
            : 'No agents yet. Create one in the DevDigest web UI (Agents), then call list_agents again.';
      }
      const result: AgentList = { agents, total: agents.length, next_step };
      return ok(result);
    }),
  );
}
