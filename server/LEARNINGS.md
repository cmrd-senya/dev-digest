# Learnings: server

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

- 2026-11-29: To test a failed review run, give `MockLLMProvider` a `structured` fixture that fails the Review schema (e.g. `{ nope: true }`). `completeStructured` then throws and the run ends `status='failed'`, with no special mock needed. (`test/reviews.it.test.ts`, `runOnce`)

## What Doesn't Work

- 2026-11-29: Do not return Postgres `SUM()` of a `numeric` column as-is. pg sends it back as a string even when the column is declared with `mode: 'number'`. Cast it in SQL and map it: ``sql<number>`sum(${col})::float8`.mapWith(Number)``. (`src/modules/pulls/routes.ts`, PR cost query)

## Codebase Patterns

- 2026-11-29: Run cost (`agent_runs.cost_usd`) uses `null` for "no data" (unknown model price, failed or cancelled run, rows from before the column existed) and never `0`, because `0` is a real value for free models and the UI shows `—` only for null. Write `costUsd: null` on every failure path of `completeAgentRun`. (`src/modules/reviews/run-executor.ts`, `failAll` / catch branch)
- 2026-11-29: `MockLLMProvider` takes `costUsd` (default `0.001`; pass `null` to simulate a model with no known price). Use it instead of a custom mock when a test needs the cost path. (`src/adapters/mocks.ts`, `MockLLMOptions.costUsd`)

## Tool & Library Notes

- 2026-11-29: Declare Drizzle `numeric` columns with `mode: 'number'` (`numeric('cost_usd', { precision: 12, scale: 6, mode: 'number' })`), or Drizzle 0.45 types and returns them as `string`. (`src/db/schema/runs.ts`, `agentRuns.costUsd`)

## Recurring Errors & Fixes

## Session Notes

- 2026-11-29: Run Cost Badge: persisted `costUsd` from `runReview` into `agent_runs.cost_usd` (migration 0010) and returned it on `/pulls/:id/runs`, `/pulls/:id/reviews`, `/runs/:id/trace` and `/repos/:id/pulls`. Spec: `docs/features/run-cost-badge/`.

## Open Questions
