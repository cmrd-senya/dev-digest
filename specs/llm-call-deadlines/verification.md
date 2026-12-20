# LLM call deadlines (SPEC-05): verification report

Date: 2026-12-15 · Branch: feature/pr-brief @ c084ac5 · Spec: [spec.md](./spec.md) · Plan: [plan.md](./plan.md)

Diff base: `git diff 568eeaf..HEAD` (ce99fac spec + plan, 577a36f spec revision for OpenRouter streaming, c084ac5 code).
The spec has no P1/P2/P3 tags. Every AC is treated as P1 for the verdict.

## Verdict

**PASS** (all 57 ACs Met in code and tests; 4 behaviours also need a Manual check on the running app)

Every acceptance criterion has implementing code and a test, apart from the purity and contract
items, which were checked by reading the code and by typecheck. I ran every check myself: all
green, Docker integration included. The timing-sensitive files passed 3 times in a row. The
points the caller asked about hold:
- Only non-empty `delta.content`, `delta.reasoning` or `delta.reasoning_details` re-arm the
  idle/first-token watch. Keep-alive comments are dropped by the SDK, and role-only, empty-delta
  and usage-only chunks re-arm nothing (`stream.ts isContentDelta`, `openrouter.ts:206-209`).
  A test sends all four kinds of noise and expects a `first-token` timeout at ~200 ms.
- A timed-out attempt is never retried: `callWithDeadline` rethrows `LlmTimeoutError` and the
  caller's reason before it looks at retries. Nothing is retried after the first chunk
  (`isRetryable: !flags.gotFirstChunk && …`). The tests check the call count is 1 in each case.
- The real HTTP request is aborted: every timeout, idle, in-stream-error and cancel test asserts
  that the fake `fetch` sees `signal.aborted === true`.
- No timers are left behind. Every timer and listener is cleared in a `finally` block
  (`callWithDeadline`, `IdleWatch.stop`, executor `clearTimeout`/`offCancel`, `raceAbort`).
  Active `Timeout` counts are checked in `deadline.test.ts`, `idle-watch.test.ts` and
  `openrouter.test.ts`.
- The per-agent deadline works with `raceAbort` even when the provider ignores the signal. The
  next agent runs, and a late result is dropped: no review row, the run row and the log buffer
  are unchanged.
- Cancel aborts the in-flight signal through `RunBus.onCancel`. `completeAgentRun` only updates
  rows that are still `running`, so a late result cannot overwrite `cancelled`.
- PR Brief now passes `signal: AbortSignal.timeout(60 s)` as well as `timeoutMs`. Both a model
  timeout and the overall signal give `Brief generation failed: Model call timed out after 60 s`,
  still as a 502.
- `costUsd` is `null` when the stream carries no `usage`, and `estimateCost` is not called.
- `reviewer-core` stays pure. Everything new is exported from `src/index.ts`. Both review
  strategies are tested.

There are only low-severity open items: implicit-`any` type errors in one new test file, hidden
by the `src/**`-only typecheck; a weak leak assertion; and no test of the error message for a
dropped stream.

## Checks

| Command | Result |
|---|---|
| `cd reviewer-core && npm run typecheck && npm test` | pass: typecheck clean; 7 files / 70 tests |
| `cd server && pnpm typecheck` | pass (covers `src/**` only) |
| `cd server && pnpm exec vitest run --exclude '**/*.it.test.ts'` | pass: 38 files / 411 tests (incl. `llm-deadlines.test.ts` 15) |
| `cd server && pnpm exec vitest run .it.test` (Docker running, `docker info` OK) | pass: 14 files / 85 tests, 0 skipped (incl. `run-deadlines.it.test.ts` 6, `brief.it.test.ts` 12) |
| `cd client && pnpm typecheck && pnpm test` | pass: 47 files / 254 tests (unaffected; the diff touches no client files) |
| `cd server && pnpm db:generate` | "No schema changes, nothing to migrate"; `src/db` clean. `db:migrate` not run (as instructed) |
| Flakiness: `vitest run test/openrouter.test.ts test/deadline.test.ts test/idle-watch.test.ts` (reviewer-core) ×3 | pass 3/3 (32 tests each) |
| Flakiness: `vitest run test/llm-deadlines.test.ts test/brief-service.test.ts` (server) ×3 | pass 3/3 (46 tests each) |
| Flakiness: `vitest run test/run-deadlines.it.test.ts test/brief.it.test.ts` (server, Docker) ×3 | pass 3/3 (18 tests each) |
| Test type-check (scratch tsconfig that extends `server/tsconfig.json`, adds the 5 new/changed test files, no repo config edited): `npx tsc --noEmit -p <scratch>/server.json` | **2 errors** in `test/run-deadlines.it.test.ts:141,154` (TS7034/TS7005: `const jobs = []` implicitly `any[]`). No real type mismatch; see Open items 1 |
| Same for reviewer-core (`src/**` + `test/**`) | 1 error at `test/run.test.ts:111` (TS7006 implicit `any` param). Pre-existing (blame 587c46a, 2026-06-14), not from this feature |

## Requirements

| ID | Pri | Requirement (short) | Verdict | Evidence | Note |
|---|---|---|---|---|---|
| AC-1 | P1 | `signal?` + JSDoc in canonical `adapters.ts` | Met | `server/src/vendor/shared/adapters.ts:40-49,71-80` | Code + typecheck; `run.test.ts` passes `signal` through |
| AC-2 | P1 | Attempt-bounded `signal` passed to SDK for every HTTP request | Met | `deadline.ts callWithDeadline` + `sdkRequestOptions`; `openrouter.ts:202-205`; `openai.ts:87,98,141,188`; `anthropic.ts:82,95,146` | Tests: `openrouter.test.ts` "cut at the attempt limit", "headers that never come"; `llm-deadlines.test.ts` stall-body, stall-headers, embed |
| AC-3 | P1 | Defaults 900 000 / 60 000 | Met | `openrouter.ts:69`; `OpenAIProvider/AnthropicProvider.DEFAULT_TIMEOUT_MS` | Tests assert constants and the default path |
| AC-4 | P1 | OpenRouter uses `req.timeoutMs` | Met | `openrouter.ts:106` | `openrouter.test.ts` "req.timeoutMs wins…" |
| AC-5 | P1 | OpenAI/Anthropic body stall aborts fetch | Met | `callWithDeadline` timer → `ctl.abort` → SDK signal | `llm-deadlines.test.ts` stall-body asserts `signal.aborted` and < timeout + 1 s |
| AC-6 | P1 | `LlmTimeoutError` + `Model call timed out after <N> s` | Met | `deadline.ts LlmTimeoutError` | `deadline.test.ts`, `openrouter.test.ts`, `llm-deadlines.test.ts` exact message |
| AC-7 | P1 | No retry / repair after attempt or idle timeout | Met | `callWithDeadline` catch rethrows `isLlmTimeout` first; the throw exits the schema loop | `calls.length === 1` in idle, first-token, attempt and stall-body tests |
| AC-8 | P1 | One retry layer, ≤ 3 requests | Met | SDK `maxRetries: 0` in all 3 constructors + `sdkRequestOptions`; `withRetry`/`withTimeout` removed from LLM adapters | 500×3 → 3 calls (both files) |
| AC-9 | P1 | Caller signal joined on every attempt incl. repair | Met | `callWithDeadline` per-attempt `onAbort` listener | `openrouter.test.ts` "caller signal reaches the schema-repair attempt" |
| AC-10 | P1 | Caller abort → reject with `signal.reason`, abort HTTP | Met | `callWithDeadline` + `streamAttempt` `if (inner.aborted) throw inner.reason` | `toBe(reason)` within 100 ms, signal aborted, 1 call |
| AC-11 | P1 | Pre-aborted → no request | Met | `callWithDeadline` first line of loop | 0 calls in both test files and `deadline.test.ts` |
| AC-12 | P1 | `listModels` 15 s → `LlmTimeoutError` | Met | `openrouter.ts:229-240`; `openai.ts:87`; `anthropic.ts:82` | `listModelsTimeoutMs: 150` tests; `LIST_MODELS_TIMEOUT_MS === 15_000` |
| AC-13 | P1 | Injectable `fetch` | Met | Constructor options in all three providers | Every fake-fetch test; the `/models` URL is asserted |
| AC-14 | P1 | `maxTokens` default 8 192 in every call | Met | `run.ts:196` | `run.test.ts`, both strategies |
| AC-15 | P1 | Executor passes `REVIEW_MAX_TOKENS` | Met | `run-executor.ts:298-320` | `run-deadlines.it.test.ts` `req.maxTokens === 8192` |
| AC-16 | P1 | Truncation suffix | Met | `truncationSuffix`; `openrouter.ts:175-177`; OpenAI/Anthropic final errors | OpenRouter `max_tokens=50`, OpenAI `=50`, Anthropic `=4096` |
| AC-17 | P1 | `ReviewInput.timeoutMs`/`signal` passed through unchanged | Met | `run.ts:196-198` | Identity asserts, both strategies |
| AC-18 | P1 | Aborted before a chunk → reject, no call | Met | `run.ts:180` | Pre-aborted (both strategies); map-reduce abort after 1st result → exactly 1 call |
| AC-19 | P1 | `timeoutMs` by provider + deadline/cancel signal | Met | `run-executor.ts modelLimits`, `:218`, `:290-298` | it-tests: openai `timeoutMs === 150`, openrouter `=== 900`, `signal` instance |
| AC-20 | P1 | `Model limits: …` line per provider | Met | `modelLimits` | Both lines asserted in the buffer (scaled values) |
| AC-21 | P1 | `LlmTimeoutError` → `failed` with its message | Met | `run-executor.ts:425-428` | it: `error === 'Model call timed out after 1 s'` |
| AC-22 | P1 | Agent deadline message | Met | `AgentDeadlineError` | it: `'Agent run exceeded the 1 s model deadline'` |
| AC-23 | P1 | Stop waiting ≤ 1 s after the deadline | Met | `helpers.ts:135 raceAbort` | it: `ignore-signal` provider, `executeRuns` < 1 200 ms |
| AC-24 | P1 | Late result not persisted | Met | `raceAbort` swallows it; `run-executor.ts:332`; `onEvent` guard `:324` | it: no review, row `toEqual` before, buffer length unchanged |
| AC-25 | P1 | `error` event + trace | Met | Existing failure path `run-executor.ts:429-446` | it: trace `log` has an `error` event with the message |
| AC-26 | P1 | Null cost, zero counts | Met | Failure path | it field asserts |
| AC-27 | P1 | Next agent runs | Met | `executeRuns` loop catches and continues | it: run 2 `done` |
| AC-28 | P1 | Cancel aborts the in-flight call | Met | `sse.ts:30 cancel` → listeners; `:41 onCancel`; `run-executor.ts:218` | it (via routes): `req.signal.aborted`, `reason instanceof RunCancelledError` |
| AC-29 | P1 | Cancel → `cancelled` / `Cancelled by user` | Met | `const cause` `:425`; `cancelRunIfRunning` writes the error + `costUsd: null` | it cancel case |
| AC-30 | P1 | Non-running row not overwritten | Met | `run.repo.ts:220` status guard + `.returning` | it: still `cancelled` after 200 ms; guard unit-of-DB case returns `false` |
| AC-31 | P1 | Brief `signal: AbortSignal.timeout(BRIEF_TIMEOUT_MS)` | Met | `brief/service.ts:217,227-228` | `brief-service.test.ts`: signal present, not aborted at call, `timeoutMs 60000`, `maxTokens` |
| AC-32 | P1 | Brief timeout → envelope ≤ +5 s, row unchanged | Met | `brief/service.ts:233-237` | `brief-service.test.ts` exact message; `brief.it.test.ts` 502 in time, row unchanged. Real-provider halves: provider tests. Real OpenRouter → Manual 3 |
| AC-33 | P1 | No 409 after a timeout | Met | Existing `inFlight` cleanup in `finally` | Second generate / POST 200 |
| AC-34 | P1 | Conventions timeout message | Met | No code change; provider error carries the message | `conventions-service.test.ts` `/Model call timed out after 120 s/`, `timeoutMs 120000` |
| AC-35 | P1 | Test: live slow stream succeeds | Met | `openrouter.test.ts` "live slow stream" | idle 50 ms, token every 20 ms, ≥ 250 ms total |
| AC-36 | P1 | Server fake-fetch tests for OpenAI/Anthropic | Met | `server/test/llm-deadlines.test.ts` | Rejects < timeout + 1 s, `signal.aborted` |
| AC-37 | P1 | it: timeout, trace, batch continues | Met | `run-deadlines.it.test.ts:173` | |
| AC-38 | P1 | it: provider that ignores the signal | Met | `run-deadlines.it.test.ts:229` | |
| AC-39 | P1 | it: cancel | Met | `run-deadlines.it.test.ts:255` | |
| AC-40 | P1 | `stream: true`, strict json_schema, usage options | Met | `openrouter.ts:116-131` | Request-shape test |
| AC-41 | P1 | `raw` from deltas, same `StructuredResult` | Met | `stream.ts applyChunk`; `openrouter.ts:159-170` | Exact `raw`, key set of the result asserted |
| AC-42 | P1 | Usage from chunk; `usage.cost` else `estimateCost` | Met | `openrouter.ts:149-155,165-167` | Usage test (both branches) |
| AC-43 | P1 | No usage → tokens 0, `costUsd: null` | Met | `sawUsage` gate `openrouter.ts:151,167` | `costUsd: null`, `estimateCost` not called |
| AC-44 | P1 | Schema repair on streamed text | Met | `openrouter.ts:172-173` | `attempts: 2`, last two messages asserted |
| AC-45 | P1 | Content = content/reasoning deltas only | Met | `stream.ts isContentDelta` | `stream.test.ts`; reasoning-only stream for 240 ms with idle 100 ms resolves |
| AC-46 | P1 | Idle timeout → `Model stopped responding …` | Met | `idle-watch.ts content()`; `streamAttempt` catch | `kind 'idle'`, `timeoutMs 100`, message regex, aborted, 1 call |
| AC-47 | P1 | First-token timeout from the attempt start | Met | `watch.start()` before `create` (`openrouter.ts:200`) | Keep-alive-only and stall-headers cases |
| AC-48 | P1 | Keep-alive/empty/role/usage chunks don't reset | Met | SDK skips `:` comments; `isContentDelta` false for the rest | Test mixes all four; fires at ~200 ms (≥ 190, < 1 200) |
| AC-49 | P1 | Live stream not cut before the attempt limit | Met | Idle timer re-armed per content chunk | Live slow stream + defaults case |
| AC-50 | P1 | Options + first limit wins | Met | `AbortSignal.any([attempt, idle])`; reason decides the error | Attempt-vs-idle, idle, first-token and caller-abort cases each get their own error |
| AC-51 | P1 | In-stream error → `OpenRouter stream error: …`, no retry/repair | Met | `stream.ts applyChunk` throw; `streamErrorMessage` for the SDK `APIError` shape | Both shapes; 1 call; signal aborted |
| AC-52 | P1 | No finish reason → error, no retry/repair | Met | `openrouter.ts:220` | `end: 'done'` and `'close'`, 1 call |
| AC-53 | P1 | Retry transport errors only before the first chunk | Met | `openrouter.ts:143` | 500×3 → 3; 500 then OK → 2; drop after tokens → 1 |
| AC-54 | P1 | Test: idle | Met | `openrouter.test.ts:136` | |
| AC-55 | P1 | Test: first-token + keep-alive | Met | `openrouter.test.ts:147` | |
| AC-56 | P1 | Test: usage / no usage | Met | `openrouter.test.ts:208,227` | |
| AC-57 | P1 | Test: in-stream error, no retry | Met | `openrouter.test.ts:259` | |
| NFR no leaks | — | No leftover timers/listeners; iterator closed | Met | `finally` blocks in `callWithDeadline`, `streamAttempt`, `IdleWatch.stop`, `raceAbort`, executor | Timeout-count asserts; the openrouter one is only `<=` (Open item 2) |
| NFR purity | — | `reviewer-core` pure | Met (code) | New `deadline.ts`, `idle-watch.ts`, `stream.ts` use only timers/`AbortController`; no `process.env`/fs (grep) | Network only inside the existing injected `OpenRouterProvider` |
| Manual | — | Real OpenRouter / running-app behaviour | Manual | See Manual checks 1-4 | |

## Plan steps

| Step | Status | Note |
|---|---|---|
| P1.1 contract | done | Canonical copy only (Q5) |
| P1.2 `deadline.ts` | done | As planned |
| P1.3 `idle-watch.ts` | done | |
| P1.4 `stream.ts` | done | |
| P1.5 `openrouter.ts` streaming | done | One small addition: a post-loop `if (inner.aborted) throw inner.reason` for SDK iterations that end quietly on abort. Justified |
| P1.6 `run.ts` | done | |
| P1.7 `index.ts` exports | done | `IdleWatch`/`stream.ts` internal as planned |
| P1.8 mocks (`fakeLlmFetch`, `chatChunk`, `hang`) | done | No reviewer-core import; the timeout error is built by name |
| P1.9 reviewer-core tests | done | 70 tests, matches the plan's count |
| P2.1 / P2.2 OpenAI / Anthropic | done | `transportRetries` option added (not in the plan text; harmless, test-only) |
| P2.3 container `buildLlm` unchanged | done | `OpenRouterProvider` built with defaults (`container.ts:294`) |
| P2.4 `llm-deadlines.test.ts` | done | 15 tests |
| P3.1 constants | done | |
| P3.2 `DeadlineOverrides` | done | |
| P3.3 `RunBus.onCancel`, keep the cancel flag | done | |
| P3.4 guarded `completeAgentRun`, `cancelRunIfRunning` error/cost | done | |
| P3.5 `raceAbort` | done | |
| P3.6 executor | done | |
| P3.7 service passes `container.deadlines` | done | |
| P3.8 `run-deadlines.it.test.ts` | done | 6 tests |
| P4.1-P4.5 brief, container, brief tests, conventions test | done | |
| P4.6 docs | done | `reviewer-core/README.md`, `reviewer-core/docs/README.md`, `server/README.md`, `server/docs/README.md` |
| Finish 4 `engineering-insights` | done | `LEARNINGS.md` entries in both packages |

Files changed but not named in the plan: `reviewer-core/specs/README.md`, `server/specs/README.md`, `specs/README.md` (spec links, required by `CLAUDE.md`), `*/LEARNINGS.md` (Finish step 4). All expected.

## Project rules

| Rule | Status | Evidence |
|---|---|---|
| Grounding gate / computed score / no model-trusted lines | OK | `run.ts` grounding and scoring untouched; a late result is dropped before persistence (`run-executor.ts:332`) |
| `wrapUntrusted()` for PR content | OK | No prompt-assembly change in the diff |
| `@devdigest/shared` copies | OK (by decision) | Only the canonical copy got `signal`; the client copy is left unchanged as decided by spec OQ6 / plan Q5, and the web app does not use it |
| Migrations generated, not hand-written | OK | No schema/migration change; `db:generate` reports none |
| `*.it.test.ts` naming | OK | `run-deadlines.it.test.ts` uses Testcontainers; `llm-deadlines.test.ts` has no DB |
| No real LLM/GitHub in tests | OK | `fakeLlmFetch` (fake hosts `http://fake.local`, keys `'k'`), `MockLLMProvider` |
| No hard-coded model ids | OK | Model ids appear only in test fixtures |
| i18n labels in `client/messages/` | N/A | No UI change |
| `reviewer-core` purity, exports via `src/index.ts` | OK | See NFR row; server imports `callWithDeadline` etc. from `@devdigest/reviewer-core` |
| Loopback/CORS guard untouched | OK | Not in the diff |

## Open items

1. **Low: type errors hidden in a new test file.** `server/test/run-deadlines.it.test.ts:141`
   `const jobs = [];` is implicitly `any[]` (TS7034/TS7005). `pnpm typecheck` includes only
   `src/**`, so CI does not see it. Smallest fix: type it, for example
   `const jobs: { agent: AgentRow; runId: string }[] = [];` (or the executor's job type). The
   other changed test files type-check clean. The reviewer-core error at `test/run.test.ts:111`
   predates this feature.
2. **Low: weak leak assertion in `openrouter.test.ts:362`.** It uses
   `toBeLessThanOrEqual(before)`, which also passes if an unrelated timer finished. There is
   also no test for listener removal on a long-lived caller signal. The code clears everything
   in `finally`, so this is a test-strength gap, not a defect. Smallest fix: assert
   `toBe(before)`, and add a case that runs `completeStructured` with a caller `signal` and
   checks that a later `ctl.abort()` causes no side effects.
3. **Low (observation): message of a mid-stream connection drop is not specified or asserted.**
   After the first chunk, a drop (`end: 'drop'`) rejects without a retry (tested). The error is
   whatever the SDK or `fetch` raises (for example `terminated`), so a run shows a terse
   message. Not required by the spec. Optionally wrap it as
   `OpenRouter stream dropped: <message>` and assert it.

## Manual checks

These need the running app (`./scripts/dev.sh`) and a real OpenRouter key.

1. **Re-run a review on PR #4937** (`portrait-pics/portrait-pics`, agent on provider
   `openrouter`, model `deepseek/deepseek-v4-flash`). Open the PR, start a review with all 4
   agents, and watch Live Log.
   - Expect `Model limits: streaming, 60 s idle (120 s to first token), 900 s per call, 1800 s per agent`
     after "Reviewing all files in one pass".
   - Each run reaches `done` or `failed` with `Model stopped responding (no tokens for 60 s)` or
     `(… 120 s)`. No run stays `running` past ~2 min of silence, and later agents still run.
   - On a `done` run, `costUsd` is non-null (real `usage.cost` arrived in the final chunk).
     Confirm in Run detail that tokens in/out are non-zero.
2. **Cancel mid-call.** Start a single-agent review. While the last log line is "Reviewing all
   files in one pass", press Cancel.
   - Expect status `cancelled` within ~1 s, with error `Cancelled by user`.
   - Reload the page after 1-2 min: still `cancelled`, and no review/findings for that run.
   - Optional: the OpenRouter activity page shows the generation stopped or aborted.
3. **PR Brief through OpenRouter.** Set the `risk_brief` feature model to an OpenRouter model and
   press Generate brief on a PR.
   - Expect a brief or an error within ~65 s.
   - On timeout, the banner says `Brief generation failed: Model call timed out after 60 s`, the
     previous brief stays, and a second press is not rejected with `brief_in_progress`.
4. **Settings → Test connection.**
   - With a valid key: OpenRouter, OpenAI and Anthropic each list models.
   - To check the 15 s bound, temporarily point the system at an unreachable/blackholed endpoint
     (for example by blocking `openrouter.ai` in a firewall rule). The button must fail within
     ~15 s instead of spinning forever. Restore access afterwards.
