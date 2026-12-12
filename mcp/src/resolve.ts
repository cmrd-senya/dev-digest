import type { Agent, PrMeta, Repo } from '@devdigest/shared';
import { ApiError, type DevDigestApi } from './api-client.js';
import { ToolError } from './result.js';

/** `owner/name` as GitHub allows it. */
export const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const REPO_FORMAT_HINT = 'repo must be "owner/name", e.g. acme/payments-api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LISTED = 10;

export async function resolveRepo(api: DevDigestApi, fullName: string): Promise<Repo> {
  const repos = await api.listRepos();
  const wanted = fullName.toLowerCase();
  const repo = repos.find((r) => r.full_name.toLowerCase() === wanted);
  if (repo) return repo;
  const known = repos.slice(0, MAX_LISTED).map((r) => r.full_name);
  const knownText = known.length
    ? `Known repos: ${known.join(', ')}${repos.length > MAX_LISTED ? ', …' : ''}.`
    : 'No repos are added yet.';
  throw new ToolError(
    `Repo ${fullName} is not added to DevDigest. ${knownText} ` +
      'Add it in the DevDigest web UI; this tool does not add repos.',
  );
}

export async function resolvePull(api: DevDigestApi, repo: Repo, number: number): Promise<PrMeta & { id: string }> {
  const pulls = await api.listPulls(repo.id);
  const pr = pulls.find((p) => p.number === number);
  if (pr?.id) return { ...pr, id: pr.id };
  throw new ToolError(
    `PR #${number} not found in ${repo.full_name}. Check the number; if no GitHub token is set, ` +
      'connect one in DevDigest Settings so PRs can sync, then retry.',
  );
}

/** By id first, then by exact name (case-insensitive). Names are not unique. */
export async function resolveAgent(api: DevDigestApi, ref: string): Promise<Agent> {
  const agents = await api.listAgents();
  const needle = ref.trim();
  if (UUID.test(needle)) {
    const byId = agents.find((a) => a.id.toLowerCase() === needle.toLowerCase());
    if (byId) return byId;
  }
  const byName = agents.filter((a) => a.name.toLowerCase() === needle.toLowerCase());
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) {
    throw new ToolError(
      `"${ref}" matches ${byName.length} agents: ${byName.map((a) => a.id).join(', ')}. Pass the id.`,
    );
  }
  throw new ToolError(`Agent "${ref}" not found. Call list_agents and pass an id or exact name.`);
}

/** Turns a 404 from the API into an actionable message. */
export function notFoundAs(err: unknown, message: string): never {
  if (err instanceof ApiError && (err.status === 404 || err.status === 400)) throw new ToolError(message);
  throw err;
}
