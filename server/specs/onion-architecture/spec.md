# Onion Architecture for server modules: specification

Status: draft · Owner: TBD · Date: 2026-12-02 · Plan: [`plan.md`](./plan.md) ·
Research: [`docs/research/onion-architecture/PLAN.md`](../../../docs/research/onion-architecture/PLAN.md)

## 1. Goal

Make every backend module under `server/src/modules/` follow Onion Architecture.
Two pieces work together:

| # | Deliverable | What it does |
|---|---|---|
| G1 | Skill `.claude/skills/onion-architecture/` | Tells the agent how to **write** a module in rings (domain → application → infrastructure / presentation → composition root) with our stack, and how to **review** a change for ring violations |
| G2 | `dependency-cruiser` rules + CI step | **Enforces** the dependency rule mechanically, so a violation fails CI even when nobody loaded the skill |

`dependency-cruiser` 17.4.3 is already a server dependency (used by the
`depgraph` adapter), so G2 adds no new package.

Out of scope:
- Migrating `pulls`, `polling`, `workspace`, `reviews` and `repo-intel` to the new
  layout. Each becomes a separate PR later and removes its entries from the baseline (R3.3).
- `reviewer-core`, `client/`, `e2e/`. `reviewer-core` is cited as the reference
  pure core but gets no new rules (decision D2).

## 2. Definitions

- **Ring**: one of four layers. Dependencies may only point **inward** (toward the
  domain). An outer ring may use any inner ring, not only the next one (Palermo part 3).

  | Ring | Lives in | May import |
  |---|---|---|
  | Domain | `modules/<m>/domain/` | its own `domain/`, `@devdigest/shared`, `platform/errors.ts` |
  | Application | `modules/<m>/application/` (or flat `service.ts`) | domain, shared, `platform/errors.ts`, its own port interfaces |
  | Infrastructure | `modules/<m>/infrastructure/` (or flat `repository.ts`, `repository/`), `src/db/`, `src/adapters/` | application ports, domain, shared, Drizzle, SDKs |
  | Presentation | `modules/<m>/routes.ts`, background-job entry points | application, domain, shared, `platform/` (context, errors, rate limit) |
  | Composition root | `platform/container.ts`, `app.ts` | everything; the only place that runs `new` on infrastructure classes |
  | Module factory | `modules/<m>/index.ts` | application, domain, shared; builds the module's use cases from ports that `container.ts` passes in (D10) |

- **Port**: a TypeScript interface declared by an inner ring and implemented by an
  outer one. Adapter ports (`LLMProvider`, `GitHubClient`, …) already live in
  `@devdigest/shared/adapters.ts`. A module's own ports (`PullsRepository`,
  `UnitOfWork`) live in its `application/`.
- **Full module**: a module with real domain rules (reviews, repo-intel, agents).
  It uses `domain/ application/ infrastructure/` subfolders (D1).
- **Thin module**: a CRUD module (settings, workspace, polling). It may stay flat as
  `routes.ts → service.ts → repository.ts` with no `domain/` folder. All the rules
  except folder layout still apply.
- **Baseline**: `server/.dependency-cruiser-known-violations.json`, the frozen list of
  violations that existed when the rules were introduced.

## 3. Requirements

### R1 Skill content

- R1.1 `SKILL.md` has frontmatter `name: onion-architecture` and a `description`
  that triggers on creating or changing a server module, route, service, use case,
  repository, adapter or background job, on backend layering reviews, and on
  `dependency-cruiser` failures. The body is at most ~300 lines.
- R1.2 `SKILL.md` states the 12 hard rules from the research plan (§5). It includes a
  ring/import matrix, a decision tree ("where does this code go?"), and a review checklist.
- R1.3 Each `references/*.md` file covers one tool or concern: `rings-and-rules`,
  `fastify`, `drizzle`, `zod-boundaries`, `errors`, `testing`, `enforcement`,
  `migration`. Each one cites the official docs for the tool and links the vendored
  skill (`fastify-best-practices`, `drizzle-orm-patterns`, `zod`) instead of copying
  API details.
- R1.4 `examples.md` gives bad → good pairs taken from **this** repo: a route
  querying Drizzle, a service creating its own repository, a Drizzle row type
  leaking into a service, and a service taking the whole `Container`.
- R1.5 Transactions: use cases depend on a `UnitOfWork` port
  (`run<T>(work: (tx: TxScope) => Promise<T>): Promise<T>`). The Drizzle
  implementation wraps `db.transaction`. Repositories take an optional executor and
  use `tx ?? db`. Drizzle's `tx` type never appears in `application/` or `domain/`.
- R1.6 Zod: parse once at every edge (HTTP via route schemas, env, LLM structured
  output, GitHub/git responses), with no re-parsing in inner rings. Branded IDs
  (`.brand()`) are optional and limited to IDs that are easy to confuse. Cite the v3
  docs, because zod.dev documents Zod 4.
- R1.7 State precedence explicitly: inside `server/src/modules/**`, onion rules
  override the vendored skills. For example, decorating `db` on the Fastify instance
  for handlers is forbidden.
- R1.8 `templates/module/` holds a skeleton full module: `domain/`, `application/`
  (a use case + repository port), `infrastructure/` (a Drizzle repository + mapper),
  `routes.ts` and `index.ts`. It must type-check when copied into `src/modules/`.
- R1.9 `references.md` lists every source from the research plan §9 with a
  one-line takeaway. Links that were not opened stay marked *(not opened)*.

### R2 Dependency rules (`server/.dependency-cruiser.cjs`)

All paths are relative to `server/`. Type-only imports count (D7).

| Rule | Severity | From | To (forbidden) |
|---|---|---|---|
| `only-infra-touches-db` | error | `src/modules/**` except `/infrastructure/`, `repository.ts`, `/repository/` | `src/db/**`, `drizzle-orm` |
| `domain-is-pure` | error | `src/modules/<m>/domain/**` | anything except `src/modules/<m>/domain/`, `src/vendor/shared/`, `src/platform/errors.ts`; and any Node core module |
| `application-no-infra` | error | `src/modules/<m>/application/**` | `/infrastructure/`, `src/db/`, `src/adapters/`, `src/platform/container.ts`, `fastify`, `drizzle-orm` |
| `routes-no-infra` | error | `src/modules/<m>/routes.ts` | `/infrastructure/`, `repository.ts`, `/repository/` |
| `no-cross-module` | error | `src/modules/<a>/**` | `src/modules/<b>/**` where b ≠ a and b ≠ `_shared` |
| `no-sdk-in-modules` | error | `src/modules/**` | `octokit`, `openai`, `@anthropic-ai/sdk`, `simple-git` |
| `no-circular` | warn | anything | a circular dependency |

- R2.1 The config excludes `clones/` and `src/vendor/`. It resolves through
  `tsconfig.json` so the `.js` import suffixes and path aliases work.
- R2.2 One run over `src/` takes under 5 s locally. The probe took 0.55 s for
  140 modules and 384 dependencies.

### R3 Baseline and CI

- R3.1 `server/package.json` gets `"arch:check": "depcruise src --config .dependency-cruiser.cjs --ignore-known"`
  and `"arch:baseline": "depcruise src --config .dependency-cruiser.cjs --output-type baseline --output-to .dependency-cruiser-known-violations.json"`.
- R3.2 The baseline is generated once from `main` and committed. On 2026-12-02 the probe
  config found **16 errors and 5 warnings**:
  - 15 `only-infra-touches-db`: `pulls/routes.ts`, `polling/routes.ts`,
    `settings/routes.ts`, `settings/feature-models.ts`, `workspace/routes.ts`,
    `reviews/service.ts`, `reviews/run-executor.ts`, `reviews/diff-loader.ts`,
    `repos/helpers.ts`
  - 1 `no-cross-module`: `repos/service.ts → repo-intel/constants.ts`
  - 5 `no-circular` cycles, mostly `container.ts ↔ modules`, caused by services
    taking `Container`
- R3.3 The baseline may only shrink. A PR that adds an entry is rejected in review.
  The skill's `enforcement.md` says so, and says how to regenerate the file after a fix.
- R3.4 `.github/workflows/server-unit.yml` gets an `arch` step in the `typecheck`
  job (no Docker, about 1 s) that runs the depcruise command directly, the same way
  the `unit` job calls vitest directly (D8).

### R4 Pilot migration: `settings`

- R4.1 `settings` becomes the worked example in `migration.md`. Its routes stop
  importing `drizzle-orm` and `db/schema`. The queries move to
  `settings/repository.ts`, and the routes call a `SettingsService` that receives the
  repository port from the container.
- R4.2 Behavior is unchanged. `test/settings-models.it.test.ts` and
  `test/settings-test-connection.test.ts` pass without edits to their assertions.
- R4.3 The `settings` entries disappear from the baseline.

### R5 Docs wiring

- R5.1 `server/CLAUDE.md` "Layout rules" gets one line: follow the
  `onion-architecture` skill and run `pnpm arch:check`.
- R5.2 `.claude/skills/README.md` catalog gets a Backend row. The skill is local, so
  it is **not** added to `skills-lock.json`.
- R5.3 `server/docs/README.md` "Before you change" mentions `pnpm arch:check`.
- R5.4 Learnings go to `server/LEARNINGS.md` through `engineering-insights`.

## 4. Acceptance criteria

- A1 `pnpm arch:check` exits 0 on `main` with the baseline.
- A2 A planted `import { eq } from 'drizzle-orm'` in any `service.ts` or `routes.ts`
  makes `pnpm arch:check` exit non-zero and names `only-infra-touches-db`. The same
  holds for a planted `fastify` import in a `domain/` file (`domain-is-pure`).
- A3 The CI `typecheck` job fails on the planted violation (checked on a throwaway branch).
- A4 Copying `templates/module/` into `src/modules/example/` passes `pnpm typecheck`
  and `pnpm arch:check` with no new baseline entries. The copy is then deleted.
- A5 `settings` is migrated (R4), its tests pass, and the baseline holds
  ≤ 12 errors (the 4 `settings` errors removed: `routes.ts` and
  `feature-models.ts`, each → `db/schema` and → `drizzle-orm`).
- A6 Skill evals (run through `skill-creator`) pass on three prompts:
  (a) "add a route that lists stale PRs for a repo" → a use case + repository method, and the route has no DB access;
  (b) "review this diff" with a planted Drizzle import in a service → flagged with its fix;
  (c) "make deleting a repo atomic" → a `UnitOfWork` port and `tx ?? db` repositories.
- A7 `pnpm typecheck` and the unit suite (`vitest run --exclude '**/*.it.test.ts'`) stay green.

## 5. Decisions

- **D1 Folder layout.** Full modules get `domain/ application/ infrastructure/`
  subfolders. Thin CRUD modules stay flat, and the rules match them by filename
  (`repository.ts`, `repository/`). Folders make the rings visible and give the
  depcruise rules a reliable path. Flat CRUD avoids empty `domain/` folders, which
  Sairyss and Drotbohm both warn against for simple modules.
- **D2 Scope is `server/` only.** `reviewer-core` is already pure by `CLAUDE.md`
  rule and has its own CI. The skill cites it as the reference core.
- **D3 Hard fail from day one, with a baseline.** New violations fail CI
  immediately. Existing ones are frozen in the baseline instead of being tolerated
  through warn-only rules that nobody reads.
- **D4 `dependency-cruiser` over fresh-onion or ArchUnitTS.** It is already
  installed, its regex rules with `$1` group matching express "same module only",
  and it has a built-in known-violations baseline.
- **D5 No DI framework (`@fastify/awilix`).** `platform/container.ts` stays the
  composition root. Palermo part 4: the pattern "works just fine without" an IoC
  container. The change is that services receive narrow ports instead of the whole `Container`.
- **D6 Ring skipping is allowed inward only.** A route may call a pure domain
  function directly. A route may never call a repository (`routes-no-infra`).
- **D7 Type-only imports count.** A `type AgentRow` import from `db/rows` is the
  leak we want to stop (persistence types reaching the application ring), so
  `tsPreCompilationDeps: true`.
- **D8 CI calls depcruise directly** instead of `pnpm arch:check`, matching the
  existing `unit` job. Its comment says `server/package.json` may be a local
  variant. That is not true today (the file is tracked and not skip-worktree), but
  calling the binary directly costs nothing and removes the risk.
- **D9 `no-circular` stays a warning.** The cycles run through `container.ts`.
  They disappear as modules move to ports (R4 and later migrations), and failing on
  them now would block unrelated PRs.

- **D10 The module factory receives ports. It does not build infrastructure.**
  `modules/<m>/index.ts` exports `build<M>Module(deps)`, and `container.ts` passes
  `new Drizzle<M>Repository(this.db)` and its adapters. That way `index.ts` never
  imports `src/db` (so `only-infra-touches-db` needs no exemption), and tests build the
  same module with fakes. Decided while writing the skill (2026-12-02).
- **D11 Application code takes plain ids, not `RequestContext`.** `_shared/context.ts`
  imports Fastify and `Container`, so an import of it would pull presentation into
  the application ring.
- **D12 Transactions travel as an opaque `TxScope`.** `modules/_shared/unit-of-work.ts`
  (port, types only) and `src/db/unit-of-work.ts` (`DrizzleUnitOfWork`, `executor()`)
  are created by the first module that needs a transaction. The snippets type-check
  against this repo's `Db` (checked 2026-12-02).

## 6. Open questions

- Q1 Should `platform/` itself get rules (for example `platform/*` must not import
  `modules/*` except `container.ts`)? The proposal is to defer it until after the
  pilot and record it in `server/LEARNINGS.md` "Open Questions".
