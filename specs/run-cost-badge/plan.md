# Run Cost Badge: implementation plan

Spec: [`spec.md`](./spec.md). Do the phases in order; each one ends green on its own.
Before editing a package, read its `CLAUDE.md` (and `LEARNINGS.md` if one exists).
Read `server/README.md` before touching routes, and `client/README.md` and
`client/src/vendor/ui/README.md` before the UI work.

## Phase 1: Server persistence

1. **Schema.** In `server/src/db/schema/runs.ts`, add to `agentRuns`:
   ```ts
   /** USD cost of the run; null = unknown (no price / failed / legacy). */
   costUsd: numeric('cost_usd', { precision: 12, scale: 6, mode: 'number' }),
   ```
   Then run `cd server && pnpm db:generate`, review the SQL (one `ALTER TABLE … ADD COLUMN`,
   nullable, no default), and run `pnpm db:migrate`. Do not hand-edit the migration.
2. **Repo.** In `server/src/modules/reviews/repository/run.repo.ts`:
   - `completeAgentRun` takes `costUsd?: number | null` and writes `costUsd: values.costUsd ?? null`.
   - `listRunsForPull` maps `cost_usd: run.costUsd`.
   - Pass the new field through the `repository.ts` facade signature (around line 156).
3. **Executor.** In `server/src/modules/reviews/run-executor.ts`:
   - Destructure `costUsd` from `outcome` (about line 213).
   - Pass `costUsd` to `completeAgentRun` and add `cost_usd: costUsd` to `trace.stats`.
   - Failure/cancel branch (about line 297): `costUsd: null`. In `traceFromBuffer`
     (about line 424): `cost_usd: null`.
4. **Contracts** in `server/src/vendor/shared/contracts/`:
   - `trace.ts`: `RunStats.cost_usd: z.number().nullish()` and
     `RunSummary.cost_usd: z.number().nullish()` (nullish so an older server's
     payload still parses).
   - `review-api.ts`: `ReviewRecord.cost_usd`, `tokens_in`, `tokens_out`, all `nullish()`.
   - `platform.ts`: `PrMeta.cost_usd: z.number().nullish()`.

## Phase 2: Server read paths

5. **Reviews list (S2).** `repository/review.repo.ts` → `reviewsForPull`: left join
   `agentRuns` on `agentRuns.id = reviews.runId` and select `costUsd`, `tokensIn`,
   `tokensOut` next to the review. Update the return type, `service.reviewsForPull`
   and `helpers.ts` → `reviewToDto` so they map these to `cost_usd`, `tokens_in`,
   `tokens_out`.
6. **PR list (S1).** In `server/src/modules/pulls/routes.ts`, next to the
   latest-score query (about line 117), add one grouped query:
   ```ts
   db.select({ prId: t.agentRuns.prId, cost: sql<number | null>`sum(${t.agentRuns.costUsd})::float8` })
     .from(t.agentRuns)
     .where(and(eq(t.agentRuns.workspaceId, workspaceId), inArray(t.agentRuns.prId, prIds),
                eq(t.agentRuns.status, 'done'), isNotNull(t.agentRuns.costUsd)))
     .groupBy(t.agentRuns.prId)
   ```
   Map the result to `cost_usd` (absent → `null`). Cast to `float8` so pg returns a
   number instead of a string. (Route-level DB access matches how this handler
   already works. If you are already editing the module, move both queries into a
   small `pulls/repository.ts`, but that is not required.)
7. **Trace (S3).** No route change is needed: `stats.cost_usd` is stored in the
   trace, and a missing value parses as `undefined`, which renders as `—`.

**Checkpoint:** `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`.

## Phase 3: Server tests

8. `server/test/contracts.test.ts`: `RunSummary`, `RunStats`, `ReviewRecord` and `PrMeta`
   parse **with** the cost fields and **without** them (legacy payload).
9. `server/test/reviews.it.test.ts`, using `adapters/mocks.ts` (`costUsd: 0.001` per call):
   - After a successful run, `agent_runs.cost_usd` equals the summed mock cost, and
     `GET /pulls/:id/runs`, `GET /pulls/:id/reviews` and `GET /runs/:id/trace`
     (`stats.cost_usd`) all return it.
   - A failed run (mock that throws) and a cancelled run give `cost_usd = null`.
   - A mock that returns `costUsd: null` on one call gives a run with `cost_usd = null`.
   - The mock LLM call count equals the number of chunks (no extra calls).
10. *(Implemented as a `run cost` block inside `reviews.it.test.ts` to reuse its
    Postgres container, not as a separate file.)* Two done runs plus one failed run on
    one PR, and none on another. `GET /repos/:id/pulls` returns the sum for the
    first PR and `null` for the second. Also check that a run in another workspace
    is not counted.

**Checkpoint:** `cd server && pnpm exec vitest run .it.test` (needs Docker; the tests
skip themselves without it, so a green run without Docker does not count).

## Phase 4: Client

11. **Vendored contracts.** Port the four contract changes into
    `client/src/vendor/shared/contracts/` (`trace.ts`, `review-api.ts`, `platform.ts`).
    That copy has drifted from the server's, so edit the fields by hand; do not
    overwrite the files. If `client/src/lib/types.ts` re-declares `PrMeta`, check it too.
12. **Component.** Create `pulls/_components/RunCostBadge/` in the
    `AgentCard` shape: `RunCostBadge.tsx`, `helpers.ts` (`formatUsd`,
    `formatTokenCount`, `formatTokenPair`), `styles.ts`, `index.ts`,
    `RunCostBadge.test.tsx`. Add the strings to `client/messages/en/prReview.json`
    under `cost.*` (`noData`, `tooltip`, `runs`) and `list.columns.cost`. Put
    `trace.stat.cost` in the namespace `TraceBody` already uses for `trace.stat.*`.
13. **S1 PR list.** `pulls/constants.ts`: add `cost` to the column keys and a
    track to `GRID`. `PRRow.tsx`: add a cell with
    `<RunCostBadge variant="compact" costUsd={pr.cost_usd} />`.
14. **S2 Review runs.** `ReviewRunAccordion.tsx`: render the compact badge before
    the timestamp, and wrap it in a `span` with `onClick={e => e.stopPropagation()}`.
15. **S3 Trace.** `RunTraceDrawer/_components/TraceBody/TraceBody.tsx`: add the COST
    `Stat`. Replace `formatTokens` in `RunTraceDrawer/helpers.ts` with
    `formatTokenPair`, and update its test expectations. Check that `statsRow` fits 4 tiles.
16. **Client tests:**
    - `RunCostBadge.test.tsx`: the formatter table from the spec (R3); `null` gives `—`
      and never `$0.00`; `0` gives `$0.00`; both variants; the tooltip contains the tokens.
    - `RunTraceDrawer.test.tsx`: the COST tile shows `$0.0013`, and a legacy trace
      without `cost_usd` shows `—`.
    - Add a `PRRow` / `ReviewRunAccordion` test (or extend an existing one): the
      cost renders, and clicking the badge does not toggle the accordion.

**Checkpoint:** `cd client && pnpm typecheck && pnpm test`.

## Phase 5: Verification and wrap-up

17. `cd reviewer-core && npm run typecheck && npm test`. No code change is expected
    there, but run it to confirm the contract compiles.
18. Manual check: `./scripts/dev.sh`, then import a PR and run an OpenRouter agent.
    Confirm all three screens, a failed run (`—`), and an older PR (`—`).
19. Optional: add an e2e flow (`e2e/README.md`) that checks the COST column header
    exists and the badge shows `—` for a seeded run without cost.
20. Run the `engineering-insights` skill to append learnings to the `server` and
    `client` `LEARNINGS.md` files.

## Files touched

| Package | Files |
|---|---|
| server | `db/schema/runs.ts`, new migration (generated), `modules/reviews/{run-executor,repository,helpers,service}.ts`, `modules/reviews/repository/{run,review}.repo.ts`, `modules/pulls/routes.ts`, `vendor/shared/contracts/{trace,review-api,platform}.ts`, tests |
| client | `vendor/shared/contracts/{trace,review-api,platform}.ts`, `pulls/_components/RunCostBadge/*` (new), `pulls/_components/PRRow/PRRow.tsx`, `pulls/constants.ts`, `pulls/[number]/_components/ReviewRunAccordion/ReviewRunAccordion.tsx`, `pulls/[number]/_components/RunTraceDrawer/{helpers.ts,_components/TraceBody/TraceBody.tsx}`, `messages/en/prReview.json`, tests |
| reviewer-core | none |

## Risks

- **Drizzle `numeric` returns a string** if `mode: 'number'` is left out, and `SUM()`
  returns a string unless it is cast. Both are covered by the integration test in step 10.
- **Client contract drift:** the client could compile against stale types. Step 11
  is a separate, explicit step for this reason.
- **Grid width on the PR list:** the extra column can squeeze the title. Check at
  about 1280px wide.
