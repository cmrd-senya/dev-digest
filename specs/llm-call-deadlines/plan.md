# LLM call deadlines: implementation plan

Status: draft · Spec: [`spec.md`](./spec.md) (SPEC-05, Status `draft`, planned at the user's explicit request) · Execution: single agent

Before editing, read: root `CLAUDE.md`; `reviewer-core/CLAUDE.md`, `reviewer-core/README.md`,
`reviewer-core/docs/README.md`, `reviewer-core/LEARNINGS.md`; `server/CLAUDE.md`, `server/README.md`,
`server/docs/README.md`, `server/LEARNINGS.md` (especially the `structuredGate` / `structuredError`
entry and the "poll the trace after `done`" entry); `TESTING.md`; skill `.claude/skills/onion-architecture`
(for the `BriefDeps` port change). SDK facts this plan relies on were checked in
`reviewer-core/node_modules/openai/core.js` (4.104.0: `makeRequest`, `fetchWithTimeout`) and
`server/node_modules/@anthropic-ai/sdk` (0.33.1: client option `fetch`, request options `signal`,
`timeout`, `maxRetries`).

## Decisions

Numbers refer to the question round. The user answered "ok" to every recommendation.

- **Q1** Defaults: `REVIEW_LLM_TIMEOUT_MS = 180_000`, `AGENT_MODEL_DEADLINE_MS = 900_000`,
  `REVIEW_MAX_TOKENS = 8_192`, `DEFAULT_REVIEW_MAX_TOKENS = 8_192`. For reasoning models the 8 192 limit includes
  reasoning tokens. A truncated answer fails visibly with the AC-16 message.
- **Q2** A timed-out attempt is never retried (AC-7 as written).
- **Q3** No per-agent deadline or `max_tokens` setting. Nothing in the Agent editor or Settings.
- **Q4** No periodic "Waiting for model…" line. The AC-20 line is the only deadline log line.
- **Q5** `client/src/vendor/shared/adapters.ts` is not changed. Only the canonical
  `server/src/vendor/shared/adapters.ts` gets `signal`.
- **Q6a** `LlmTimeoutError`, `isLlmTimeout(err)`, `wholeSeconds(ms)`, `truncationSuffix(...)`,
  `callWithDeadline(...)`, `sdkRequestOptions(...)`, `LIST_MODELS_TIMEOUT_MS` all live in new
  `reviewer-core/src/llm/deadline.ts` and are exported from `reviewer-core/src/index.ts`. The server imports
  them from `@devdigest/reviewer-core`. Nothing is added to `@devdigest/shared`. `isLlmTimeout` checks
  `err.name === 'LlmTimeoutError'`, so it still works if the module is loaded twice.
- **Q6b** A brief timeout stays `502 external_service_error` (`ExternalServiceError`). It is not mapped to 504.
- **Q6c** `BriefService` normalises a timeout to
  `ExternalServiceError('Brief generation failed: Model call timed out after <N> s')`. A timeout here means
  `isLlmTimeout(err)` is true or the overall `AbortSignal.timeout` signal has fired.
- **Q7** Option A, one retry layer per provider:
  - Every SDK call passes `maxRetries: 0`. `callWithDeadline` is the only transport-retry layer.
  - It allows at most `1 + retries` HTTP requests, with `retries` defaulting to 2, so at most 3.
  - It retries only on 429, 5xx and connection errors, never on a timeout or an abort.
  - Each HTTP request gets a fresh attempt deadline of `timeoutMs`, measured from that request's start.
  - The SDK's own per-request `timeout` is `timeoutMs + 1_000`. It is only a backstop, so our signal always
    fires first and an SDK `APIConnectionTimeoutError` (which the SDK would retry) never happens.
  - `server/src/platform/resilience.ts` `withRetry` / `withTimeout` are no longer used by the LLM
    adapters. Octokit, jobs and brief still use them, so they stay unchanged.
- **Q8** AC-16 suffix:
  - `: output truncated at max_tokens=<N>`, where `<N>` is the limit actually sent.
  - For OpenAI-compatible providers that is `req.maxTokens`. Anthropic always sends a limit, so it is
    `req.maxTokens ?? DEFAULT_MAX_TOKENS` (4 096).
  - An OpenAI-compatible call that sent no limit and still got `finish_reason: 'length'` gets
    `: output truncated by the model's output limit` instead.
- **Q9** Test-only deadline overrides, with production defaults from the constants:
  - `ContainerOverrides.deadlines?: DeadlineOverrides`, where
    `DeadlineOverrides = { reviewLlmTimeoutMs?, agentModelDeadlineMs?, briefTimeoutMs? }`.
  - The `Container.deadlines` getter returns `this.overrides.deadlines ?? {}`.
  - `ReviewRunExecutor` gets a 4th constructor parameter `deadlines: DeadlineOverrides = {}`.
  - `BriefDeps` gets `timeoutMs?: number`.
  - Each provider takes `listModelsTimeoutMs?` in its options, defaulting to `LIST_MODELS_TIMEOUT_MS`.
  - None of these is an env var or a UI setting.
- **Q10** Cancel fixes:
  - `RunBus.complete` keeps the cancel flag.
  - New `RunBus.onCancel(runId, listener)`.
  - `completeAgentRun` only updates rows with `status = 'running'`.
  - The executor checks the signal before persisting.
  - The executor drops `onEvent` events after an abort.
  - Derived from AC-29 together with AC-30: `cancelRunIfRunning` also writes `error: 'Cancelled by user'` and
    `costUsd: null`. The executor's final write is then a no-op, so without this the cancelled row would keep
    `error: null`.
- **Q11** Single agent, 4 phases, each ending green.
- Message format (spec AC-6, AC-22): `wholeSeconds(ms) = Math.ceil(ms / 1000)`. Real values give 180, 900, 120
  and 60. A 150 ms test deadline gives "1 s", not "0 s".

## Not in this plan

- Streaming, parallel agents, heartbeats, a periodic reaper, partial map-reduce results (spec Non-goals).
- Per-agent or UI deadline settings (Q3), the periodic wait line (Q4), the client `adapters.ts` copy (Q5),
  a 504 status for the brief (Q6b).
- Client, MCP and e2e changes. `OpenRouterProvider` stays in `reviewer-core`.
- No DB schema change and no migration.
- `OpenRouterProvider.complete` / `embed` stay network-free stubs.
- `server/src/modules/conventions/service.ts` has no code change. It inherits the provider fix.
- The spec Status stays `draft`. Updating it is up to the spec owner.

## Phases

### Phase 1: contract and reviewer-core

1. **`server/src/vendor/shared/adapters.ts`** (AC-1):
   - Add `signal?: AbortSignal` to `CompletionRequest` and `StructuredRequest`.
   - Add JSDoc to `timeoutMs`: "Deadline of ONE HTTP attempt (headers + body), ms; each transport retry or
     schema-repair attempt gets a fresh one. Provider default when absent."
   - Add JSDoc to `signal`: "Caller's overall bound across all attempts and retries; on abort the call
     rejects with `signal.reason` and no further request is sent."
2. **`reviewer-core/src/llm/deadline.ts`** (new; AC-2, AC-6…AC-12, AC-16, NFR no leaks):
   - `export const LIST_MODELS_TIMEOUT_MS = 15_000; export const DEFAULT_TRANSPORT_RETRIES = 2;`
   - `export function wholeSeconds(ms: number): number` returns `Math.ceil(ms / 1000)`.
   - `export class LlmTimeoutError extends Error`:
     - `name = 'LlmTimeoutError'`, `readonly timeoutMs`;
     - message `Model call timed out after ${wholeSeconds(timeoutMs)} s`.
   - `export function isLlmTimeout(err: unknown): err is LlmTimeoutError` checks `name`.
   - `export function truncationSuffix(truncated: boolean, maxTokens: number | undefined): string` returns
     `''`, `: output truncated at max_tokens=${maxTokens}` or `: output truncated by the model's output limit`
     (Q8).
   - `export function isTransportRetryable(err: unknown): boolean`:
     - true for `status` 429 or ≥ 500;
     - true for an SDK `APIConnectionError` (by `name`, excluding `APIConnectionTimeoutError` and
       `APIUserAbortError`);
     - true for the `code`s `ECONNRESET` / `ETIMEDOUT` / `ENOTFOUND`;
     - false otherwise.
   - `export function sdkRequestOptions(signal: AbortSignal, timeoutMs: number)` returns
     `{ signal, timeout: timeoutMs + 1_000, maxRetries: 0 }` (Q7).
   - `export async function callWithDeadline<T>(fn: (signal: AbortSignal) => Promise<T>, opts: { timeoutMs: number; signal?: AbortSignal; retries?: number; baseDelayMs?: number }): Promise<T>`:
     - If `opts.signal?.aborted`, throw `opts.signal.reason` before any request (AC-11).
     - Per HTTP attempt:
       - create an `AbortController` `ctl`;
       - set `setTimeout(() => ctl.abort(new LlmTimeoutError(timeoutMs)), timeoutMs)`;
       - add an `abort` listener on `opts.signal` that calls `ctl.abort(opts.signal.reason)` (AC-9);
       - `return await fn(ctl.signal)`.
     - `catch`:
       - If `ctl.signal.aborted`, throw `ctl.signal.reason`. The first abort wins, which gives
         `LlmTimeoutError` (AC-6) or the caller's reason (AC-10).
       - If `isTransportRetryable(err)` and retries are left, await an abortable sleep. The backoff is
         `min(8000, base·2^i) + jitter·base` with base 250 ms. The sleep rejects with `opts.signal.reason` on
         abort and clears its timer. Then continue.
       - Otherwise rethrow (AC-7, AC-8).
     - `finally`: `clearTimeout` and `removeEventListener` (NFR no leaks).
     - `fn` must read the response body inside itself, so the deadline covers it (AC-5).
3. **`reviewer-core/src/llm/openrouter.ts`** (AC-2…AC-13, AC-16):
   - `OpenRouterProviderOptions`:
     - add `fetch?: typeof fetch` and `listModelsTimeoutMs?: number`;
     - document `timeoutMs` (default 90 000) as the attempt-deadline default;
     - document `maxRetries` as the transport retries of `callWithDeadline` (default `DEFAULT_TRANSPORT_RETRIES`).
   - `static readonly DEFAULT_TIMEOUT_MS = 90_000`, used when `opts.timeoutMs` is absent (AC-3).
   - Constructor:
     - `new OpenAI({ apiKey, baseURL, maxRetries: 0, ...(opts.fetch ? { fetch: opts.fetch as never } : {}) })`;
     - store `this.timeoutMs`, `this.transportRetries`, `this.fetchImpl = opts.fetch ?? fetch` and
       `this.listModelsTimeoutMs`.
   - `completeStructured`:
     - `const attemptMs = req.timeoutMs ?? this.timeoutMs` (AC-4).
     - Each schema attempt calls
       `callWithDeadline((signal) => this.client.chat.completions.create(body, sdkRequestOptions(signal, attemptMs)), { timeoutMs: attemptMs, signal: req.signal, retries: this.transportRetries })`.
     - Keep `lastFinish = choice.finish_reason`.
     - Final error:
       `` `OpenRouter structured output failed schema validation for ${req.schemaName}${truncationSuffix(lastFinish === 'length', req.maxTokens)}` ``.
   - `listModels`:
     - wrap `this.fetchImpl(url, { headers, signal })` plus `res.ok` check and `res.json()` inside one
       `callWithDeadline(..., { timeoutMs: this.listModelsTimeoutMs })` (AC-12, AC-13);
     - the mapping stays unchanged.
4. **`reviewer-core/src/review/run.ts`** (AC-14, AC-17, AC-18):
   - Add `export const DEFAULT_REVIEW_MAX_TOKENS = 8_192`.
   - `ReviewInput` gets `maxTokens?: number`, `timeoutMs?: number` and `signal?: AbortSignal`, with JSDoc that
     says they are passed through unchanged.
   - In the chunk loop, after `input.checkCancelled?.()`, call `input.signal?.throwIfAborted()` (AC-18).
   - `completeStructured` gets:
     - `maxTokens: input.maxTokens ?? DEFAULT_REVIEW_MAX_TOKENS`;
     - `...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {})`;
     - `...(input.signal ? { signal: input.signal } : {})`.
5. **`reviewer-core/src/index.ts`**: export `DEFAULT_REVIEW_MAX_TOKENS` from `./review/run.js`. From
   `./llm/deadline.js`, export:
   - `LlmTimeoutError`, `isLlmTimeout`, `wholeSeconds`, `truncationSuffix`;
   - `callWithDeadline`, `sdkRequestOptions`, `isTransportRetryable`;
   - `LIST_MODELS_TIMEOUT_MS`, `DEFAULT_TRANSPORT_RETRIES`.
6. **`server/src/adapters/mocks.ts`** (test support, used by reviewer-core tests too):
   - **`fakeLlmFetch(steps: FakeFetchStep[])`** returns `{ fetch: typeof fetch; calls: { url: string; signal: AbortSignal | null | undefined }[] }`.
     - Steps, consumed in order (the last one repeats):
       - `{ kind: 'stall-body' }`: `200`, `content-type: application/json`, and a `ReadableStream` that never
         closes and calls `controller.error(signal.reason)` on abort.
       - `{ kind: 'stall-headers' }`: a promise that rejects with `signal.reason` only on abort.
       - `{ kind: 'status'; status: number; body?: unknown }`.
       - `{ kind: 'json'; body: unknown }`.
     - It never touches the network.
   - **`MockLLMOptions`** gets `hang?: 'until-abort' | 'ignore-signal'` and `hangCalls?: number` (only the first
     N `completeStructured` calls hang; default all).
     - `'until-abort'` waits for `req.signal` and rejects with `signal.reason`. It rejects at once if the
       signal is already aborted, and hangs forever without a signal.
     - `'ignore-signal'` awaits `structuredGate` (forever if unset) and ignores the signal.
     - The call is recorded before hanging, like `structuredGate`.
7. **Tests**:
   - **`reviewer-core/test/deadline.test.ts`**:
     - `wholeSeconds(180_000) === 180`, `(120_000) === 120`, `(900_000) === 900`, `(150) === 1`;
     - `LlmTimeoutError` name and message, `isLlmTimeout`;
     - `truncationSuffix` for all three branches;
     - `callWithDeadline`: retries only retryable errors, never after its own timeout, and a pre-aborted
       signal means `fn` is not called;
     - no leaks: `process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length` is the same before
       and after a successful and a failed call.
   - **`reviewer-core/test/openrouter.test.ts`**, using `fakeLlmFetch`, real timers, every case under 5 s:
     - stall-body, `timeoutMs: 200`: rejects with `name === 'LlmTimeoutError'` and message
       `Model call timed out after 1 s` within 200 + 1 000 ms; `calls.length === 1`;
       `calls[0].signal.aborted === true` (AC-5, AC-6, AC-7, AC-35);
     - stall-headers: same result (AC-2);
     - constructor `timeoutMs: 150` without `req.timeoutMs`: times out at about 150 ms (AC-3);
     - constructor `timeoutMs: 60_000` with `req.timeoutMs: 200`: times out at about 200 ms (AC-4);
     - statuses 500, 500, 500: exactly 3 calls; 500 then json: success with 2 calls (AC-8);
     - caller `AbortController` aborted while the body stalls: rejects with `toBe(reason)`, 1 call (AC-10);
     - pre-aborted signal: 0 calls (AC-11);
     - invalid JSON then stall-body with caller abort during attempt 2: the second call's signal is aborted and
       the call rejects with the caller's reason (AC-9);
     - three invalid answers with `finish_reason: 'length'` and `maxTokens: 50`: the message contains
       `output truncated at max_tokens=50` (AC-16);
     - `listModels` with `listModelsTimeoutMs: 150` and stall-body: `LlmTimeoutError`, and the fake was the
       one called (AC-12, AC-13);
     - check that `LIST_MODELS_TIMEOUT_MS === 15_000`.
   - **`reviewer-core/test/run.test.ts`** (both strategies, per `reviewer-core/CLAUDE.md`):
     - without `maxTokens`, every `completeStructured` request has `maxTokens === 8192`; with `maxTokens: 1000`
       it is 1000 (AC-14);
     - `timeoutMs` and `signal` arrive by identity on every call, single-pass and map-reduce (AC-17);
     - pre-aborted signal: rejects with its reason and `llm.calls.length === 0`;
     - map-reduce: abort from `onEvent` on the first `result` event, so exactly 1 call is made and the run
       rejects with the reason (AC-18).

**Checkpoint:** `cd reviewer-core && npm run typecheck && npm test`, then `cd server && pnpm typecheck` (the server
type-checks the reviewer-core source and the changed contract).

### Phase 2: server providers

1. **`server/src/adapters/llm/openai.ts`** (AC-2, AC-3, AC-7, AC-8, AC-12, AC-13, AC-16):
   - `constructor(apiKey: string, opts: { fetch?: typeof fetch; defaultTimeoutMs?: number; listModelsTimeoutMs?: number; transportRetries?: number } = {})`
     builds `new OpenAI({ apiKey, maxRetries: 0, ...(opts.fetch ? { fetch: opts.fetch as never } : {}) })`.
   - `this.defaultTimeoutMs = opts.defaultTimeoutMs ?? DEFAULT_TIMEOUT` (60 000, AC-3). Everywhere below,
     "`DEFAULT_TIMEOUT`" means `this.defaultTimeoutMs`.
   - Remove the `withRetry` / `withTimeout` imports.
   - `complete`: `callWithDeadline((signal) => this.doComplete(req, signal, ms), { timeoutMs: ms, signal: req.signal, retries })`,
     where `ms = req.timeoutMs ?? DEFAULT_TIMEOUT` (60 000).
   - `doComplete` passes `sdkRequestOptions(signal, ms)` as the 2nd argument of `create`.
   - `completeStructured`:
     - same wrapper per schema attempt;
     - keep `lastFinish`;
     - final `ExternalServiceError(`OpenAI structured output failed schema validation${truncationSuffix(lastFinish === 'length', req.maxTokens)}`, { raw })`.
   - `embed`: `callWithDeadline` with `DEFAULT_TIMEOUT`, no caller signal.
   - `listModels`: `callWithDeadline((s) => this.client.models.list(sdkRequestOptions(s, ms)), { timeoutMs: this.listModelsTimeoutMs })`,
     then the existing filter.
2. **`server/src/adapters/llm/anthropic.ts`**, same pattern:
   - The constructor options are the same as `OpenAIProvider`'s, including `defaultTimeoutMs`.
     Both classes expose `static readonly DEFAULT_TIMEOUT_MS = 60_000`, which `DEFAULT_TIMEOUT` aliases.
   - `complete` / `completeStructured` / `listModels` go through `callWithDeadline` + `sdkRequestOptions`.
   - `completeStructured` keeps `lastStop = res.stop_reason`. The final error suffix is
     `truncationSuffix(lastStop === 'max_tokens', req.maxTokens ?? DEFAULT_MAX_TOKENS)`.
   - `embed` stays a throwing stub.
3. **`server/src/platform/container.ts`**: `buildLlm` is unchanged (production passes no `fetch`).
4. **`server/test/llm-deadlines.test.ts`** (new, unit; AC-36 and server halves of AC-2…AC-16). Run with
   `fakeLlmFetch` from `src/adapters/mocks.ts`, real timers, `timeoutMs: 200`. For each of `OpenAIProvider`
   and `AnthropicProvider`:
   - stall-body on `completeStructured`: `LlmTimeoutError`, signal aborted, 1 call;
   - stall-headers on `complete`;
   - constructor `defaultTimeoutMs: 150` without `req.timeoutMs`: times out at about 150 ms; and
     `OpenAIProvider.DEFAULT_TIMEOUT_MS === 60_000` / `AnthropicProvider.DEFAULT_TIMEOUT_MS === 60_000` (AC-3);
   - stall-body on `embed` (OpenAI only) with `defaultTimeoutMs: 150`;
   - 500 × 3: 3 calls;
   - caller abort: rejects with the reason; pre-aborted: 0 calls;
   - `listModels` with `listModelsTimeoutMs: 150`: `LlmTimeoutError`;
   - truncation:
     - OpenAI: `finish_reason: 'length'`, `maxTokens: 50`, message contains `max_tokens=50`;
     - Anthropic: `stop_reason: 'max_tokens'`, no `maxTokens`, message contains `max_tokens=4096`.

   Anthropic fixture body: `{ id, type: 'message', role: 'assistant', content: [{ type: 'tool_use', id, name, input }], stop_reason, usage: { input_tokens, output_tokens } }`.

**Checkpoint:** `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`

### Phase 3: run executor, cancel, persistence guard

1. **`server/src/modules/reviews/constants.ts`**: add `REVIEW_LLM_TIMEOUT_MS = 180_000`,
   `AGENT_MODEL_DEADLINE_MS = 900_000` and `REVIEW_MAX_TOKENS = 8_192`, each with a one-line JSDoc that
   points to SPEC-05.
2. **`server/src/platform/container.ts`** (Q9):
   - `export interface DeadlineOverrides { reviewLlmTimeoutMs?: number; agentModelDeadlineMs?: number; briefTimeoutMs?: number }`;
   - `ContainerOverrides.deadlines?: DeadlineOverrides`;
   - `get deadlines(): DeadlineOverrides`.
3. **`server/src/platform/sse.ts`** (Q10, AC-28):
   - `private cancelListeners = new Map<string, Set<() => void>>()`.
   - `cancel(runId)` adds the flag, then calls and clears the listeners.
   - `onCancel(runId, listener): () => void` calls `listener()` synchronously if the run is already
     cancelled; otherwise it registers the listener and returns an unsubscribe function.
   - `complete(runId)` no longer deletes the cancel flag. It deletes `cancelListeners` for the run.
4. **`server/src/modules/reviews/repository/run.repo.ts`** (AC-30, Q10):
   - `completeAgentRun` adds `eq(t.agentRuns.status, 'running')` to the `where`, `.returning({ id })`, and
     returns `Promise<boolean>`.
   - `cancelRunIfRunning` sets `{ status: 'cancelled', error: 'Cancelled by user', costUsd: null }`.
   - `server/src/modules/reviews/repository.ts` `completeAgentRun` returns `Promise<boolean>`.
5. **`server/src/modules/reviews/helpers.ts`**: `export function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T>`.
   - It attaches `work.catch(() => undefined)`.
   - It rejects at once with `signal.reason` if the signal is already aborted, otherwise on the `abort` event.
   - It removes the listener when it settles (AC-23).
6. **`server/src/modules/reviews/run-executor.ts`** (AC-15, AC-19…AC-29):
   - `export class AgentDeadlineError extends Error`: `name = 'AgentDeadlineError'`, message
     `Agent run exceeded the ${wholeSeconds(ms)} s model deadline` (AC-22).
   - Constructor gets a 4th parameter `deadlines: DeadlineOverrides = {}`. Resolve
     `this.llmTimeoutMs = deadlines.reviewLlmTimeoutMs ?? REVIEW_LLM_TIMEOUT_MS` and
     `this.agentDeadlineMs = deadlines.agentModelDeadlineMs ?? AGENT_MODEL_DEADLINE_MS`.
   - `runOneAgent`, at the top:
     - `const ctl = new AbortController()`;
     - `const offCancel = this.container.runBus.onCancel(runId, () => ctl.abort(new RunCancelledError()))`;
     - `let deadline: ReturnType<typeof setTimeout> | undefined`.
     - The existing `isCancelled` checks stay. They work again now that the flag survives `complete`.
   - Right before `reviewPullRequest`:
     - `runLog.info(`Model deadline: ${wholeSeconds(this.llmTimeoutMs)} s per call, ${wholeSeconds(this.agentDeadlineMs)} s per agent`)`
       (AC-20);
     - `deadline = setTimeout(() => ctl.abort(new AgentDeadlineError(this.agentDeadlineMs)), this.agentDeadlineMs)`
       (AC-19).
   - Call `const outcome = await raceAbort(reviewPullRequest({ ...existing, maxTokens: REVIEW_MAX_TOKENS, timeoutMs: this.llmTimeoutMs, signal: ctl.signal, onEvent: (e) => { if (!ctl.signal.aborted) runLog.event(e.kind, e.msg, e.data); } }), ctl.signal)`
     (AC-15, AC-19, AC-23, AC-24).
   - Then `clearTimeout(deadline)` and `if (ctl.signal.aborted) throw ctl.signal.reason;` before `insertReview`
     (AC-24, AC-30).
   - In `catch (err)`:
     - `const cause = ctl.signal.aborted ? ctl.signal.reason : err;`
     - `cancelled = cause instanceof RunCancelledError`;
     - `msg = cancelled ? 'Cancelled by user' : (cause as Error).message`. This gives
       `Model call timed out after 180 s` (AC-21) or the AC-22 text.
     - The existing failure path stays, which covers AC-25 and AC-26: `runLog.error`, guarded
       `completeAgentRun` with `costUsd: null`, `tokensIn: 0`, `tokensOut: 0`, `findingsCount: 0`,
       `saveRunTrace(traceFromBuffer(...))`, then `runBus.complete`.
     - Rethrow `cause`.
   - In `finally`: `clearTimeout(deadline)` and `offCancel()`.
   - `executeRuns` is unchanged. Its loop already continues with the next job after a failure (AC-27).
7. **`server/src/modules/reviews/service.ts`**: `new ReviewRunExecutor(container, this.repo, this.agents, container.deadlines)`.
   `cancelRun` is unchanged in shape: `publish`, then `runBus.cancel` (which now aborts the in-flight signal,
   AC-28), then `cancelRunIfRunning`, then `runBus.complete`.
8. **`server/test/run-deadlines.it.test.ts`** (new). Setup:
   - pg + `seed`;
   - `buildApp({ config, db, overrides: { embedder: new MockEmbedder(), git: new MockGitClient({ diff: DIFF }), llm: { openai: mock }, deadlines } })`;
   - repo, PR and `pr_files` inserted as in `test/reviews.it.test.ts` `setupRepoAndPr`;
   - agents created with `POST /agents` (provider `openai`).

   The batch tests build `new ReviewRunExecutor(app.container, new ReviewRepository(db), app.container.agentsRepo, { reviewLlmTimeoutMs, agentModelDeadlineMs })`
   and call `executeRuns(workspaceId, pull, repo, jobs)` directly, with `createAgentRun` rows, so the agent
   order is deterministic. Poll the trace until it is present (server LEARNINGS 2026-12-06). Real timers,
   test timeout ≤ 5 s.
   - **Attempt timeout, batch continues** (AC-37: AC-21, AC-25, AC-26, AC-27, plus AC-15, AC-19, AC-20).
     Mock `{ structured: REVIEW_FIXTURE, hang: 'until-abort', hangCalls: 1 }`, `reviewLlmTimeoutMs: 150`,
     `agentModelDeadlineMs: 2_000`. Expect:
     - run 1: `failed`, `error === 'Model call timed out after 1 s'`, `costUsd` null, tokens 0, findings 0;
     - its trace `log` has an `error` event that contains the message;
     - run 2: `done`;
     - `calls[0].req` has `timeoutMs === 150`, `maxTokens === 8192` and an `AbortSignal`;
     - `runBus.buffer(run1)` contains `Model deadline: 1 s per call, 2 s per agent`.
   - **Agent deadline** (AC-22). Mock `hang: 'until-abort'`, `reviewLlmTimeoutMs: 5_000`,
     `agentModelDeadlineMs: 200`. Expect `error === 'Agent run exceeded the 1 s model deadline'`.
   - **Provider ignores the signal** (AC-38: AC-23, AC-24). Mock `hang: 'ignore-signal'` with a manual
     `structuredGate`, `agentModelDeadlineMs: 200`. Expect:
     - `executeRuns` for that job resolves within 200 + 1 000 ms, and the run is `failed` with the AC-22 text;
     - then release the gate and wait 200 ms: no `reviews` row for the `runId`, the row is unchanged
       (`failed`, same `error`), and the length of `runBus.buffer(runId)` is unchanged.
   - **Cancel during the model call** (AC-39: AC-28, AC-29, AC-30), through routes. Mock
     `hang: 'until-abort'`.
     - `POST /pulls/:id/review { agentId }`, then wait for `mock.calls.length > 0`, then
       `POST /runs/:id/cancel`, then `waitForPrRuns`.
     - Expect `status === 'cancelled'`, `error === 'Cancelled by user'`, and the recorded `req.signal.aborted`
       with `reason instanceof RunCancelledError`.
     - Wait 200 ms more: status and error are unchanged and there is no `reviews` row.
   - **Guard** (AC-30): `completeAgentRun` on a row already `cancelled` returns `false` and leaves `status`
     and `error` as they were.

**Checkpoint:** `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`.
Docker must be running: integration tests skip themselves without it, and a green run without Docker does
not count.

### Phase 4: PR Brief, Conventions, docs

1. **`server/src/modules/brief/service.ts`** (AC-31, AC-32, AC-33, Q6b/c):
   - `BriefDeps.timeoutMs?: number`.
   - In `run()`: `const timeoutMs = deps.timeoutMs ?? BRIEF_TIMEOUT_MS; const overall = AbortSignal.timeout(timeoutMs);`.
   - `completeStructured({ ...existing, maxTokens: BRIEF_MAX_TOKENS, timeoutMs, signal: overall })`.
   - In `catch`:
     - `if (err instanceof AppError) throw err;`
     - `if (isLlmTimeout(err) || overall.aborted) throw new ExternalServiceError(`Brief generation failed: Model call timed out after ${wholeSeconds(timeoutMs)} s`);`
     - otherwise the existing wrap.
   - The `inFlight` cleanup in `generate`'s `finally` is unchanged; it covers AC-33.
2. **`server/src/platform/container.ts`** `brief` getter: pass
   `...(this.deadlines.briefTimeoutMs ? { timeoutMs: this.deadlines.briefTimeoutMs } : {})`.
3. **`server/test/brief-service.test.ts`**:
   - the request has `signal instanceof AbortSignal`, not aborted at call time, `timeoutMs === 60000` and
     `maxTokens === BRIEF_MAX_TOKENS` (AC-31);
   - with `deps.timeoutMs: 150` and mock `hang: 'until-abort'`: rejects with `ExternalServiceError` and message
     `Brief generation failed: Model call timed out after 1 s`, `saveBrief` is not called, and a second
     `generate` does not throw `brief_in_progress` (AC-32, AC-33).
4. **`server/test/brief.it.test.ts`**: add a case with `appWith(new MockLLMProvider('openai', { structured: OUTPUT, hang: 'until-abort', hangCalls: 1 }), { deadlines: { briefTimeoutMs: 200 } })`.
   - The first `POST /pulls/:id/brief` returns 502 `{ error: { code: 'external_service_error', message: /timed out/ } }`
     within 200 + 5 000 ms, and the `pr_brief` row is unchanged (AC-32).
   - The second POST returns 200, not 409 (AC-33).
5. **`server/test/conventions-service.test.ts`** (AC-34): a provider with
   `structuredError: new LlmTimeoutError(EXTRACT_TIMEOUT_MS)`. `extract` rejects with a message that contains
   `Model call timed out after 120 s`, and the recorded `req.timeoutMs === 120_000`. There is no code change
   in `modules/conventions`.
6. **Docs**:
   - `reviewer-core/README.md`: the new `ReviewInput` fields, `DEFAULT_REVIEW_MAX_TOKENS`, the deadline
     exports, and the attempt-vs-signal semantics.
   - `reviewer-core/docs/README.md`: a code-map row for `src/llm/deadline.ts`.
   - `server/docs/README.md`: executor model deadline, `RunBus.onCancel`, the guarded `completeAgentRun`,
     `ContainerOverrides.deadlines`.
   - `server/README.md`: a note in the LLM adapters section that every request has a deadline and there is one
     retry layer.

**Checkpoint:** `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`,
then `cd reviewer-core && npm run typecheck && npm test`.

## Requirement coverage

| Spec requirement | Plan step(s) | Test |
|---|---|---|
| AC-1 `signal` + JSDoc in canonical contract | P1.1 | `pnpm typecheck` (server) + `npm run typecheck` (reviewer-core); `run.test.ts` passes `signal` through the type |
| AC-2 per-attempt `signal` in every SDK call | P1.2, P1.3, P2.1, P2.2 | `openrouter.test.ts` stall-headers/stall-body; `llm-deadlines.test.ts` per method |
| AC-3 provider defaults 90 000 / 60 000 | P1.3, P2.1, P2.2 | `openrouter.test.ts` constructor-default case + default 90 000 constant check; `llm-deadlines.test.ts` `defaultTimeoutMs: 150` case + `DEFAULT_TIMEOUT_MS === 60_000` |
| AC-4 OpenRouter honours `req.timeoutMs` | P1.3 | `openrouter.test.ts` "constructor 60 000, req 200" |
| AC-5 body stall aborts fetch | P1.2, P1.3, P2.* | `openrouter.test.ts`, `llm-deadlines.test.ts`: `calls[0].signal.aborted === true` |
| AC-6 `LlmTimeoutError` + message | P1.2 | `deadline.test.ts`; `openrouter.test.ts`; `llm-deadlines.test.ts` |
| AC-7 no further request after timeout | P1.2 (`ctl.signal.aborted` rethrow), Q7 `maxRetries: 0` | `calls.length === 1` in stall cases; `deadline.test.ts` |
| AC-8 one retry layer, ≤ 3 requests | P1.2, P1.3, P2.1, P2.2 | 500×3 → 3 calls in `openrouter.test.ts`, `llm-deadlines.test.ts` |
| AC-9 caller signal on every attempt incl. retries and repair | P1.2 | `openrouter.test.ts` repair-attempt abort case |
| AC-10 caller abort → `signal.reason` | P1.2 | `openrouter.test.ts`, `llm-deadlines.test.ts` (`toBe(reason)`) |
| AC-11 pre-aborted → no request | P1.2 | 0 fetch calls in both test files; `deadline.test.ts` |
| AC-12 `listModels` 15 s | P1.3, P2.1, P2.2 | `listModelsTimeoutMs: 150` cases; constant check `LIST_MODELS_TIMEOUT_MS === 15_000` |
| AC-13 injectable `fetch` | P1.3, P2.1, P2.2 | every fake-fetch test (the fake records the calls) |
| AC-14 `maxTokens` default 8 192 in every review call | P1.4 | `run.test.ts` single-pass + map-reduce |
| AC-15 executor passes `REVIEW_MAX_TOKENS` | P3.1, P3.6 | `run-deadlines.it.test.ts` (`maxTokens === 8192`) |
| AC-16 truncation message | P1.2, P1.3, P2.1, P2.2 | `openrouter.test.ts`, `llm-deadlines.test.ts` (OpenAI + Anthropic), `deadline.test.ts` |
| AC-17 `timeoutMs` / `signal` pass-through | P1.4 | `run.test.ts` identity checks, both strategies |
| AC-18 aborted before chunk → reject, no call | P1.4 | `run.test.ts` pre-aborted + map-reduce mid-run abort |
| AC-19 executor `timeoutMs` + deadline/cancel signal | P3.6 | `run-deadlines.it.test.ts` (req fields; deadline and cancel cases) |
| AC-20 "Model deadline" log line | P3.6 | `run-deadlines.it.test.ts` buffer check |
| AC-21 timeout → `failed` with message | P3.6 | `run-deadlines.it.test.ts` attempt-timeout case |
| AC-22 agent deadline → `failed` with message | P3.6 | `run-deadlines.it.test.ts` agent-deadline case |
| AC-23 stop waiting ≤ 1 s after deadline | P3.5, P3.6 | `run-deadlines.it.test.ts` ignore-signal case (elapsed < deadline + 1 000 ms) |
| AC-24 late result discarded | P3.5, P3.6 (signal check before persist, `onEvent` drop) | ignore-signal case: gate released → no review, row and buffer unchanged |
| AC-25 `error` event + trace | P3.6 (existing failure path) | attempt-timeout case: trace `log` contains the error |
| AC-26 null cost, zero tokens/findings | P3.6 (existing failure path) | attempt-timeout case field asserts |
| AC-27 next agent runs | P3.6 (existing loop) | attempt-timeout case: run 2 `done` |
| AC-28 cancel aborts in-flight call | P3.3, P3.6, P3.7 | cancel case: recorded `req.signal.aborted`, reason `RunCancelledError` |
| AC-29 cancel → `cancelled`, `Cancelled by user` | P3.4, P3.6 | cancel case status + error |
| AC-30 no overwrite of non-running row | P3.4, P3.6 | cancel case (unchanged after 200 ms); guard case |
| AC-31 brief passes overall `signal` | P4.1 | `brief-service.test.ts` request fields |
| AC-32 brief timeout → envelope ≤ timeout + 5 s, row unchanged | P4.1, P4.2 | `brief-service.test.ts`; `brief.it.test.ts` timeout case; provider halves in `openrouter.test.ts` / `llm-deadlines.test.ts` |
| AC-33 no 409 after timeout | P4.1 (existing `finally`) | `brief-service.test.ts`; `brief.it.test.ts` second POST 200 |
| AC-34 Conventions timeout message | no code change; P1.2 message | `conventions-service.test.ts`; `deadline.test.ts` `wholeSeconds(120_000)` |
| AC-35 reviewer-core fake-fetch proof | P1.6, P1.7 | `reviewer-core/test/openrouter.test.ts` |
| AC-36 server fake-fetch proof | P1.6, P2.4 | `server/test/llm-deadlines.test.ts` |
| AC-37 it-test: timeout, trace, batch continues | P3.8 | `run-deadlines.it.test.ts` attempt-timeout case |
| AC-38 it-test: ignoring provider | P3.8 | `run-deadlines.it.test.ts` ignore-signal case |
| AC-39 it-test: cancel during call | P3.8 | `run-deadlines.it.test.ts` cancel case |
| NFR no leaked timers/listeners | P1.2 `finally`, P3.5, P3.6 `finally` | `deadline.test.ts` active-`Timeout` count |
| NFR testable deadlines, real timers, ≤ 5 s | Q9, P3.2, P4.2 | all new tests use ms-scale overrides |
| NFR purity of `reviewer-core` | P1.2–P1.4 (timers + `AbortController` only, no env/FS/DB) | review + `npm run typecheck` |

## Risks

- **SDK internals.** The design relies on two behaviours of `openai` 4.104 / `@anthropic-ai/sdk` 0.33: the SDK
  links the caller `signal` into the `fetch` signal, and an abort during `response.json()` escapes the SDK
  retry loop. An SDK bump could change either. The fake-fetch tests pin both, so a bump turns them red.
- **The SDK `timeout` racing our signal.** If it fired first it would raise a retried
  `APIConnectionTimeoutError`. Mitigation: `sdkRequestOptions` always sets it to `timeoutMs + 1_000` and
  `maxRetries: 0`.
- **`retry-after` is lost.** The SDK honoured `retry-after` and our backoff ignores it. Rate-limited bursts
  may now fail sooner. Accepted with Q7; the backoff stays at 250 ms → 8 s with jitter.
- **`fetch` typing.** The SDKs type `fetch` as their shim's `Fetch`. Passing the global `typeof fetch` needs a
  cast (`as never`), limited to the constructor.
- **RunBus flag retention.** The `cancelled` set now grows by one id per cancelled run for the life of the
  process. This is negligible, and `buffers` already behaves the same way.
- **Behaviour change.** Every `reviewPullRequest` caller now sends `max_tokens` 8 192 by default. Reasoning
  models that used to exceed it now fail with the AC-16 message. The limit can be raised through
  `REVIEW_MAX_TOKENS` / `ReviewInput.maxTokens`.
- **Shared mocks.** `reviewer-core` tests import `server/src/adapters/mocks.ts`. The new mock code must use only
  Node 22 globals (`Response`, `ReadableStream`, `AbortSignal`), so both packages keep type-checking.
- **Flaky timing.** The ms-scale deadlines and the "≤ deadline + 1 000 ms" asserts leave about 800 ms of
  slack, and nothing uses fake timers. Mitigation: wait on `mock.calls.length > 0` before acting
  (server LEARNINGS 2026-12-13).

## Finish

1. `cd reviewer-core && npm run typecheck && npm test`
2. `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test` (with Docker)
3. Manual check on the running app (`./scripts/dev.sh`), optional:
   - Cancel an OpenRouter review while it shows "Reviewing all files in one pass". It should show `cancelled`
     and stay that way after a reload.
   - The Live Log should show `Model deadline: 180 s per call, 900 s per agent`.
4. Run the `engineering-insights` skill for `server` and `reviewer-core`.
5. Leave `spec.md` Status alone; the spec owner updates it. Set this plan's Status to
   `implemented (pending verification)` for `plan-verifier`.
