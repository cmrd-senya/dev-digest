# Run Cost Badge: specification

Status: draft · Owner: TBD · Date: 2026-11-28

## 1. Goal

Show the USD cost and token usage of agent runs in three places, using data the
LLM provider already returns. The feature makes **no extra model calls**.

| # | Screen | Where | Variant | Example |
|---|---|---|---|---|
| S1 | PR list (`/repos/:repoId/pulls`) | New **COST** column, between Score and Status | `compact` | `$0.012` |
| S2 | PR detail → Agent runs → **Review runs** list | Accordion header, between the score badge and the timestamp | `compact` | `$0.0013` |
| S3 | PR detail → Agent runs → **Run trace drawer** → Stats | Fourth stat tile, **COST**, after TOKENS | `full` (value only in the tile) | `$0.06` |

| S4 | PR detail → Agent runs → **Timeline** row | Under the run time, completed runs only | text line | `9,119 tok · $0.0013` |

S4 was added after the first implementation. It uses `RunSummary.cost_usd` and
`tokens_in + tokens_out`; failed and running runs show no line, and a completed
run without cost shows `150 tok · —`.

Out of scope for this change (possible follow-ups): the Overview "PR Brief" verdict plate (`$0.014 · 8.2K→1.3K`),
and the Agent Performance / Eval dashboards. The API fields added here are enough
to support all of them later.

## 2. Where the numbers come from

- `reviewer-core` `runReview()` already returns `{ tokensIn, tokensOut, costUsd }`
  (`reviewer-core/src/review/run.ts`), summed over every LLM call in the run
  (single-pass or map-reduce).
- Cost per call comes from the provider adapter, in this order:
  1. OpenRouter: real `usage.cost` from the response (`usage: { include: true }`).
  2. Otherwise `PriceBook.estimate()`: live OpenRouter `/models` prices, then the
     static table in `server/src/adapters/llm/pricing.ts`.
  3. Unknown model: `null`.
- If **any** call in a run has `costUsd = null`, the whole run's cost is `null`
  (existing behavior of `runReview`). A partial sum is never shown as the run's cost.
- Today `run-executor.ts` persists `tokensIn`/`tokensOut` to `agent_runs` and
  drops `costUsd`. This change persists it.

## 3. Definitions

- **Run cost** `cost_usd: number | null`, the USD cost of one `agent_runs` row.
  - `null` means "no data": unknown model price, a failed or cancelled run, a run
    still in progress, or a legacy row created before this feature.
  - `0` is a real value (free model, e.g. `z-ai/glm-4.7-flash`) and is shown as `$0.00`.
- **Run tokens** `tokens_in` / `tokens_out` (prompt / completion), already stored.
- **PR cost** (S1 only): the sum of `cost_usd` over the PR's runs with
  `status = 'done'` and non-null `cost_usd`. If no run qualifies, the value is `null`.
  It covers every run on the PR, including re-runs and every agent, so it answers
  "how much has reviewing this PR cost so far". See decision D1.

## 4. Requirements

### R1 Persistence (server)

- R1.1 `agent_runs` gets a nullable column `cost_usd numeric(12,6)`, mapped in
  Drizzle with `mode: 'number'`.
- R1.2 On a successful run, `completeAgentRun` writes `outcome.costUsd` as-is
  (`null` stays `null`).
- R1.3 On a failed or cancelled run, `cost_usd` is `null`. Do not write `0`.
- R1.4 The `run_traces.trace.stats` document gets `cost_usd` (same value as the row).
- R1.5 Legacy rows are not backfilled. They show `—`.
- R1.6 No code path makes an extra LLM, tokenizer or pricing call to get the cost.
  `PriceBook.estimate` stays synchronous and is only called from the provider hook
  it already lives in.

### R2 API contracts (`@devdigest/shared`, both copies)

All new fields are `nullish()` so old clients, old traces and fixtures still parse.

| Contract | File | New fields | Served by |
|---|---|---|---|
| `RunSummary` | `contracts/trace.ts` | `cost_usd: number \| null` | `GET /pulls/:id/runs` |
| `RunStats` | `contracts/trace.ts` | `cost_usd?: number \| null` | `GET /runs/:id/trace` |
| `ReviewRecord` | `contracts/review-api.ts` | `cost_usd`, `tokens_in`, `tokens_out` (nullish) | `GET /pulls/:id/reviews` |
| `PrMeta` | `contracts/platform.ts` | `cost_usd?: number \| null` (PR cost, list only) | `GET /repos/:id/pulls` |

- R2.1 `ReviewRecord` usage comes from a `LEFT JOIN agent_runs ON agent_runs.id = reviews.run_id`.
  Reviews without a `run_id` (summaries, imported reviews) get `null`.
- R2.2 `GET /runs/:id/trace`: when the stored trace has no `stats.cost_usd`
  (legacy), the route returns `null`. It does not recompute.
- R2.3 `GET /repos/:id/pulls` computes the PR cost with **one** grouped query
  (`SUM(cost_usd) … WHERE pr_id IN (…) AND status='done' GROUP BY pr_id`), scoped
  by `workspace_id`. No N+1 query.

### R3 `RunCostBadge` component (client)

Location: `client/src/app/repos/[repoId]/pulls/_components/RunCostBadge/`
(`RunCostBadge.tsx`, `RunCostBadge.test.tsx`, `helpers.ts`, `styles.ts`, `index.ts`).
Both the list and the detail page are under `pulls/`, so both can import it.

```ts
type RunCostBadgeProps = {
  costUsd: number | null | undefined;
  tokensIn?: number | null;
  tokensOut?: number | null;
  variant: 'compact' | 'full';
  /** Extra tooltip line, e.g. "3 runs" on the PR list. */
  hint?: string;
};
```

- `compact`: a mono, muted `$0.012`. The tooltip (`title`) shows
  `"$0.0123 · 8,212 in → 1,304 out"` when tokens are known.
- `full`: `$ $0.014  8.2K→1.3K` (dollar icon, cost, muted tokens), matching the PR
  Brief mock.
- No data (`costUsd == null`): renders `—` with the tooltip "No cost data for this
  run". It never renders `$0.00` for missing data.
- Uses `@devdigest/ui` primitives and CSS variables only. All strings go through
  `useTranslations("prReview")` (`messages/en/prReview.json`, key `cost.*`).

Formatting, as pure functions in `helpers.ts` with unit tests:

| Input | `formatUsd` |
|---|---|
| `null` / `undefined` | `—` |
| `0` | `$0.00` |
| `0 < v < 0.0001` | `<$0.0001` |
| `0.0001 ≤ v < 0.01` | 4 decimals: `$0.0013` |
| `0.01 ≤ v < 1` | 3 decimals: `$0.014` |
| `v ≥ 1` | 2 decimals: `$1.27` |

| Input | `formatTokenCount` |
|---|---|
| `< 1 000` | `812` |
| `< 1 000 000` | 1 decimal + `K`, trailing `.0` dropped: `8.2K`, `15K` |
| `≥ 1 000 000` | `1.2M` |

`formatTokenPair(in, out)` returns `8.2K→1.3K`. The trace drawer's existing
`formatTokens` (`RunTraceDrawer/helpers.ts`) is replaced by it, so the tokens look
the same on every screen.

### R4 Screen behavior

- **S1 PR list:** a new column `list.columns.cost` ("Cost"). The grid in
  `pulls/constants.ts` (`GRID`) gets one more track (about `72px`). The cell shows
  `<RunCostBadge variant="compact" costUsd={pr.cost_usd} />`. A never-reviewed PR
  shows `—`, the same as the Score column.
- **S2 Review runs:** in `ReviewRunAccordion` the header shows
  `<RunCostBadge variant="compact" costUsd={review.cost_usd} tokensIn=… tokensOut=… />`.
  Clicking the badge must not toggle the accordion.
- **S3 Trace stats:** `TraceBody` adds `<Stat label={t("trace.stat.cost")} val={formatUsd(stats.cost_usd)} />`.
  `statsRow` must hold 4 tiles (DURATION, TOKENS, COST, FINDINGS) without wrapping
  at the drawer's width.
- A run with `status='running'` shows `—` until it completes. Completion already
  invalidates the runs/reviews queries over SSE, so no polling is added.

## 5. Acceptance criteria

1. Every **completed** run with a known model price shows a non-`—` cost on S2 and
   S3, and the PR's total on S1.
2. A run with no data (failed, cancelled, unknown price, legacy) shows `—`, never `$0.00`.
3. A free model shows `$0.00`.
4. With the mock LLM (`costUsd: 0.001` per call), the number of LLM calls per run
   is the same before and after the change.
5. The S1 number equals the sum of the S2 numbers for that PR's completed runs.
6. Typecheck and unit tests pass in `server`, `client` and `reviewer-core`; the
   integration tests pass with Docker.

## 6. Decisions and open questions

- **D1 PR list shows the total over all runs, not the latest run.** Reason: the
  column answers "what did this PR cost". The Score column already shows the
  latest review. *Open:* confirm, or switch to "latest run" (a one-line query change).
- **D2 Unknown price shows `—`, not a partial estimate.** This keeps the rule
  "never show a fabricated number", in the same spirit as the grounding rule for
  scores.
- **D3 No backfill of legacy rows.** It could be done offline from `tokens_in/out`
  × `PriceBook`, but those would be today's prices, not the historical ones.
- **D4 `numeric(12,6)` instead of `double precision`.** Exact decimal sums for
  `SUM()`. With Drizzle `mode: 'number'` the app code still sees a `number`.
