# Plan: `onion-architecture` skill for `server/` modules

> Research date: 2026-12-02. Source URLs were opened and returned HTTP 200, except those marked *(not opened)*, which came from search results only.
> Status: **plan only**. No skill files, configs or code have been written yet.

## 1. Goal

A local skill, `.claude/skills/onion-architecture/`, that makes the agent write and review
backend code in `server/src/modules/**` according to Onion Architecture, using **our** stack:
Fastify 5 + `fastify-type-provider-zod`, Drizzle 0.45 + Postgres, Zod 3, the existing
`Container` (composition root), adapters under `src/adapters/`, and `reviewer-core` as a pure core.

The skill does three things:

1. **Generates** new modules in the right shape (rings, files, ports, wiring).
2. **Reviews** a diff for ring violations and gives the fix for each.
3. **Enforces** the dependency rule mechanically with `dependency-cruiser`, which is already a
   dependency of `server/`, so the rule does not rely on the model alone.

## 2. Stack inventory and what it means for the rings

| Tool | Version | Ring it belongs to | Rule the skill enforces |
|---|---|---|---|
| Fastify 5 (`routes.ts`, hooks, `app.ts`) | 5.12 | Presentation (driving adapter) | Handlers parse the request, call one use case, and map the result. They contain no SQL and no business rules. |
| `fastify-type-provider-zod` + Zod 3 | 4.0 / 3.25 | Edge of Presentation | Parse at the boundary ("parse, don't validate"). Inner rings receive typed values and do not re-validate. |
| `@devdigest/shared` contracts | — | Contracts (DTOs + port interfaces) | DTOs are for transport. Port interfaces (`LLMProvider`, `GitHubClient`, …) already live in `shared/adapters.ts`, which is correct. |
| Drizzle ORM + `db/schema/*` | 0.45 | Infrastructure (driven adapter) | Only `*.repository.ts` and `db/**` may import `drizzle-orm` or `db/schema`. `$inferSelect` row types never cross the repository boundary. |
| Postgres transactions | — | Infrastructure, behind an application port | The use case owns the transaction through a port (`UnitOfWork` / `withTransaction`). Repositories accept `tx ?? db`. |
| `src/adapters/*` (octokit, openai, anthropic, simple-git, ripgrep, ast-grep, tiktoken) | — | Infrastructure | Already behind interfaces and mocks. The skill keeps it that way. |
| `platform/container.ts` | — | Composition root (outermost) | This is the only place that runs `new` on infrastructure classes. Modules get ports, not the whole `Container`. |
| `JobRunner`, `runBus` (SSE) | — | Driving adapter (jobs) and driven port (events) | A background job is another entry point that calls a use case, the same way a route does. |
| `reviewer-core` | — | Domain core (reference example) | It is already pure: no DB, FS or env access, and it uses an injected `LLMProvider`. The skill cites it as the model to copy. |
| `AppError` (`platform/errors.ts`) | — | Domain/application errors | It has no framework dependency, so it can stay. Domain code throws it; Fastify's error handler maps it to HTTP. |
| Vitest + `adapters/mocks.ts` + testcontainers | 2.x | Tests per ring | Domain tests are pure unit tests. Use-case tests use fake ports. Repository tests are `*.it.test.ts`. |

## 3. Current state (violations the skill must catch)

These were found in `server/src/modules` on 2026-12-02 and are the skill's "bad" examples.

- **Routes query Drizzle directly:** `pulls/routes.ts` (403 lines, about 15 `container.db` calls), `settings/routes.ts`, `polling/routes.ts`, `workspace/routes.ts`.
- **The application ring builds its own infrastructure:** `reviews/service.ts:34` runs `new ReviewRepository(container.db)`.
- **Persistence types leak inward:** `reviews/service.ts` and `run-executor.ts` import `db/rows.js` (`AgentRow`), and `run-executor.ts` imports `db/schema.js`.
- **Service locator instead of ports:** services and executors take the whole `Container` instead of the narrow interfaces they use.
- **Helpers touch the DB:** `repos/helpers.ts` imports `db/schema`.

The repo already does several things right, and the skill should keep them: adapter interfaces live in `shared`, mocks live in `adapters/mocks.ts`, the container is the composition root, `reviewer-core` is pure, and the error envelope is centralized.

## 4. Target layout per module

Small modules stay flat. A module is split into ring folders only when it has real domain logic
(reviews, repo-intel, agents).

```
src/modules/<name>/
  domain/           # pure TS: entities, value objects, rules, domain errors. Imports: shared types only.
  application/      # use cases (one per operation) + ports it needs (Repo interfaces, UnitOfWork, Clock…)
  infrastructure/   # <name>.repository.ts (Drizzle), mappers row <-> domain
  routes.ts         # Fastify plugin: Zod schemas, getContext, call use case, map to DTO
  index.ts          # module factory: builds use cases from ports; called by container.ts
```

Dependency rule (Palermo tenet 3: "all coupling is toward the center"):

```mermaid
flowchart LR
  routes[routes.ts / jobs] --> app[application]
  infra[infrastructure] --> app
  app --> domain
  infra --> domain
  container[platform/container.ts] --> infra & app & routes
  domain --> shared[@devdigest/shared types]
```

Ring skipping: an outer ring may call any inner ring (Palermo part 3). A route may therefore read
a pure domain function directly. A route may **never** call a repository or Drizzle; it goes
through a use case.

**Thin CRUD exception** (Sairyss: the full pattern is "ill-suited to simple CRUD"; Drotbohm: slice
by business function). A CRUD module may use `routes.ts → service.ts → repository.ts` without a
`domain/` folder. The repository still owns all Drizzle, and the service still depends on an
interface, not a class.

## 5. Skill file structure

```
.claude/skills/onion-architecture/
  SKILL.md                    # ≤ ~300 lines: when to use, the 4 rings, 12 hard rules, decision tree, review checklist
  references/
    rings-and-rules.md        # ring definitions, allowed imports matrix, ring-skip and CRUD exception, glossary
    fastify.md                # routes as driving adapters, encapsulation, decorators vs container, jobs as entry points
    drizzle.md                # repository port + Drizzle impl, $inferSelect stays inside, mappers, tx ?? db, UnitOfWork
    zod-boundaries.md         # parse at edges (HTTP, env, LLM output, GitHub API), z.infer, .brand() for IDs, no re-validation inside
    errors.md                 # domain errors → AppError → error handler envelope; no reply.code() in services
    testing.md                # test per ring; fakes for ports; *.it.test.ts only for infra; mocks.ts rules
    enforcement.md            # dependency-cruiser config, baseline (known violations), CI hook, how to read failures
    migration.md              # step-by-step refactor of an existing module (worked: settings/routes.ts)
  examples.md                 # bad → good pairs taken from this repo (section 3)
  templates/
    module/                   # skeleton: domain/, application/, infrastructure/, routes.ts, index.ts
  references.md               # all links from section 9, with one-line takeaways
```

### SKILL.md frontmatter (draft)

```yaml
---
name: onion-architecture
description: Enforces Onion Architecture in DevDigest backend modules (server/src/modules). Use when
  creating or changing a server module, route, service, use case, repository, adapter or background
  job; when moving logic between routes/services/repositories; when reviewing backend code for layering;
  or when dependency-cruiser reports an architecture violation. Covers Fastify 5 routes, Drizzle
  repositories and transactions, Zod boundary parsing, and the Container composition root.
---
```

### Hard rules in SKILL.md (draft)

1. Dependencies point inward: domain ← application ← infrastructure/presentation ← composition root.
2. `domain/` imports nothing outside itself except `@devdigest/shared` **types** (no Fastify, Drizzle, Zod runtime, node:fs, env).
3. `application/` depends on **ports** (interfaces it declares, or adapter interfaces in `shared`). It never runs `new` on a repository or adapter and never imports `drizzle-orm`, `db/**` or `adapters/**`.
4. Only `infrastructure/` (and `db/**`, `adapters/**`) may import `drizzle-orm`, `db/schema`, `db/rows` or an SDK.
5. Repositories return domain types or shared DTO types, never `$inferSelect` rows. Mapping happens in the repository.
6. Use cases own transactions through a port. Repositories accept an optional executor (`tx ?? db`). Drizzle's `tx` never reaches the application ring.
7. `routes.ts`: Zod schemas on the route, `getContext()`, one use-case call, map to DTO. No `container.db`, no business `if`s.
8. Parse once at every edge (HTTP, env, LLM output, GitHub/git responses). Do not re-parse in inner rings. Use `.brand()` for IDs that are easy to confuse.
9. Domain and application code throws `AppError` subclasses and never touches `reply`.
10. Wiring lives only in `platform/container.ts` / module `index.ts`. Services receive narrow ports, not `Container`.
11. Modules talk to each other through ports exposed on the container, never through imports from another module's folder (this repo's existing rule).
12. Every new port gets a fake in tests (or a mock in `adapters/mocks.ts` for external systems).

### Review checklist (short form used by the skill)

- [ ] Does any file in `domain/` or `application/` import `drizzle-orm`, `db/`, `adapters/`, `fastify` or `process.env`?
- [ ] Does any `routes.ts` use `container.db` or `t.<table>`?
- [ ] Does a use case accept or return a Drizzle row type?
- [ ] Is `new XRepository(` or `new XClient(` anywhere outside `container.ts` / module `index.ts`?
- [ ] Do `pnpm arch:check` and `pnpm typecheck` both pass?

## 6. Mechanical enforcement (dependency-cruiser)

- Add `server/.dependency-cruiser.cjs` with `forbidden` rules:
  - `domain-is-pure`: from `modules/[^/]+/domain/` to `drizzle-orm|fastify|zod|db/|adapters/|platform/(?!errors)` → error.
  - `application-no-infra`: from `modules/[^/]+/application/` to `drizzle-orm|db/|adapters/|/infrastructure/` → error.
  - `routes-no-db`: from `modules/[^/]+/routes\.ts$` to `drizzle-orm|db/schema|db/rows` → error.
  - `no-cross-module`: from `modules/([^/]+)/` to `modules/(?!$1|_shared)` (group matching) → error.
  - `no-circular` → warn.
- Script: `"arch:check": "depcruise src --config .dependency-cruiser.cjs --ignore-known"`.
- **Baseline:** `depcruise --output-type baseline > .dependency-cruiser-known-violations.json` freezes today's violations (section 3). New code must be clean, and the baseline only shrinks over time.
- CI: add an `arch:check` step to `.github/workflows/server-unit.yml` (it needs no Docker).
- Fallback alternatives that were considered: fresh-onion and ArchUnitTS. Both were rejected because dependency-cruiser is already installed and its rules are regex-based and well documented.

## 7. How the skill fits with what already exists

- **`server/CLAUDE.md`** already states parts of this (routes → service → repository, no cross-module imports, adapters only via container). The skill becomes the detailed version. `server/CLAUDE.md` gets one line: "Layering: follow the `onion-architecture` skill; run `pnpm arch:check`."
- **`fastify-best-practices`, `drizzle-orm-patterns`, `zod`** (vendored, pinned, do not edit): the skill links to them for API details and states precedence. When they conflict, onion rules win inside `server/src/modules`. For example, decorating `db` on the Fastify instance for handlers is forbidden here.
- **`.claude/skills/README.md`**: add a catalog row (Scope: Backend). This is a local skill like `engineering-insights`, so it is **not** added to `skills-lock.json`.
- **Spec-first rule:** the tooling part (dependency-cruiser + CI) is a change to `server/`, so it gets `server/specs/onion-architecture/` and a link from `server/specs/README.md`.
- **After the work**, run `engineering-insights` and record learnings in `server/LEARNINGS.md`.

## 8. Implementation phases

| # | Deliverable | Done when |
|---|---|---|
| 1 | Spec `server/specs/onion-architecture/` + link | Reviewed by you |
| 2 | `SKILL.md` + `references/*` + `examples.md` + `references.md` | The skill triggers on the 3 eval prompts below |
| 3 | `.dependency-cruiser.cjs`, `arch:check` script, baseline file, CI step | `pnpm arch:check` is green on main with the baseline and red on a planted violation |
| 4 | `templates/module/` skeleton + `migration.md` worked on `settings/routes.ts` (small, ~60 lines of DB code) | `settings` leaves the baseline and its tests pass |
| 5 | Docs wiring: `server/CLAUDE.md` line, skills README row, `engineering-insights` | — |
| 6 *(separate, optional)* | Migrate `pulls/routes.ts`, `polling`, `workspace`, `reviews/service.ts` one PR each | Baseline file is empty |

**Evals** (via `skill-creator`):
- (a) "Add a route that lists stale PRs for a repo." Expect: use case + repository method, no `container.db` in the route.
- (b) "Review this diff" with a planted `import { eq } from 'drizzle-orm'` in a service. Expect: the violation is flagged with its fix.
- (c) "Make deleting a repo atomic." Expect: a `UnitOfWork` port and `tx ?? db` in the repositories.

## 9. Sources

**Onion Architecture: primary**
- Jeffrey Palermo, *The Onion Architecture: part 1* (2008): https://jeffreypalermo.com/2008/07/the-onion-architecture-part-1/. "All coupling is toward the center"; repository interfaces in the core, implementations at the edge; "the database is not the center."
- Palermo, *part 3* (2008): https://jeffreypalermo.com/2008/08/the-onion-architecture-part-3/. The four tenets; an outer layer may call any inner layer.
- Palermo, *part 4: After Four Years* (2013): https://jeffreypalermo.com/2013/08/onion-architecture-part-4-after-four-years/. Works with or without DDD/CQRS, and needs no IoC container (supports keeping our hand-written `Container`).

**Related architectures and syntheses**
- Robert C. Martin, *The Clean Architecture* (2012): https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html. The Dependency Rule; simple structs cross boundaries, not DB rows.
- Alistair Cockburn, *Hexagonal Architecture* (2005): https://alistair.cockburn.us/hexagonal-architecture/. Ports and adapters, driving vs driven; in-memory adapters for tests.
- Herberto Graça, *Explicit Architecture* (2017): https://herbertograca.com/2017/11/16/explicit-architecture-01-ddd-hexagonal-onion-clean-cqrs-how-i-put-it-all-together/. Ports fit core needs and "not simply mimic the tools APIs"; application vs domain services.
- Oliver Drotbohm, *Sliced Onion Architecture* (2023): https://odrotbohm.github.io/2023/07/sliced-onion-architecture. Slice by business module; mapping is often unnecessary when the app owns its DB (basis for the CRUD exception).
- Microsoft Learn, *Common web application architectures*: https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures. Application Core has no outward dependencies; wiring only in the composition root.
- Martin Fowler, *Repository* (PoEAA): https://martinfowler.com/eaaCatalog/repository.html. A collection-like interface; a one-way dependency from data mapping to domain.

**TypeScript / Node practice**
- Khalil Stemmler, *Clean Node.js Architecture*: https://khalilstemmler.com/articles/enterprise-typescript-nodejs/clean-nodejs-architecture/. Policy vs detail; "domain layer code has 0 dependencies"; a "too clean?" warning.
- Sairyss, *domain-driven-hexagon*: https://github.com/Sairyss/domain-driven-hexagon. One use case per application service; a dependency-cruiser rule example; not for simple CRUD.
- Remo H. Jansen, *Enforce Clean Architecture with fresh-onion* (2025): https://dev.to/remojansen/enforce-clean-architecture-in-your-typescript-projects-with-fresh-onion-45pi. A per-layer `allowedImports` config. Note: the article's prose states the direction backwards; its config is correct.
- Remo H. Jansen, *Onion architecture in Node.js with TypeScript and InversifyJS*: https://dev.to/remojansen/implementing-the-onion-architecture-in-nodejs-with-typescript-and-inversifyjs-10ad *(not opened)*

**Fastify**
- Encapsulation: https://fastify.dev/docs/latest/Reference/Encapsulation/. Each `register` creates a context; `fastify-plugin` breaks encapsulation only for the plugin it wraps.
- Decorators: https://fastify.dev/docs/latest/Reference/Decorators/. Synchronous; do not put reference types in `decorateRequest`; `getDecorator` fails fast on undeclared names.
- Plugins Guide: https://fastify.dev/docs/latest/Guides/Plugins-Guide/. "Everything is a plugin."
- TypeScript: https://fastify.dev/docs/latest/Reference/TypeScript/. Type providers; `declare module 'fastify'` augmentation is global.
- `@fastify/awilix` (an official DI plugin, considered and **not** recommended because `Container` already exists): https://www.npmjs.com/package/@fastify/awilix *(not opened)*

**Drizzle**
- Transactions: https://orm.drizzle.team/docs/transactions. `db.transaction(async tx => …)`; `tx.rollback()` throws; nested calls create savepoints.
- Type helpers: https://orm.drizzle.team/docs/goodies. `$inferSelect` / `$inferInsert` (kept inside infrastructure).
- Lazar Nikolov (Sentry), *Atomic Repositories in Clean Architecture and TypeScript* (2024): https://blog.sentry.io/atomic-repositories-in-clean-architecture-and-typescript. `tx ?? db`; a transaction-manager port in the application layer; map Drizzle's rollback error to a domain error.

**Zod / boundaries**
- Alexis King, *Parse, don't validate* (2019): https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/. Parse at the boundary and pass refined types inward; make illegal states unrepresentable.
- Zod docs: https://zod.dev/api. **Caveat:** zod.dev now documents Zod 4. We use Zod 3, so the skill cites the v3 docs (https://v3.zod.dev) for `.brand()`, `.strict()` and `z.infer`.
- *Runtime validation in TypeScript: where Zod ends and the type system begins*: https://dev.to/gabrielanhaia/runtime-validation-in-typescript-where-zod-ends-and-the-type-system-begins-4e9e *(not opened)*. Lists the edges (HTTP, env, files, queues, 3rd-party APIs); no re-validation between internal functions.

**Enforcement**
- dependency-cruiser rules reference: https://github.com/sverweij/dependency-cruiser/blob/main/doc/rules-reference.md. `forbidden`/`allowed`, `path`/`pathNot`, `$1` group matching, `circular`, `reachable`.
- lastminute.com, *How we enforce architecture boundaries at scale*: https://technology.lastminute.com/how-we-enforce-architecture-boundaries-at-scale-on-our-app/ *(not opened)*. Incremental rollout with per-module rules.

## 10. Open questions (decide before phase 2)

1. **Folder layout:** use `domain/ application/ infrastructure/` subfolders in larger modules (recommended), or keep the flat `service.ts`/`repository.ts` files and enforce rules by filename?
2. **Scope:** `server/` only (recommended), or should the skill also cover `reviewer-core` (already pure) as the canonical domain core?
3. **CI strictness:** hard fail with a baseline from day one (recommended), or warn-only for the first sprint?
