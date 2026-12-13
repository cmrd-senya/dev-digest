import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RunDetail } from '@devdigest/shared';
import { z } from 'zod';
import { ApiError, ApiUnreachableError } from '../api-client.js';
import type { ToolDeps } from '../deps.js';
import { normalizeStatus, toRunFindings } from '../format.js';
import { resolveAgent, resolvePull, resolveRepo } from '../resolve.js';
import { fail, guarded, ok, ToolError, type ToolExtra } from '../result.js';
import { findingsLimitArg, prArg, repoArg, RunFindingsShape, severityMinArg, type SeverityName } from '../schemas.js';

export const RUN_AGENT_ON_PR_DESCRIPTION =
  'Review a GitHub pull request with one DevDigest agent and return the verdict and ' +
  'grounded findings. Does the whole job: finds the repo and PR, starts the review, ' +
  'waits up to wait_seconds and returns the results. Starts a new review every time ' +
  'and spends LLM tokens. If status is "running", call get_findings with the ' +
  'returned run_id later. Get agent ids or names from list_agents.';

/** Stays under Claude Code's 120 s move-to-background (spec D6). */
export const DEFAULT_WAIT_SECONDS = 90;
const POLL_START_MS = 2_000;
const POLL_MAX_MS = 5_000;

interface Args {
  repo: string;
  pr: number;
  agent: string;
  wait_seconds: number;
  severity_min: SeverityName;
  limit: number;
}

export function registerRunAgentOnPr(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    'run_agent_on_pr',
    {
      title: 'Review a pull request with a DevDigest agent',
      description: RUN_AGENT_ON_PR_DESCRIPTION,
      inputSchema: {
        repo: repoArg,
        pr: prArg,
        agent: z.string().min(1).describe('Agent id or exact name (case-insensitive) from list_agents.'),
        wait_seconds: z
          .number()
          .int()
          .min(0)
          .max(110)
          .default(DEFAULT_WAIT_SECONDS)
          .describe('How long to wait for the review before returning status "running". Default 90.'),
        severity_min: severityMinArg,
        limit: findingsLimitArg,
      },
      outputSchema: RunFindingsShape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    guarded(async (args: Args, extra: ToolExtra) => {
      const { api } = deps;
      const repo = await resolveRepo(api, args.repo);
      const pr = await resolvePull(api, repo, args.pr);
      const agent = await resolveAgent(api, args.agent);

      // Same step the web UI takes when a PR is opened: refresh files and
      // patches so the run has a diff. Best effort; the run can still use the
      // clone or stored patches.
      try {
        await api.loadPull(pr.id);
      } catch (err) {
        if (err instanceof ApiUnreachableError) throw err;
      }

      // A retry must not pay twice: reuse this agent's in-flight run (spec R3.4).
      const active = await api.activeRuns(pr.id);
      let runId = active.find((r) => r.agent_id === agent.id)?.run_id;
      if (!runId) runId = await start(deps, pr.id, agent.id, agent.name);

      const detail = await waitForRun(deps, runId, args.wait_seconds, extra);
      const result = toRunFindings(detail, {
        severityMin: args.severity_min,
        limit: args.limit,
        from: 'run',
        repo: repo.full_name,
        pr: pr.number,
      });
      if (result.status === 'failed') {
        return fail(
          `Review failed: ${result.error ?? 'no error message'}. ` +
            "Check the agent's provider key in DevDigest Settings, then retry run_agent_on_pr. " +
            `run_id=${result.run_id}.`,
        );
      }
      return ok(result, 'findings');
    }),
  );
}

async function start(deps: ToolDeps, prId: string, agentId: string, agentName: string): Promise<string> {
  try {
    const res = await deps.api.startReview(prId, agentId);
    const run = res.runs.find((r) => r.agent_id === agentId) ?? res.runs[0];
    if (!run) throw new ToolError(`DevDigest started no run for agent "${agentName}". Retry run_agent_on_pr.`);
    return run.run_id;
  } catch (err) {
    if (err instanceof ApiError && err.status === 429) {
      throw new ToolError('Review rate limit (10 per minute) reached. Wait about 60 s and retry.');
    }
    if (err instanceof ApiError && err.status === 404) {
      throw new ToolError(`Agent "${agentName}" or the PR no longer exists. Call list_agents and retry.`);
    }
    throw err;
  }
}

/** Polls GET /runs/:id with a growing interval until terminal or the deadline. */
export async function waitForRun(
  deps: ToolDeps,
  runId: string,
  waitSeconds: number,
  extra?: ToolExtra,
): Promise<RunDetail> {
  const deadline = deps.now() + waitSeconds * 1000;
  let delay = POLL_START_MS;
  for (;;) {
    const detail = await deps.api.getRun(runId);
    if (normalizeStatus(detail.run.status) !== 'running') return detail;
    const left = deadline - deps.now();
    if (left <= 0) return detail;
    await progress(extra, waitSeconds * 1000 - left, waitSeconds * 1000);
    await deps.sleep(Math.min(delay, left));
    delay = Math.min(delay + 1_000, POLL_MAX_MS);
  }
}

async function progress(extra: ToolExtra | undefined, elapsedMs: number, totalMs: number): Promise<void> {
  const token = extra?._meta?.progressToken;
  if (token === undefined || !extra?.sendNotification) return;
  try {
    await extra.sendNotification({
      method: 'notifications/progress',
      params: { progressToken: token, progress: Math.round(elapsedMs / 1000), total: Math.round(totalMs / 1000), message: 'Review running' },
    });
  } catch {
    // Progress is a courtesy; never fail the tool over it.
  }
}
