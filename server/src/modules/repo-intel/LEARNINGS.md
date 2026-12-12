# Learnings: repo-intel

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

- 2026-12-12: To find the endpoints a changed helper can affect, walk `file_edges` backwards from each caller file up to `BFS_DEPTH` hops and read `file_facts` of every file reached, because direct caller files (services) rarely declare routes; the `routes.ts` importing them does. Facts of direct callers alone gave 0 endpoints for a `reviews/helpers.ts` change. (`src/modules/repo-intel/service.ts:314`, `importerReach`)
- 2026-12-12: Attribute endpoints by walking references into handler line ranges (`file_facts.sites`), and let a reference outside every handler (a service built at plugin setup, a boot-time call in `app.ts`) attribute nothing; per-file attribution gave PR 306 1 of 4 real endpoints plus 9 false ones (`GET /health` …), this gives 2 of 4 with none false. Supersedes the 2026-12-12 entry on the importer walk (`importerReach` is gone). (`src/modules/repo-intel/blast-walk.ts:56`, `attributeFacts`)
- 2026-12-12: Locate a PR's changes in the index by the OLD-side lines of its hunks (removed lines, and insertion points strictly inside a symbol's range), because the index is built from the base branch; new-side line numbers point at the wrong symbols once a hunk above shifts the file. (`src/modules/repo-intel/diff.ts:59`, `touchesRange`)

## What Doesn't Work

- 2026-12-12: Do not trust `file_facts.endpoints` of test files: the extractor records `app.inject({ url: '/agents/${id}' })` calls in `*.it.test.ts` as endpoints, and tests import most modules, so they flooded every symbol with fake routes. Skip test paths when walking and attributing. (`src/modules/repo-intel/service.ts:816`, `isTestPath`)

- 2026-12-12: Blast radius found 1 of 4 real endpoints for PR 306 of `ai-agentic-engineering-neo/dev-digest`, because endpoints come only from callers' files: a changed `routes.ts` plugin registered via `Object.values(modules)` (`server/src/app.ts:182`) has no references, so its own routes are never counted. Add the changed file's own `file_facts` to its symbols' endpoints. (`src/modules/repo-intel/service.ts:426`, `tryPersistentBlast`)
- 2026-12-12: `extractEndpoints` matches line by line, so it misses `app.post(` with the path on the next line (`POST /pulls/:id/review`, `GET /runs/:id/events` in `reviews/routes.ts`); match across lines before relying on `file_facts.endpoints`. (`server/src/adapters/codeindex/extract.ts:194`, `extractEndpoints`)
- 2026-12-12: Callers imported through an `index.ts` re-export (`PRRow`, `TraceBody` in the client) get `references.decl_file = NULL` and are dropped from blast callers, which only count resolved references; resolve `export { X } from './X'` before filtering. (`src/modules/repo-intel/repository.ts:389`, `decl_file` resolution)
- 2026-12-12: "Changed symbols" are every declaration in a changed file of the base-commit index, not the diff hunks, so a PR lists untouched neighbours (13 of 20 on PR 306) and omits symbols the PR adds, plus anything under the excluded `vendor/` dir (shared Zod contracts). Intersect declarations with hunk line ranges and say in the report that new symbols are missing. (`src/modules/repo-intel/service.ts:369`, `tryPersistentBlast`)

- 2026-12-12: The endpoint walk must follow same-file references, not only the cross-file callers the report lists: a changed private method (`runOneAgent`) is called only from its own class (`executeRuns`), so a cross-file-only walk never reaches `POST /pulls/:id/review`. (`src/modules/repo-intel/blast-walk.ts:14`, `attributeFacts`)
- 2026-12-12: A range check on hunks alone ("does the diff touch this symbol's lines") also matches the class around a changed method, and the class then gets `new X(...)` sites as callers, which do not run the changed code; drop a container whose every change is inside its touched members. (`src/modules/repo-intel/service.ts:372`, `changesCoveredBy`)

## Codebase Patterns

## Tool & Library Notes

- 2026-12-12: Bump `INDEXER_VERSION` whenever what the indexer writes per file changes (here `file_facts.sites`, exported `const` symbols, `src/**/vendor`), because the incremental pipeline re-parses only files whose content hash changed; the version mismatch is what forces a full reindex. The four 2026-12-12 "What Doesn't Work" entries on multi-line routes, barrels, own-file endpoints and whole-file symbols are fixed by indexer v3. (`src/modules/repo-intel/constants.ts:42`, `INDEXER_VERSION`)

## Recurring Errors & Fixes

## Session Notes

- 2026-12-12: Blast Radius facade fixes: per-symbol `MAX_CALLERS_PER_SYMBOL` cap (was a cap on the whole list), same-file references dropped via `declFile`, `index_partial` / `flag_off` / `index_failed` / `repo_too_large` reasons, importer walk for endpoints. Spec: `docs/features/blast-radius/`.
- 2026-12-12: Blast radius v2 (spec R6): hunk-scoped and added symbols, `file_facts.sites` with multi-line routes, reference walk into handlers, barrel resolution, `src/**/vendor` and exported consts indexed, indexer v3. PR 306 went from 20 symbols / 10 endpoints (1 right) to 16 / 2 (both right).

## Open Questions

- 2026-12-12: `repo_index_state` for `cmrd-senya/dev-digest` says `status: full, filesIndexed: 327`, yet `symbols` has 0 rows for that repo (references and file_rank exist), so `getBlastRadius` returns an empty, non-degraded map. Unknown what deleted the symbols; a resync probably rebuilds them. Check `pipeline/full.ts` / `incremental.ts` for a path that clears `symbols` without rewriting the state row. (`src/modules/repo-intel/service.ts:362`, `tryPersistentBlast`)
- 2026-12-12: Endpoints coupled to a change only through data are still missed: on PR 306 the run executor writes `run_traces.stats.cost_usd`, which `GET /runs/:id/trace` serves, and a log line `GET /runs/:id/events` streams, but no reference connects them. Tracing table writes to reads (Drizzle `t.<table>` uses per handler) is the likely next step. (`src/modules/repo-intel/blast-walk.ts:56`, `attributeFacts`)
