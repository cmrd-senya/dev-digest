# Rings and rules

What each ring is, what goes in it, and how a module is laid out in this repo.

## Why onion

Palermo's four tenets (2008, restated 2013):

1. The application is built around an independent object model.
2. Inner layers define interfaces. Outer layers implement them.
3. "All coupling is toward the center."
4. Application core code can be compiled and run separately from infrastructure.

For us, tenet 4 means every rule about PR scoring, grounding, run status, feature
model resolution and so on can be unit-tested with no Postgres, no Fastify and no
mocks of SDKs. `reviewer-core` already works this way: it is pure, and its only side
effect is a call on the injected `LLMProvider`. Server modules should look like it.

Onion differs from classic layering in one way that matters here: **an outer ring
may use any inner ring**, not only the next one (Palermo part 3). A route may call a
pure domain function, such as `deriveStatus()` for a response field. Skipping is
allowed **inward only**. A route never calls a repository, because the repository is
in an outer ring too.

## The rings in this repo

### Domain (`modules/<m>/domain/`)

- Types for the module's concepts (`ReviewScore`, `RunStatus`, `FeatureModelChoice`),
  pure functions for its rules, and domain errors.
- Examples that already exist: `modules/pulls/findings.ts` (`summarizeFindings`),
  `modules/pulls/status.ts` (derived PR status), `platform/grounding.ts`, and all of
  `reviewer-core`.
- Data in, data out. No I/O, no `Date.now()`, no `crypto.randomUUID()`: take `now:
  Date` or `id: string` as a parameter.
- Plain types and functions, not classes with behavior. That matches the codebase.
  Use a class only for a domain error.
- May import: its own `domain/`, `@devdigest/shared` (types and enum schemas),
  `platform/errors.ts`.

### Application (`modules/<m>/application/`, or `service.ts` in a thin module)

- **Use cases**: one public method per user action (`runReview`, `deleteReview`,
  `updateSettings`). Each method loads through ports, calls domain rules, saves through
  ports, and emits events through ports.
- **Ports** that the use cases need, declared next to them in `application/ports.ts`:
  repository interfaces, `UnitOfWork`, and narrow capability interfaces such as
  `FeatureModelResolver`. Adapter ports shared by several modules already live in
  `@devdigest/shared/adapters.ts`. Use those instead of redeclaring them.
- Shape: a class whose constructor takes a `deps` object of ports. This matches
  `ReviewService` and `AgentsRepository`. Split into one file per use case when the
  service grows past ~300 lines.
  ```ts
  export interface SettingsDeps { settings: SettingsRepository; uow: UnitOfWork }
  export class SettingsService {
    constructor(private readonly deps: SettingsDeps) {}
    async update(workspaceId: string, userId: string, patch: SettingsPatch): Promise<Settings> { … }
  }
  ```
- Ports are written in the core's language, not the tool's. Use
  `settings.listFor(workspaceId)`, not `settings.select(where)`. In Graça's words, ports
  should fit core needs and "not simply mimic the tools APIs".
- No HTTP knowledge: no `FastifyRequest`, no status codes. Take plain ids
  (`workspaceId`, `userId`) that the route got from `getContext()`. Do not import
  `RequestContext` from `_shared/context.ts`, because that file imports Fastify and `Container`.

### Infrastructure (`modules/<m>/infrastructure/`, `repository.ts`, `repository/`, `src/db/`, `src/adapters/`)

- Drizzle repositories that implement the module's repository ports, row ↔ domain
  mappers, and the Drizzle `UnitOfWork`.
- `src/adapters/*` holds implementations of the external-system ports (Octokit,
  OpenAI, Anthropic, simple-git, ripgrep, ast-grep, tiktoken, secrets). They are
  shared by every module and built by the container.
- Infrastructure contains no business decisions. "Is this PR stale?" is domain logic.
  "Select PRs whose `updated_at` < X" is a query with a parameter the domain chose.

### Presentation (`routes.ts`, background-job entry points)

- Fastify plugins that translate HTTP into a use-case call and its result into a DTO.
  See [fastify.md](fastify.md).
- Background jobs (`JobRunner`, the review run executor's trigger, polling) are driving
  adapters too. They call use cases the same way routes do.

### Composition root (`platform/container.ts`, `app.ts`) and module factory (`modules/<m>/index.ts`)

- `container.ts` is the only place that runs `new` on infrastructure. It builds the
  Drizzle repositories and adapters and passes them, typed as ports, to the module factory.
- `modules/<m>/index.ts` builds the module's use cases from the ports it receives. It
  imports `application/` and `domain/` only:
  ```ts
  // modules/settings/index.ts
  export interface SettingsModuleDeps { settings: SettingsRepository; uow: UnitOfWork; secrets: SecretsProvider }
  export function buildSettingsModule(deps: SettingsModuleDeps) {
    return { service: new SettingsService(deps) };
  }
  export type SettingsModule = ReturnType<typeof buildSettingsModule>;

  // platform/container.ts
  get settings(): SettingsModule {
    return (this._settings ??= buildSettingsModule({
      settings: new DrizzleSettingsRepository(this.db),
      uow: this.uow,
      secrets: this.secrets,
    }));
  }
  ```
- Routes read `app.container.settings.service`. Tests build the module with fakes by
  calling `buildSettingsModule({ settings: new InMemorySettingsRepository(), … })`.
- There is no DI framework (`@fastify/awilix`, InversifyJS). Palermo part 4: onion
  "works just fine without" an IoC container.

## Module layouts

Full module:

```
src/modules/reviews/
  domain/
    score.ts                 # computeScore(findings): number
    run-status.ts            # transitions + RunStatusError
  application/
    ports.ts                 # ReviewRepository, RunRepository, RunEvents, UnitOfWork (re-export)
    review.service.ts        # runReview, deleteReview, actOnFinding
  infrastructure/
    review.repository.ts     # DrizzleReviewRepository implements ReviewRepository
    review.mapper.ts         # toReview(row), toFinding(row)
  routes.ts
  index.ts                   # buildReviewsModule(deps)
```

Thin module:

```
src/modules/settings/
  service.ts                 # SettingsService + SettingsRepository interface
  repository.ts              # DrizzleSettingsRepository
  routes.ts
  index.ts
```

Constants and pure helpers keep this repo's conventions (`constants.ts`,
`helpers.ts`). A helper is in the domain ring if it is pure, and it must not import
`db/`.

## Shared pieces (`modules/_shared/`)

| File | Ring | What |
|---|---|---|
| `context.ts` | presentation helper | `getContext(container, req)` → `RequestContext` |
| `schemas.ts` | presentation | `IdParams` and other route Zod schemas |
| `unit-of-work.ts` | application port | `TxScope`, `UnitOfWork` (types only). Create it with the first transaction. |

The Drizzle side of the unit of work lives in `src/db/unit-of-work.ts`
(`DrizzleUnitOfWork`, `executor()`). See [drizzle.md](drizzle.md).

## When the pattern is too much

Sairyss warns the full architecture is "generally ill-suited to simple CRUD", and
Stemmler has a "too clean?" section. For this repo:

- A thin module has no `domain/` folder and no mappers. When the shared contract type
  is exactly the domain type, the repository may return the `@devdigest/shared` type
  directly.
- Do not write a port for something with one implementation that is never faked in
  tests and never touches I/O (a pure function, a constant table). Import it.
- Do not add one interface per class "for symmetry". Ports exist for I/O and for
  cross-module capabilities.

What never relaxes: the dependency direction, no Drizzle outside infrastructure, and
no `new` of infrastructure outside the composition root.
