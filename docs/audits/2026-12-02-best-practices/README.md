# Improvement plan: best-practices audit (2026-12-02)

Read-only audit of the whole repo through the project skills:
`react-code-organization`, `react-best-practices`, `next-best-practices`, `react-testing-library`,
`fastify-best-practices`, `zod`, `security`, `typescript-expert`, `drizzle-orm-patterns`,
`postgresql-table-design`, plus the invariants in the root `CLAUDE.md`.

Every finding points to `file:line`. The key high-severity ones (P0) were re-checked by hand. Details, evidence
and "done well" notes by area:

| Report | Skills |
|---|---|
| [raw/client-structure-react.md](raw/client-structure-react.md) | react-code-organization, react-best-practices, next-best-practices |
| [raw/client-tests-ts-security.md](raw/client-tests-ts-security.md) | react-testing-library, typescript-expert, security |
| [raw/server-api.md](raw/server-api.md) | fastify-best-practices, zod, security, typescript-expert |
| [raw/server-db.md](raw/server-db.md) | drizzle-orm-patterns, postgresql-table-design |
| [raw/reviewer-core-ci-crosscutting.md](raw/reviewer-core-ci-crosscutting.md) | typescript-expert, security, zod, CLAUDE.md invariants |

References in the "Source" column: `CS` = client-structure-react, `CT` = client-tests-ts-security,
`API` = server-api, `DB` = server-db, `RC` = reviewer-core-ci-crosscutting. Effort: S < ½ day, M = 1–2 days, L = more.

## P0: bugs and broken invariants (first)

| # | Problem | Package | Effort | Source |
|---|---|---|---|---|
| 1 | A failed clone or index job **crashes the whole API** (unhandled rejection from `queue.add`) | server | S | API#1 |
| 2 | The model sets `kind: "hook"` and **skips line grounding** with any line | reviewer-core | S | RC#1 |
| 3 | PR title and author go into the prompt **without `wrapUntrusted()`** (`taskLine`) | server, reviewer-core | S | RC#2 |
| 4 | `end_line: 2^31` blocks the event loop; wide ranges pass grounding; schema has no `min`/order | reviewer-core, shared | S | RC#3 |
| 5 | **Cancelling a review does not stop it**: the flag is cleared at once, and `completeAgentRun` overwrites `cancelled` → `done` | server | M | API#2, DB#3 |
| 6 | Review writes are not atomic: an orphan review shows up in the list as the latest score | server | S–M | DB#2 |
| 7 | The model's verdict survives grounding ("request changes" with 0 findings) | reviewer-core | S | RC#4 |
| 8 | Escaping `</untrusted>` is trivial to get around (case and whitespace) | reviewer-core | S | RC#5 |
| 9 | `sliceDiff` matches the path as a substring (`x.ts` ⊂ `src/ab/x.ts`): duplicate findings | reviewer-core | S | RC#7 |
| 10 | `a`/`d` act **on all open runs at once** and fire on Ctrl/Cmd+A | client | M | CS#1, CT#2 |
| 11 | ConfigTab Save **reverts the `enabled` toggle** (server state copied into `useState`) | client | S | CS#2 |
| 12 | The trace drawer never shows a live run (`running` is not passed) | client | S | CS#3 |
| 13 | `parsePatch` is off by one after `\ No newline at end of file`: comments land on the wrong line on GitHub | client | S | CT#3 |
| 14 | `decodeURIComponent` in `repo-context.tsx:21` crashes the whole app on a malformed URL | client | S | CT#9 |
| 15 | The error handler returns raw internal messages (the Postgres uuid error → 500); `agentId` is not `.uuid()` | server, shared | S | API#8 |

Every P0 fix ships with a test that reproduces the problem.

> **Status 2026-12-02:** client items 10–14 are fixed on branch `fix/client-p0` (each with a test, except 12: the
> `running` wiring in `page.tsx` has no page-level test). The FindingCard border warning from P2 #33 is fixed too.
> Server and reviewer-core items are out of scope for now.

## P1: data integrity, reliability, performance

| # | Problem | Effort | Source |
|---|---|---|---|
| 16 | No indexes on hot FK columns (`reviews.pr_id`, `findings.review_id`, `agent_runs.pr_id`, `pr_files/pr_commits.pr_id`) | S | DB#1 |
| 17 | `reviews.run_id`/`agent_id` have no FK; deletion is manual and non-atomic | S | DB#6 |
| 18 | Uniqueness the code assumes but the DB doesn't enforce (`users.email`, `workspaces.name`, `pr_files(pr_id,path)`, `reviews(run_id)`); `settings` without `nullsNotDistinct` | S–M | DB#9, DB#10 |
| 19 | `GET /pulls/:id` delete+inserts files with no transaction; GET handlers write and call GitHub | M | DB#4, API#12 |
| 20 | PR upsert is duplicated row by row; `/poll` loses `opened_at`; `base`/`branch` are never updated (reviews diff against a stale base) | S | DB#8, API#11 |
| 21 | Reindexing is delete-then-insert with no transaction or per-repo lock; a job timeout doesn't stop the work (`rm -rf` during a clone) | M | DB#5, API#3 |
| 22 | Agent version race; the seed creates no v1 snapshot | S–M | DB#7 |
| 23 | No limit or dedup on concurrent reviews | S | API#6 |
| 24 | SSE for an unknown or reaped run never ends; RunBus never frees memory | M | API#4 |
| 25 | Graceful shutdown ignores reviews, jobs and SSE | M | API#5 |
| 26 | CHECK constraints (severity, status, score, confidence); pool without timeouts | S | DB#12, DB#15 |

## P2: guardrails (tooling, CI, tests)

| # | Problem | Effort | Source |
|---|---|---|---|
| 27 | **No linter in any package.** Add ESLint (`eslint-config-next`, react-hooks, typescript-eslint `no-floating-promises`) and `lint` in CI | M | CT#10, RC#11 |
| 28 | CI path filters skip dependent jobs (`reviewer-core/**` → server-integration/e2e; `server/src/vendor/shared/**` → client) | S | RC#8 |
| 29 | `client.yml` has no `next build`; `e2e` has no typecheck | S | RC#11 |
| 30 | Two `@devdigest/shared` copies have drifted (5 files): sync them plus a `diff -r` check in CI | S | CT#11, RC#9 |
| 31 | No route declares a `response` schema (the README says they do) | M | API#7 |
| 32 | Client: the data layer is untested (`api.ts`, `lib/hooks`, toast policy, SSE); tests mock our own hooks; the docs say "fetch mocked" | M | CT#1 |
| 33 | Client: a `console.error` guard in setup (a live style warning already exists); `user-event` instead of 38 `fireEvent`s; a shared render helper | S–M | CT#5–7 |
| 34 | Engine tests: map-reduce, `sliceDiff`, `parseWithRepair`, the OpenRouter retry loop | M | RC#7 |
| 35 | Server tests: JobRunner failure/timeout, cancellation, SSE, the error envelope | M | API#16 |
| 36 | e2e covers only reads: add a fake LLM (`DEVDIGEST_FAKE_LLM`, test only) and flows for run → SSE → findings, accept/dismiss, agent editor | M | RC#12 |
| 37 | Validate API and SSE responses in the client with the Zod schemas instead of `as T` | M | CT#8 |

## P3: structure and maintainability (per `react-code-organization` and the fastify layering rules)

| # | Problem | Effort | Source |
|---|---|---|---|
| 38 | Query key factories (`reviewKeys`/`runKeys`); invalidation moves from the page into the hooks; `useCancelRun` invalidates nothing; `RunStatus.onDone` fires repeatedly | M | CS#5, CS#7 |
| 39 | `FindingsTab` receives a mutation object and 13 props; call the hooks where the data is needed | S | CS#8 |
| 40 | The PR detail page is thick (185 lines, client): a `PrDetailView` + `useTabParam`; `error.tsx`/`not-found.tsx`/non-null fallbacks | M | CS#9, CS#12, CS#13 |
| 41 | One `AppShell` via a `(shell)/layout.tsx` instead of one per page | L | CS#11 |
| 42 | Constants that have drifted: three severity maps, verdict/status colors, two `formatWhen`s, `PROVIDER_OPTIONS`, re-typed zod enums | S | CS#14–17 |
| 43 | PR list filter/sort: tested helpers + sort in the URL | S | CS#10 |
| 44 | Hardcoded strings (11 components) and colors outside the CSS variables | M | CS#19 |
| 45 | `RunHistory` (247 lines) → `styles.ts`, `helpers.ts`, row components | M | CS#18 |
| 46 | Refactor away the 47 legacy barrels and 46 deep relative imports (watch for default re-exports, see `client/LEARNINGS.md`) | M | CS#20 |
| 47 | Quick wins: double toast in `DiffTab`, unhandled `mutateAsync` rejections, redundant `as` casts, generic `SelectInput` | S | CS#4, CS#6, CT#9 |
| 48 | Server: module boundaries (adapter → module constants), a per-container `RunBus`, Drizzle out of routes into repositories | S–M | API#13, API#11 |
| 49 | reviewer-core makes network calls (`OpenRouterProvider`): move it to `server/src/adapters/llm` or document the exception | M | RC#10 |
| 50 | `PUT /settings` accepts any keys; run/index endpoints are not scoped to the workspace | S | API#9, API#10 |

## P4: later / when the milestone arrives

- Fence skills and memory in the prompt **before M2** (RC#6).
- HNSW index on `vector(1536)` and `memory(repo_id)` when retrieval lands; `numeric` cost in `eval_runs`/`ci_runs` (DB#13, DB#14).
- PR list: `DISTINCT ON` instead of reading every review, pagination (DB#11).
- Nonce-based CSP instead of `'unsafe-inline'`; safe `html_url` in `CommentCard` (CT#12, CT#13).
- `rg` timeout and output cap; atomic secrets file writes with 0600 (API#14, API#15).
- CI supply chain: pin `agent-browser`, actions by SHA, pnpm cache (RC#13).
- Docs and scripts that have drifted from reality: TESTING.md, `server` build/start, `dev.sh`/`e2e.sh` installs (RC#14).
- Root pnpm workspace (RC#15). Per-finding validation of LLM output instead of all-or-nothing (RC, note on parsing).
- a11y: `PRRow` is a clickable `div`, `span role=button` with no keyboard support; dead code (`MermaidDiagram`, `Showcase`, `PrRowView`).

## Suggested order

1. **One PR per package for P0** (server: 1, 5, 6, 15; reviewer-core: 2–4, 7–9; client: 10–14), each fix with a test.
2. **CI first among the P2 items** (27–30): cheap, and they keep P0 from regressing.
3. **P1 as one schema migration** (16–18, 26) plus a separate PR for transactions (19–22).
4. **P3 one item per PR, alongside feature work.** Don't restructure folders inside a feature PR.

## What already works well (keep it)

- The loopback guard, clone-path protection and secret handling on the server are solid and tested.
- The score is computed only from grounded findings; reviewer-core has no fs/env/DB access.
- Client: HTTP only through `lib/api.ts`; one-way imports are already respected; Markdown hardening is tested; strict TS with 0 `any`.
- DB: timestamptz and `numeric` cost; no N+1 in the lists; parameterized raw SQL.
