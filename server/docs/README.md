# server: code map

Where things are in `@devdigest/api` and how a request travels. The API map, env
vars and the DI diagram are in [`../README.md`](../README.md), conventions in
[`../CLAUDE.md`](../CLAUDE.md), past pitfalls in [`../LEARNINGS.md`](../LEARNINGS.md),
feature specs in [`../specs/`](../specs/README.md).

## Map

| Concern | Path |
|---|---|
| App assembly (plugins, error handler, modules) | `src/app.ts` (`buildApp`, also what tests call), `src/server.ts` |
| DI container, errors, config | `src/platform/` (`container.ts`, `errors.ts`) |
| Feature modules | `src/modules/<name>/routes.ts`, registered in `src/modules/index.ts` |
| PR import + PR list aggregates | `src/modules/pulls/` (`routes.ts`, `findings.ts`, `status.ts`) |
| Review runs, reviews, findings | `src/modules/reviews/` (`routes.ts` → `service.ts` → `run-executor.ts`; `repository/*.repo.ts`) |
| Skills (CRUD, import preview) | `src/modules/skills/` (`import.ts` = pure .md/.zip extraction); agent links + counts in `modules/agents/repository.ts` |
| Indexing / repo map | `src/modules/repo-intel/` (own [`README.md`](../src/modules/repo-intel/README.md)) |
| External systems (LLM, GitHub, git, …) | `src/adapters/<name>/`; test doubles in `src/adapters/mocks.ts` |
| DB schema / migrations | `src/db/schema/<domain>.ts` / `src/db/migrations/` (generated, never hand-edit) |
| Contracts (canonical copy) | `src/vendor/shared/contracts/` (`@devdigest/shared`) |
| Server-side system prompts (onboarding) | `src/prompts/`; built-in reviewer prompts are documented in `docs/agent-prompts/` at the repo root |
| Tests | `test/` (`*.it.test.ts` = needs Docker / Postgres) |

## Flows

**Review run.** `POST /pulls/:id/review` (reviews `routes.ts`) → `ReviewService`
creates `agent_runs` rows and returns ids → `run-executor.ts` runs in the background:
loads the diff, gathers repo-intel context, calls `reviewPullRequest` from
`@devdigest/reviewer-core` with the agent's LLM adapter, persists `reviews` +
`findings` + run tokens/cost, and streams progress over `container.runBus` (SSE).

**PR list.** `GET /repos/:id/pulls` (pulls `routes.ts`) syncs PRs from GitHub when
a token exists, then adds per-PR aggregates computed on read, each in one grouped
query: latest `score`, `cost_usd` (sum of done runs), and `findings` (severity
counts over the latest review of each agent + preview, `findings.ts`).

**PR detail reads.** `GET /pulls/:id/reviews` (reviews with findings and run usage),
`GET /pulls/:id/runs` (timeline), `GET /runs/:id/trace` (stored run trace).

## Before you change

- Add a contract field to `src/vendor/shared` **and** `client/src/vendor/shared`.
- Scope every query by `workspaceId`; avoid N+1 on list endpoints (one `IN` query,
  group in JS).
- After a schema change: `pnpm db:generate && pnpm db:migrate`.
