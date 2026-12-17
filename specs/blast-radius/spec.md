# Blast Radius: specification

Status: implemented, including v2 precision fixes (R6) · Owner: TBD · Date: 2026-12-12 · Plan: [`plan.md`](./plan.md)

## 1. Goal

A reviewer looking at a diff cannot see what else in the repository the change can
break. **Blast Radius** answers that from data `repo-intel` already computed when
the repo was indexed: the symbols declared in the changed files, who calls them
(`file:line`), and which HTTP endpoints and cron jobs depend on those callers.

The feature reads the ready index. It does not parse the repository again and does
not call a model.

User stories. As a user I can:

1. open a pull request and see a **Blast radius** block on the Overview tab;
2. see a summary line: changed symbols, callers, endpoints, crons;
3. under each changed symbol see its callers as `file:line`, then the endpoints and
   crons that depend on it;
4. click a `file:line` and land on that line on GitHub;
5. see a clear message when there are no callers, and a separate badge with the
   reason when the index is incomplete;
6. ask Claude Code for the PR's impact map (`get_blast_radius`) and get the same
   map the browser shows.

## 2. Surfaces

| # | Where | What |
|---|---|---|
| B1 | `server/src/modules/blast` | `GET /pulls/:id/blast`: facade result mapped into the contract |
| B2 | `server/src/modules/repo-intel/service.ts` | facade fixes: per-symbol caller cap, honest `degraded`/`reason` |
| B3 | PR detail → Overview tab | `BlastRadius` block: summary, collapsible tree, chips, degraded badge + Resync |
| B4 | `mcp/src/tools/get-blast-radius.ts` | the stub becomes a real read-only tool over B1 |

## 3. Requirements

### R1 API

`GET /pulls/:id/blast` → `BlastRadiusReport` (new file
`contracts/blast.ts`, both `@devdigest/shared` copies). The route declares it as
its 200 response schema, so every response is validated against the contract.

```
BlastRadiusReport = BlastRadius & {
  stats: { symbols, callers, endpoints, crons },
  impacted_endpoints: string[],   // union over the whole PR, "METHOD /path"
  impacted_crons: string[],
  source_ref: string | null,      // commit the line numbers refer to (GitHub links)
  degraded: boolean,
  reason: 'flag_off' | 'index_failed' | 'index_partial' | 'repo_too_large' | 'no_data' | null,
}
```

- R1.1 Unknown PR (or another workspace's) → `404`.
- R1.2 Changed files come from the PR's persisted `pr_files` (refreshed whenever
  the PR detail is opened, by the web app or by devdigest-mcp). No files → an
  empty, non-degraded report with summary "No changed files.".
- R1.3 Exactly one `container.repoIntel.getBlastRadius(repoId, changedFiles, patches)`
  call (`patches`: path → `pr_files.patch`, R6.1) and one `getIndexState(repoId)`
  call (for `source_ref`). No LLM call, no parsing of the repository.
- R1.4 The route logs one line: repo, files, symbols, callers, degraded, reason.

### R2 Mapping (`modules/blast/helpers.ts`, pure, unit-tested)

- R2.1 Group the facade's flat `callers` by `viaSymbol` → one `downstream` entry
  per changed symbol that has at least one caller or at least one attributed
  endpoint or cron (R6.5: a changed route handler has endpoints but no callers).
  Caller = `{ name: symbol, file, line }`.
- R2.2 A caller in a file where that symbol is declared is dropped (a symbol is
  not its own caller).
- R2.3 Duplicate `file:line` rows inside a group collapse to one.
- R2.4 Endpoints/crons per group = `factsBySymbol[symbol]`, computed by the facade
  (R6.4). Without `factsBySymbol` (ripgrep fallback) per-symbol lists stay empty
  and the flat `impactedEndpoints` is still reported in `impacted_endpoints`.
- R2.5 Groups are sorted by their highest caller `rank`, then caller count, then
  name; callers inside a group keep the facade's rank order.
- R2.6 `stats` and `summary` are computed from the mapped data;
  `summary` is a plain string such as
  `"3 changed symbols · 7 callers · 2 endpoints · 0 crons"`, with
  `" (index partial)"` appended when degraded.
- R2.7 `degraded` / `reason` are passed through unchanged from the facade.

### R3 Facade fixes (repo-intel)

- R3.1 `MAX_CALLERS_PER_SYMBOL` (20) applies **per changed symbol**. The facade
  sliced the whole list to 20, so a PR touching a file with many symbols lost most
  of them.
- R3.2 Persistent path on a `partial` index → `degraded: true, reason: 'index_partial'`
  (the data is still returned).
- R3.3 Fallback path reason reflects why: flag off → `flag_off`; index `failed` →
  `index_failed`; index reason `repo_too_large` → `repo_too_large`; else `no_data`.
- R3.4 The persistent path also drops same-file references (R2.2 at the source).
- R3.5 Superseded by R6.4 (per-handler attribution). It attributed every endpoint
  of a caller file and of every file importing it, so one import from `app.ts`
  added `GET /health` to any change. Test files are still not walked, and callers
  in test files are still listed.

### R6 Precision (v2)

Found by comparing the map with a hand-built one for a real PR: 1 of 4 endpoints
right, 13 of 20 "changed symbols" untouched, two callers missing.

- R6.1 **Changed symbols come from the diff, not the whole file.** The facade takes
  each changed file's unified `patch` (from `pr_files.patch`). A symbol of the index
  is changed when a removed line lies in `[line, end_line]` or an added line is
  inserted strictly inside that range. A file without a patch (binary, too large)
  keeps whole-file behaviour.
- R6.2 **Added symbols are listed.** The index is built from the base branch, so a
  declaration the PR adds is not in it. Top-level declarations on added (`+`) lines
  that the index does not have for that file are listed as changed symbols, with no
  callers (nothing in the base branch can call them). Declarations added to test
  files (fixtures, builders) are not listed.
- R6.3 **Endpoints and crons have line ranges.** The indexer stores each route or
  schedule registration as a site `{ kind, value, line, end_line }` in
  `file_facts.sites`, where the range is the registration call up to its closing
  parenthesis. Registrations spread over several lines (`app.post(` with the path
  on the next line) are found.
- R6.4 **Attribution follows calls, not files.** For each changed symbol, walk
  references backwards up to `ENDPOINT_WALK_HOPS` (4) hops: a reference inside a
  site's range attributes that endpoint or cron; any other reference continues the
  walk from its enclosing symbol. A hop follows references in the same file or in a
  file importing the current one (`file_edges`), whose `decl_file` is that file or
  unresolved. References outside every handler (a service built at plugin setup, a
  boot-time call in `app.ts`) do not attribute endpoints. Result: `factsBySymbol`.
- R6.5 **A changed route handler attributes its own endpoint.** Diff lines inside a
  site's range attribute that site to the changed symbol enclosing them, even when
  nothing calls the symbol (route plugins are registered from a registry object).
- R6.6 **Barrel re-exports resolve.** A reference left unresolved because it is
  imported through an `index.*` file that re-exports the symbol resolves to the file
  the barrel imports, if that file exports the name and the candidate is unique.
- R6.7 **First-party `vendor/` is indexed.** A `vendor` directory under a `src`
  directory (`server/src/vendor/shared`) is walked; other `vendor` directories stay
  excluded. Exported top-level `const` values (Zod schemas) are symbols of kind
  `const`.
- R6.8 `INDEXER_VERSION` goes to 3, so existing indexes rebuild in full on the next
  index job. Until then, a `file_facts` row without sites is treated as one site
  covering the whole file (the v1 behaviour).
- R6.9 **Containers are not changed symbols when only their members change.** A
  touched symbol (a class) whose every change in the diff lies inside touched
  symbols nested in its range (its methods) is dropped: the members stand for the
  change, and the container's callers (`new Exec(...)`) do not run the changed
  code. A change outside every member (a field, the class header, a method the PR
  inserts) keeps the container.

Limits (`MAX_CALLERS_PER_SYMBOL`, `BFS_DEPTH`, `ENDPOINT_WALK_HOPS`) stay in
`repo-intel/constants.ts`; neither the blast module nor the UI hardcodes them.

### R4 UI (Overview tab)

- R4.1 Block `Blast radius` under the PR description, data from `usePrBlast(prId)`
  (`client/src/lib/hooks/blast.ts`, key `["blast", prId]`).
- R4.2 Summary row: symbols · callers · endpoints · crons (`blast.json` `stat.*`).
- R4.3 One collapsible row per `downstream` entry (`symbol()` + "N callers"),
  expanded by default for the first 3. Body: callers as `file:line` links
  (`githubBlobUrl(repo, source_ref ?? head_sha, file, line)`, new tab) with the
  enclosing caller name, then endpoint chips, then cron chips (separate style).
- R4.4 Changed symbols with no callers: one line, `noDownstream`.
- R4.5 `degraded` → a warning badge with the human reason and a **Resync index**
  button (`POST /repos/:id/resync`) that refetches the map when done.
- R4.6 Endpoints that could not be attributed to a symbol (fallback path) are
  listed once under "Other affected endpoints".
- R4.7 Loading → skeleton; error → inline error with Retry (no toast for 4xx).
- R4.8 Every string from `messages/en/blast.json`.

### R5 MCP `get_blast_radius`

- R5.1 Input unchanged: `repo` (`owner/name`), `pr` (number). `readOnlyHint: true`.
- R5.2 Flow: `resolveRepo` → `resolvePull` → `loadPull` (refresh files) →
  `GET /pulls/:id/blast`. Nothing is computed in the MCP server.
- R5.3 Output (`structuredContent` + text): `repo`, `pr`, `summary`, `stats`,
  `degraded`, `reason`, `downstream` (same groups as the UI; in the
  `<untrusted_pr_content>` block because names and paths come from the repo),
  `impacted_endpoints`, `impacted_crons`, `returned`, `truncated`, `next_step`
  (set when degraded: how to fix, or when there are no callers).
- R5.4 Unknown repo / PR → the existing actionable `ToolError`s.
- R5.5 Description under 1 000 chars: what it returns and when to call it
  (before reviewing a PR that changes shared code).

## 4. Out of scope

Graph view, "Prior PRs touching these files" (`PrHistory`), an LLM text summary,
transitive callers (callers are direct references; only endpoint/cron attribution
walks the import graph).

Known limitations: only code coupling is traced. An endpoint that reads data the
changed code writes (a trace stored by a background run, then served by
`GET /runs/:id/trace`) is not found. The ripgrep fallback (index off or missing)
keeps whole-file changed symbols and per-file endpoints.

## 5. Acceptance

- On a PR that changes a helper imported by ≥ 2 files, the block shows ≥ 2 real
  callers and ≥ 1 endpoint; the MCP tool returns the same groups.
- Unit tests: mapping (`test/blast-helpers.test.ts`), facade cap/reasons, client
  component, MCP tool.
