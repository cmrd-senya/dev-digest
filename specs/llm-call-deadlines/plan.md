# LLM call deadlines: implementation plan

Status: implemented (pending verification) · Spec: [`spec.md`](./spec.md) (SPEC-05, Status `draft`, planned at the user's explicit request) · Execution: single agent

> **Revision 2026-12-15.** Follows the spec Changelog of 2026-12-15.
> - `OpenRouterProvider` switches to streaming with an idle timeout (60 s idle, 120 s to first token, 900 s per attempt).
> - OpenAI and Anthropic keep the per-attempt deadline; review calls get 180 s.
> - `AGENT_MODEL_DEADLINE_MS` becomes 1 800 s, and the executor picks `timeoutMs` by the agent's provider.
> - New: Q12–Q14, `src/llm/idle-watch.ts` / `src/llm/stream.ts`, the SSE step in `fakeLlmFetch`, AC-40…AC-57 in the coverage table.
> - Fixed: `MockLLMProvider` `hang: 'until-abort'` now also honours `req.timeoutMs`. Without it, the AC-37 test could not produce an attempt-timeout error.

Before editing, read:
- root `CLAUDE.md`;
- `reviewer-core/CLAUDE.md`, `reviewer-core/README.md`, `reviewer-core/docs/README.md`, `reviewer-core/LEARNINGS.md`;
- `server/CLAUDE.md`, `server/README.md`, `server/docs/README.md`, `server/LEARNINGS.md`, especially the
  `structuredGate` / `structuredError` entry and the "poll the trace after `done`" entry;
- `TESTING.md`;
- skill `.claude/skills/onion-architecture`, for the `BriefDeps` port change.

SDK facts this plan relies on were checked in the installed sources:
- `reviewer-core/node_modules/openai/core.js` (4.104.0, `makeRequest` / `fetchWithTimeout`): the SDK links the
  caller's `signal` into the `fetch` signal.
- `openai/streaming.js` (`Stream.fromSSEResponse`):
  - SSE comment lines (`: …`) are skipped;
  - `data: [DONE]` ends the iteration;
  - a `data` object with `error` throws `APIError` with `status` undefined and `.error` = the object;
  - leaving a `for await` early calls `controller.abort()`.
- `server/node_modules/@anthropic-ai/sdk` (0.33.1): client option `fetch`; request options `signal`, `timeout`
  and `maxRetries`.

## Decisions

Numbers refer to the question rounds. The user answered "ok" to every recommendation in round 1 (Q1–Q11) and
accepted the defaults for the revised spec (Q12–Q14).

- **Q1** Defaults, revised by the spec Changelog:
  - `REVIEW_STREAM_TIMEOUT_MS = 900_000` (OpenRouter review attempt) and `REVIEW_LLM_TIMEOUT_MS = 180_000` (OpenAI and Anthropic review attempt).
  - `AGENT_MODEL_DEADLINE_MS = 1_800_000`.
  - `REVIEW_MAX_TOKENS = 8_192` and `DEFAULT_REVIEW_MAX_TOKENS = 8_192`.
  - OpenRouter `idleTimeoutMs` = 60 000 and `firstTokenTimeoutMs` = 120 000.
  - Provider attempt defaults: 900 000 for OpenRouter, 60 000 for OpenAI and Anthropic.
- **Q2** A timed-out attempt is never retried. This covers the attempt deadline, the idle timeout and the first-token timeout (AC-7).
- **Q3** No per-agent deadline or `max_tokens` setting, and no Agent editor or Settings change.
- **Q4** No periodic "Waiting for model…" or "N tokens so far" line. The AC-20 `Model limits: …` line is the only limits line.
- **Q5** `client/src/vendor/shared/adapters.ts` is not changed. Only the canonical
  `server/src/vendor/shared/adapters.ts` gets `signal`.
- **Q6a** New `reviewer-core/src/llm/deadline.ts` holds `LlmTimeoutError`, `isLlmTimeout(err)`, `wholeSeconds(ms)`,
  `truncationSuffix(...)`, `callWithDeadline(...)`, `sdkRequestOptions(...)` and `LIST_MODELS_TIMEOUT_MS`.
  - All of them are exported from `reviewer-core/src/index.ts`. The server imports them from
    `@devdigest/reviewer-core`, and nothing is added to `@devdigest/shared`.
  - `isLlmTimeout` checks `err.name === 'LlmTimeoutError'`, so it works across duplicate module instances and
    for the name-only error built by the mock.
- **Q6b** A brief timeout stays `502 external_service_error` (`ExternalServiceError`). It is not a 504.
- **Q6c** `BriefService` turns a timeout into
  `ExternalServiceError('Brief generation failed: Model call timed out after <N> s')`. That applies when
  `isLlmTimeout(err)` or when the overall `AbortSignal.timeout` signal has fired.
- **Q7** Option A, one retry layer:
  - Every SDK call passes `maxRetries: 0`. `callWithDeadline` is the only transport-retry layer: at most
    `1 + retries` HTTP requests (default `retries` 2, so at most 3), only on 429, 5xx and connection errors.
  - Every HTTP request gets a fresh attempt deadline of `timeoutMs` from its own start.
  - The SDK per-request `timeout` is `timeoutMs + 1_000`, a backstop only.
  - For OpenRouter, `callWithDeadline` also gets `isRetryable: (err) => !gotFirstChunk && isTransportRetryable(err)`,
    so a request is retried only before its first stream chunk (AC-53).
  - `server/src/platform/resilience.ts` `withRetry` / `withTimeout` stay for octokit, jobs and brief. The LLM
    adapters stop using them.
- **Q8** The AC-16 suffix is `: output truncated at max_tokens=<N>`, where `<N>` is the limit actually sent:
  - OpenRouter (from the last chunk's `finish_reason`) and OpenAI: `req.maxTokens`;
  - Anthropic: `req.maxTokens ?? DEFAULT_MAX_TOKENS` (4 096).
  - An OpenAI-compatible call that sent no limit and still got `finish_reason: 'length'` gets
    `: output truncated by the model's output limit` instead.
- **Q9** Test-only deadline overrides, all defaulting to the constants:
  - `ContainerOverrides.deadlines?: DeadlineOverrides`, where
    `DeadlineOverrides = { reviewStreamTimeoutMs?, reviewLlmTimeoutMs?, agentModelDeadlineMs?, briefTimeoutMs? }`;
  - the `Container.deadlines` getter;
  - a 4th `ReviewRunExecutor` constructor parameter `deadlines`;
  - `BriefDeps.timeoutMs?`;
  - provider options `defaultTimeoutMs?` (OpenAI and Anthropic) and `listModelsTimeoutMs?` (all three);
  - `OpenRouterProviderOptions.idleTimeoutMs?` / `firstTokenTimeoutMs?`, which come from the spec (AC-50).
  - None of these is an env var or a UI setting. `Container.buildLlm` passes no new options (spec module section).
- **Q10** Cancel fixes:
  - `RunBus.complete` keeps the cancel flag.
  - New `RunBus.onCancel(runId, listener)`.
  - `completeAgentRun` only updates rows with `status = 'running'`.
  - The executor checks the signal before persisting and drops `onEvent` events after an abort.
  - `cancelRunIfRunning` also writes `error: 'Cancelled by user'` and `costUsd: null`. This is needed for AC-29
    together with AC-30: the executor's final write is a no-op on a cancelled row.
- **Q11** Single agent, 4 phases, each ending green.
- **Q12 (spec OQ3, reasoning models that do not stream reasoning)** Keep `firstTokenTimeoutMs` at 120 s for
  every model.
  - I found no concrete reason to raise it: the model from the evidence, `deepseek/deepseek-v4-flash`, streams
    reasoning deltas on OpenRouter, and those reset the timer (AC-45).
  - A per-model list would add configuration the spec puts out of scope.
  - Revisit after the first real runs. Risks lists the symptom to watch for.
- **Q13 (planner choice, SDK streaming vs own SSE parser)** Use the OpenAI SDK's own stream:
  `client.chat.completions.create({ ..., stream: true }, sdkRequestOptions(signal, attemptMs))` and iterate the
  returned `Stream<ChatCompletionChunk>`.
  - It already skips keep-alive comments (AC-48), stops at `[DONE]`, raises in-stream `error` objects as
    `APIError` with `status` undefined, and closes the request when the iteration exits.
  - That is less code than a hand-written SSE reader, and the fake SSE `fetch` tests exercise the real SDK path.
  - Trade-off: the result depends on `openai/streaming.js` behaviour. The fake-fetch tests pin it.
- **Q14 (planner choice, error kinds)** `LlmTimeoutError` gets `kind: 'attempt' | 'idle' | 'first-token'` and `timeoutMs`.
  - `'attempt'` gives `Model call timed out after <N> s` (AC-6).
  - `'idle'` and `'first-token'` give `Model stopped responding (no tokens for <N> s)` (AC-46, AC-47).
  - Tests assert `kind` and `timeoutMs` as well as the message, because ms-scale test values round to the same `<N>`.
- Message numbers come from `wholeSeconds(ms) = Math.ceil(ms / 1000)`. Real values give 60, 120, 180, 900, 1800,
  120 (conventions) and 60 (brief). A 150 ms test value gives "1 s".

## Not in this plan

- Streaming for `OpenAIProvider` / `AnthropicProvider`, or streaming tokens to the client or the Live Log.
- Parallel agents, heartbeats, a periodic reaper.
- Partial map-reduce results, and use of partial stream text after an error or a timeout.
- Per-agent or UI settings (Q3), the periodic wait line (Q4), the client `adapters.ts` copy (Q5), a 504 for the
  brief (Q6b), and a per-model first-token limit (Q12).
- Client, MCP, e2e. No DB schema change and no migration.
- `OpenRouterProvider.complete` / `embed` stay network-free stubs.
- `modules/conventions` has no code change.
- `reviewer-core/package.json` and the lockfiles are unchanged: `openai` stays the OpenRouter transport.
- The spec Status is left to the spec owner.

## Phases

### Phase 1: contract and reviewer-core (including OpenRouter streaming)

1. **`server/src/vendor/shared/adapters.ts`** (AC-1):
   - Add `signal?: AbortSignal` to `CompletionRequest` and `StructuredRequest`.
   - JSDoc for `timeoutMs`: "Overall bound of ONE HTTP attempt (headers + whole body or stream), ms; each
     transport retry / schema-repair attempt gets a fresh one. Provider default when absent."
   - JSDoc for `signal`: "Caller's overall bound across all attempts; on abort the call rejects with
     `signal.reason` and no further request is sent."
2. **`reviewer-core/src/llm/deadline.ts`** (new; AC-2, AC-6…AC-12, AC-16, AC-50, the no-leaks NFR):
   - `export const LIST_MODELS_TIMEOUT_MS = 15_000; export const DEFAULT_TRANSPORT_RETRIES = 2;`
   - `export function wholeSeconds(ms: number): number` returns `Math.ceil(ms / 1000)`.
   - `export type LlmTimeoutKind = 'attempt' | 'idle' | 'first-token'`.
   - `export class LlmTimeoutError extends Error`:
     - `name = 'LlmTimeoutError'`, `constructor(readonly timeoutMs: number, readonly kind: LlmTimeoutKind = 'attempt')`;
     - message `Model call timed out after ${wholeSeconds(timeoutMs)} s` for `'attempt'`, otherwise
       `Model stopped responding (no tokens for ${wholeSeconds(timeoutMs)} s)` (Q14).
   - `export function isLlmTimeout(err: unknown): err is LlmTimeoutError` checks `name`.
   - `export function truncationSuffix(truncated: boolean, maxTokens: number | undefined): string` (Q8).
   - `export function isTransportRetryable(err: unknown): boolean`:
     - true for a `status` of 429 or ≥ 500;
     - true for an `APIConnectionError` by `name`, excluding `APIConnectionTimeoutError` and `APIUserAbortError`;
     - true for the `code`s `ECONNRESET` / `ETIMEDOUT` / `ENOTFOUND`;
     - false otherwise, including an `APIError` with `status` undefined (an in-stream error).
   - `export function sdkRequestOptions(signal: AbortSignal, timeoutMs: number)` returns
     `{ signal, timeout: timeoutMs + 1_000, maxRetries: 0 }`.
   - `export async function callWithDeadline<T>(fn: (signal: AbortSignal) => Promise<T>, opts: { timeoutMs: number; signal?: AbortSignal; retries?: number; baseDelayMs?: number; isRetryable?: (err: unknown) => boolean }): Promise<T>`:
     - If `opts.signal?.aborted`, throw `opts.signal.reason` before any request (AC-11).
     - Per HTTP attempt:
       - an `AbortController` `ctl`;
       - `setTimeout(() => ctl.abort(new LlmTimeoutError(timeoutMs, 'attempt')), timeoutMs)`;
       - an `abort` listener on `opts.signal` that calls `ctl.abort(opts.signal.reason)` (AC-9);
       - `return await fn(ctl.signal)`.
     - `catch (err)`, first limit wins (AC-50):
       - if `isLlmTimeout(err)` or `err === opts.signal?.reason`, rethrow `err`;
       - else if `ctl.signal.aborted`, throw `ctl.signal.reason` (AC-6, AC-10);
       - else if `(opts.isRetryable ?? isTransportRetryable)(err)` and retries are left, await an abortable
         backoff `min(8000, base·2^i) + jitter·base` with base 250 ms, then continue (AC-8). The backoff rejects
         with `opts.signal.reason` and clears its timer;
       - else rethrow (AC-7).
     - `finally`: `clearTimeout` and `removeEventListener`.
3. **`reviewer-core/src/llm/idle-watch.ts`** (new; AC-45…AC-50): `export class IdleWatch`.
   - Constructor: `{ idleMs: number; firstTokenMs: number; onTimeout: (err: LlmTimeoutError) => void }`.
   - `start()` arms the first-token timer, which fires `onTimeout(new LlmTimeoutError(firstTokenMs, 'first-token'))`.
   - `content()` clears the first-token timer and re-arms the idle timer, which fires
     `onTimeout(new LlmTimeoutError(idleMs, 'idle'))`.
   - `stop()` clears both timers. It is idempotent.
   - Only timers are used; no I/O.
4. **`reviewer-core/src/llm/stream.ts`** (new, pure; AC-41…AC-45, AC-48, AC-51, AC-52):
   - `export function isContentDelta(delta: unknown): boolean` is true for a non-empty `delta.content` string, a
     non-empty `delta.reasoning` string, or a non-empty `delta.reasoning_details` array.
   - It is false for role-only, empty or usage-only chunks (AC-45, AC-48).
   - `export interface StreamAccumulator { raw: string; finishReason: string | null; usage: { prompt_tokens?: number; completion_tokens?: number; cost?: number } | null; sawChunk: boolean }`
     and `export function newAccumulator(): StreamAccumulator`.
   - `export function applyChunk(acc, chunk): { content: boolean }`:
     - sets `sawChunk = true`;
     - appends `choices[0].delta.content`;
     - takes `choices[0].finish_reason` when non-null;
     - takes `chunk.usage` when present;
     - if `finish_reason === 'error'` or `chunk.error`, throws
       `new Error(`OpenRouter stream error: ${chunk.error?.message ?? choices[0].error?.message ?? 'unknown error'}`)` (AC-51);
     - returns whether the chunk carries content.
   - `export function streamErrorMessage(err: unknown): string | null` returns
     `OpenRouter stream error: ${err.error?.message ?? 'unknown error'}` for an SDK `APIError` with `status`
     undefined (an in-stream `data: {"error": …}`), else `null` (AC-51).
5. **`reviewer-core/src/llm/openrouter.ts`** (AC-2…AC-4, AC-8…AC-13, AC-16, AC-40…AC-53):
   - **Options.** `OpenRouterProviderOptions` adds:
     - `fetch?: typeof fetch`, `idleTimeoutMs?: number` (default `DEFAULT_IDLE_TIMEOUT_MS = 60_000`);
     - `firstTokenTimeoutMs?: number` (default `DEFAULT_FIRST_TOKEN_TIMEOUT_MS = 120_000`);
     - `listModelsTimeoutMs?: number`;
     - `timeoutMs` documented as the attempt default;
     - `maxRetries` documented as the transport retries of `callWithDeadline`.
   - **Defaults.** `static readonly DEFAULT_TIMEOUT_MS = 900_000` (AC-3). Export `DEFAULT_IDLE_TIMEOUT_MS` and
     `DEFAULT_FIRST_TOKEN_TIMEOUT_MS`.
   - **Constructor.** `new OpenAI({ apiKey, baseURL, maxRetries: 0, ...(opts.fetch ? { fetch: opts.fetch as never } : {}) })`.
     Store `timeoutMs`, `transportRetries`, `idleMs`, `firstTokenMs`, `fetchImpl = opts.fetch ?? fetch` and
     `listModelsTimeoutMs`.
   - **`completeStructured`.** `attemptMs = req.timeoutMs ?? this.timeoutMs` (AC-4). Each schema attempt calls
     `callWithDeadline((signal) => this.streamAttempt(body, signal, attemptMs, flags), { timeoutMs: attemptMs, signal: req.signal, retries: this.transportRetries, isRetryable: (e) => !flags.gotFirstChunk && isTransportRetryable(e) })`.
     - `flags.gotFirstChunk` is reset at the start of every HTTP attempt.
     - The `body` keeps `model`, `messages`, `temperature`, `max_tokens`, the
       `response_format: { type: 'json_schema', json_schema: { name, schema, strict: true } }`, `session_id` and
       `usage: { include: true }` (OpenRouter only).
     - It adds `stream: true, stream_options: { include_usage: true }` (AC-40).
   - **`private async streamAttempt(body, signal, attemptMs, flags)`:**
     - `const idleCtl = new AbortController(); const watch = new IdleWatch({ idleMs, firstTokenMs, onTimeout: (e) => idleCtl.abort(e) }); const inner = AbortSignal.any([signal, idleCtl.signal]);`
     - `watch.start()` runs before the request, so the first-token limit counts from the attempt start (AC-47).
     - `const stream = await this.client.chat.completions.create(body, sdkRequestOptions(inner, attemptMs));`
     - `for await (const chunk of stream) { flags.gotFirstChunk = true; if (applyChunk(acc, chunk).content) watch.content(); }`
       (AC-41, AC-45, AC-48, AC-49).
     - `catch (e)`:
       - `if (inner.aborted) throw inner.reason` (idle or first-token `LlmTimeoutError`, attempt timeout, or caller reason; AC-46, AC-47, AC-10, AC-50);
       - `const m = streamErrorMessage(e); if (m) throw new Error(m)` (AC-51);
       - else `throw e`.
       - Throwing out of `for await` closes the iterator, which aborts the request (AC-51, NFR).
     - `finally`: `watch.stop()`.
     - After the loop: `if (acc.finishReason == null) throw new Error('OpenRouter stream ended without a finish reason')` (AC-52).
     - Return `acc`.
     - The `stream error` / `ended without a finish reason` errors have no `status`, so they are never retried,
       and they are thrown, so no schema-repair happens (AC-51, AC-52).
   - **After each attempt:**
     - `lastRaw = acc.raw`, `lastFinish = acc.finishReason`.
     - Token counts come from `acc.usage?.prompt_tokens ?? 0` / `completion_tokens ?? 0`. Set `sawUsage = true`
       when `acc.usage` has either count. If `usage.cost` is a number, add it to `costFromApi` (AC-42, AC-43).
     - Then `parseWithRepair` and repair exactly as today (AC-44).
   - **Cost:** `costFromApi ?? (sawUsage ? this.estimateCost?.(model, tokensIn, tokensOut) ?? null : null)`. It is
     never `0` for "no data" (AC-43).
   - **Final error:** `` `OpenRouter structured output failed schema validation for ${req.schemaName}${truncationSuffix(lastFinish === 'length', req.maxTokens)}` `` (AC-16).
   - **No `choices` guard.** The old "no `choices`" guard is replaced by AC-51 and AC-52 (spec edge case "200 without `choices`").
   - **`listModels`:** wrap `this.fetchImpl(url, { headers, signal })`, the `res.ok` check and `res.json()` in
     `callWithDeadline(..., { timeoutMs: this.listModelsTimeoutMs })` (AC-12, AC-13). The mapping is unchanged.
6. **`reviewer-core/src/review/run.ts`** (AC-14, AC-17, AC-18):
   - `export const DEFAULT_REVIEW_MAX_TOKENS = 8_192`.
   - `ReviewInput` gets `maxTokens?`, `timeoutMs?` and `signal?: AbortSignal`, with JSDoc.
   - In the chunk loop, after `input.checkCancelled?.()`, call `input.signal?.throwIfAborted()`.
   - `completeStructured` gets `maxTokens: input.maxTokens ?? DEFAULT_REVIEW_MAX_TOKENS`, plus `timeoutMs` and
     `signal` when they are set.
7. **`reviewer-core/src/index.ts`**: export `DEFAULT_REVIEW_MAX_TOKENS`. Export everything from
   `./llm/deadline.js` named in step 2 (including `LlmTimeoutKind`). Export `DEFAULT_IDLE_TIMEOUT_MS` and
   `DEFAULT_FIRST_TOKEN_TIMEOUT_MS` from `./llm/openrouter.js`. `IdleWatch` and `stream.ts` stay internal.
8. **`server/src/adapters/mocks.ts`** (test support, also imported by the reviewer-core tests, so only Node 22
   globals and no `@devdigest/reviewer-core` import):
   - **`fakeLlmFetch(steps: FakeFetchStep[])`** returns `{ fetch: typeof fetch; calls: { url: string; body: unknown; signal: AbortSignal | null | undefined }[] }`.
     `body` is `JSON.parse(init.body)` when it is a string. The steps are used in order and the last one repeats:
     - `{ kind: 'stall-body' }`: `200`, `application/json`, and a `ReadableStream` that never closes and calls
       `controller.error(signal.reason)` on abort.
     - `{ kind: 'stall-headers' }`: rejects with `signal.reason` only on abort.
     - `{ kind: 'status'; status: number; body?: unknown }`.
     - `{ kind: 'json'; body: unknown }`.
     - `{ kind: 'sse'; events: FakeSseEvent[]; end: 'done' | 'close' | 'stall' | 'drop' }`:
       - `200`, `text/event-stream`;
       - `FakeSseEvent = { afterMs?: number; data?: unknown; comment?: string }`, each written as `data: <json>\n\n`
         or `: <comment>\n\n` after `afterMs` on a timer;
       - `end` decides what follows: `data: [DONE]\n\n` then close, close without `[DONE]`, stall until abort, or
         `controller.error(new TypeError('terminated'))`;
       - abort cancels the pending timers and errors the stream with `signal.reason`.
   - **`chatChunk({ content?, reasoning?, role?, finish?, usage?, error? })`** builds an OpenAI-compatible
     `chat.completion.chunk` object for tests.
   - **`MockLLMOptions`** gets `hang?: 'until-abort' | 'ignore-signal'` and `hangCalls?: number` (only the first N
     `completeStructured` calls hang; default all).
     - `'until-abort'` rejects with `req.signal.reason` on abort. If `req.timeoutMs` is set, it rejects first
       with `Object.assign(new Error(`Model call timed out after ${Math.ceil(req.timeoutMs / 1000)} s`), { name: 'LlmTimeoutError' })`
       after `req.timeoutMs`, whichever comes first, mirroring a real per-attempt provider. It clears its timer
       and listener when it settles.
     - `'ignore-signal'` awaits `structuredGate` (forever if unset).
     - The call is recorded before hanging.
9. **Tests** (real timers, no network, every test ≤ 5 s):
   - **`reviewer-core/test/deadline.test.ts`**:
     - `wholeSeconds` for 60 000, 120 000, 180 000, 900 000, 1 800 000 and 150;
     - `LlmTimeoutError` messages for all three kinds, `isLlmTimeout`, `truncationSuffix`;
     - `callWithDeadline`: retries only retryable errors; never retries after its own timeout or a
       caller-reason error; with a pre-aborted signal, `fn` is not called; a custom `isRetryable` is honoured;
     - leaks: `process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length` is the same before and
       after a success, a timeout and a caller abort.
   - **`reviewer-core/test/stream.test.ts`**:
     - `isContentDelta` for content, reasoning, `reasoning_details`, empty, role-only and usage-only chunks
       (AC-45, AC-48);
     - `applyChunk` concatenation order, `finish_reason`, `usage`, and both error shapes
       (`chunk.error` and `finish_reason: 'error'` without a message → `unknown error`);
     - `streamErrorMessage`.
   - **`reviewer-core/test/idle-watch.test.ts`**: first-token fires with `kind: 'first-token'`; `content()`
     re-arms idle; `stop()` leaves no timers.
   - **`reviewer-core/test/openrouter.test.ts`**, using `fakeLlmFetch` + `chatChunk`. Defaults for the test
     provider: `idleTimeoutMs: 100`, `firstTokenTimeoutMs: 200`, `timeoutMs: 3_000`.
     - **Request shape (AC-40).** `calls[0].body` has `stream: true`,
       `stream_options: { include_usage: true }`, `response_format.json_schema.strict === true` and
       `usage: { include: true }`.
     - **Live slow stream (AC-35, AC-49).** `idleTimeoutMs: 50`, a content token every 20 ms for 300 ms, then
       `finish: 'stop'` and `[DONE]`. The call resolves with `raw` equal to the joined deltas and the full
       `StructuredResult` shape (AC-41).
     - **Reasoning keeps it alive (AC-45).** Reasoning-only deltas every 30 ms for 250 ms, then content. Resolves.
     - **Silence after tokens (AC-46, AC-54).** Three tokens, then `end: 'stall'`. Rejects with
       `kind: 'idle'`, `timeoutMs: 100`, a message matching `/^Model stopped responding \(no tokens for \d+ s\)$/`,
       `calls[0].signal.aborted === true` and `calls.length === 1` (AC-7).
     - **Keep-alive only (AC-47, AC-48, AC-55).** `: OPENROUTER PROCESSING` comments, role-only, empty-delta and
       usage-only chunks every 30 ms, then stall. Rejects with `kind: 'first-token'` and `timeoutMs: 200` at
       about 200 ms (< 200 + 1 000 ms).
     - **Headers never come.** `stall-headers` gives `kind: 'first-token'` (AC-47; the attempt deadline covers it
       too, AC-2).
     - **Attempt limit (AC-2, AC-6, AC-49).** `idleTimeoutMs: 100`, tokens every 20 ms forever, `req.timeoutMs: 300`.
       Rejects with `kind: 'attempt'` and message `Model call timed out after 1 s`.
     - **`req.timeoutMs` over the constructor (AC-4).** Constructor `timeoutMs: 60_000`, `req.timeoutMs: 300`:
       the same result.
     - **Defaults (AC-3).** `OpenRouterProvider.DEFAULT_TIMEOUT_MS === 900_000`,
       `DEFAULT_IDLE_TIMEOUT_MS === 60_000`, `DEFAULT_FIRST_TOKEN_TIMEOUT_MS === 120_000`. A provider built
       without `timeoutMs` uses the 900 000 default: with `idleTimeoutMs: 50`, tokens every 20 ms for 300 ms
       succeed.
     - **Usage (AC-42, AC-56).** The last chunk has
       `usage: { prompt_tokens: 11, completion_tokens: 7, cost: 0.0003 }`, giving `tokensIn: 11`,
       `tokensOut: 7`, `costUsd: 0.0003`. Without `cost` but with tokens, `estimateCost` is called.
     - **No usage (AC-43, AC-56).** The stream has no `usage` chunk: resolves with tokens `0` and
       `costUsd: null`, and `estimateCost` is not called.
     - **Schema repair (AC-44).** The first stream has invalid JSON, the second is valid. `attempts: 2`, and
       `calls[1].body.messages` ends with `assistant` = the first raw and `user` = the reprompt.
     - **Truncation (AC-16).** Three invalid streams with `finish: 'length'` and `maxTokens: 50`. The message
       contains `output truncated at max_tokens=50`.
     - **In-stream error (AC-51, AC-57).** Tokens, then `chatChunk({ error: { message: 'Provider overloaded' } })`
       rejects with `OpenRouter stream error: Provider overloaded`, `calls.length === 1` and the signal aborted.
       `finish: 'error'` without a message gives `OpenRouter stream error: unknown error`.
     - **No finish reason (AC-52).** `end: 'done'` after content without any `finish_reason` rejects with
       `OpenRouter stream ended without a finish reason` and 1 call. The same for `end: 'close'`.
     - **Retries (AC-8, AC-53).**
       - 500, 500, 500: 3 calls, rejects.
       - 500, then a valid SSE: resolves after 2 calls.
       - SSE with 2 tokens, then `end: 'drop'`: rejects after 1 call (no retry after the first chunk).
     - **Caller abort (AC-10).** Abort during a live stream rejects with `toBe(reason)` within 100 ms, 1 call, and
       `signal.aborted`. Pre-aborted: 0 calls (AC-11). Abort during the second repair attempt aborts that
       request's signal (AC-9).
     - **`listModels` (AC-12, AC-13).** `listModelsTimeoutMs: 150` with `stall-body` gives `LlmTimeoutError`, and
       the fake is the one called. Check `LIST_MODELS_TIMEOUT_MS === 15_000`.
     - **No leaks.** The active `Timeout` count is unchanged after the idle and success cases.
   - **`reviewer-core/test/run.test.ts`**, both `single-pass` and `map-reduce` (per `reviewer-core/CLAUDE.md`):
     - `maxTokens` defaults to 8192 and can be overridden (AC-14);
     - `timeoutMs` / `signal` pass through by identity (AC-17);
     - a pre-aborted signal gives 0 calls;
     - in map-reduce, aborting in `onEvent` on the first `result` gives exactly 1 call and a rejection with the
       reason (AC-18).

**Checkpoint:** `cd reviewer-core && npm run typecheck && npm test`, then `cd server && pnpm typecheck`.

- [x] Progress: 2026-12-15, done. Checkpoint green: reviewer-core typecheck + `npm test` (7 files, 70 tests), server `pnpm typecheck`.

### Phase 2: server providers (per-attempt deadline, no streaming)

1. **`server/src/adapters/llm/openai.ts`** (AC-2, AC-3, AC-5…AC-13, AC-16):
   - `static readonly DEFAULT_TIMEOUT_MS = 60_000`.
   - Constructor: `constructor(apiKey: string, opts: { fetch?: typeof fetch; defaultTimeoutMs?: number; listModelsTimeoutMs?: number; transportRetries?: number } = {})`
     builds `new OpenAI({ apiKey, maxRetries: 0, ...(opts.fetch ? { fetch: opts.fetch as never } : {}) })`.
   - Remove the `withRetry` / `withTimeout` imports.
   - `complete`:
     `callWithDeadline((signal) => this.doComplete(req, signal, ms), { timeoutMs: ms, signal: req.signal, retries })`,
     with `ms = req.timeoutMs ?? this.defaultTimeoutMs`. `doComplete` passes `sdkRequestOptions(signal, ms)`.
   - `completeStructured`: the same wrapper per schema attempt. Keep `lastFinish`. The final error is
     `ExternalServiceError(`OpenAI structured output failed schema validation${truncationSuffix(lastFinish === 'length', req.maxTokens)}`, { raw })`.
   - `embed`: `callWithDeadline` with `this.defaultTimeoutMs`.
   - `listModels`: `callWithDeadline((s) => this.client.models.list(sdkRequestOptions(s, ms)), { timeoutMs: this.listModelsTimeoutMs })`.
2. **`server/src/adapters/llm/anthropic.ts`**, same pattern:
   - The same constructor options and the same `static DEFAULT_TIMEOUT_MS = 60_000`.
   - `complete`, `completeStructured` and `listModels` go through `callWithDeadline` + `sdkRequestOptions`.
   - `completeStructured` keeps `lastStop = res.stop_reason`. The final suffix is
     `truncationSuffix(lastStop === 'max_tokens', req.maxTokens ?? DEFAULT_MAX_TOKENS)`.
   - `embed` stays a throwing stub.
3. **`server/src/platform/container.ts`**: `buildLlm` is unchanged. The `OpenRouterProvider` keeps its default
   idle and first-token limits.
4. **`server/test/llm-deadlines.test.ts`** (new, unit; AC-36). For each of `OpenAIProvider` and
   `AnthropicProvider`, with `fakeLlmFetch` and `timeoutMs: 200`:
   - `stall-body` on `completeStructured`: `LlmTimeoutError` with `kind: 'attempt'` within 200 + 1 000 ms,
     `signal.aborted`, 1 call (AC-5, AC-6, AC-7);
   - `stall-headers` on `complete` (AC-2);
   - `defaultTimeoutMs: 150` without `req.timeoutMs`: times out at about 150 ms, and `DEFAULT_TIMEOUT_MS === 60_000` (AC-3);
   - `stall-body` on `embed` (OpenAI only) with `defaultTimeoutMs: 150` (AC-2);
   - 500 × 3: 3 calls (AC-8);
   - caller abort: `toBe(reason)` (AC-10); pre-aborted: 0 calls (AC-11);
   - `listModels` with `listModelsTimeoutMs: 150` gives `LlmTimeoutError` (AC-12, AC-13);
   - truncation (AC-16):
     - OpenAI: `finish_reason: 'length'`, `maxTokens: 50`, message contains `max_tokens=50`;
     - Anthropic: `stop_reason: 'max_tokens'`, no `maxTokens`, message contains `max_tokens=4096`.

   Anthropic fixture body: `{ id, type: 'message', role: 'assistant', content: [{ type: 'tool_use', id, name, input }], stop_reason, usage: { input_tokens, output_tokens } }`.

**Checkpoint:** `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`

- [x] Progress: 2026-12-15, done. Checkpoint green: server `pnpm typecheck`, unit suite 38 files / 408 tests (new `test/llm-deadlines.test.ts`, 15 tests).

### Phase 3: run executor, cancel, persistence guard

1. **`server/src/modules/reviews/constants.ts`**: add `REVIEW_STREAM_TIMEOUT_MS = 900_000`,
   `REVIEW_LLM_TIMEOUT_MS = 180_000`, `AGENT_MODEL_DEADLINE_MS = 1_800_000` and `REVIEW_MAX_TOKENS = 8_192`, each
   with a one-line JSDoc that cites SPEC-05.
2. **`server/src/platform/container.ts`** (Q9):
   - `export interface DeadlineOverrides { reviewStreamTimeoutMs?: number; reviewLlmTimeoutMs?: number; agentModelDeadlineMs?: number; briefTimeoutMs?: number }`;
   - `ContainerOverrides.deadlines?: DeadlineOverrides`;
   - `get deadlines(): DeadlineOverrides { return this.overrides.deadlines ?? {}; }`.
3. **`server/src/platform/sse.ts`** (Q10, AC-28):
   - `private cancelListeners = new Map<string, Set<() => void>>()`.
   - `cancel(runId)` sets the flag, then calls and clears the listeners.
   - `onCancel(runId, listener): () => void` calls the listener synchronously if the run is already cancelled;
     otherwise it registers it and returns an unsubscribe function.
   - `complete(runId)` no longer deletes the cancel flag. It deletes `cancelListeners` for the run.
4. **`server/src/modules/reviews/repository/run.repo.ts`** (AC-29, AC-30):
   - `completeAgentRun` adds `eq(t.agentRuns.status, 'running')` to the `where` and `.returning({ id })`, and
     returns `Promise<boolean>`. `repository.ts` mirrors the return type.
   - `cancelRunIfRunning` sets `{ status: 'cancelled', error: 'Cancelled by user', costUsd: null }`.
5. **`server/src/modules/reviews/helpers.ts`**: `export function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T>`.
   - It attaches `work.catch(() => undefined)`.
   - It rejects with `signal.reason` at once if the signal is already aborted, otherwise on `abort`.
   - It removes its listener when it settles (AC-23).
6. **`server/src/modules/reviews/run-executor.ts`** (AC-15, AC-19…AC-29):
   - `export class AgentDeadlineError extends Error`: `name = 'AgentDeadlineError'`, message
     `Agent run exceeded the ${wholeSeconds(ms)} s model deadline` (AC-22).
   - Constructor gets a 4th parameter `deadlines: DeadlineOverrides = {}`. Resolve:
     - `streamTimeoutMs = deadlines.reviewStreamTimeoutMs ?? REVIEW_STREAM_TIMEOUT_MS`;
     - `llmTimeoutMs = deadlines.reviewLlmTimeoutMs ?? REVIEW_LLM_TIMEOUT_MS`;
     - `agentDeadlineMs = deadlines.agentModelDeadlineMs ?? AGENT_MODEL_DEADLINE_MS`.
   - `private modelLimits(provider: string): { timeoutMs: number; line: string }`:
     - `openrouter` gives `timeoutMs = streamTimeoutMs` and the line
       `Model limits: streaming, ${wholeSeconds(DEFAULT_IDLE_TIMEOUT_MS)} s idle (${wholeSeconds(DEFAULT_FIRST_TOKEN_TIMEOUT_MS)} s to first token), ${wholeSeconds(streamTimeoutMs)} s per call, ${wholeSeconds(agentDeadlineMs)} s per agent`;
     - anything else gives `timeoutMs = llmTimeoutMs` and the line
       `Model limits: ${wholeSeconds(llmTimeoutMs)} s per call, ${wholeSeconds(agentDeadlineMs)} s per agent`
       (AC-19, AC-20).
   - `runOneAgent`, at the top:
     - `const ctl = new AbortController()`;
     - `const offCancel = this.container.runBus.onCancel(runId, () => ctl.abort(new RunCancelledError()))`;
     - `let deadline: ReturnType<typeof setTimeout> | undefined`.
     - The existing `isCancelled` checks stay.
   - Before `reviewPullRequest`:
     - `const limits = this.modelLimits(agent.provider); runLog.info(limits.line)`;
     - `deadline = setTimeout(() => ctl.abort(new AgentDeadlineError(this.agentDeadlineMs)), this.agentDeadlineMs)`.
   - Call `const outcome = await raceAbort(reviewPullRequest({ ...existing, maxTokens: REVIEW_MAX_TOKENS, timeoutMs: limits.timeoutMs, signal: ctl.signal, onEvent: (e) => { if (!ctl.signal.aborted) runLog.event(e.kind, e.msg, e.data); } }), ctl.signal)`
     (AC-15, AC-19, AC-23, AC-24).
   - Then `clearTimeout(deadline); if (ctl.signal.aborted) throw ctl.signal.reason;` before `insertReview` (AC-24, AC-30).
   - In `catch (err)`:
     - `const cause = ctl.signal.aborted ? ctl.signal.reason : err;`
     - `cancelled = cause instanceof RunCancelledError`;
     - `msg = cancelled ? 'Cancelled by user' : (cause as Error).message`. That gives
       `Model stopped responding (no tokens for 60 s)`, `Model call timed out after 180 s` or the AC-22 text (AC-21).
     - The existing failure path stays (`runLog.error`, guarded `completeAgentRun` with `costUsd: null`, tokens
       0, findings 0, `saveRunTrace(traceFromBuffer(...))`, `runBus.complete`), covering AC-25 and AC-26.
     - Rethrow `cause`.
   - In `finally`: `clearTimeout(deadline); offCancel();`.
   - `executeRuns` is unchanged. Its loop already continues after a failure (AC-27).
7. **`server/src/modules/reviews/service.ts`**: `new ReviewRunExecutor(container, this.repo, this.agents, container.deadlines)`.
   `cancelRun` keeps its order (publish → `runBus.cancel`, which now aborts the in-flight signal (AC-28) →
   `cancelRunIfRunning` → `runBus.complete`).
8. **`server/test/run-deadlines.it.test.ts`** (new). Setup:
   - pg + `seed`;
   - `buildApp({ config, db, overrides: { embedder: new MockEmbedder(), git: new MockGitClient({ diff: DIFF }), llm: { openai: mock, openrouter: mock }, deadlines } })`;
   - repo, PR and `pr_files` as in `test/reviews.it.test.ts` `setupRepoAndPr`;
   - agents created with `POST /agents`.

   The batch tests build `new ReviewRunExecutor(app.container, new ReviewRepository(db), app.container.agentsRepo, deadlines)`
   and call `executeRuns(workspaceId, pull, repo, jobs)` directly with `createAgentRun` rows, so the order is
   deterministic. Poll the trace until it is present. Real timers, ≤ 5 s per test.
   - **Attempt timeout, batch continues** (AC-37: AC-21, AC-25, AC-26, AC-27; plus AC-15, AC-19, AC-20).
     Two `openai` agents, mock `{ structured: REVIEW_FIXTURE, hang: 'until-abort', hangCalls: 1 }`,
     `reviewLlmTimeoutMs: 150`, `agentModelDeadlineMs: 2_000`. Expect:
     - run 1: `failed`, `error === 'Model call timed out after 1 s'`, `costUsd` null, tokens 0, findings 0;
     - its trace `log` has an `error` event containing the message;
     - run 2: `done`;
     - `calls[0].req` has `timeoutMs === 150`, `maxTokens === 8192` and an `AbortSignal`;
     - the buffer contains `Model limits: 1 s per call, 2 s per agent`.
   - **OpenRouter branch** (AC-19, AC-20). One `openrouter` agent, plain mock, `reviewStreamTimeoutMs: 900`.
     `calls[0].req.timeoutMs === 900`, and the buffer contains
     `Model limits: streaming, 60 s idle (120 s to first token), 1 s per call, 2 s per agent`.
   - **Agent deadline** (AC-22). Mock `hang: 'until-abort'`, `reviewLlmTimeoutMs: 5_000`,
     `agentModelDeadlineMs: 200`. `error === 'Agent run exceeded the 1 s model deadline'`.
   - **Provider ignores the signal** (AC-38: AC-23, AC-24). Mock `hang: 'ignore-signal'` with a manual gate,
     `agentModelDeadlineMs: 200`. Expect:
     - `executeRuns` resolves within 200 + 1 000 ms, and the run is `failed` with the AC-22 text;
     - after releasing the gate and waiting 200 ms: no `reviews` row for the `runId`, the row unchanged, and
       `runBus.buffer(runId).length` unchanged.
   - **Cancel during the model call** (AC-39: AC-28, AC-29, AC-30), through the routes. Mock `hang: 'until-abort'`.
     - `POST /pulls/:id/review { agentId }`, wait for `mock.calls.length > 0`, `POST /runs/:id/cancel`, then `waitForPrRuns`.
     - Expect `status === 'cancelled'`, `error === 'Cancelled by user'`, the recorded `req.signal.aborted`, and
       `reason instanceof RunCancelledError`.
     - After 200 ms more: unchanged, no `reviews` row.
   - **Guard** (AC-30): `completeAgentRun` on a `cancelled` row returns `false` and leaves `status` / `error` as they were.

**Checkpoint:** `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`.
Docker must be running: integration tests skip themselves without it, so a green run without Docker does not count.

- [x] Progress: 2026-12-15, done. Checkpoint green with Docker: server `pnpm typecheck`, unit 38 files / 408 tests, integration 14 files / 84 tests (new `test/run-deadlines.it.test.ts`, 6 tests).

### Phase 4: PR Brief, Conventions, docs

1. **`server/src/modules/brief/service.ts`** (AC-31, AC-32, AC-33, Q6b/c):
   - `BriefDeps.timeoutMs?: number`.
   - In `run()`: `const timeoutMs = deps.timeoutMs ?? BRIEF_TIMEOUT_MS; const overall = AbortSignal.timeout(timeoutMs);`.
   - `completeStructured({ ...existing, maxTokens: BRIEF_MAX_TOKENS, timeoutMs, signal: overall })`.
   - In `catch`:
     - `if (err instanceof AppError) throw err;`
     - `if (isLlmTimeout(err) || overall.aborted) throw new ExternalServiceError(`Brief generation failed: Model call timed out after ${wholeSeconds(timeoutMs)} s`);`
     - otherwise the existing wrap.
   - With OpenRouter, the 60 s attempt and overall limits come before the 120 s first-token limit (spec edge case).
   - The `inFlight` cleanup in `finally` already covers AC-33.
2. **`server/src/platform/container.ts`** `brief` getter: `...(this.deadlines.briefTimeoutMs ? { timeoutMs: this.deadlines.briefTimeoutMs } : {})`.
3. **`server/test/brief-service.test.ts`**:
   - the request has `signal instanceof AbortSignal` (not aborted at call time), `timeoutMs === 60000` and
     `maxTokens === BRIEF_MAX_TOKENS` (AC-31);
   - with `deps.timeoutMs: 150` and mock `hang: 'until-abort'`: rejects with `ExternalServiceError` and message
     `Brief generation failed: Model call timed out after 1 s`, `saveBrief` is not called, and a second
     `generate` does not throw `brief_in_progress` (AC-32, AC-33).
4. **`server/test/brief.it.test.ts`**: a new case with
   `appWith(new MockLLMProvider('openai', { structured: OUTPUT, hang: 'until-abort', hangCalls: 1 }), { deadlines: { briefTimeoutMs: 200 } })`.
   - The first `POST /pulls/:id/brief` returns 502 `external_service_error` with a `/timed out/` message within
     200 + 5 000 ms, and the `pr_brief` row is unchanged (AC-32).
   - The second POST returns 200 (AC-33).
5. **`server/test/conventions-service.test.ts`** (AC-34): a provider with
   `structuredError: new LlmTimeoutError(EXTRACT_TIMEOUT_MS)`. `extract` rejects with a message containing
   `Model call timed out after 120 s`, and `req.timeoutMs === 120_000`. The OpenRouter idle path is covered by
   `openrouter.test.ts`. There is no code change in `modules/conventions`.
6. **Docs**:
   - `reviewer-core/README.md`:
     - the new `ReviewInput` fields;
     - `DEFAULT_REVIEW_MAX_TOKENS`;
     - the deadline exports;
     - OpenRouter streaming with idle / first-token / attempt limits and retries only before the first chunk;
     - the attempt-vs-signal semantics.
   - `reviewer-core/docs/README.md`: code-map rows for `src/llm/deadline.ts`, `src/llm/idle-watch.ts`, `src/llm/stream.ts`.
   - `server/docs/README.md`: executor limits per provider, `RunBus.onCancel`, the guarded `completeAgentRun`,
     `ContainerOverrides.deadlines`.
   - `server/README.md`: in the LLM adapters section, every request has a deadline and there is one retry layer.

**Checkpoint:** `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`,
then `cd reviewer-core && npm run typecheck && npm test`.

- [x] Progress: 2026-12-15, done. Checkpoint green with Docker: server `pnpm typecheck`, unit 38 files / 411 tests, integration 14 files / 85 tests; reviewer-core typecheck + 7 files / 70 tests. Docs updated.

## Requirement coverage

| Spec requirement | Plan step(s) | Test |
|---|---|---|
| AC-1 `signal` + JSDoc | P1.1 | `npm run typecheck` (reviewer-core), `pnpm typecheck` (server); `run.test.ts` passes `signal` |
| AC-2 attempt-bound `signal` per HTTP request (OpenRouter: whole stream) | P1.2, P1.5, P2.1, P2.2 | `openrouter.test.ts` attempt-limit + stall-headers; `llm-deadlines.test.ts` per method incl. `embed` |
| AC-3 defaults 900 000 / 60 000 | P1.5, P2.1, P2.2 | `openrouter.test.ts` defaults case; `llm-deadlines.test.ts` `defaultTimeoutMs` + `DEFAULT_TIMEOUT_MS` |
| AC-4 OpenRouter honours `req.timeoutMs` | P1.5 | `openrouter.test.ts` "constructor 60 000, req 300" |
| AC-5 OpenAI/Anthropic body stall aborts fetch | P1.2, P2.1, P2.2 | `llm-deadlines.test.ts` stall-body (`signal.aborted`) |
| AC-6 `LlmTimeoutError` attempt message | P1.2 | `deadline.test.ts`; `openrouter.test.ts` attempt-limit; `llm-deadlines.test.ts` |
| AC-7 no further request after attempt/idle timeout | P1.2, P1.5 (`isRetryable`), Q7 | `calls.length === 1` in idle, first-token and stall cases; `deadline.test.ts` |
| AC-8 one retry layer, ≤ 3 requests; OpenRouter only before first chunk | P1.2, P1.5, P2.1, P2.2 | 500×3 cases in both test files; `openrouter.test.ts` 500-then-SSE and drop-after-chunk |
| AC-9 caller signal on every attempt incl. repair | P1.2 | `openrouter.test.ts` abort during repair attempt |
| AC-10 caller abort (incl. mid-stream) → reason | P1.2, P1.5 | `openrouter.test.ts` live-stream abort; `llm-deadlines.test.ts` |
| AC-11 pre-aborted → no request | P1.2 | 0 calls in both test files; `deadline.test.ts` |
| AC-12 `listModels` 15 s | P1.5, P2.1, P2.2 | `listModelsTimeoutMs: 150` cases; `LIST_MODELS_TIMEOUT_MS === 15_000` |
| AC-13 injectable `fetch` | P1.5, P2.1, P2.2 | every fake-fetch test |
| AC-14 `maxTokens` default 8 192 | P1.6 | `run.test.ts` both strategies |
| AC-15 executor passes `REVIEW_MAX_TOKENS` | P3.1, P3.6 | `run-deadlines.it.test.ts` attempt-timeout case |
| AC-16 truncation message (OpenRouter last chunk, OpenAI, Anthropic) | P1.2, P1.5, P2.1, P2.2 | `openrouter.test.ts` truncation; `llm-deadlines.test.ts`; `deadline.test.ts` |
| AC-17 `timeoutMs` / `signal` pass-through | P1.6 | `run.test.ts` identity, both strategies |
| AC-18 aborted before chunk | P1.6 | `run.test.ts` pre-aborted + map-reduce mid-run |
| AC-19 `timeoutMs` per provider + agent-deadline/cancel signal | P3.1, P3.6 | `run-deadlines.it.test.ts` attempt-timeout, OpenRouter-branch, agent-deadline, cancel |
| AC-20 `Model limits: …` line per provider | P3.6 | `run-deadlines.it.test.ts` both buffer checks |
| AC-21 `LlmTimeoutError` → `failed` with message | P3.6 | `run-deadlines.it.test.ts` attempt-timeout case |
| AC-22 agent deadline message | P3.6 | `run-deadlines.it.test.ts` agent-deadline case |
| AC-23 stop waiting ≤ 1 s after deadline | P3.5, P3.6 | ignore-signal case timing |
| AC-24 late result discarded | P3.5, P3.6 | ignore-signal case: no review, row and buffer unchanged |
| AC-25 `error` event + trace | P3.6 | attempt-timeout case trace `log` |
| AC-26 null cost, zero counts | P3.6 | attempt-timeout case field asserts |
| AC-27 next agent runs | P3.6 | attempt-timeout case run 2 `done` |
| AC-28 cancel aborts in-flight call | P3.3, P3.6, P3.7 | cancel case `req.signal.aborted` |
| AC-29 `cancelled` + `Cancelled by user` | P3.4, P3.6 | cancel case |
| AC-30 no overwrite of non-running row | P3.4, P3.6 | cancel case after 200 ms; guard case |
| AC-31 brief overall `signal` | P4.1 | `brief-service.test.ts` request fields |
| AC-32 brief timeout envelope ≤ timeout + 5 s, row unchanged | P4.1, P4.2 | `brief-service.test.ts`; `brief.it.test.ts` timeout case; provider halves in `openrouter.test.ts` / `llm-deadlines.test.ts` |
| AC-33 no 409 after timeout | P4.1 | `brief-service.test.ts`; `brief.it.test.ts` second POST |
| AC-34 Conventions timeout message | P1.2 (message); no conventions code change | `conventions-service.test.ts`; `deadline.test.ts` `wholeSeconds(120_000)`; OpenRouter idle path in `openrouter.test.ts` |
| AC-35 live slow stream succeeds (AC-49 proof) | P1.8, P1.9 | `openrouter.test.ts` live slow stream |
| AC-36 server fake-fetch proof | P1.8, P2.4 | `server/test/llm-deadlines.test.ts` |
| AC-37 it-test: timeout, trace, batch continues | P3.8 | attempt-timeout case |
| AC-38 it-test: ignoring provider | P3.8 | ignore-signal case |
| AC-39 it-test: cancel | P3.8 | cancel case |
| AC-40 `stream: true` + strict `json_schema` + usage options | P1.5 | `openrouter.test.ts` request-shape case |
| AC-41 raw from deltas, same `StructuredResult` | P1.4, P1.5 | `stream.test.ts` concatenation; `openrouter.test.ts` live slow stream |
| AC-42 usage from chunk, `usage.cost` / `estimateCost` | P1.4, P1.5 | `openrouter.test.ts` usage case |
| AC-43 no usage → tokens 0, `costUsd: null` | P1.5 | `openrouter.test.ts` no-usage case |
| AC-44 schema repair on streamed text | P1.5 | `openrouter.test.ts` schema-repair case |
| AC-45 content = content / reasoning deltas | P1.4, P1.5 | `stream.test.ts`; `openrouter.test.ts` reasoning case |
| AC-46 idle timeout | P1.3, P1.5 | `openrouter.test.ts` silence-after-tokens |
| AC-47 first-token timeout | P1.3, P1.5 | `openrouter.test.ts` keep-alive-only + stall-headers; `idle-watch.test.ts` |
| AC-48 keep-alive / empty / role / usage chunks do not reset | P1.4, Q13 (SDK skips comments) | `stream.test.ts`; `openrouter.test.ts` keep-alive-only |
| AC-49 live stream not cut before attempt limit | P1.3, P1.5 | `openrouter.test.ts` live slow stream + defaults case |
| AC-50 options + first limit wins | P1.2, P1.5 | option use in all `openrouter.test.ts` cases; attempt-limit (attempt beats idle), idle, first-token and caller-abort cases each assert their own error |
| AC-51 in-stream error | P1.4, P1.5 | `stream.test.ts`; `openrouter.test.ts` in-stream error (both shapes) |
| AC-52 stream ends without finish reason | P1.5 | `openrouter.test.ts` `end: 'done'` / `'close'` |
| AC-53 retry only before first chunk | P1.2, P1.5 | `openrouter.test.ts` 500-then-SSE (2 calls), drop-after-chunk (1 call) |
| AC-54 test: idle | P1.9 | `openrouter.test.ts` silence-after-tokens |
| AC-55 test: first-token + keep-alive | P1.9 | `openrouter.test.ts` keep-alive-only |
| AC-56 test: usage / no usage | P1.9 | `openrouter.test.ts` usage + no-usage |
| AC-57 test: in-stream error, no retry | P1.9 | `openrouter.test.ts` in-stream error |
| NFR no leaked timers / listeners, iterator closed | P1.2, P1.3, P1.5 `finally`, P3.5, P3.6 | `deadline.test.ts`, `idle-watch.test.ts`, `openrouter.test.ts` active-`Timeout` counts; abort assertions on the fake's signal |
| NFR testable limits, real timers, ≤ 5 s | Q9, P1.5 options, P3.2, P4.2 | all new tests use ms-scale values |
| NFR purity of `reviewer-core` | P1.2–P1.6 (timers, `AbortController` and the injected provider only) | review + `npm run typecheck` |

## Risks

- **SDK internals.** The plan depends on `openai` 4.104 behaviour: the caller signal is linked into `fetch`, the
  stream iterator aborts when it exits early, comment lines are skipped, and an in-stream `error` becomes an
  `APIError` with `status` undefined. An SDK bump could change any of these. The fake-fetch tests pin each one.
- **Reasoning models that stream no reasoning deltas (Q12).** They can sit silent longer than 120 s and fail with
  `Model stopped responding (no tokens for 120 s)`. Watch for that message on reasoning models after the first
  runs. The fix would be a spec change (per-model limit), not a plan change.
- **Retry timing.** The SDK honoured `retry-after`; our backoff (250 ms → 8 s with jitter) does not, so
  rate-limited bursts can fail sooner (Q7).
- **Mid-stream drops are not retried** (AC-53). A flaky connection now fails the attempt instead of retrying. The
  run fails visibly, and a retry would pay twice for the tokens.
- **`fetch` typing.** The SDK `Fetch` type differs from `typeof fetch`. The cast (`as never`) stays in the constructors.
- **RunBus flag retention.** The `cancelled` set grows by one id per cancelled run. This is negligible and matches `buffers`.
- **Behaviour change.** Every `reviewPullRequest` caller now sends `max_tokens` 8 192. Output larger than that
  fails with the AC-16 message.
- **Shared mocks.** `server/src/adapters/mocks.ts` is imported by the reviewer-core tests, which have no
  `@devdigest/reviewer-core` alias. The mock builds its timeout error by `name` and uses only Node 22 globals.
- **Flaky timing.** The ms-scale limits have at least 100 ms of slack against the asserts, and the "≤ limit +
  1 000 ms" bounds are loose. Tests wait on `mock.calls.length > 0` before acting (server LEARNINGS 2026-12-13).

## Finish

1. `cd reviewer-core && npm run typecheck && npm test`
2. `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test` (with Docker)
3. Optional manual check on `./scripts/dev.sh`:
   - An OpenRouter review shows `Model limits: streaming, 60 s idle (120 s to first token), 900 s per call, 1800 s per agent`
     and finishes.
   - Cancel during "Reviewing all files in one pass" ends `cancelled` and stays that way after a reload.
4. Run the `engineering-insights` skill for `server` and `reviewer-core`.
5. Leave `spec.md` Status alone; the spec owner updates it. Set this plan's Status to
   `implemented (pending verification)` for `plan-verifier`.
