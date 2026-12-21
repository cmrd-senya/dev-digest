# `@devdigest/reviewer-core` — the review engine

Pure review logic: **diff → prompt → LLM → grounded findings**. No database,
GitHub, or filesystem; the only side effect is an LLM call through an **injected**
`LLMProvider`, which is what makes it mock-testable.

In the starter the **server** (`@devdigest/api`) is its only consumer — for local
reviews in the studio. (The CI runner that runs the same engine in GitHub Actions
is added back in the Export-to-CI milestone, M6.) The server wires it via a tsconfig
path alias (`@devdigest/reviewer-core` → `../reviewer-core/src`) and consumes the
TypeScript **source** directly (tsx in dev, vitest in tests). The package never
emits JS — its `build` is a type-check.

## Pipeline

```mermaid
flowchart LR
  IN["inputs<br/>diff · system prompt · repo map"] --> PROMPT["assemblePrompt()<br/>prompt.ts"]
  PROMPT --> WRAP["wrapUntrusted() + INJECTION_GUARD<br/>fence untrusted content vs prompt injection"]
  WRAP --> LLM["LLMProvider (injected)<br/>llm/openrouter.ts"]
  LLM --> STRUCT["structured output<br/>llm/structured.ts<br/>Zod → JSON Schema · parse-with-repair"]
  STRUCT --> GROUND["groundFindings()<br/>grounding.ts<br/>mechanical citation gate vs the diff"]
  GROUND --> OUT["Review<br/>verdict · score · grounded findings"]
```

The grounding step is the mandatory gate: a finding that doesn't cite a real line
in the diff is dropped, so the engine can't hallucinate locations. The score is
recomputed deterministically from the **surviving** findings, not trusted from the
model. `review/run.ts` orchestrates the run (single-pass by default).

The engine also accepts optional prompt slots — `skills` (fed by the server
since the Skills feature: rendered with `renderSkill`, placed in the **system**
message before the injection guard), `memory` (M7), `specs` (M5), `callers` — plus a
`reduce()`/map-reduce path and a `toReview()` CI payload helper used from M6.
In the starter the server passes only the diff, system prompt, and repo map; the
extra slots are omitted, so `assemblePrompt` simply leaves those sections out.

## PR intent and scope filter (SPEC-06)

`ReviewInput.intent` (optional, `ReviewIntent { summary, in_scope, out_of_scope,
confidence }`) is resolved by the server. When present, `assemblePrompt` adds
`## PR intent (derived)` right before `## Diff to review` in every prompt (each
map-reduce chunk too): the intent inside `wrapUntrusted('intent', …)`, then the
trusted `SCOPE_INSTRUCTION` outside the block asking the model to tag each finding
`scope: in | out` (`Finding.scope`, nullish, absent = in). `assembly.intent` holds the
rendered section. After `groundFindings`, `applyScopeFilter` (`src/review/scope.ts`,
pure) runs on the grounded set: with confidence `high` / `medium` it drops `out`
findings except every `security` finding and the first out-of-scope `CRITICAL`; with
`low` or no intent it drops nothing. Dropped findings go to `ReviewOutcome.dropped`
with reason `out of scope`, the score is computed from what is left, and the run emits
`Scope filter: dropped N, kept K out-of-scope signal(s)`. Without `intent` the prompt
and the result are unchanged (CI path).

## Model call limits (SPEC-05)

`ReviewInput` takes three optional fields that `reviewPullRequest` passes to every
`completeStructured` call (single-pass and each map-reduce file):

- `maxTokens`: `max_tokens` of each call, default `DEFAULT_REVIEW_MAX_TOKENS` (8 192).
- `timeoutMs`: the bound of ONE HTTP attempt (headers plus the whole body or stream).
  Each transport retry and each schema-repair attempt gets a fresh one. Absent means
  the provider default.
- `signal`: the caller's overall bound (agent deadline, cancel) across all attempts.
  On abort the call rejects with `signal.reason` and sends no further request. An
  aborted signal is also checked before each chunk.

`src/llm/deadline.ts` holds the shared pieces, exported for the server's OpenAI and
Anthropic adapters: `callWithDeadline` (fresh attempt deadline per request, at most
1 + 2 requests, retries only 429 / 5xx / connection errors, never after a timeout or
a caller abort), `sdkRequestOptions` (`signal`, SDK `timeout` = attempt + 1 s as a
backstop, `maxRetries: 0`), `LlmTimeoutError` / `isLlmTimeout` (by `name`),
`wholeSeconds`, `truncationSuffix` and `LIST_MODELS_TIMEOUT_MS` (15 s).

`OpenRouterProvider` streams every attempt (`stream: true`,
`stream_options.include_usage`) and joins `delta.content` into `raw`. Limits, first
one wins:

- idle: no content chunk for `idleTimeoutMs` (default `DEFAULT_IDLE_TIMEOUT_MS`,
  60 s) → `Model stopped responding (no tokens for 60 s)`;
- first token: no content chunk within `firstTokenTimeoutMs` of the attempt start
  (default `DEFAULT_FIRST_TOKEN_TIMEOUT_MS`, 120 s), same message;
- attempt: `req.timeoutMs`, else the constructor `timeoutMs`, else
  `OpenRouterProvider.DEFAULT_TIMEOUT_MS` (900 s) → `Model call timed out after N s`;
- `req.signal` → its reason.

Only content and reasoning deltas reset the idle timer; keep-alive comments, role-only,
empty and usage-only chunks do not. Transport errors are retried only before the first
chunk. An in-stream `error` (or `finish_reason: 'error'`) fails with
`OpenRouter stream error: <message>`, a stream without a `finish_reason` with
`OpenRouter stream ended without a finish reason`; neither is retried or repaired.
Usage and `usage.cost` come from the last chunk; without usage the tokens are 0 and
`costUsd` is `null`. The constructor takes an optional `fetch` so tests run against
`fakeLlmFetch` from `server/src/adapters/mocks.ts`.

## Public API

Exported from `src/index.ts`: `assemblePrompt` / `wrapUntrusted` (prompt),
`groundFindings` / `groundingSummary` (grounding), `toJsonSchema` / `extractJson`
/ `parseWithRepair` (structured output), plus the `run` entrypoint and
`reduce`, `DEFAULT_REVIEW_MAX_TOKENS`, `OpenRouterProvider` with
`DEFAULT_IDLE_TIMEOUT_MS` / `DEFAULT_FIRST_TOKEN_TIMEOUT_MS`, and the deadline
helpers listed above, and (SPEC-06) `applyScopeFilter` / `ScopeFilterResult`,
`renderIntent`, `INTENT_HEADING`, `SCOPE_INSTRUCTION` and `ReviewIntent`. Contracts (`Review`, `Finding`, `Verdict`, …) come from
`@devdigest/shared`.

## Testing

`npm test` (vitest) — hermetic units with a stubbed `LLMProvider`: prompt
assembly, the grounding gate, `toReview` selection, and a full `run`. No keys,
no network. `npm run typecheck` doubles as the build. See
[`../TESTING.md`](../TESTING.md).
