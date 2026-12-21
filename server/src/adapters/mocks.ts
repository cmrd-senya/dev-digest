import type { z } from 'zod';
import type {
  LLMProvider,
  ModelInfo,
  CompletionRequest,
  CompletionResult,
  StructuredRequest,
  StructuredResult,
  Embedder,
  GitHubClient,
  FileAtResult,
  RepoRef,
  PrMeta,
  PrDetail,
  GitHubReviewPayload,
  CreateReviewCommentInput,
  PrReviewComment,
  OpenPrPayload,
  CommitFilesPayload,
  IssueMeta,
  GitClient,
  CloneOptions,
  UnifiedDiff,
  BlameLine,
  GitCommit,
  CodeIndex,
  CodeMatch,
  CodeSymbol,
  CodeReference,
  AuthProvider,
  AuthUser,
  AuthWorkspace,
  SecretsProvider,
  SecretKey,
} from '@devdigest/shared';
import { parseUnifiedDiff } from './git/diff-parser.js';

/**
 * Deterministic MOCK adapters for tests/dev — NO real network. Each mirrors the
 * adapter interface. The mock LLM returns a caller-supplied fixture (or a default)
 * for completeStructured, so review/grounding flows can be tested end-to-end.
 */

// ---------- Mock LLM ----------
export interface MockLLMOptions {
  models?: ModelInfo[];
  /** Fixture returned by completeStructured (validated against the schema). */
  structured?: unknown;
  /**
   * Per-schemaName fixtures for multi-call flows (e.g. the conventions 2-step
   * dialogue: 'ConventionFileSelection' then 'ConventionExtraction'). Looked up
   * by req.schemaName; falls back to `structured` when no entry matches.
   */
  structuredBySchema?: Record<string, unknown>;
  completionText?: string;
  embedding?: number[];
  /** Cost (USD) reported per call; default 0.001. `null` = unknown model price. */
  costUsd?: number | null;
  /** When set, completeStructured records the call and then throws this error. */
  structuredError?: Error;
  /** When set, completeStructured awaits it after recording the call (holds a call open). */
  structuredGate?: Promise<void>;
  /**
   * Hold completeStructured open (SPEC-05 tests). The call is recorded first.
   * - 'until-abort': rejects with `req.signal.reason` on abort, or, when
   *   `req.timeoutMs` is set, with an `LlmTimeoutError`-named error after it
   *   (whichever comes first), like a real per-attempt provider.
   * - 'ignore-signal': ignores the signal and awaits `structuredGate` (forever if unset),
   *   then returns the fixture.
   */
  hang?: 'until-abort' | 'ignore-signal';
  /** Only the first N completeStructured calls hang (default: all). */
  hangCalls?: number;
}

/** Same shape as reviewer-core's LlmTimeoutError, built by name (no reviewer-core import here). */
function mockTimeoutError(timeoutMs: number): Error {
  return Object.assign(new Error(`Model call timed out after ${Math.ceil(timeoutMs / 1000)} s`), {
    name: 'LlmTimeoutError',
    timeoutMs,
    kind: 'attempt',
  });
}

function hangUntilAbort(signal: AbortSignal | undefined, timeoutMs: number | undefined): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer !== undefined) clearTimeout(timer);
      reject(signal?.reason);
    };
    if (timeoutMs !== undefined) {
      timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        reject(mockTimeoutError(timeoutMs));
      }, timeoutMs);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class MockLLMProvider implements LLMProvider {
  readonly id: 'openai' | 'anthropic';
  public calls: { method: string; req: unknown }[] = [];
  private structuredCount = 0;

  constructor(
    id: 'openai' | 'anthropic' = 'openai',
    private opts: MockLLMOptions = {},
  ) {
    this.id = id;
  }

  async listModels(): Promise<ModelInfo[]> {
    this.calls.push({ method: 'listModels', req: null });
    return (
      this.opts.models ?? [
        { id: 'gpt-4.1', provider: this.id === 'anthropic' ? 'anthropic' : 'openai' },
      ]
    );
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    this.calls.push({ method: 'complete', req });
    return {
      text: this.opts.completionText ?? 'mock completion',
      model: req.model,
      tokensIn: 100,
      tokensOut: 50,
      costUsd: this.opts.costUsd === undefined ? 0.001 : this.opts.costUsd,
    };
  }

  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push({ method: 'completeStructured', req });
    this.structuredCount++;
    const hang =
      this.opts.hang &&
      (this.opts.hangCalls === undefined || this.structuredCount <= this.opts.hangCalls);
    if (hang && this.opts.hang === 'until-abort') {
      await hangUntilAbort(req.signal, req.timeoutMs);
    } else if (hang && this.opts.hang === 'ignore-signal') {
      await (this.opts.structuredGate ?? new Promise<void>(() => undefined));
    } else if (this.opts.structuredGate) await this.opts.structuredGate;
    if (this.opts.structuredError) throw this.opts.structuredError;
    const fixture = this.opts.structuredBySchema?.[req.schemaName] ?? this.opts.structured ?? {};
    const parsed = (req.schema as z.ZodType<T>).safeParse(fixture);
    if (!parsed.success) {
      throw new Error(`MockLLMProvider fixture failed schema: ${parsed.error.message}`);
    }
    return {
      data: parsed.data,
      model: req.model,
      tokensIn: 100,
      tokensOut: 50,
      costUsd: this.opts.costUsd === undefined ? 0.001 : this.opts.costUsd,
      raw: JSON.stringify(fixture),
      attempts: 1,
    };
  }

  async embed(texts: string[]): Promise<number[][]> {
    this.calls.push({ method: 'embed', req: texts });
    return texts.map(() => this.opts.embedding ?? new Array(1536).fill(0));
  }
}

// ---------- Fake LLM network (SPEC-05 tests) ----------
/** One SSE event of a fake stream: a JSON `data:` line or a `: comment` keep-alive. */
export interface FakeSseEvent {
  /** Delay before this event, after the previous one (ms). */
  afterMs?: number;
  data?: unknown;
  comment?: string;
}

export type FakeFetchStep =
  /** 200 JSON headers, then a body that never ends (errors with the abort reason). */
  | { kind: 'stall-body' }
  /** Headers never come; rejects with the abort reason. */
  | { kind: 'stall-headers' }
  | { kind: 'status'; status: number; body?: unknown }
  | { kind: 'json'; body: unknown }
  /**
   * 200 `text/event-stream`. `end`: `[DONE]` then close, close without `[DONE]`,
   * stall until abort, or a dropped connection (`TypeError('terminated')`).
   */
  | { kind: 'sse'; events: FakeSseEvent[]; end: 'done' | 'close' | 'stall' | 'drop' };

export interface FakeFetchCall {
  url: string;
  body: unknown;
  signal: AbortSignal | null | undefined;
}

/**
 * A `fetch` replacement for LLM SDK tests: no network, real timers. Steps are used
 * in order and the last one repeats. Every call is recorded with its parsed JSON
 * body and its signal, so tests can assert `signal.aborted`.
 */
export function fakeLlmFetch(steps: FakeFetchStep[]): { fetch: typeof fetch; calls: FakeFetchCall[] } {
  const calls: FakeFetchCall[] = [];
  const enc = new TextEncoder();

  const impl = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : String((input as { url?: string }).url);
    let body: unknown = init?.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        /* keep the raw string */
      }
    }
    const signal = init?.signal;
    calls.push({ url, body, signal });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    if (!step) throw new Error('fakeLlmFetch: no steps');
    if (signal?.aborted) throw signal.reason;

    switch (step.kind) {
      case 'stall-headers':
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      case 'status':
        return new Response(JSON.stringify(step.body ?? { error: { message: `status ${step.status}` } }), {
          status: step.status,
          headers: { 'content-type': 'application/json' },
        });
      case 'json':
        return new Response(JSON.stringify(step.body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      case 'stall-body': {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            signal?.addEventListener(
              'abort',
              () => {
                try {
                  controller.error(signal.reason);
                } catch {
                  /* already closed */
                }
              },
              { once: true },
            );
          },
        });
        return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } });
      }
      case 'sse': {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let finished = false;
        const stop = () => {
          finished = true;
          if (timer !== undefined) clearTimeout(timer);
          timer = undefined;
        };
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const write = (text: string) => controller.enqueue(enc.encode(text));
            const next = (i: number) => {
              if (finished) return;
              const ev = step.events[i];
              if (!ev) {
                if (step.end === 'done') {
                  write('data: [DONE]\n\n');
                  stop();
                  controller.close();
                } else if (step.end === 'close') {
                  stop();
                  controller.close();
                } else if (step.end === 'drop') {
                  stop();
                  controller.error(new TypeError('terminated'));
                }
                // 'stall': nothing more until abort.
                return;
              }
              timer = setTimeout(() => {
                timer = undefined;
                if (finished) return;
                if (ev.comment !== undefined) write(`: ${ev.comment}\n\n`);
                if (ev.data !== undefined) write(`data: ${JSON.stringify(ev.data)}\n\n`);
                next(i + 1);
              }, ev.afterMs ?? 0);
            };
            signal?.addEventListener(
              'abort',
              () => {
                if (finished) return;
                stop();
                try {
                  controller.error(signal.reason);
                } catch {
                  /* already closed */
                }
              },
              { once: true },
            );
            next(0);
          },
          cancel() {
            stop();
          },
        });
        return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
    }
  };
  return { fetch: impl as typeof fetch, calls };
}

/** An OpenAI-compatible `chat.completion.chunk` for fake SSE streams. */
export function chatChunk(opts: {
  content?: string;
  reasoning?: string;
  role?: string;
  finish?: string | null;
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: { message?: string; code?: number | string };
}): Record<string, unknown> {
  const delta: Record<string, unknown> = {};
  if (opts.role !== undefined) delta.role = opts.role;
  if (opts.content !== undefined) delta.content = opts.content;
  if (opts.reasoning !== undefined) delta.reasoning = opts.reasoning;
  return {
    id: 'chatcmpl-fake',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'fake-model',
    choices: [{ index: 0, delta, finish_reason: opts.finish ?? null }],
    ...(opts.usage ? { usage: opts.usage } : {}),
    ...(opts.error ? { error: opts.error } : {}),
  };
}

// ---------- Mock Embedder ----------
export class MockEmbedder implements Embedder {
  readonly dims = 1536;
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((_, i) => new Array(1536).fill(0).map((_, j) => (i + j) % 2));
  }
}

// ---------- Mock GitHub ----------
export interface MockGitHubOptions {
  pulls?: PrMeta[];
  detail?: Partial<PrDetail>;
  login?: string;
  /** Existing inline review comments returned by listReviewComments. */
  comments?: PrReviewComment[];
  /** When set, getIssue throws it (no token, offline, 404). */
  issueError?: Error;
  /** Per-number getIssue answer or error (SPEC-06); falls back to the default issue. */
  issues?: Record<number, { title: string; body?: string | null } | Error>;
}

export class MockGitHubClient implements GitHubClient {
  public posted: { n: number; review: GitHubReviewPayload }[] = [];
  public openedPrs: OpenPrPayload[] = [];
  public committed: CommitFilesPayload[] = [];
  public createdComments: CreateReviewCommentInput[] = [];
  /** Issue numbers requested through getIssue, in call order. */
  public issueCalls: number[] = [];

  constructor(private opts: MockGitHubOptions = {}) {}

  async listPullRequests(_repo: RepoRef): Promise<PrMeta[]> {
    return (
      this.opts.pulls ?? [
        {
          number: 482,
          title: 'Add rate limiting to public API endpoints',
          author: 'marisa.koch',
          branch: 'feat/rate-limit-public',
          base: 'main',
          head_sha: 'a1b2c3d4',
          additions: 247,
          deletions: 38,
          files_count: 9,
          status: 'open',
          opened_at: '2026-06-01T00:00:00Z',
          updated_at: '2026-06-01T03:00:00Z',
        },
      ]
    );
  }

  async getPullRequest(_repo: RepoRef, n: number): Promise<PrDetail> {
    const base: PrDetail = {
      number: n,
      title: 'Add rate limiting to public API endpoints',
      author: 'marisa.koch',
      branch: 'feat/rate-limit-public',
      base: 'main',
      head_sha: 'a1b2c3d4',
      additions: 247,
      deletions: 38,
      files_count: 9,
      status: 'open',
      body: 'Add rate limiting. Closes #471.',
      files: [
        {
          path: 'src/config.ts',
          additions: 4,
          deletions: 0,
          patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
        },
      ],
      commits: [
        { sha: 'a1b2c3d4', message: 'Add limiter', author: 'marisa.koch', committed_at: null },
      ],
      linked_issue: null,
    };
    return { ...base, ...this.opts.detail };
  }

  async postReview(_repo: RepoRef, n: number, review: GitHubReviewPayload): Promise<{ id: string }> {
    this.posted.push({ n, review });
    return { id: `mock-review-${n}` };
  }

  async listReviewComments(_repo: RepoRef, _n: number): Promise<PrReviewComment[]> {
    return this.opts.comments ?? [];
  }

  async createReviewComment(
    _repo: RepoRef,
    _n: number,
    input: CreateReviewCommentInput,
  ): Promise<PrReviewComment> {
    this.createdComments.push(input);
    return {
      id: this.createdComments.length,
      path: input.path,
      line: input.line,
      original_line: input.line,
      side: input.side ?? 'RIGHT',
      body: input.body,
      user: this.opts.login ?? 'mock-user',
      created_at: '2026-06-01T00:00:00Z',
      html_url: `https://github.com/mock/mock/pull/1#discussion_r${this.createdComments.length}`,
      in_reply_to_id: input.inReplyTo ?? null,
      is_outdated: false,
    };
  }

  async openPullRequest(_repo: RepoRef, payload: OpenPrPayload): Promise<{ url: string }> {
    this.openedPrs.push(payload);
    return { url: 'https://github.com/mock/mock/pull/1' };
  }

  async commitFiles(_repo: RepoRef, payload: CommitFilesPayload): Promise<{ branch: string }> {
    this.committed.push(payload);
    return { branch: payload.branch };
  }

  async findOpenPr(_repo: RepoRef, branch: string): Promise<{ url: string } | null> {
    const pr = this.openedPrs.find((p) => p.head === branch);
    return pr ? { url: 'https://github.com/mock/mock/pull/1' } : null;
  }

  async getIssue(_repo: RepoRef, n: number): Promise<IssueMeta> {
    this.issueCalls.push(n);
    if (this.opts.issueError) throw this.opts.issueError;
    const custom = this.opts.issues?.[n];
    if (custom instanceof Error) throw custom;
    if (custom) return { number: n, title: custom.title, body: custom.body ?? null, state: 'open' };
    return { number: n, title: `Issue #${n}`, body: 'mock issue', state: 'open' };
  }

  async currentLogin(): Promise<string> {
    return this.opts.login ?? 'mock-user';
  }
}

// ---------- Mock Git ----------
export interface MockGitOptions {
  diff?: string;
  files?: Record<string, string>;
  /** Name-only diff result (drives the incremental indexer's "changed files since X" path). */
  diffNameOnly?: string[];
  /** Override `currentHead()` so tests can simulate "sha unchanged since last index". */
  head?: string;
  /** Head `currentHead()` returns AFTER `sync()` runs — simulates fetch+reset advancing HEAD. */
  syncedHead?: string;
  /** `readFileAt` content keyed `${sha}:${path}` (falls back to `files[path]`). */
  filesAt?: Record<string, string>;
  /** Shas `readFileAt` reports as `missing_commit` until `fetchPullHead` runs. */
  unfetchedShas?: string[];
  /** `readFileAt` reports these paths as `too_large` with the given byte size. */
  largeFiles?: Record<string, number>;
}

export class MockGitClient implements GitClient {
  public cloned: { repo: RepoRef; url: string }[] = [];
  public syncs: { repo: RepoRef; branch: string }[] = [];
  /** `readFileAt` calls, in order. */
  public readAtCalls: { sha: string; path: string }[] = [];
  /** PR numbers passed to `fetchPullHead`. */
  public fetchedPulls: number[] = [];
  private syncedHead?: string;
  private fetched = false;

  constructor(private opts: MockGitOptions = {}) {}

  clonePathFor(repo: RepoRef): string {
    return `/mock/clones/${repo.owner}/${repo.name}`;
  }
  async clone(repo: RepoRef, url: string, _opts?: CloneOptions): Promise<{ path: string }> {
    this.cloned.push({ repo, url });
    return { path: this.clonePathFor(repo) };
  }
  async fetchPullHead(_repo: RepoRef, n: number): Promise<void> {
    this.fetchedPulls.push(n);
    this.fetched = true;
  }
  async sync(repo: RepoRef, branch: string): Promise<{ head: string }> {
    this.syncs.push({ repo, branch });
    // After a sync, HEAD advances to syncedHead (or stays at head if unset).
    this.syncedHead = this.opts.syncedHead ?? this.opts.head ?? 'a1b2c3d4';
    return { head: this.syncedHead };
  }
  async currentHead(): Promise<string> {
    return this.syncedHead ?? this.opts.head ?? 'a1b2c3d4';
  }
  async diffNameOnly(): Promise<string[]> {
    return this.opts.diffNameOnly ?? [];
  }
  async diff(): Promise<UnifiedDiff> {
    const raw =
      this.opts.diff ??
      'diff --git a/src/config.ts b/src/config.ts\n--- a/src/config.ts\n+++ b/src/config.ts\n@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,';
    return parseUnifiedDiff(raw);
  }
  async blame(): Promise<BlameLine[]> {
    return [{ line: 1, sha: 'a1b2c3d4', author: 'marisa.koch', date: '2026-06-01', summary: 'init' }];
  }
  async log(): Promise<GitCommit[]> {
    return [{ sha: 'a1b2c3d4', message: 'init', author: 'marisa.koch', date: '2026-06-01' }];
  }
  async readFile(_repo: RepoRef, path: string): Promise<string> {
    return this.opts.files?.[path] ?? '';
  }
  async readFileAt(_repo: RepoRef, sha: string, path: string): Promise<FileAtResult> {
    this.readAtCalls.push({ sha, path });
    if (!this.fetched && this.opts.unfetchedShas?.includes(sha)) return { status: 'missing_commit' };
    const large = this.opts.largeFiles?.[path];
    if (large !== undefined) return { status: 'too_large', bytes: large };
    const content = this.opts.filesAt?.[`${sha}:${path}`] ?? this.opts.files?.[path];
    return content === undefined ? { status: 'not_found' } : { status: 'ok', content };
  }
}

// ---------- Mock CodeIndex ----------
export class MockCodeIndex implements CodeIndex {
  async grep(_repo: RepoRef, pattern: string): Promise<CodeMatch[]> {
    return [{ path: 'src/config.ts', line: 12, text: `match for ${pattern}` }];
  }
  async symbols(): Promise<CodeSymbol[]> {
    return [{ path: 'src/middleware/ratelimit.ts', name: 'rateLimit', kind: 'function', line: 25 }];
  }
  async references(_repo: RepoRef, symbol: string): Promise<CodeReference[]> {
    return [{ fromPath: 'src/api/public/index.ts', toSymbol: symbol, line: 23 }];
  }
}

// ---------- Mock Auth / Secrets ----------
export class MockAuthProvider implements AuthProvider {
  constructor(
    private user: AuthUser = { id: 'u1', email: 'you@local', name: 'You' },
    private workspace: AuthWorkspace = { id: 'w1', name: 'default' },
  ) {}
  async currentUser(): Promise<AuthUser> {
    return this.user;
  }
  async currentWorkspace(): Promise<AuthWorkspace> {
    return this.workspace;
  }
}

export class MockSecretsProvider implements SecretsProvider {
  constructor(private secrets: Partial<Record<string, string>> = {}) {}
  async get(key: SecretKey): Promise<string | undefined> {
    return this.secrets[key as string];
  }
}
