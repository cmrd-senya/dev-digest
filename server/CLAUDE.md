# server (`@devdigest/api`)

Conventions for code under `server/`. The API map, env vars and request flow are in
`README.md` in this folder: read it before adding a route or module.

## Layout rules

- A feature is one folder, `src/modules/<name>/`, whose `routes.ts` default-exports a
  Fastify plugin. Register it in `src/modules/index.ts` with one import and one entry.
  There is no filesystem autoload.
- Layer larger modules as `routes.ts` -> `service.ts` -> `repository.ts`. Routes hold
  no business logic; only repositories talk to Drizzle.
- Do not import from another module's folder. Shared repositories and services are
  exposed on the container (`container.agentsRepo`, `container.reviewRepo`,
  `container.repoIntel`).
- Tests live in `server/test/`, not next to the source.

## Routes

- Start with `app.withTypeProvider<ZodTypeProvider>()` and declare Zod `params` /
  `body` schemas on the route. Do not call `Schema.parse(req.body)` in a handler.
- Request and response shapes come from `@devdigest/shared`; add new contracts there.
- Call `getContext(container, req)` in every handler and scope queries by
  `workspaceId`, even though local auth always returns the default workspace.
- Throw `AppError` subclasses from `src/platform/errors.ts` (`NotFoundError`,
  `ValidationError`, ...). Never build an error reply by hand: the shared handler
  produces the `{ error: { code, message, details } }` envelope the client parses.
- Give any route that can trigger LLM calls its own tighter `config.rateLimit`.

## External systems

- LLM, GitHub, git, ast-grep, ripgrep, tokenizer and secrets are reached only through
  adapters obtained from the container. Do not instantiate an SDK client in a module.
- A new adapter needs three things: an interface in `@devdigest/shared`, an entry in
  `ContainerOverrides`, and a mock in `src/adapters/mocks.ts`.
- Read secrets through `container.secrets.get(...)`, never `process.env`, and never
  store them in the database or in `AppConfig`.
- Long work (reviews, indexing) runs in the background and reports through
  `container.runBus`; the HTTP handler returns ids immediately.

## Database

- Tables are defined per domain in `src/db/schema/<domain>.ts` and re-exported from
  `src/db/schema.ts`.
- Schema change = edit the schema file, `pnpm db:generate`, review the generated SQL,
  `pnpm db:migrate`. Keep `src/db/seed.ts` idempotent.

## Gotchas

- Relative imports need the `.js` extension (`./service.js`), because the package is ESM.
- `buildApp()` in `src/app.ts` is what tests call with `app.inject()`. Plugins and the
  error handler must stay registered before the modules so modules inherit them.
- The global rate limit is off when `NODE_ENV=test`; do not write tests that depend on it.
- Repo-intel calls are best-effort: an unindexed repo returns empty results instead of
  throwing. Callers must treat missing context as normal, not as an error.
- Integration tests self-skip when Docker is absent, so a green local run without
  Docker did not exercise the database.
