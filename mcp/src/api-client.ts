// Type-only imports: the MCP package never loads server code at runtime
// (spec R5.1). The shapes are checked against the canonical contracts at
// typecheck time, so a contract change that breaks this adapter fails `tsc`.
import type {
  Agent,
  BlastRadiusReport,
  ConventionList,
  PrMeta,
  Repo,
  ReviewRunResponse,
  RunDetail,
} from '@devdigest/shared';

/** In-flight run row of `GET /pulls/:id/runs/active`. */
export interface ActiveRun {
  run_id: string;
  agent_id: string | null;
  agent_name: string | null;
  ran_at: string | null;
}

/** The slice of the DevDigest HTTP API the tools use. Tests pass a fake. */
export interface DevDigestApi {
  readonly baseUrl: string;
  listRepos(): Promise<Repo[]>;
  /** Also syncs the repo's PRs from GitHub when a token is set. */
  listPulls(repoId: string): Promise<PrMeta[]>;
  /** Refreshes the PR's files and patches (what the web UI does on open). */
  loadPull(prId: string): Promise<void>;
  listAgents(): Promise<Agent[]>;
  activeRuns(prId: string): Promise<ActiveRun[]>;
  startReview(prId: string, agentId: string): Promise<ReviewRunResponse>;
  getRun(runId: string): Promise<RunDetail>;
  listConventions(repoId: string): Promise<ConventionList>;
  /** Blast radius of a PR, read from the repo-intel index (no model call). */
  getBlast(prId: string): Promise<BlastRadiusReport>;
}

/** The API answered with a non-2xx status. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The API could not be reached at all (not running, wrong URL, timeout). */
export class ApiUnreachableError extends Error {
  constructor(readonly baseUrl: string, cause: unknown) {
    super(`DevDigest API not reachable at ${baseUrl}`, { cause });
    this.name = 'ApiUnreachableError';
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Short reads; PR list and detail may sync from GitHub, so they get longer. */
const READ_TIMEOUT_MS = 30_000;
const SYNC_TIMEOUT_MS = 60_000;

export class HttpApiClient implements DevDigestApi {
  readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  listRepos(): Promise<Repo[]> {
    return this.request('GET', '/repos');
  }

  listPulls(repoId: string): Promise<PrMeta[]> {
    return this.request('GET', `/repos/${enc(repoId)}/pulls`, undefined, SYNC_TIMEOUT_MS);
  }

  async loadPull(prId: string): Promise<void> {
    await this.request('GET', `/pulls/${enc(prId)}`, undefined, SYNC_TIMEOUT_MS);
  }

  listAgents(): Promise<Agent[]> {
    return this.request('GET', '/agents');
  }

  activeRuns(prId: string): Promise<ActiveRun[]> {
    return this.request('GET', `/pulls/${enc(prId)}/runs/active`);
  }

  startReview(prId: string, agentId: string): Promise<ReviewRunResponse> {
    return this.request('POST', `/pulls/${enc(prId)}/review`, { agentId });
  }

  getRun(runId: string): Promise<RunDetail> {
    return this.request('GET', `/runs/${enc(runId)}`);
  }

  listConventions(repoId: string): Promise<ConventionList> {
    return this.request('GET', `/repos/${enc(repoId)}/conventions`);
  }

  getBlast(prId: string): Promise<BlastRadiusReport> {
    return this.request('GET', `/pulls/${enc(prId)}/blast`);
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    timeoutMs = READ_TIMEOUT_MS,
  ): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new ApiUnreachableError(this.baseUrl, err);
    }
    const text = await res.text();
    const json: unknown = text ? safeJson(text) : undefined;
    if (!res.ok) {
      // The API's shared error envelope: { error: { code, message, details } }.
      const env = (json as { error?: { code?: string; message?: string } } | undefined)?.error;
      throw new ApiError(res.status, env?.code ?? 'http_error', env?.message ?? `HTTP ${res.status}`);
    }
    return json as T;
  }
}

function enc(id: string): string {
  return encodeURIComponent(id);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
