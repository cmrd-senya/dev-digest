# Errors across the rings

## The taxonomy

`src/platform/errors.ts` holds `AppError(code, message, statusCode, details)` and
its subclasses: `NotFoundError` (404), `ValidationError` (422),
`ExternalServiceError` (502) and `ConfigError` (500). The file has no framework
imports, so **every ring may import it**, including `domain/` (spec R2, rule
`domain-is-pure`).

`app.ts` installs one error handler that turns any `AppError` into the envelope the
client parses: `{ error: { code, message, details } }`. Zod validation errors
(from route schemas or a stray `.parse`) become a 422 `validation_error`; anything
else becomes a 500.

## Rules per ring

| Ring | Does | Does not |
|---|---|---|
| Domain | Throws a domain error class that extends an `AppError` subclass (`class RunAlreadyFinished extends AppError { constructor() { super('run_already_finished', 'Run already finished', 409) } }`) or returns a result for expected outcomes | import Fastify; know about `reply` |
| Application | Throws `NotFoundError` when a port returns nothing; lets domain errors through; wraps a failed external call in `ExternalServiceError` only when the caller needs a different code | catch and swallow; build an error body |
| Infrastructure | Translates driver and SDK errors that have a business meaning, such as a unique violation (Postgres `23505`) becoming a `ValidationError`. Lets other errors propagate. | leak `postgres`/Drizzle error types upward as part of a port's contract |
| Presentation | Nothing: errors bubble to the handler in `app.ts` | `reply.code(…).send({ error })`; try/catch around a use case to reshape errors |

A status code lives on the error class, which is a small, accepted bit of HTTP
knowledge inside `AppError`. Domain and application code choose the **class**, not
the number.

## Specific cases

- **Drizzle rollback.** `tx.rollback()` throws a `DrizzleError` ("Rollback"). Use cases
  never call it; they throw an `AppError` inside `uow.run()`, which rolls back and
  rethrows the same `AppError`. See [drizzle.md](drizzle.md).
- **Best-effort calls.** Repo-intel calls return empty results instead of throwing
  when a repo is not indexed (`server/CLAUDE.md`). The port's contract says so, and
  callers treat empty as normal.
- **Background runs.** An error inside a review run does not reach HTTP. The use case
  records it on the run (`status='failed'`, `error` message, `costUsd: null`) and
  publishes a run event. See `server/LEARNINGS.md`.
- **Secrets in messages.** An SDK error can echo back the API key. Redact it in the
  use case before the message leaves (`settings/routes.ts`, test-connection).

## Sources

- Uncle Bob, The Clean Architecture (data crossing boundaries is simple structures): https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html
- Lazar Nikolov (Sentry), Atomic Repositories (map the Drizzle rollback error to a domain error): https://blog.sentry.io/atomic-repositories-in-clean-architecture-and-typescript
