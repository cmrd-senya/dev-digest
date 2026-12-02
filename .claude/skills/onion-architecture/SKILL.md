---
name: onion-architecture
description: "Onion Architecture for DevDigest backend modules (server/src/modules, Fastify 5 + Drizzle + Zod 3): which ring code belongs to (domain, application, infrastructure, presentation, composition root), what each ring may import, ports and repositories, transactions (UnitOfWork, tx ?? db), boundary parsing with Zod, and wiring through platform/container.ts. Use when creating or changing a server module, route, service, use case, repository, adapter or background job; when moving logic between routes, services and repositories; when reviewing backend code for layering; or when `pnpm arch:check` (dependency-cruiser) reports a violation. Not for Fastify, Drizzle or Zod API details (use fastify-best-practices, drizzle-orm-patterns, zod) or for client/ code (use react-code-organization)."
---

# Onion Architecture (server modules)

Code in `server/src/modules/**` is organized as rings around a pure core. All
dependencies point **inward**. The database, Fastify, LLMs and GitHub are details
at the edge. Spec: `server/specs/onion-architecture/spec.md`. Sources:
[references.md](references.md).

## The rings

```
            ┌───────────────────────────────────────────────────────┐
            │ composition root: platform/container.ts, app.ts       │
            │  ┌─────────────────────────────────────────────────┐  │
            │  │ presentation: routes.ts, job entry points       │  │
            │  │ infrastructure: infrastructure/, repository.ts, │  │
            │  │   src/db/, src/adapters/                        │  │
            │  │  ┌───────────────────────────────────────────┐  │  │
            │  │  │ application: application/, service.ts     │  │  │
            │  │  │   use cases + the ports they need         │  │  │
            │  │  │  ┌─────────────────────────────────────┐  │  │  │
            │  │  │  │ domain: domain/                     │  │  │  │
            │  │  │  │   types, rules, pure functions      │  │  │  │
            │  │  │  └─────────────────────────────────────┘  │  │  │
            │  │  └───────────────────────────────────────────┘  │  │
            │  └─────────────────────────────────────────────────┘  │
            └───────────────────────────────────────────────────────┘
```

Presentation and infrastructure are both outer rings, and neither imports the
other. A route reaches the database only through a use case.

### Import matrix

| From ↓ may import → | domain | application | infrastructure | routes | `@devdigest/shared` | `platform/errors` | Drizzle, `src/db` | SDKs, `src/adapters` | Fastify | `Container` |
|---|---|---|---|---|---|---|---|---|---|---|
| **domain** | ✅ own | ❌ | ❌ | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| **application** | ✅ | ✅ own | ❌ | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| **infrastructure** | ✅ | ✅ ports | ✅ own | ❌ | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| **routes.ts** | ✅ | ✅ | ❌ | — | ✅ | ✅ | ❌ | ❌ | ✅ | via `app.container` |
| **module `index.ts`** | ✅ | ✅ | ❌ | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| **`platform/container.ts`** | ✅ | ✅ | ✅ | ❌ | ✅ | ✅ | ✅ | ✅ | ❌ | — |

"Own" means the same module. **No module imports another module's folder**
(`modules/_shared/` is the only exception). A module that needs another module's
capability receives it as a port from the container.

## Hard rules

1. **Dependencies point inward:** domain ← application ← infrastructure / presentation ← composition root.
2. **`domain/` is pure TypeScript.** No Fastify, Drizzle, Zod runtime, `node:*`,
   `process.env`, clock or randomness. Pass time and IDs in as arguments.
3. **`application/` depends on ports, not implementations.** It declares the
   interfaces it needs (`SettingsRepository`, `UnitOfWork`) or uses the adapter
   interfaces in `@devdigest/shared` (`LLMProvider`, `GitHubClient`). It never runs
   `new` on a repository or adapter and never imports `drizzle-orm`, `src/db/**`,
   `src/adapters/**` or `platform/container.ts`.
4. **Only infrastructure touches the database.** That means `infrastructure/`,
   `repository.ts`, `repository/` and `src/db/**`. Nothing else imports `drizzle-orm`,
   `db/schema` or `db/rows`, including type-only imports.
5. **Repositories return domain or shared types, never Drizzle rows.**
   `$inferSelect` types stay inside infrastructure; map each row in the repository.
6. **The use case owns the transaction** through the `UnitOfWork` port. Repository
   methods take an optional `tx?: TxScope` and run on `tx ?? db`. Drizzle's `tx`
   never appears in the application ring. See [references/drizzle.md](references/drizzle.md).
7. **A route handler** declares Zod schemas, calls `getContext()`, calls one use case,
   and returns a DTO. It has no `container.db`, no SQL, no business `if`s, and no
   `new` of a service or repository.
8. **Parse once at every edge:** HTTP (route schemas), env, LLM output, GitHub/git
   responses. Inner rings trust their types and do not re-parse. See
   [references/zod-boundaries.md](references/zod-boundaries.md).
9. **Inner rings throw `AppError` subclasses** (`platform/errors.ts`). They never
   touch `reply` or HTTP status logic. The shared error handler builds the envelope.
10. **Wiring happens only in the composition root.** `platform/container.ts` builds
    infrastructure and passes it to the module factory (`modules/<m>/index.ts`), which
    builds the use cases. Services receive narrow ports, never the whole `Container`.
11. **No cross-module imports.** Use the container (`container.agentsRepo`,
    `container.repoIntel`, `container.<module>`).
12. **Every new port gets a test double.** Use an in-memory fake in `test/helpers/` for
    module ports, or a mock in `src/adapters/mocks.ts` for external systems.

## Full module vs thin module

| | Full module | Thin module |
|---|---|---|
| When | Real business rules: scoring, state transitions, grounding, ranking (reviews, repo-intel, agents) | CRUD over one or two tables with no rules (settings, workspace, polling) |
| Layout | `domain/`, `application/`, `infrastructure/`, `routes.ts`, `index.ts` | `routes.ts`, `service.ts`, `repository.ts`, `index.ts` |
| Rules | all 12 | all 12; `service.ts` is the application ring, `repository.ts` the infrastructure ring |

Start a new module as thin. Promote it to full when the service gains its first real
domain rule. Do not create empty ring folders.

## Where does this code go?

```
Is it a pure decision or calculation over values (no I/O)?
  yes → domain/   (or, in a thin module, a pure helper next to service.ts)
Does it orchestrate one user action (load → decide → save → emit)?
  yes → application/ use case / service method
Does it talk to Postgres, GitHub, git, an LLM, the filesystem or the clock?
  yes → infrastructure/ (module-specific) or src/adapters/ (shared external system),
        behind an interface the application ring owns or that lives in @devdigest/shared
Does it translate HTTP or a job trigger into a use-case call?
  yes → routes.ts / job entry point
Does it decide which implementation to use?
  yes → platform/container.ts + modules/<m>/index.ts
```

## How a request flows

```
routes.ts      parse (Zod schema) → getContext → container.settings.updateSettings(input)
application    UpdateSettings: rules from domain, persistence through ports, inside uow.run(tx => …)
infrastructure DrizzleSettingsRepository.upsert(…, tx) → executor(db, tx).insert(…)
routes.ts      return DTO; AppError thrown anywhere becomes the error envelope
```

Templates for each file are in `templates/module/`. Copy them; do not invent a new shape.

## Workflow

**New module or feature:** read [references/rings-and-rules.md](references/rings-and-rules.md)
→ copy `templates/module/` → write domain functions with unit tests → write use cases
against ports with fakes → implement the Drizzle repository (an `*.it.test.ts` test)
→ write the route → wire it in `container.ts` → run `pnpm arch:check && pnpm typecheck`.

**Change in an existing, not-yet-migrated module:** follow the shape of the code
around you, but do not add new violations. New queries go into the module's
repository even if its routes still call `container.db`. `arch:check` fails only on
violations that are not in the baseline.

**Refactoring a module:** [references/migration.md](references/migration.md).

**`arch:check` failed:** [references/enforcement.md](references/enforcement.md) lists
each rule, what it means and the fix.

## Review checklist

- [ ] Does any file outside infrastructure import `drizzle-orm`, `src/db/` or `db/rows`?
- [ ] Does any `routes.ts` use `container.db`, `t.<table>` or `new XService(`/`new XRepository(`?
- [ ] Does any use case accept or return a Drizzle row type or the Drizzle `tx`?
- [ ] Does any service take `Container` instead of the ports it uses?
- [ ] Is a `domain/` function reading `Date.now()`, `crypto.randomUUID()` or `process.env`?
- [ ] Is a Zod `.parse` inside a service or domain function, re-parsing data that was already typed?
- [ ] Is HTTP knowledge (status codes, `reply`) inside application or domain code?
- [ ] Does a module import another module's folder?
- [ ] Does a new port have a fake or a mock?
- [ ] Do `pnpm arch:check` and `pnpm typecheck` pass, with no new baseline entries?

A file named `repository.ts` is exempt from `only-infra-touches-db`, so depcruise
cannot see business rules hidden inside a repository. Check for them by hand:
a repository maps and queries, and it does not decide.

## Precedence over other skills

Inside `server/src/modules/**`, these rules win over `fastify-best-practices`,
`drizzle-orm-patterns` and `zod` when they disagree. For example, those skills show
`fastify.decorate('db', …)` used from handlers and queries written inside route
handlers. Both are forbidden here. Use those skills for API details: plugin options,
query builders, schema methods.

## References

| File | Read when |
|---|---|
| [references/rings-and-rules.md](references/rings-and-rules.md) | Starting a module; unsure which ring something is |
| [references/fastify.md](references/fastify.md) | Writing a route, plugin, hook or background-job entry |
| [references/drizzle.md](references/drizzle.md) | Writing a repository, mapper or transaction |
| [references/zod-boundaries.md](references/zod-boundaries.md) | Parsing input, env, LLM or GitHub data; branded IDs |
| [references/errors.md](references/errors.md) | Throwing or mapping errors |
| [references/testing.md](references/testing.md) | Testing any ring |
| [references/enforcement.md](references/enforcement.md) | `arch:check` failed; editing the rules or the baseline |
| [references/migration.md](references/migration.md) | Moving an existing module to this layout |
| [examples.md](examples.md) | Bad → good pairs from this repo |
| [references.md](references.md) | Sources and rationale |
