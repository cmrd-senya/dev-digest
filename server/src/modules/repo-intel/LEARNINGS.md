# Learnings: repo-intel

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

- 2026-12-12: To find the endpoints a changed helper can affect, walk `file_edges` backwards from each caller file up to `BFS_DEPTH` hops and read `file_facts` of every file reached, because direct caller files (services) rarely declare routes; the `routes.ts` importing them does. Facts of direct callers alone gave 0 endpoints for a `reviews/helpers.ts` change. (`src/modules/repo-intel/service.ts:314`, `importerReach`)

## What Doesn't Work

- 2026-12-12: Do not trust `file_facts.endpoints` of test files: the extractor records `app.inject({ url: '/agents/${id}' })` calls in `*.it.test.ts` as endpoints, and tests import most modules, so they flooded every symbol with fake routes. Skip test paths when walking and attributing. (`src/modules/repo-intel/service.ts:816`, `isTestPath`)

## Codebase Patterns

## Tool & Library Notes

## Recurring Errors & Fixes

## Session Notes

- 2026-12-12: Blast Radius facade fixes: per-symbol `MAX_CALLERS_PER_SYMBOL` cap (was a cap on the whole list), same-file references dropped via `declFile`, `index_partial` / `flag_off` / `index_failed` / `repo_too_large` reasons, importer walk for endpoints. Spec: `docs/features/blast-radius/`.

## Open Questions

- 2026-12-12: `repo_index_state` for `cmrd-senya/dev-digest` says `status: full, filesIndexed: 327`, yet `symbols` has 0 rows for that repo (references and file_rank exist), so `getBlastRadius` returns an empty, non-degraded map. Unknown what deleted the symbols; a resync probably rebuilds them. Check `pipeline/full.ts` / `incremental.ts` for a path that clears `symbols` without rewriting the state row. (`src/modules/repo-intel/service.ts:362`, `tryPersistentBlast`)
