# reviewer-core: code map

Where things are in the pure review engine. The pipeline diagram and public API are
in [`../README.md`](../README.md), the rules in [`../CLAUDE.md`](../CLAUDE.md), past
pitfalls in [`../LEARNINGS.md`](../LEARNINGS.md), specs in
[`../specs/`](../specs/README.md).

## Map

| Step | File | Entry points |
|---|---|---|
| Public surface | `src/index.ts` | everything the server imports |
| Prompt assembly + untrusted fencing | `src/prompt.ts` | `assemblePrompt`, `wrapUntrusted` |
| LLM structured output | `src/llm/structured.ts` | `toJsonSchema`, `extractJson`, `parseWithRepair` |
| OpenRouter provider (streaming, idle / first-token / attempt limits) | `src/llm/openrouter.ts` | `OpenRouterProvider`, `DEFAULT_IDLE_TIMEOUT_MS`, `DEFAULT_FIRST_TOKEN_TIMEOUT_MS` |
| LLM call deadlines (shared with the server adapters) | `src/llm/deadline.ts` | `callWithDeadline`, `sdkRequestOptions`, `LlmTimeoutError`, `isLlmTimeout`, `truncationSuffix`, `LIST_MODELS_TIMEOUT_MS` |
| Idle / first-token watchdog (internal) | `src/llm/idle-watch.ts` | `IdleWatch` |
| Stream chunk helpers (internal, pure) | `src/llm/stream.ts` | `applyChunk`, `isContentDelta`, `streamErrorMessage` |
| Grounding gate | `src/grounding.ts` | `groundFindings`, `groundingSummary` |
| One review run | `src/review/run.ts` | `reviewPullRequest` (returns review + tokens + cost) |
| Map-reduce over a large diff | `src/review/reduce.ts` | `reduceReviews`, `sliceDiff` |
| Severity gate + CI payload | `src/output/to-review.ts` | `countBlockers`, `gateTriggered`, `toReviewPayload` |
| Tests | `test/` | `run.test.ts`, `prompt.test.ts`, `to-review.test.ts`, `deadline.test.ts`, `stream.test.ts`, `idle-watch.test.ts`, `openrouter.test.ts` (fake SSE `fetch`) |

## How the server uses it

`server/src/modules/reviews/run-executor.ts` imports `reviewPullRequest` and
`countBlockers` straight from `src/` (tsconfig path alias; this package never
emits JS) and passes in the agent's `LLMProvider`. Everything else (DB, GitHub,
repo-intel context, cost persistence) stays in the server.

## Invariants (do not break)

- Pure: no DB, GitHub, filesystem or env access. The only side effect is a call
  on the injected `LLMProvider`.
- Every finding passes `groundFindings` against the diff; the score is computed
  from surviving findings, never taken from the model.
- PR content reaches a prompt only through `wrapUntrusted()`.
- Tests stub the provider; they never call a real model.
