# Learnings: server

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

- 2026-11-29: To test a failed review run, give `MockLLMProvider` a `structured` fixture that fails the Review schema (e.g. `{ nope: true }`). `completeStructured` then throws and the run ends `status='failed'`, with no special mock needed. (`test/reviews.it.test.ts:307`, `runOnce`)
- 2026-11-29: When the API hangs (100% CPU, `/health` times out), find the hot code by sending `kill -USR1 <pid>` to the tsx child to open the inspector on 127.0.0.1:9229, then over its WebSocket call `Debugger.pause` and `Debugger.evaluateOnCallFrame`. The pause interrupts even a busy synchronous loop and shows the stack plus local variables (it found the 133-backslash line). Restart the server afterwards to close the port.
- 2026-12-13: To test a request while an LLM call is in flight (in-progress guard, a head change mid-call), give `MockLLMProvider` a `structuredGate` promise and release it later; `structuredError` makes `completeStructured` throw after recording the call. Wait for `llm.calls.length > 0` before acting, since the call is recorded before the gate. (`src/adapters/mocks.ts:97`, `completeStructured`; `test/brief.it.test.ts`, AC-10 case)

## What Doesn't Work

- 2026-11-29: Do not return Postgres `SUM()` of a `numeric` column as-is. pg sends it back as a string even when the column is declared with `mode: 'number'`. Cast it in SQL and map it: ``sql<number>`sum(${col})::float8`.mapWith(Number)``. (`src/modules/pulls/routes.ts:194`, PR cost query)
- 2026-11-29: Never write a regex alternation where both branches can consume the same character, such as `(?:\\.|.)*` inside a quoted-string pattern. A run of N backslashes with no closing quote backtracks about Fibonacci(N) ways, and 133 of them froze the API's event loop forever during a review. Exclude the character from the second branch: `(?:\\.|(?!\1)[^\\])*`. (`src/adapters/codeindex/extract.ts:39`, `sanitizeLine`)
- 2026-11-29: `withTimeout` / `Promise.race` cannot interrupt synchronous CPU work. It only stops waiting on async work that keeps yielding, so a hot regex still blocks the whole process. Fix the hot code itself; the enrichment time budget only covers slow but async steps. (`src/modules/reviews/helpers.ts:109`, `withTimeout`)
- 2026-12-06: Do not read `/runs/:id/trace` right after `waitForPrRuns` reports the run `done`: the executor sets `status: 'done'` before it saves the final trace, so the GET intermittently returns 404 "Run trace not found" or a trace without `prompt_assembly`. Poll the trace until `prompt_assembly` is present. (`src/modules/reviews/run-executor.ts:269`, `saveRunTrace` at `:318`; `test/skills.it.test.ts:275`)
- 2026-12-06: A delete-pending-then-insert in one transaction is not enough to stop concurrent re-scans from duplicating rows: at READ COMMITTED each transaction's DELETE misses the other's uncommitted INSERT. Take `pg_advisory_xact_lock(hashtext(...))` first and read the dedupe baseline inside the same transaction. Overlapping `app.inject` extract calls with an instant mock LLM did not reproduce it; ten concurrent `replacePending` calls on the repository fail every time without the lock. (`src/modules/conventions/repository.ts:68`, `replacePending`; `test/conventions.it.test.ts:183`)

## Codebase Patterns

- 2026-11-29: Run cost (`agent_runs.cost_usd`) uses `null` for "no data" (unknown model price, failed or cancelled run, rows from before the column existed) and never `0`, because `0` is a real value for free models and the UI shows `—` only for null. Write `costUsd: null` on every failure path of `completeAgentRun`. (`src/modules/reviews/run-executor.ts:75`, `failAll` / catch branch)
- 2026-11-29: `MockLLMProvider` takes `costUsd` (default `0.001`; pass `null` to simulate a model with no known price). Use it instead of a custom mock when a test needs the cost path. (`src/adapters/mocks.ts:57`, `MockLLMOptions.costUsd`)
- 2026-11-30: The PR-list aggregates (`score`, `cost_usd`, `findings`) are queried directly in the `GET /repos/:id/pulls` handler, not through a service/repository as `server/CLAUDE.md` asks; this predates the findings column, which followed the local pattern. Keep the logic pure in `modules/pulls/findings.ts` (unit-tested without Docker in `test/pulls-findings.test.ts`) and extract `pulls/repository.ts` before adding another aggregate. (`src/modules/pulls/routes.ts:127`, `findingsByPr`)
- 2026-12-06: `text(..., { enum: [...] })` columns (e.g. `skills.source`) are checked only by TypeScript; adding a value needs no migration (`pnpm db:generate` reports no changes), but both `@devdigest/shared` copies must get it. (`src/db/schema/skills.ts:14`, `skills.source`)
- 2026-12-06: `modules/conventions` is the first module wired the onion-architecture way: ports declared in `service.ts`, `DrizzleConventionsRepository` in `repository.ts`, a factory in `index.ts`, built in a `Container` getter, routes use `app.container.conventions`. The `UnitOfWork`/`TxScope` the onion skill describes does not exist yet (`modules/_shared/` has only `context.ts` and `schemas.ts`), so an atomic read-decide-write passes the pure decision as a callback into the repository method (`replacePending(ws, repoId, select, n)`). Copy this shape for the next module. (`src/platform/container.ts:111`, `conventions`)
- 2026-12-12: `pr_files` is only (re)written when `GET /pulls/:id` runs (the web app's PR open, or devdigest-mcp's `loadPull`); the PR-list sync does not fill it. A feature that reads changed files from the DB (`modules/blast`) sees none for a PR nobody opened, so its MCP tool must call `loadPull` first. (`src/modules/blast/repository.ts:10`, `findPull`)
- 2026-12-13: When one module needs a type another module returns (the run executor and `RunSpecs` from `modules/context`), derive it from the container instead of importing the module folder: `Awaited<ReturnType<Container['context']['buildRunSpecs']>>`. A type-only import still breaks the server rule "do not import from another module's folder". (`src/modules/reviews/run-executor.ts:13`, `RunSpecs`)

## Tool & Library Notes

- 2026-11-29: Declare Drizzle `numeric` columns with `mode: 'number'` (`numeric('cost_usd', { precision: 12, scale: 6, mode: 'number' })`), or Drizzle 0.45 types and returns them as `string`. (`src/db/schema/runs.ts:22`, `agentRuns.costUsd`)
- 2026-12-13: `pnpm db:migrate` prints pino-like objects with `severity: 'NOTICE'` (`42710 extension "vector" already exists`, `42P07 relation "__drizzle_migrations" already exists`) before `✓ migrations applied`. They are Postgres notices, not failures; only the last line matters. (no code location)
- 2026-12-13: Do not build token-budget fixtures from one repeated character (`'x'.repeat(3000)`): js-tiktoken `cl100k_base` is near-quadratic on such runs and one test took ~3.6 s; use repeated words or path segments instead. (`test/brief-helpers.test.ts:182`, `longPath`)

## Recurring Errors & Fixes

- 2026-11-29: A run that is "stuck" in the Live Log with nothing after "Resolving <provider> provider done" is blocked in repo-intel enrichment (callers digest, repo map, file rank). Earlier runs that show "error" with no message and no duration were reaped at boot by `reapStaleRunningRuns` after a restart; since this date they carry `REAPED_RUN_ERROR`. (`src/modules/reviews/repository/run.repo.ts:107`, `reapStaleRunningRuns`)

## Session Notes

- 2026-11-29: Run Cost Badge: persisted `costUsd` from `runReview` into `agent_runs.cost_usd` (migration 0010) and returned it on `/pulls/:id/runs`, `/pulls/:id/reviews`, `/runs/:id/trace` and `/repos/:id/pulls`. Spec: `specs/run-cost-badge/`.
- 2026-11-29: Fixed reviews hanging on portrait-pics PR #4920: rewrote the `sanitizeLine` regex so it can't backtrack exponentially, skipped lines over 2,000 chars in the reference scan, made `references()` pre-filter files with rg, added a 20s budget to each enrichment step, and gave reaped runs an error message.
- 2026-11-30: PR Findings Column: `GET /repos/:id/pulls` returns `findings` (severity counts summed over the latest review of each agent + a 20-item preview) via one extra `IN` query; `latestReviewIdsByPr` / `summarizeFindings` in `modules/pulls/findings.ts`. Spec: `specs/pr-findings-column/`.
- 2026-12-06: Skills: `modules/skills` (CRUD, versioned body, `.md`/`.zip` import preview via fflate + yaml), `skill_count` on agents, workspace check on link, run-executor sends enabled linked skills and stores `skills_tokens`; seed adds Test Quality Reviewer + 3 skills. Spec: `specs/skills/`.
- 2026-12-06: Conventions Extractor (`modules/conventions`, migration 0011: one LLM call over code-picked files, whole-line grounding gate, per-repo locked re-scan) and Skill versions (`GET /skills/:id/versions`, `POST …/:version/restore`, `version_note`, migration 0012). Specs: `specs/conventions-extractor/`, `specs/skill-versions/`.
- 2026-12-12: Blast Radius: `modules/blast` (`GET /pulls/:id/blast`, Zod response schema `BlastRadiusReport`, pure mapping in `helpers.ts`), repo-intel facade fixes, Overview tab block, real `get_blast_radius` MCP tool. Spec: `specs/blast-radius/`.
- 2026-12-13: Project Context: `modules/context` (migration 0014, `agent_context_docs` / `skill_context_docs`), routes `/repos/:id/context(/file)`, `/agents|skills/:id/context`, run executor sends attached docs as `specs` and stores `specs_missing` / `specs_tokens`. Spec: `specs/project-context/`.
- 2026-12-13: PR Brief: `modules/brief` (`GET`/`POST /pulls/:id/brief`, one `completeStructured` over sections each wrapped once by `renderSection`, `enforceTotalBudget` over the complete messages ≤ 8 000 tokens, server grounding against `pr_files` + Blast callers), `ContextService.buildRepoDocs`, mock options `structuredGate` / `structuredError` / `issueError`. No migration. Spec: `specs/pr-brief/`.

## Open Questions
