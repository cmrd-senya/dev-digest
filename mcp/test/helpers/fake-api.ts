import type { Agent, BlastRadiusReport, ConventionCandidate, ConventionList, PrMeta, Repo, RunDetail } from '@devdigest/shared';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ApiError, type ActiveRun, type DevDigestApi } from '../../src/api-client.js';
import type { ToolDeps } from '../../src/deps.js';
import { buildMcpServer } from '../../src/server.js';

export const REPO_ID = '11111111-1111-4111-8111-111111111111';
export const PR_ID = '22222222-2222-4222-8222-222222222222';
export const AGENT_ID = '33333333-3333-4333-8333-333333333333';
export const RUN_ID = '44444444-4444-4444-8444-444444444444';

export function repo(overrides: Partial<Repo> = {}): Repo {
  return {
    id: REPO_ID,
    workspace_id: 'ws',
    owner: 'acme',
    name: 'payments-api',
    full_name: 'acme/payments-api',
    default_branch: 'main',
    clone_path: null,
    last_polled_at: null,
    created_by: null,
    ...overrides,
  };
}

export function pull(overrides: Partial<PrMeta> = {}): PrMeta {
  return {
    id: PR_ID,
    number: 482,
    title: 'Add rate limiting',
    author: 'dev',
    branch: 'feat/rl',
    base: 'main',
    head_sha: 'abc',
    additions: 1,
    deletions: 0,
    files_count: 1,
    status: 'needs_review',
    ...overrides,
  };
}

export function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: AGENT_ID,
    name: 'Security Reviewer',
    description: 'Finds security issues.',
    provider: 'openai',
    model: 'gpt-4.1',
    system_prompt: 'LONG SYSTEM PROMPT '.repeat(500),
    enabled: true,
    version: 1,
    strategy: 'single-pass',
    ci_fail_on: 'critical',
    repo_intel: true,
    ...overrides,
  };
}

type Finding = NonNullable<RunDetail['review']>['findings'][number];

export function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: crypto.randomUUID(),
    severity: 'CRITICAL',
    category: 'security',
    title: 'Hardcoded Stripe secret key',
    file: 'src/config.ts',
    start_line: 11,
    end_line: 11,
    rationale: 'A live Stripe key is committed in source.',
    suggestion: 'Move the key to an environment variable.',
    confidence: 0.9,
    kind: 'finding',
    review_id: 'r1',
    accepted_at: null,
    dismissed_at: null,
    ...overrides,
  };
}

export function runDetail(opts: {
  status?: string;
  findings?: Finding[];
  blockers?: number | null;
  error?: string | null;
  verdict?: 'approve' | 'comment' | 'request_changes' | null;
} = {}): RunDetail {
  const status = opts.status ?? 'done';
  const findings = opts.findings ?? [finding()];
  const done = status === 'done';
  return {
    run: {
      run_id: RUN_ID,
      agent_id: AGENT_ID,
      agent_name: 'Security Reviewer',
      provider: 'openai',
      model: 'gpt-4.1',
      status,
      error: opts.error ?? null,
      duration_ms: 1000,
      tokens_in: 10,
      tokens_out: 5,
      cost_usd: 0.002,
      findings_count: findings.length,
      grounding: null,
      ran_at: null,
      score: done ? 65 : null,
      blockers: opts.blockers === undefined ? (done ? findings.filter((f) => f.severity === 'CRITICAL').length : null) : opts.blockers,
      pr_id: PR_ID,
      pr_number: 482,
      repo: 'acme/payments-api',
    },
    review: done
      ? {
          id: 'r1',
          pr_id: PR_ID,
          agent_id: AGENT_ID,
          run_id: RUN_ID,
          agent_name: 'Security Reviewer',
          kind: 'review',
          // The model's own verdict: the tools must ignore it (spec R3.1).
          verdict: opts.verdict ?? 'approve',
          summary: null,
          score: 65,
          model: 'gpt-4.1',
          created_at: '2026-12-12T00:00:00.000Z',
          findings,
        }
      : null,
  };
}

export function convention(overrides: Partial<ConventionCandidate> = {}): ConventionCandidate {
  return {
    id: crypto.randomUUID(),
    rule: 'Errors are thrown as AppError subclasses.',
    category: 'error handling',
    evidence_path: 'src/platform/errors.ts',
    evidence_snippet: 'export class NotFoundError extends AppError {',
    evidence_start_line: 10,
    evidence_end_line: 10,
    confidence: 0.8,
    accepted: true,
    status: 'accepted',
    created_at: '2026-12-12T00:00:00.000Z',
    ...overrides,
  };
}

/** In-memory API with call log; override any method per test. */
export function blastReport(overrides: Partial<BlastRadiusReport> = {}): BlastRadiusReport {
  return {
    changed_symbols: [{ name: 'rateLimit', file: 'src/middleware/ratelimit.ts', kind: 'function' }],
    changed_files: 1,
    downstream: [
      {
        symbol: 'rateLimit',
        callers: [
          { name: 'publicRouter', file: 'src/api/public/index.ts', line: 23 },
          { name: 'app', file: 'src/server.ts', line: 88 },
        ],
        endpoints_affected: ['GET /api/public/items'],
        crons_affected: ['reset-rate-buckets'],
      },
    ],
    summary: '1 changed symbol · 2 callers · 1 endpoint · 1 cron',
    stats: { symbols: 1, callers: 2, endpoints: 1, crons: 1 },
    impacted_endpoints: ['GET /api/public/items'],
    impacted_crons: ['reset-rate-buckets'],
    source_ref: 'abc',
    degraded: false,
    reason: null,
    ...overrides,
  };
}

export class FakeApi implements DevDigestApi {
  readonly baseUrl = 'http://fake';
  calls: string[] = [];
  repos: Repo[] = [repo()];
  pulls: PrMeta[] = [pull()];
  agents: Agent[] = [agent()];
  active: ActiveRun[] = [];
  /** Successive GET /runs/:id answers; the last one repeats. */
  runs: RunDetail[] = [runDetail()];
  conventions: ConventionList = { candidates: [convention()], last_scan_at: '2026-12-12T00:00:00.000Z', sample_count: 12 };
  startError: ApiError | null = null;
  blast: BlastRadiusReport = blastReport();

  async listRepos() {
    this.calls.push('listRepos');
    return this.repos;
  }
  async listPulls(repoId: string) {
    this.calls.push(`listPulls ${repoId}`);
    return this.pulls;
  }
  async loadPull(prId: string) {
    this.calls.push(`loadPull ${prId}`);
  }
  async listAgents() {
    this.calls.push('listAgents');
    return this.agents;
  }
  async activeRuns(prId: string) {
    this.calls.push(`activeRuns ${prId}`);
    return this.active;
  }
  async startReview(prId: string, agentId: string) {
    this.calls.push(`startReview ${prId} ${agentId}`);
    if (this.startError) throw this.startError;
    return { pr_id: prId, runs: [{ run_id: RUN_ID, agent_id: agentId, agent_name: 'x' }], reviews: [] };
  }
  async getRun(runId: string) {
    this.calls.push(`getRun ${runId}`);
    if (runId !== RUN_ID) throw new ApiError(404, 'not_found', 'Run not found');
    return this.runs.length > 1 ? this.runs.shift()! : this.runs[0]!;
  }
  async listConventions(repoId: string) {
    this.calls.push(`listConventions ${repoId}`);
    return this.conventions;
  }
  async getBlast(prId: string) {
    this.calls.push(`getBlast ${prId}`);
    return this.blast;
  }
}

/** Fake clock: sleep advances time instantly. */
export function fakeDeps(api: DevDigestApi): ToolDeps & { slept: number[] } {
  let t = 0;
  const slept: number[] = [];
  return {
    api,
    slept,
    now: () => t,
    sleep: async (ms) => {
      slept.push(ms);
      t += ms;
    },
  };
}

/** A connected MCP client over an in-memory transport. */
export async function connect(deps: ToolDeps) {
  const server = buildMcpServer(deps);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
  return {
    client,
    call: async (name: string, args: Record<string, unknown> = {}) =>
      (await client.callTool({ name, arguments: args })) as CallToolResult,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

export function text(res: CallToolResult): string {
  const first = res.content[0];
  return first && first.type === 'text' ? first.text : '';
}
