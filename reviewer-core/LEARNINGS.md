# Learnings: reviewer-core

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

## What Doesn't Work
- 2026-12-15: Do not treat the end of a `for await` over an `openai` 4.104 chat stream as "the stream finished": `Stream.fromSSEResponse` swallows an `AbortError` and returns quietly, so an idle/attempt/caller abort mid-body would surface as `OpenRouter stream ended without a finish reason`. Check the attempt signal after the loop too and throw its reason. (`src/llm/openrouter.ts:219`, `streamAttempt`)
- 2026-12-15: Do not assert an exact `process.getActiveResourcesInfo()` `Timeout` count in a leak test: timers left by earlier tests in the same file expire during the check and the count drops. Assert `toBeLessThanOrEqual(before)` (no new timers). (`test/deadline.test.ts:170`, `leaves no timers behind…`)

## Codebase Patterns
- 2026-12-06: Skills are rendered into the SYSTEM message between the agent prompt and `INJECTION_GUARD`, but `assembly.system` deliberately excludes them (the trace shows skills as their own block); so `assembly.system` is no longer the exact system message when skills exist. (`src/prompt.ts:119`, `assemblePrompt`)
- 2026-12-20: `ReviewOutcome.dropped` now holds both grounding drops and scope-filter drops (reason `out of scope`); tell them apart by `reason`, and note the scope filter only runs when `ReviewInput.intent` is set with confidence high/medium, so CI output is unchanged. (`src/review/run.ts:233`, `reviewPullRequest`)

## Tool & Library Notes
- 2026-12-15: `openai` 4.104 (and `@anthropic-ai/sdk` 0.33) error classes do not set `name` (an `APIConnectionError` has `name === 'Error'`), and the SDK passes its own `AbortController` signal to `fetch`, so an abort reaches the fake/real fetch with a plain `AbortError` reason. Classify SDK errors by `constructor.name` / `status`, and decide timeout vs cancel from our own signal's `reason`, not from the thrown error. (`src/llm/deadline.ts:69`, `isTransportRetryable`)

## Recurring Errors & Fixes

## Session Notes
- 2026-12-06: Skills: `renderSkill` + `SKILLS_HEADING` exported; skills moved from the user message to the system message. Spec: `specs/skills/`.
- 2026-12-15: LLM call deadlines: `src/llm/deadline.ts` (`callWithDeadline`, `LlmTimeoutError`), OpenRouter streaming with idle / first-token / attempt limits, `ReviewInput.maxTokens` / `timeoutMs` / `signal`. Spec: `specs/llm-call-deadlines/`.
- 2026-12-20: Intent Layer: `ReviewIntent` / `renderIntent` section before the diff, `Finding.scope`, pure `applyScopeFilter` after grounding. Spec: `specs/intent-layer/`.

## Open Questions
