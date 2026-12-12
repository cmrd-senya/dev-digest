# Learnings: repo-intel

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

- 2026-12-12: To find the endpoints a changed helper can affect, walk `file_edges` backwards from each caller file up to `BFS_DEPTH` hops and read `file_facts` of every file reached, because direct caller files (services) rarely declare routes; the `routes.ts` importing them does. Facts of direct callers alone gave 0 endpoints for a `reviews/helpers.ts` change. (`src/modules/repo-intel/service.ts:314`, `importerReach`)

## What Doesn't Work

- 2026-12-12: Do not trust `file_facts.endpoints` of test files: the extractor records `app.inject({ url: '/agents/${id}' })` calls in `*.it.test.ts` as endpoints, and tests import most modules, so they flooded every symbol with fake routes. Skip test paths when walking and attributing. (`src/modules/repo-intel/service.ts:816`, `isTestPath`)

- 2026-12-12: Blast radius found 1 of 4 real endpoints for PR 306 of `ai-agentic-engineering-neo/dev-digest`, because endpoints come only from callers' files: a changed `routes.ts` plugin registered via `Object.values(modules)` (`server/src/app.ts:182`) has no references, so its own routes are never counted. Add the changed file's own `file_facts` to its symbols' endpoints. (`src/modules/repo-intel/service.ts:426`, `tryPersistentBlast`)
- 2026-12-12: `extractEndpoints` matches line by line, so it misses `app.post(` with the path on the next line (`POST /pulls/:id/review`, `GET /runs/:id/events` in `reviews/routes.ts`); match across lines before relying on `file_facts.endpoints`. (`server/src/adapters/codeindex/extract.ts:194`, `extractEndpoints`)
- 2026-12-12: Callers imported through an `index.ts` re-export (`PRRow`, `TraceBody` in the client) get `references.decl_file = NULL` and are dropped from blast callers, which only count resolved references; resolve `export { X } from './X'` before filtering. (`src/modules/repo-intel/repository.ts:389`, `decl_file` resolution)
- 2026-12-12: "Changed symbols" are every declaration in a changed file of the base-commit index, not the diff hunks, so a PR lists untouched neighbours (13 of 20 on PR 306) and omits symbols the PR adds, plus anything under the excluded `vendor/` dir (shared Zod contracts). Intersect declarations with hunk line ranges and say in the report that new symbols are missing. (`src/modules/repo-intel/service.ts:369`, `tryPersistentBlast`)

## Codebase Patterns

## Tool & Library Notes

## Recurring Errors & Fixes

## Session Notes

- 2026-12-12: Blast Radius facade fixes: per-symbol `MAX_CALLERS_PER_SYMBOL` cap (was a cap on the whole list), same-file references dropped via `declFile`, `index_partial` / `flag_off` / `index_failed` / `repo_too_large` reasons, importer walk for endpoints. Spec: `docs/features/blast-radius/`.

## Open Questions

- 2026-12-12: `repo_index_state` for `cmrd-senya/dev-digest` says `status: full, filesIndexed: 327`, yet `symbols` has 0 rows for that repo (references and file_rank exist), so `getBlastRadius` returns an empty, non-degraded map. Unknown what deleted the symbols; a resync probably rebuilds them. Check `pipeline/full.ts` / `incremental.ts` for a path that clears `symbols` without rewriting the state row. (`src/modules/repo-intel/service.ts:362`, `tryPersistentBlast`)
